// Run on macOS with Xcode and an iOS 27.2 Simulator runtime (tests/README.md).
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';

import sharp from 'sharp';

const simctl = (...args: string[]) =>
  execFileSync('xcrun', ['simctl', ...args], { encoding: 'utf8' }).trim();

const upstream = process.env.PLAYWRIGHT_BASE_URL ?? 'https://local.hytky.org';
const instagram = await sharp('public/instagram.svg')
  .resize(48, 48)
  .flatten({ background: 'purple' })
  .png()
  .toBuffer();

// Seed a stale icon of the same size, then serve the real page and its assets
// at the very same address. No cookies or API traffic go to the upstream.
let seed = true;
let instagramRequested = false;
const visits: string[] = [];
const server = createServer((req, res) => {
  const { pathname, search } = new URL(req.url ?? '/', 'http://localhost');
  res.setHeader('Cache-Control', 'no-store');
  if (seed && pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(
      '<title>HYTKY</title><link rel="icon" sizes="48x48" href="/instagram.png">'
    );
  } else if (pathname === '/instagram.png') {
    instagramRequested = true;
    res.writeHead(200, { 'Content-Type': 'image/png' });
    res.end(instagram);
  } else if (
    pathname === '/' ||
    pathname === '/favicon.svg' ||
    pathname.startsWith('/_next/static/') ||
    pathname === '/favicon-48x48.png' ||
    pathname === '/apple-touch-icon.png'
  ) {
    fetch(upstream + pathname + search, { redirect: 'manual' })
      .then(async (response) => {
        const location = response.headers.get('location');
        if (location) res.setHeader('Location', location);
        const body = Buffer.from(await response.arrayBuffer());
        if (pathname === '/' && response.ok) visits.push(pathname + search);
        res.writeHead(response.status, {
          'Content-Type':
            response.headers.get('content-type') ?? 'application/octet-stream',
        });
        res.end(body);
      })
      .catch((error: unknown) => {
        console.error('Unable to fetch', pathname, error);
        res.writeHead(502).end();
      });
  } else {
    res.writeHead(404).end();
  }
});

// The single tab's 16pt icon is rendered at 3x on this iPhone. Safari dims
// it in the overview. Compare the pattern of orange pixels, ignoring brightness.
const checkTab = async (path: string, seeded = false) => {
  const size = 48;
  const pixels = await sharp(path)
    .extract({ left: 496, top: 1485, width: size, height: size })
    .removeAlpha()
    .raw()
    .toBuffer();
  const h = await sharp('public/favicon-48x48.png').raw().toBuffer();
  let purple = 0;
  let intersection = 0;
  let union = 0;
  for (let i = 0; i < pixels.length; i += 3) {
    const r = pixels[i]!,
      g = pixels[i + 1]!,
      b = pixels[i + 2]!;
    if (r > 65 && b > 65 && g < r / 2) purple++;
    const orange = r > 75 && g > r * 0.25 && g < r * 0.62 && b < r * 0.23;
    const expected = h[i]! > 128;
    if (orange && expected) intersection++;
    if (orange || expected) union++;
  }
  if (seeded) {
    assert(purple > 500, `Missing Instagram precondition in ${path}`);
  } else {
    assert(
      intersection / union > 0.7,
      `Expected HYTKY's H in the Safari tab overview. Inspect ${path}`
    );
  }
  console.log(path, { purple, overlap: intersection / union });
};

const output = 'test-results/safari';
mkdirSync(output, { recursive: true });
const derived = mkdtempSync(join(tmpdir(), 'hytky-safari-'));
const device = simctl('create', 'HYTKY favicon test', 'iPhone 16', 'iOS 27.2');
try {
  console.log('Booting iPhone 16 on iOS 27.2');
  simctl('bootstatus', device, '-b');
  simctl('ui', device, 'appearance', 'dark');
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address !== 'string');
  const home = `http://127.0.0.1:${address.port}/`;

  const capture = async (
    name: string,
    method: 'testShowTabs' | 'testNewTab',
    url = home
  ) => {
    console.log('Checking Safari tab overview:', name);
    await promisify(execFile)(
      'xcodebuild',
      [
        name === 'before' ? 'test' : 'test-without-building',
        '-project',
        'tests/safari/IconQA.xcodeproj',
        '-scheme',
        'IconQA',
        '-destination',
        `platform=iOS Simulator,id=${device}`,
        '-derivedDataPath',
        derived,
        '-parallel-testing-enabled',
        'NO',
        '-only-testing:IconQA/IconQA/' + method,
        '-quiet',
      ],
      { env: { ...process.env, TEST_RUNNER_HYTKY_TEST_URL: url } }
    );
    const path = join(output, name + '.png');
    simctl('io', device, 'screenshot', path);
    await checkTab(path, name === 'before');
  };

  // On first boot Safari can still be launching after bootstatus succeeds.
  // Keep the loopback server responsive even if simctl times out on launch.
  const openHome = async (loaded: () => boolean) => {
    for (let attempt = 0; attempt < 4 && !loaded(); attempt++) {
      try {
        await promisify(execFile)('xcrun', ['simctl', 'openurl', device, home]);
      } catch (error) {
        if (attempt === 3 && !loaded()) throw error;
        console.warn('Waiting for Safari to finish launching');
      }
      for (let i = 0; i < 60 && !loaded(); i++) await sleep(250);
    }
    assert(loaded(), 'Safari did not load the expected resource');
  };
  await openHome(() => instagramRequested);
  await capture('before', 'testShowTabs');
  seed = false;
  await capture('after', 'testNewTab');
  assert(visits.length > 0, 'Safari did not load the homepage');
  simctl('terminate', device, 'com.apple.mobilesafari');
  const previousVisits = visits.length;
  await openHome(() => visits.length > previousVisits);
  await sleep(2000);
  await capture('restart', 'testShowTabs');
  assert.deepEqual([...new Set(visits)], ['/']);

  // Also exercise a direct visit without the loopback fixture on a live run.
  if (upstream === 'https://hytky.org')
    await capture('production', 'testNewTab', 'hytky.org');
} finally {
  server.close();
  server.closeAllConnections();
  rmSync(derived, { recursive: true, force: true });
  try {
    simctl('shutdown', device);
  } finally {
    simctl('delete', device);
  }
}

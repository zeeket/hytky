// Native iPhone Safari keeps URL-to-icon associations outside the WebKit page.
// Run on macOS with Xcode and an iOS 18.1 simulator runtime (see tests/README.md).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';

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
let homepageLoads = 0;
const server = createServer((req, res) => {
  const { pathname, search } = new URL(req.url ?? '/', 'http://localhost');
  res.setHeader('Cache-Control', 'no-store');
  if (seed && pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(
      '<title>HYTKY</title><link rel="icon" sizes="48x48" href="/instagram.png">'
    );
  } else if (pathname === '/instagram.png') {
    res.writeHead(200, { 'Content-Type': 'image/png' });
    res.end(instagram);
  } else if (
    pathname === '/' ||
    pathname === '/refresh-icon' ||
    pathname.startsWith('/_next/static/') ||
    pathname === '/favicon-48x48.png' ||
    pathname === '/apple-touch-icon.png'
  ) {
    fetch(upstream + pathname + search, { redirect: 'manual' })
      .then(async (response) => {
        const location = response.headers.get('location');
        if (location) res.setHeader('Location', location);
        const body = Buffer.from(await response.arrayBuffer());
        if (pathname === '/' && !search && response.ok) homepageLoads++;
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

const device = simctl('create', 'HYTKY favicon test', 'iPhone 16', 'iOS 18.1');
try {
  simctl('bootstatus', device, '-b');
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  const visit = (path: string) => simctl('openurl', device, origin + path);
  const safari = 'com.apple.mobilesafari';
  const db = join(
    simctl('get_app_container', device, safari, 'data'),
    'Library/Image Cache/Favicons/Favicons.db'
  );
  const savedIcon = (url: string) => {
    if (!existsSync(db)) return;
    const cache = new DatabaseSync(db, { readOnly: true });
    try {
      // On first launch the file can appear before Safari creates its tables.
      if (!cache.prepare('PRAGMA user_version').get()?.user_version) return;
      return cache
        .prepare(
          'SELECT i.url FROM page_url p JOIN icon_info i ON p.uuid = i.uuid WHERE p.url = ?'
        )
        .get(url)?.url;
    } catch (error) {
      // Safari can return SQLITE_BUSY during startup. Retry on the next poll
      // so the loopback server can still answer Safari's pending requests.
      if (error instanceof Error && 'errcode' in error && error.errcode === 5)
        return;
      throw error;
    } finally {
      cache.close();
    }
  };
  const waitUntil = async (ready: () => boolean) => {
    for (let i = 0; i < 100 && !ready(); i++) await sleep(250);
  };
  const expectIcon = async (url: string, icon: string) => {
    const expected = origin + icon;
    let actual: ReturnType<typeof savedIcon>;
    await waitUntil(() => {
      actual = savedIcon(url);
      return actual === expected;
    });
    assert.equal(actual, expected, `Safari icon saved for ${url}`);
    console.log(url, icon);
  };

  // Safari normalizes the bare origin without a trailing slash in its database.
  visit('/');
  await expectIcon(origin, '/instagram.png');
  seed = false;
  visit('/?icon=48');
  const hytky = '/favicon-48x48.png';
  await expectIcon(origin + '/?icon=48', hytky);
  await expectIcon(origin, '/instagram.png');
  visit('/refresh-icon');
  await expectIcon(origin + '/#refresh-icon', hytky);
  await expectIcon(origin, hytky);
  simctl('terminate', device, safari);
  const loads = homepageLoads;
  visit('/');
  await waitUntil(() => homepageLoads > loads);
  assert(homepageLoads > loads, 'Safari did not reopen the bare homepage');
  await expectIcon(origin, hytky);
} finally {
  server.close();
  server.closeAllConnections();
  try {
    simctl('shutdown', device);
  } finally {
    simctl('delete', device);
  }
}

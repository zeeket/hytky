import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSync, sign, createHash } from 'node:crypto';
import {
  mkdtemp,
  writeFile,
  readFile,
  rm,
  symlink,
  unlink,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import {
  Encrypter,
  Decrypter,
  generateHybridIdentity,
  identityToRecipient,
} from 'age-encryption';
import { processArchive } from '../dist/backup.js';

const hash = (b) => createHash('sha256').update(b).digest('hex');
const name = 'hytky-2026-12-17.dump.age';
const secret = Buffer.from('PGDMP private production sentinel');
const identity = await generateHybridIdentity();
const recipient = await identityToRecipient(identity);
const enc = new Encrypter();
enc.addRecipient(recipient);
const dec = new Decrypter();
dec.addIdentity(identity);
const valid = Buffer.from(await enc.encrypt(secret));
const { privateKey, publicKey } = generateKeyPairSync('ed25519');

async function fixture(t, bytes = valid) {
  const dir = await mkdtemp(tmpdir() + '/drive-test-');
  t.after(() => rm(dir, { recursive: true, force: true }));
  const chunks = [];
  for (let i = 0; i < bytes.length; i += 4194304)
    chunks.push(hash(bytes.subarray(i, i + 4194304)));
  const data = Buffer.from(
    JSON.stringify({ name, size: bytes.length, sha256: hash(bytes), chunks })
  );
  await writeFile(dir + '/archive', bytes);
  await writeFile(dir + '/manifest', data);
  await writeFile(dir + '/signature', sign(null, data, privateKey));
  await writeFile(
    dir + '/pub',
    publicKey.export({ type: 'spki', format: 'pem' })
  );
  const requests = [];
  const parts = [];
  let remote;
  async function send(url, opts = {}) {
    requests.push({ url, opts });
    if (opts.method === 'POST')
      return new Response(null, {
        headers: { location: 'https://www.googleapis.com/upload/test' },
      });
    if (opts.method === 'PUT') {
      parts.push(Buffer.from(opts.body));
      const body = Buffer.concat(parts);
      if (!opts.headers['Content-Range'].endsWith('/' + body.length))
        return new Response(null, {
          status: 308,
          headers: { Range: 'bytes=0-' + (body.length - 1) },
        });
      remote = {
        name,
        id: 'file',
        size: String(body.length),
        sha256Checksum: hash(body),
        parents: ['drive'],
        trashed: false,
      };
      return Response.json(remote);
    }
    return remote ? Response.json(remote) : new Response(null, { status: 404 });
  }
  const run = (request = send, key = recipient, fileId = 'file') =>
    processArchive(request, 'drive', key, fileId, dir, dir, dir + '/pub');
  return { dir, run, requests, parts, send };
}

for (const [label, bytes] of [
  ['signed plaintext', secret],
  [
    'forged magic line',
    Buffer.concat([Buffer.from('age-encryption.org/v1\n'), secret]),
  ],
  ['truncation', valid.subarray(0, 100)],
]) {
  test(
    label +
      ' is rejected before any Drive request, even with trusted signature and matching hashes',
    async (t) => {
      const f = await fixture(t, bytes);
      await assert.rejects(f.run(), /Invalid age envelope/);
      await assert.rejects(
        f.run(f.send, recipient, ''),
        /Invalid age envelope/
      );
      assert.equal(f.requests.length, 0);
    }
  );
}

test('tampering with a signed manifest, archive bytes, or path fails closed', async (t) => {
  const f = await fixture(t);
  const original = await readFile(f.dir + '/manifest');
  await writeFile(
    f.dir + '/manifest',
    Buffer.concat([original, Buffer.from(' ')])
  );
  await assert.rejects(f.run(), /signature/);
  await writeFile(f.dir + '/manifest', original);
  await writeFile(f.dir + '/archive', Buffer.alloc(valid.length));
  await assert.rejects(f.run(), /chunk/);
  await unlink(f.dir + '/archive');
  await symlink(f.dir + '/manifest', f.dir + '/archive');
  await assert.rejects(f.run(), /ELOOP/);
  assert.equal(f.requests.length, 0);
});

test('missing or malformed outer recipient prevents all network traffic', async (t) => {
  const f = await fixture(t);
  for (const key of ['', 'age1bad']) {
    await assert.rejects(f.run(f.send, key));
    await assert.rejects(f.run(f.send, key, ''));
  }
  assert.equal(f.requests.length, 0);
});

test('even a signed real header with plaintext substituted for its payload is encrypted at egress', async (t) => {
  const forged = Buffer.concat([
    valid.subarray(0, valid.length - secret.length - 16),
    secret,
  ]);
  const f = await fixture(t, forged);
  await f.run();
  const body = Buffer.concat(f.parts);
  assert.ok(!body.includes(secret));
  assert.deepEqual(Buffer.from(await dec.decrypt(body)), forged);
  assert.ok(!JSON.stringify(f.requests).includes(secret.toString()));
});

test('swap after validation cannot change bytes on the wire and retry verifies existing ID', async (t) => {
  const f = await fixture(t);
  const checksum = await f.run(async (url, opts) => {
    await writeFile(f.dir + '/archive', secret);
    return f.send(url, opts);
  });
  const body = Buffer.concat(f.parts);
  assert.equal(hash(body), checksum);
  assert.deepEqual(
    Buffer.from(await dec.decrypt(await dec.decrypt(body))),
    secret
  );
  await writeFile(f.dir + '/archive', valid);
  assert.equal(await f.run(), checksum);
  assert.equal(f.parts.length, 1);
});

test('resumable transfer checks remote SHA-256 and refuses mismatches', async (t) => {
  const e = new Encrypter();
  e.addRecipient(recipient);
  const f = await fixture(
    t,
    Buffer.from(await e.encrypt(Buffer.alloc(4194304)))
  );
  await assert.rejects(
    f.run(async (url, opts) => {
      const response = await f.send(url, opts);
      if (!opts && response.ok)
        return Response.json({
          ...(await response.json()),
          sha256Checksum: '0'.repeat(64),
        });
      return response;
    }),
    /verification failed/
  );
  assert.equal(f.parts.length, 2);
});

test('expired credentials and untrusted upload session URLs never receive a body', async (t) => {
  const f = await fixture(t);
  for (const status of [401, 403, 200]) {
    await assert.rejects(
      f.run(async (url, opts) => {
        if (opts?.method === 'POST')
          return new Response(null, {
            status,
            headers: { location: 'https://untrusted.invalid/' },
          });
        return f.send(url, opts);
      })
    );
  }
  assert.equal(f.parts.length, 0);
});

test('after a lost response the worker probes the session before retrying', async (t) => {
  const f = await fixture(t);
  let interrupted = false,
    probes = 0;
  await f.run(async (url, opts) => {
    if (opts?.method === 'PUT' && !interrupted) {
      interrupted = true;
      throw Error('interrupted');
    }
    if (opts?.method === 'PUT' && !opts.body) {
      assert.match(opts.headers['Content-Range'], /^bytes [*]\//);
      probes++;
      return new Response(null, { status: 308 });
    }
    return f.send(url, opts);
  });
  assert.equal(probes, 1);
  assert.equal(f.parts.length, 1);
});

test('a second encryptor that silently passes its input through cannot upload', async (t) => {
  const f = await fixture(t);
  t.mock.method(Encrypter.prototype, 'encrypt', async (input) => input);
  await assert.rejects(f.run(), /Incomplete second envelope/);
  assert.equal(f.requests.length, 0);
});

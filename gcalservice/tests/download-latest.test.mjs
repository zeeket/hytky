import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { Readable } from 'node:stream';
import test from 'node:test';

import { downloadLatest } from '../download-latest.mjs';

/** @param {string} date */
const file = (date) => ({
  id: date,
  name: 'hytky-' + date + '.dump.age',
  sha256Checksum: createHash('sha256').update(date).digest('hex'),
});
const old = file('2026-11-30');
const latest = file('2026-12-01');

test('choose by dump date across pages, regardless of upload order', async (t) => {
  const dir = await mkdtemp(tmpdir() + '/drive-');
  t.after(() => rm(dir, { recursive: true, force: true }));
  /** @type {import("../download-latest.mjs").BackupFiles} */
  const files = {
    list: async ({ pageToken }) => ({
      data: pageToken
        ? { files: [latest, old] }
        : { files: [{ name: 'other' }], nextPageToken: 'next' },
    }),
    get: async ({ fileId }) => ({ data: Readable.from([fileId]) }),
  };
  await downloadLatest(files, 'drive', dir + '/archive');
  assert.equal(await readFile(dir + '/archive', 'utf8'), latest.id);
  files.get = async () => ({ data: Readable.from(['corrupt']) });
  await assert.rejects(
    downloadLatest(files, 'drive', dir + '/bad'),
    /Checksum/
  );
});

test('refuse empty, ambiguous, incomplete or unverifiable inventory', async () => {
  for (const data of [
    { files: [] },
    { files: [latest, latest] },
    { files: [latest], incompleteSearch: true },
    { files: [old, { ...latest, sha256Checksum: null }] },
  ]) {
    await assert.rejects(
      downloadLatest(
        {
          list: async () => ({ data }),
          get: async () => assert.fail('Unexpected download'),
        },
        'drive',
        'unused'
      ),
      /backup|inventory/
    );
  }
});

import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';

import { google } from 'googleapis';

import { authorize } from './backup-oauth.mjs';

/**
 * @typedef {import('googleapis').drive_v3.Schema$File} DriveFile
 * @typedef {object} BackupFiles
 * @property {(params: import('googleapis').drive_v3.Params$Resource$Files$List) => Promise<{data: import('googleapis').drive_v3.Schema$FileList}>} list
 * @property {(params: import('googleapis').drive_v3.Params$Resource$Files$Get, options: {responseType: 'stream'}) => Promise<{data: import('node:stream').Readable}>} get
 */

/**
 * @param {BackupFiles} files
 * @param {string} driveId
 * @param {string} destination
 */
export const downloadLatest = async (files, driveId, destination) => {
  if (!/^[\w-]+$/.test(driveId)) throw Error('Invalid Drive ID');
  /** @type {Map<string, DriveFile>} */
  const days = new Map();
  /** @type {string | undefined} */
  let pageToken;
  do {
    const { data } = await files.list({
      driveId,
      corpora: 'drive',
      includeItemsFromAllDrives: true,
      supportsAllDrives: true,
      pageToken,
      q: "trashed=false and '" + driveId + "' in parents",
      fields: 'nextPageToken,incompleteSearch,files(id,name,sha256Checksum)',
    });
    if (data.incompleteSearch || !data.files)
      throw Error('Incomplete Drive inventory');
    for (const file of data.files) {
      const day = /^hytky-(\d{4}-\d{2}-\d{2})\.dump\.age$/.exec(
        file.name ?? ''
      )?.[1];
      if (!day) continue;
      if (new Date(day).toISOString().slice(0, 10) !== day || days.has(day))
        throw Error('Invalid or duplicate backup date');
      days.set(day, file);
    }
    pageToken = data.nextPageToken ?? undefined;
  } while (pageToken);
  const latest = days.get([...days.keys()].sort().at(-1) ?? '');
  if (!latest?.id || !latest.sha256Checksum)
    throw Error('No usable latest backup');
  const response = await files.get(
    { fileId: latest.id, alt: 'media', supportsAllDrives: true },
    { responseType: 'stream' }
  );
  const hash = createHash('sha256');
  response.data.on('data', (chunk) => hash.update(chunk));
  await pipeline(
    response.data,
    createWriteStream(destination, { flags: 'wx', mode: 0o600 })
  );
  if (hash.digest('hex') !== latest.sha256Checksum)
    throw Error('Checksum mismatch');
  console.log('Verified latest Drive backup', latest.name);
};

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const dir = homedir() + '/.config/hytky-backup/';
  let stage = 'reading drive-id and oauth-client.json';
  try {
    const id =
      process.env.DRIVE_ID || (await readFile(dir + 'drive-id', 'utf8')).trim();
    const { installed } = JSON.parse(
      await readFile(dir + 'oauth-client.json', 'utf8')
    );
    stage = 'authorizing Drive access';
    const auth = await authorize(
      installed.client_id,
      installed.client_secret,
      false
    );
    stage = 'selecting and verifying the latest Drive archive';
    await downloadLatest(
      google.drive({ version: 'v3', auth }).files,
      id,
      process.argv[2]
    );
  } catch {
    console.error(
      'Recovery failed while ' +
        stage +
        '. Check the account, Drive ID and daily archives.'
    );
    process.exitCode = 1;
  }
}

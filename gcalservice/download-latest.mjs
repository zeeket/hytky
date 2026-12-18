import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';
import { google } from 'googleapis';
import { authorize } from './backup-oauth.mjs';

export async function downloadLatest(files, driveId, destination) {
  if (!/^[\w-]+$/.test(driveId)) throw Error('Invalid Drive ID');
  const days = new Map();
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
    if (data.incompleteSearch) throw Error('Incomplete Drive inventory');
    for (const file of data.files) {
      const day = /^hytky-(\d{4}-\d{2}-\d{2})\.dump\.age$/.exec(file.name)?.[1];
      if (!day) continue;
      if (new Date(day).toISOString().slice(0, 10) !== day || days.has(day))
        throw Error('Invalid or duplicate backup date');
      days.set(day, file);
    }
    pageToken = data.nextPageToken;
  } while (pageToken);
  const latest = days.get([...days.keys()].sort().at(-1));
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
}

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

import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';

import { authorize } from './backup-oauth.mjs';

const repo = 'zeeket/hytky';
const path = homedir() + '/.config/hytky-backup/oauth-client.json';

let stage = 'reading the Desktop OAuth client at ' + path;
try {
  const { installed } = JSON.parse(await readFile(path, 'utf8'));
  const { client_id, client_secret } = installed;
  if (!client_id || !client_secret) throw Error();
  stage = 'checking GitHub Production access';
  execFileSync('gh', ['secret', 'list', '--repo', repo, '--env', 'Production']);
  stage = 'authorizing offline access with only the drive.file scope';
  const refresh_token = (await authorize(client_id, client_secret)).credentials
    .refresh_token;
  const credentials = {
    type: 'authorized_user',
    client_id,
    client_secret,
    refresh_token,
  };
  stage = 'saving BACKUP_DRIVE_CREDENTIALS in GitHub Production';
  execFileSync(
    'gh',
    [
      'secret',
      'set',
      'BACKUP_DRIVE_CREDENTIALS',
      '--repo',
      repo,
      '--env',
      'Production',
    ],
    { input: Buffer.from(JSON.stringify(credentials)).toString('base64') }
  );
  console.log('Saved BACKUP_DRIVE_CREDENTIALS in zeeket/hytky Production.');
} catch {
  // OAuth errors can contain the authorization code or tokens.
  console.error('Backup setup failed while ' + stage + '.');
  process.exitCode = 1;
}

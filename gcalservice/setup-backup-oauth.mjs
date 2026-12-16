import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { OAuth2Client } from 'google-auth-library';

const scope = 'https://www.googleapis.com/auth/drive.file';
const repo = 'zeeket/hytky';
const path = homedir() + '/.config/hytky-backup/oauth-client.json';

async function authorize(client_id, client_secret) {
  const state = randomBytes(32).toString('hex');
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const redirect = 'http://127.0.0.1:' + server.address().port;
    const auth = new OAuth2Client(client_id, client_secret, redirect);
    const { codeVerifier, codeChallenge } =
      await auth.generateCodeVerifierAsync();
    const url = auth.generateAuthUrl({
      scope,
      state,
      access_type: 'offline',
      prompt: 'consent',
      code_challenge_method: 'S256',
      code_challenge: codeChallenge,
    });
    server.on('request', (req, res) => {
      const callback = new URL(req.url, redirect);
      const params = callback.searchParams;
      if (callback.pathname !== '/' || params.get('state') !== state) {
        res.writeHead(400).end('Invalid callback');
        return;
      }
      res
        .writeHead(200, {
          'Content-Type': 'text/plain',
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
        })
        .end('Return to the Hytky setup terminal. You can close this tab.');
      server.emit('callback', params.get('code'));
    });
    console.log(
      'Authorize Hytky Backups in your browser using your Workspace account.'
    );
    if (process.platform === 'darwin') execFileSync('open', [url]);
    else console.log(url);
    const [code] = await once(server, 'callback', {
      signal: AbortSignal.timeout(300000),
    });
    if (!code) throw Error();
    const { tokens } = await auth.getToken({ code, codeVerifier });
    if (!tokens.refresh_token || tokens.scope?.trim() !== scope) throw Error();
    return tokens.refresh_token;
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

let stage = 'reading the Desktop OAuth client at ' + path;
try {
  const { installed } = JSON.parse(await readFile(path, 'utf8'));
  const { client_id, client_secret } = installed;
  if (!client_id || !client_secret) throw Error();
  stage = 'checking GitHub Production access';
  execFileSync('gh', ['secret', 'list', '--repo', repo, '--env', 'Production']);
  stage = 'authorizing offline access with only the drive.file scope';
  const refresh_token = await authorize(client_id, client_secret);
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

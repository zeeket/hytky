import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';

import { CodeChallengeMethod, OAuth2Client } from 'google-auth-library';

const scope = 'https://www.googleapis.com/auth/drive.file';

/**
 * @param {string} client_id
 * @param {string} client_secret
 */
export const authorize = async (client_id, client_secret, offline = true) => {
  const state = randomBytes(32).toString('hex');
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    if (!address || typeof address === 'string')
      throw Error('Missing callback port');
    const redirect = 'http://127.0.0.1:' + address.port;
    const auth = new OAuth2Client(client_id, client_secret, redirect);
    const { codeVerifier, codeChallenge } =
      await auth.generateCodeVerifierAsync();
    const url = auth.generateAuthUrl({
      scope,
      state,
      ...(offline
        ? { access_type: 'offline', prompt: 'consent' }
        : { access_type: 'online' }),
      code_challenge_method: CodeChallengeMethod.S256,
      code_challenge: codeChallenge,
    });
    server.on('request', (req, res) => {
      const callback = new URL(req.url ?? '/', redirect);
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
    if (
      tokens.scope?.trim() !== scope ||
      !tokens.access_token ||
      (offline && !tokens.refresh_token)
    )
      throw Error();
    auth.setCredentials(tokens);
    return auth;
  } finally {
    server.close();
    server.closeAllConnections();
  }
};

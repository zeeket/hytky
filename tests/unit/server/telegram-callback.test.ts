/** @jest-environment node */
import { generateKeyPairSync, sign } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  brotliCompressSync,
  deflateSync,
  gzipSync,
  zstdCompressSync,
} from 'node:zlib';

import type { NextApiRequest, NextApiResponse } from 'next';
import type { NextAuthOptions } from 'next-auth';
import NextAuth from 'next-auth/next';

import { authOptions } from '~/server/auth';
import { checkUserRole } from '~/utils/checkUserRole';

jest.mock('~/utils/checkUserRole', () => ({ checkUserRole: jest.fn() }));
jest.mock('~/utils/logger', () => ({ logger: { info: jest.fn() } }));
jest.mock('~/server/db', () => ({
  prisma: { user: { upsert: jest.fn().mockResolvedValue({ id: '12345' }) } },
}));

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
});
const jwks = JSON.stringify({
  keys: [{ ...publicKey.export({ format: 'jwk' }), alg: 'RS256', kid: 'test' }],
});

const encode = (data: object) =>
  Buffer.from(JSON.stringify(data)).toString('base64url');
const idToken = (issuer: string) => {
  const now = Math.floor(Date.now() / 1000);
  const header = encode({ alg: 'RS256', kid: 'test' });
  const claims = encode({
    iss: issuer,
    aud: 'test-client',
    sub: 'pairwise-subject',
    id: '12345',
    iat: now,
    exp: now + 60,
  });
  const payload = `${header}.${claims}`;
  return `${payload}.${sign('sha256', Buffer.from(payload), privateKey).toString('base64url')}`;
};

// Exercise NextAuth's real state and PKCE cookies, token exchange and ID token
// verification. Only Telegram's HTTP endpoints, HYTKYbot and Prisma are local doubles.
const login = async (options: NextAuthOptions) => {
  const cookies: Record<string, string> = {};
  let csrfToken = '';
  const request = async (action: string, query = {}) => {
    const req: Partial<NextApiRequest> = {
      method: action === 'signin' ? 'POST' : 'GET',
      query: { nextauth: [action, 'telegram'], ...query },
      body:
        action === 'signin' ? { csrfToken, callbackUrl: '/forum' } : undefined,
      headers: {},
      cookies,
    };
    const headers = new Map<string, string | string[]>();
    const res = {
      status: () => res,
      getHeader: (name: string) => headers.get(name),
      setHeader: (name: string, value: string | string[]) =>
        headers.set(name, value),
      send: (body: { csrfToken: string }) => {
        csrfToken = body.csrfToken;
      },
      end: jest.fn(),
    } as unknown as NextApiResponse;
    await NextAuth(req as NextApiRequest, res, options);
    for (const cookie of headers.get('Set-Cookie') ?? []) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(cookie) ?? [];
      if (name && value) cookies[name] = decodeURIComponent(value);
    }
    return new URL(
      String(headers.get('Location') ?? '/'),
      'https://hytky.test'
    );
  };
  await request('csrf');
  const authorization = await request('signin');
  expect(authorization.searchParams.get('code_challenge_method')).toBe('S256');
  const state = authorization.searchParams.get('state');
  expect(state).toBeTruthy();
  const redirect = await request('callback', { code: 'test-code', state });
  return { redirect, session: cookies['__Secure-next-auth.session-token'] };
};

const compress = {
  identity: (text: string) => Buffer.from(text),
  gzip: gzipSync,
  br: brotliCompressSync,
  deflate: deflateSync,
  zstd: zstdCompressSync,
};
type Encoding = keyof typeof compress;

const attempt = async (
  tokenEncoding: Encoding,
  keyEncoding: Encoding,
  keys = jwks
) => {
  const provider = authOptions.providers[0];
  if (provider?.type !== 'oauth')
    throw new Error('Expected Telegram OAuth provider');
  const server = createServer((req, res) => {
    const token = req.url === '/token';
    const encoding = token ? tokenEncoding : keyEncoding;
    const body = token
      ? JSON.stringify({
          token_type: 'Bearer',
          access_token: 'test',
          id_token: idToken(issuer),
        })
      : keys;
    // Telegram can send compressed JSON despite Accept-Encoding: identity.
    res.setHeader('Content-Type', 'application/json');
    if (encoding !== 'identity') res.setHeader('Content-Encoding', encoding);
    res.end(compress[encoding](body));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    return await login({
      ...authOptions,
      useSecureCookies: true,
      secret: 'test-session-secret',
      logger: { error: jest.fn() },
      providers: [
        {
          ...provider,
          issuer,
          clientId: 'test-client',
          clientSecret: 'test-client-secret',
          token: `${issuer}/token`,
          jwks_endpoint: `${issuer}/.well-known/jwks.json`,
        },
      ],
    });
  } finally {
    server.close();
  }
};

describe('Telegram OAuth callback', () => {
  beforeEach(() => {
    jest.mocked(checkUserRole).mockReset().mockResolvedValue('active');
  });

  it.each<[Encoding, Encoding]>([
    ['identity', 'identity'],
    ['identity', 'gzip'],
    ['gzip', 'gzip'],
    ['br', 'deflate'],
    ['identity', 'zstd'],
  ])('creates a session with %s tokens and %s keys', async (token, keys) => {
    const { redirect, session } = await attempt(token, keys);
    expect(redirect.pathname).toBe('/forum');
    expect(session).toBeTruthy();
    expect(checkUserRole).toHaveBeenCalledWith('12345');
  });

  it('rejects a signature from a different key before checking membership', async () => {
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey;
    const keys = JSON.stringify({
      keys: [{ ...other.export({ format: 'jwk' }), kid: 'test' }],
    });
    const { redirect, session } = await attempt('gzip', 'gzip', keys);
    expect(redirect.searchParams.get('error')).toBe('OAuthCallback');
    expect(session).toBeUndefined();
    expect(checkUserRole).not.toHaveBeenCalled();
  });

  it.each<Encoding>(['identity', 'gzip'])(
    'rejects oversized %s key sets before checking membership',
    async (encoding) => {
      // Whitespace keeps the JSON and signing key valid if the bound is lost.
      const oversized = jwks + ' '.repeat(1024 * 1024);
      const { redirect, session } = await attempt(
        'identity',
        encoding,
        oversized
      );
      expect(redirect.searchParams.get('error')).toBe('OAuthCallback');
      expect(session).toBeUndefined();
      expect(checkUserRole).not.toHaveBeenCalled();
    }
  );

  it('enforces membership after verifying a compressed response', async () => {
    jest.mocked(checkUserRole).mockResolvedValue('nakki');
    const { redirect, session } = await attempt('identity', 'gzip');
    expect(redirect.searchParams.get('error')).toBe('AccessDenied');
    expect(session).toBeUndefined();
  });
});

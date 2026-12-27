import type { GetServerSidePropsContext } from 'next';
import {
  type DefaultSession,
  getServerSession,
  type NextAuthOptions,
} from 'next-auth';
import type { JWT } from 'next-auth/jwt';
import type { OAuthConfig } from 'next-auth/providers/oauth';

import { env } from '~/env.mjs';
import { prisma } from '~/server/db';

import { checkUserRole } from '../utils/checkUserRole';
import { logger } from '../utils/logger';
import type { UserRole } from './api/types';

/**
 * Module augmentation for `next-auth` types. Allows us to add custom properties to the `session`
 * object and keep type safety.
 *
 * @see https://next-auth.js.org/getting-started/typescript#module-augmentation
 */
declare module 'next-auth/jwt' {
  interface JWT {
    userId: string;
    role: UserRole;
  }
}

declare module 'next-auth' {
  interface User {
    id: string;
    name: string;
    image: string;
    role: UserRole;
  }
  interface Session extends DefaultSession {
    user: User;
  }
  interface NextAuthOptions {
    /** Allow auth callbacks to trust reverse proxies inside Docker */
    trustHost?: boolean;
  }
}

/** Telegram's OpenID Connect issuer. */
const TELEGRAM_ISSUER = 'https://oauth.telegram.org';

/**
 * The claims Telegram puts in the ID token for our `openid profile
 * telegram:bot_access` scope. Telegram has no userinfo endpoint — the ID
 * token is the whole profile.
 *
 * @see https://core.telegram.org/bots/telegram-login
 */
type TelegramIdTokenClaims = {
  /** The pairwise OIDC subject is unique to this OAuth client. */
  sub: string;
  /** Telegram user ID for HYTKYbot and the forum. */
  id?: string | number;
  name?: string;
  given_name?: string;
  family_name?: string;
  preferred_username?: string;
  picture?: string;
};

/**
 * The Telegram user ID, which HYTKYbot needs to check group membership and
 * which is the forum's `User.id` primary key.
 *
 * The pairwise OIDC subject is scoped to this OAuth client. Never use it as
 * a fallback if the Telegram ID is missing or has lost numeric precision.
 */
const telegramUserId = ({ id }: TelegramIdTokenClaims): string => {
  if (typeof id === 'string' && /^[1-9]\d*$/.test(id)) return id;
  if (typeof id === 'number' && Number.isSafeInteger(id) && id > 0)
    return String(id);
  throw new Error('Telegram ID token has no valid `id` claim');
};

/** Build a display name out of the OIDC name claims. */
const displayName = (claims: TelegramIdTokenClaims): string =>
  [claims.given_name, claims.family_name].filter(Boolean).join(' ') ||
  claims.name ||
  claims.preferred_username ||
  '';

/**
 * Telegram login via Telegram's OpenID Connect provider.
 *
 * The Client ID (the bot's ID) and Client Secret come from @BotFather under
 * Bot Settings > Web Login, where the callback URL below must also be
 * registered: `<NEXTAUTH_URL>/api/auth/callback/telegram`.
 *
 * NextAuth (through `openid-client`) runs the Authorization Code Flow with
 * PKCE and `state`, then verifies the ID token's signature against Telegram's
 * JWKS along with its `iss`, `aud` and `exp` claims — this replaces the
 * bot-token-keyed HMAC validation the old login widget needed.
 *
 * Explicit endpoints avoid an extra discovery request. Telegram can also
 * gzip its JWKS despite `Accept-Encoding: identity`. Our pnpm patch for
 * openid-client v5 decodes compressed JSON before the usual OIDC checks.
 */
const telegramProvider: OAuthConfig<TelegramIdTokenClaims> = {
  id: 'telegram',
  name: 'Telegram',
  type: 'oauth',
  issuer: TELEGRAM_ISSUER,
  jwks_endpoint: `${TELEGRAM_ISSUER}/.well-known/jwks.json`,
  token: `${TELEGRAM_ISSUER}/token`,
  // Allow slow token and key responses without retrying a one-time code.
  httpOptions: { timeout: 10_000 },
  clientId: env.TG_OAUTH_CLIENT_ID,
  clientSecret: env.TG_OAUTH_CLIENT_SECRET,
  authorization: {
    url: `${TELEGRAM_ISSUER}/auth`,
    // Request the Telegram profile and access for HYTKYbot.
    params: { scope: 'openid profile telegram:bot_access' },
  },
  checks: ['pkce', 'state'],
  // Read the profile from the ID token; Telegram has no userinfo endpoint.
  idToken: true,
  client: {
    // Telegram authenticates the token request with HTTP Basic.
    token_endpoint_auth_method: 'client_secret_basic',
    // RS256 is Telegram's default. Change this if the bot is configured for
    // another algorithm under Login Widget > Advanced in @BotFather.
    id_token_signed_response_alg: 'RS256',
  },
  /**
   * Runs after the ID token has been verified. Mirrors the old provider's
   * `authorize`: ask HYTKYbot for the user's group membership role, then keep
   * the user row in sync. `nakki` users are turned away by the `signIn`
   * callback below, so no row is created for them.
   */
  async profile(claims) {
    const telegramId = telegramUserId(claims);
    const name = displayName(claims);
    const image = claims.picture ?? '';

    const role: UserRole = await checkUserRole(telegramId);
    logger.info(`role: ${role}`);
    logger.info(`userId: ${telegramId}`);

    if (role === 'nakki') {
      logger.info('user is nakki, not allowed to login');
      return { id: telegramId, name, image, role };
    }

    const dbUser = await prisma.user.upsert({
      where: { id: telegramId },
      update: { name },
      create: { id: telegramId, name },
    });

    return {
      // The database user's ID — the Telegram ID stored as a string.
      id: dbUser.id,
      name,
      image,
      role,
    };
  },
};

/**
 * Options for NextAuth.js used to configure adapters, providers, callbacks, etc.
 *
 * @see https://next-auth.js.org/configuration/options
 */
export const authOptions: NextAuthOptions = {
  // Trust the proxy in Docker/reverse proxy environments
  trustHost: true,
  callbacks: {
    // Members of the `nakki` group are not allowed into the forum. Returning
    // false sends them to the sign-in page with `?error=AccessDenied`.
    signIn: ({ user }) => user.role !== 'nakki',
    redirect: async ({ url, baseUrl }) => {
      // Handle relative URLs
      if (url.startsWith('/')) return `${baseUrl}${url}`;
      // Handle same origin URLs
      // Compare origins, not full URLs, since baseUrl may include a path
      else if (new URL(url).origin === new URL(baseUrl).origin) return url;
      // Default to base URL
      return baseUrl;
    },
    // NextAuth only supplies user on sign-in, not on subsequent token reads.
    jwt: ({
      token,
      user,
    }: {
      token: JWT;
      user?: { id: string; role: UserRole };
    }) => {
      if (user) {
        token.userId = user.id;
        token.role = user.role;
      }
      return token;
    },
    session: ({ session, token }) => {
      session.user.id = token.userId;
      session.user.role = token.role;
      return session;
    },
  },
  pages: {
    signIn: '/auth/signin',
    // Show login failures (e.g. `AccessDenied`) on our own sign-in page
    // instead of NextAuth's default error page.
    error: '/auth/signin',
  },
  session: {
    strategy: 'jwt',
  },
  jwt: {
    maxAge: 30 * 24 * 60 * 60, // 30 days
  },
  // No adapter on purpose: `User.id` is the Telegram user ID, which the forum
  // rows reference, so the provider's `profile()` upserts the user itself
  // rather than letting an adapter mint its own IDs.
  providers: [telegramProvider],
};

/**
 * Wrapper for `getServerSession` so that you don't need to import the `authOptions` in every file.
 *
 * @see https://next-auth.js.org/configuration/nextjs
 */
export const getServerAuthSession = (ctx: {
  req: GetServerSidePropsContext['req'];
  res: GetServerSidePropsContext['res'];
}) => {
  return getServerSession(ctx.req, ctx.res, authOptions);
};

/**
 * Jest setup file for unit tests.
 *
 * Note: Environment variables are loaded and configured by tests/run-unit-tests.js
 * wrapper script before Jest starts, so DATABASE_URL is already set correctly.
 */

import '@testing-library/jest-dom';

import type * as Util from 'node:util';

import type * as Postgres from '@prisma/adapter-pg';
import type * as Prisma from '@prisma/client';

// jsdom (the test environment jest-prisma runs on) doesn't implement
// `setImmediate`, which winston's console transport relies on when tests
// exercise code paths that log (e.g. the telegram provider's `profile()`).
if (typeof global.setImmediate === 'undefined') {
  global.setImmediate = ((
    fn: (...args: unknown[]) => void,
    ...args: unknown[]
  ) => global.setTimeout(fn, 0, ...args)) as unknown as typeof setImmediate;
}

if (typeof jestPrisma !== 'undefined') {
  const { TextEncoder, TextDecoder } =
    jest.requireActual<typeof Util>('node:util');
  Object.assign(globalThis, { TextEncoder, TextDecoder });
  const { PrismaClient } = jest.requireActual<typeof Prisma>('@prisma/client');
  const { PrismaPg } =
    jest.requireActual<typeof Postgres>('@prisma/adapter-pg');
  // Serialize transactions so each rollback completes before the next test.
  const adapter = new PrismaPg({
    connectionString: process.env.DATABASE_URL,
    max: 1,
  });
  jestPrisma.initializeClient(new PrismaClient({ adapter }));
}

# Contributing to HYTKY

## First checkout

Use Node.js LTS, pnpm 11, npm and Make. Install both dependency trees from the repository root.

```sh
pnpm install --frozen-lockfile
npm ci --prefix gcalservice
make check
```

The root install generates the Prisma client. Repeat it after changing the schema or run `pnpm exec prisma generate`. Static checks work without a running database. For local services and test configuration, follow the [README](README.md#running).

## Everyday workflow

| Command            | What it does                                                                                                     |
| ------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `make fix`         | Apply ESLint fixes, including import sorting, then format with Prettier. Review the diff before committing.      |
| `make check`       | Run ESLint with zero warnings allowed, check formatting and type-check both projects.                            |
| `make test`        | Run Jest and Chromium tests against the local development setup.                                                 |
| `make test-backup` | Exercise backup, calendar service and isolated restore tests when changing those paths. Requires Docker and age. |

Run `make fix` first, resolve any remaining diagnostics, then run `make check` and the relevant tests. For a faster feedback loop, use `make lint`, `make prettier`, `make typecheck`, `make test-unit` or `make test-e2e` individually.

CI splits the static checks between the ESLint job (`make typecheck lint`) and the Prettier job (`make prettier`). Neither job rewrites source files.

## Updating Telegram login dependencies

Telegram sometimes returns compressed signing keys even when the client requests plain JSON. pnpm applies [a version-specific patch](patches/openid-client@5.7.1.patch) to the OpenID client used by NextAuth. When upgrading either dependency, check whether the new client handles compression itself. Run `make test-unit` to exercise the [callback tests](tests/unit/server/telegram-callback.test.ts) against the installed client. They use a local server and temporary signing keys.

## Writing JavaScript and TypeScript

Start with a named arrow function and a type for the data it accepts.

```ts
import type { Category } from '@prisma/client';

type CategoryLabel = Pick<Category, 'name'>;

export const categoryName = (category?: CategoryLabel) =>
  category?.name ?? 'Forum';
```

- Write new application code and tests in TypeScript. Use `.tsx` for JSX. Keep JavaScript when a runtime or tool needs it and provide JSDoc types where inference falls short.
- Use `const` by default and `let` for reassignment. Use arrows for functions and callbacks. Generators, object and class methods, and accessors keep their native syntax.
- Use named exports. Keep default exports where a consumer requires them, including Next.js pages, API routes, middleware, tool configuration and mocks matching a default export.
- Use `type` for data shapes. Use interfaces when augmenting a module, as in [NextAuth](src/server/auth.ts). Use `import type` for type-only imports. A mixed import can use inline `type` specifiers.
- Prefer `async`/`await`. Await or return promises. Handle rejected background work explicitly. Use `void` only when intentionally discarding a result and errors are already handled.
- Use `?.` for optional access and `??` for missing values. Use `||` when a falsy value such as an empty string should also trigger the fallback.
- Validate external data before using it. Narrow `unknown` with a guard or a schema. Keep switch statements exhaustive for unions.
- Let ESLint sort imports and Prettier handle formatting and Tailwind class order. Check side-effect imports when moving initialization code.

[ESLint](eslint.config.ts) enforces syntax and import rules across JS and TS, plus type-aware checks in TypeScript. [Prettier](prettier.config.cjs) owns formatting. The [root compiler](tsconfig.json) and [calendar service compiler](gcalservice/tsconfig.check.json) check source, tests and scripts with `tsc`. The service uses `tsx` to run development code and a [separate build config](gcalservice/tsconfig.json) to emit production files.

When a rule flags a valid exception, prefer a more accurate type or a narrow, explained exception. Keep generated output out of source checks.

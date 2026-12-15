import assert from 'node:assert/strict';
import test from 'node:test';
import { format } from 'node:util';
import { google } from 'googleapis';

test('calendar sync keeps private data out of logs on success and failure', async (t) => {
  Object.assign(process.env, {
    NODE_ENV: 'development',
    GOOGLE_CLIENT_ID: 'private-client',
    GOOGLE_CLIENT_SECRET: 'private-secret',
    GOOGLE_REFRESH_TOKEN: 'private-refresh',
    GOOGLE_CALENDAR_ID: 'private-calendar',
    MAIN_APP_URL: 'https://private-app.invalid',
    INTERNAL_API_SECRET: 'private-auth',
  });
  const { performSync } = await import('../src/sync.ts');
  const logs = [];
  for (const method of ['log', 'error', 'warn']) {
    t.mock.method(console, method, (...args) => logs.push(format(...args)));
  }

  let fail = false;
  const requests = [];
  t.mock.method(google, 'calendar', () => ({
    events: {
      async list(params) {
        requests.push(params);
        if (fail) throw new Error('private-error');
        if (!params.pageToken)
          return { data: { nextPageToken: 'private-page' } };
        return {
          data: {
            items: [
              {
                id: '1',
                summary: 'private-title',
                start: { date: '2026-01-01' },
                end: { date: '2026-01-02' },
              },
            ],
            nextSyncToken: 'private-next',
          },
        };
      },
    },
  }));
  const posts = [];
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    if (!options.body) {
      return Response.json({
        result: { data: { syncToken: 'private-current' } },
      });
    }
    posts.push(JSON.parse(options.body)[0].json);
    return Response.json(
      { detail: 'private-response' },
      { status: fail ? 500 : 200 }
    );
  });

  await performSync();
  assert.equal(requests[0].syncToken, 'private-current');
  assert.equal(requests[1].pageToken, 'private-page');
  assert.equal(posts[0].syncToken, 'private-next');
  assert.equal(posts[0].events[0].title, 'private-title');
  fail = true;
  await performSync();
  assert.equal(posts.length, 2);
  assert.match(logs.join('\n'), /Error recording status: 500/);
  assert.doesNotMatch(logs.join('\n'), /private-/);
});

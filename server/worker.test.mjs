import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import worker from './worker.mjs';

const example = JSON.parse(readFileSync(new URL('./trail.example.json', import.meta.url), 'utf8'));
const migration = readFileSync(new URL('./migrations/0001_trail_state.sql', import.meta.url), 'utf8');
const guest = 'TEST-GUEST-ONLY-12345678';
const guide = 'TEST-GUIDE-ONLY-87654321';

function fixture(trail = example) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(migration);
  const DB = {
    prepare(sql) {
      return {
        bind(...values) {
          const stmt = sqlite.prepare(sql);
          return {
            run: () => stmt.run(...values),
            first: () => stmt.get(...values),
          };
        },
      };
    },
    batch(statements) {
      sqlite.exec('BEGIN');
      try {
        const results = statements.map(stmt => stmt.run());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
  const env = {
    DB, GUEST_CODE: guest, GUIDE_CODE: guide,
    ALLOWED_ORIGINS: 'https://hiddentrails.be',
    TRAIL_CONFIG: JSON.stringify(trail),
  };
  const request = (path, code, payload, origin = 'https://hiddentrails.be') => worker.fetch(
    new Request('https://api.example.test/trail/' + path, {
      method: payload === undefined ? 'GET' : 'POST',
      headers: { Origin: origin, Authorization: 'Bearer ' + code, 'Content-Type': 'application/json' },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    }), env
  );
  return { request, close: () => sqlite.close() };
}

test('juiste antwoorden openen de route en alleen de beheercode kan de finale vrijgeven', async (t) => {
  const { request, close } = fixture();
  t.after(close);
  assert.equal((await request('state', 'TEST-INVALID-000000')).status, 401);
  const start = await request('state', guest);
  assert.equal(start.headers.get('cache-control'), 'no-store');
  assert.equal(start.headers.get('access-control-allow-origin'), 'https://hiddentrails.be');
  const first = await start.json();
  assert.equal(first.phase, 'question');
  assert.deepEqual(first.card, { title: example.steps[0].title, text: example.steps[0].text });
  assert.equal((await request('release', guide, {})).status, 409);
  assert.equal((await request('answer', guide, { step: 0, answer: 'bank' })).status, 403);
  assert.equal((await request('answer', guest, { step: 0, answer: 'tafel' })).status, 422);
  assert.equal((await request('answer', guest, { step: 1, answer: 'stil' }).then(r => r.json())).solved, 0);

  const duplicates = await Promise.all(['  BÁNK!! ', 'zitbank'].map(answer =>
    request('answer', guest, { step: 0, answer }).then(r => r.json())
  ));
  for (const result of duplicates) {
    assert.equal(result.solved, 1);
    assert.equal(result.card.title, example.steps[1].title);
    assert.equal(result.card.answers, undefined);
  }
  const waiting = await request('answer', guest, { step: 1, answer: 'stil' }).then(r => r.json());
  assert.equal(waiting.phase, 'waiting');
  assert.equal(waiting.card.title, example.waiting.title);
  assert.equal((await request('release', guest, {})).status, 403);
  assert.equal((await request('state', guide).then(r => r.json())).canRelease, true);

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const release = await request('release', guide, {}).then(r => r.json());
    assert.equal(release.released, true);
    assert.equal(release.card, undefined);
  }
  const final = await request('state', guest).then(r => r.json());
  assert.equal(final.phase, 'final');
  assert.equal(final.card.title, example.final.title);
});

test('toegang vóór het onthullingsuur geeft geen aanwijzing en aanvaardt geen antwoord', async (t) => {
  const { request, close } = fixture({ ...example, revealAt: '2100-01-01T18:00:00+01:00' });
  t.after(close);
  const state = await request('state', guest).then(r => r.json());
  assert.equal(state.phase, 'upcoming');
  assert.equal(state.card, undefined);
  assert.equal((await request('answer', guest, { step: 0, answer: 'bank' })).status, 409);
  assert.equal((await request('state', guest, undefined, 'https://other.example')).status, 403);
});

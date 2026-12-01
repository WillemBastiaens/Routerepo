import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import worker from './worker.mjs';

const example = JSON.parse(readFileSync(new URL('./trail.example.json', import.meta.url), 'utf8'));
const migration = readFileSync(new URL('./migrations/0001_trail_state.sql', import.meta.url), 'utf8');
const guest = 'HT-TESTGUEST';
const guide = 'HT-TESTGUIDE';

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
    DB, GUEST_CODE: guest,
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

test('juiste antwoorden openen de route en het laatste antwoord opent de finale', async (t) => {
  const { request, close } = fixture();
  t.after(close);
  assert.equal((await request('state', 'TEST-INVALID-000000')).status, 401);
  const start = await request('state', guest);
  assert.equal(start.headers.get('cache-control'), 'no-store');
  assert.equal(start.headers.get('access-control-allow-origin'), 'https://hiddentrails.be');
  const first = await start.json();
  assert.equal(first.phase, 'question');
  assert.deepEqual(first.card, { title: example.steps[0].title, text: example.steps[0].text });
  assert.equal((await request('release', guide, {})).status, 404);
  assert.equal((await request('answer', guide, { step: 0, answer: 'bank' })).status, 401);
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
  const third = await request('answer', guest, { step: 1, answer: 'stil' }).then(r => r.json());
  assert.equal(third.phase, 'question');
  assert.equal(third.card.title, example.steps[2].title);
  assert.equal((await request('answer', guest, { step: 2, answer: 'blauw' })).status, 422);
  const final = await request('answer', guest, { step: 2, answer: 'GEEL' }).then(r => r.json());
  assert.equal(final.phase, 'final');
  assert.equal(final.card.title, example.final.title);
  assert.deepEqual(await request('state', guest).then(r => r.json()), final);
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

test('een startscherm toont parking en startuur vóór de eerste opdracht', async (t) => {
  const start = {
    title: 'Jullie vertrekpunt', text: 'Parkeer bij het aangeduide punt.',
    time: '10:00', map: 'https://maps.example.test/parking',
  };
  const { request, close } = fixture({ ...example, start });
  t.after(close);
  assert.equal((await request('state', 'TEST-INVALID-000000')).status, 401);
  const welcome = await request('state', guest).then(r => r.json());
  assert.deepEqual(welcome, {
    role: 'guest', phase: 'start', time: '10:00', canStart: true,
    card: { title: start.title, text: start.text, map: start.map },
  });
  const first = await request('state?start=1', guest).then(r => r.json());
  assert.equal(first.phase, 'question');
  assert.equal(first.card.title, example.steps[0].title);
  await request('answer', guest, { step: 0, answer: 'bank' });
  const returning = await request('state', guest).then(r => r.json());
  assert.equal(returning.solved, 1);
  assert.equal(returning.card.title, example.steps[1].title);
});

test('de parking is vooraf zichtbaar en de wandeling opent exact op het ingestelde uur', async (t) => {
  const start = {
    title: 'Jullie vertrekpunt', text: 'Parkeer bij het aangeduide punt.',
    time: '10:00', map: 'https://maps.example.test/parking',
    opensAt: '2100-01-03T09:30:00+01:00',
  };
  const { request, close } = fixture({ ...example, start });
  t.after(close);
  const opensAt = Date.parse(start.opensAt);
  let now = opensAt - 12 * 60 * 60 * 1000;
  t.mock.method(Date, 'now', () => now);
  const evening = await request('state', guest).then(r => r.json());
  assert.equal(evening.phase, 'start');
  assert.equal(evening.card.map, start.map);
  assert.equal(evening.time, '10:00');
  assert.equal(evening.opensAt, start.opensAt);
  assert.equal(evening.canStart, false);

  now = opensAt - 1;
  assert.deepEqual(await request('state?start=1', guest).then(r => r.json()), evening);
  assert.equal((await request('answer', guest, { step: 0, answer: 'bank' })).status, 409);

  now = opensAt;
  assert.equal((await request('state', guest).then(r => r.json())).canStart, true);
  const first = await request('state?start=1', guest).then(r => r.json());
  assert.equal(first.phase, 'question');
  assert.equal(first.solved, 0);
  assert.equal(first.card.title, example.steps[0].title);
});

const routes = new Set(['/trail/state', '/trail/answer']);
const codePattern = /^[A-Z0-9][A-Z0-9-]{11,63}$/;

function answerKey(value) {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

async function matchesCode(code, guestCode) {
  if (!codePattern.test(code)) return false;
  const encoder = new TextEncoder();
  const digest = async (value) => new Uint8Array(
    await crypto.subtle.digest('SHA-256', encoder.encode(value))
  );
  const [submitted, guest] = await Promise.all(
    [code, guestCode].map(digest)
  );
  let guestDiff = 0;
  for (let index = 0; index < submitted.length; index += 1) {
    guestDiff |= submitted[index] ^ guest[index];
  }
  return guestDiff === 0;
}

function card(source) {
  const result = { title: source.title, text: source.text };
  if (source.map) {
    const url = new URL(source.map);
    if (url.protocol !== 'https:') throw new Error('Invalid map link');
    result.map = url.href;
  }
  return result;
}

function getTrail(rawConfig) {
  const trail = JSON.parse(rawConfig);
  if (!trail.id || !Array.isArray(trail.steps) || !trail.steps.length
      || (trail.start && (!trail.start.map || !/^([01]\d|2[0-3]):[0-5]\d$/.test(trail.start.time)
        || (trail.start.opensAt && !Number.isFinite(Date.parse(trail.start.opensAt)))))
      || (trail.revealAt && !Number.isFinite(Date.parse(trail.revealAt)))) {
    throw new Error('Invalid trail configuration');
  }
  return trail;
}

async function getState(db, trailId) {
  return await db.prepare(
    'SELECT solved FROM trail_state WHERE trail_id = ?'
  ).bind(trailId).first() ?? { solved: 0 };
}

function participantView(trail, { solved }, startRequested, upcoming, startLocked) {
  const total = trail.steps.length;
  if (upcoming) {
    return { phase: 'upcoming', revealAt: trail.revealAt };
  }
  if (trail.start && (startLocked || (solved === 0 && !startRequested))) {
    return {
      phase: 'start', time: trail.start.time, card: card(trail.start),
      canStart: !startLocked, ...(startLocked ? { opensAt: trail.start.opensAt } : {}),
    };
  }
  if (solved < total) {
    return { phase: 'question', solved, total, card: card(trail.steps[solved]) };
  }
  return { phase: 'final', solved, total, card: card(trail.final) };
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    const allowedOrigins = (env.ALLOWED_ORIGINS ?? '').split(',').map(value => value.trim());
    const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'Origin' };
    if (origin && allowedOrigins.includes(origin)) {
      headers['Access-Control-Allow-Origin'] = origin;
      headers['Access-Control-Allow-Headers'] = 'Authorization, Content-Type';
      headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    }
    const json = (body, status = 200) => Response.json(body, { status, headers });
    const url = new URL(request.url);
    const path = url.pathname;
    if (!routes.has(path)) return json({ error: 'not_found' }, 404);
    if (origin && !allowedOrigins.includes(origin)) return json({ error: 'forbidden' }, 403);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (request.method !== (path === '/trail/state' ? 'GET' : 'POST')) {
      return json({ error: 'method' }, 405);
    }
    try {
      if (!codePattern.test(env.GUEST_CODE ?? '')) throw new Error('Invalid code configuration');
      const code = request.headers.get('Authorization')?.match(/^Bearer (.+)$/i)?.[1] ?? '';
      if (!await matchesCode(code, env.GUEST_CODE)) return json({ error: 'code' }, 401);

      const trail = getTrail(env.TRAIL_CONFIG);
      const now = Date.now();
      const upcoming = Boolean(trail.revealAt && now < Date.parse(trail.revealAt));
      const startLocked = Boolean(trail.start?.opensAt && now < Date.parse(trail.start.opensAt));
      const total = trail.steps.length;
      const db = env.DB;
      let state = await getState(db, trail.id);
      if (path === '/trail/answer') {
        if (upcoming || startLocked) {
          return json({ error: 'locked' }, 409);
        }
        let input;
        try {
          input = await request.json();
        } catch {
          return json({ error: 'input' }, 400);
        }
        if (!input || !Number.isInteger(input.step) || typeof input.answer !== 'string'
            || input.answer.length > 120 || !answerKey(input.answer)) {
          return json({ error: 'input' }, 400);
        }
        if (input.step === state.solved && state.solved < total) {
          if (!trail.steps[state.solved].answers.some(answer => answerKey(answer) === answerKey(input.answer))) {
            return json({ error: 'incorrect' }, 422);
          }
          await db.batch([
            db.prepare('INSERT OR IGNORE INTO trail_state (trail_id) VALUES (?)').bind(trail.id),
            db.prepare('UPDATE trail_state SET solved = solved + 1 WHERE trail_id = ? AND solved = ?')
              .bind(trail.id, input.step),
          ]);
          state = await getState(db, trail.id);
        }
      }

      return json({
        role: 'guest',
        ...participantView(trail, state, url.searchParams.get('start') === '1', upcoming, startLocked),
      });
    } catch (error) {
      console.error('Trail request failed', error.name);
      return json({ error: 'unavailable' }, 503);
    }
  },
};

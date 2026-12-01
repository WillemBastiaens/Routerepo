const routes = new Set(['/trail/state', '/trail/answer', '/trail/release']);
const codePattern = /^[A-Z0-9][A-Z0-9-]{15,63}$/;

function answerKey(value) {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

async function classify(code, env) {
  if (!codePattern.test(code)) return null;
  const encoder = new TextEncoder();
  const digest = async (value) => new Uint8Array(
    await crypto.subtle.digest('SHA-256', encoder.encode(value))
  );
  const [submitted, guest, guide] = await Promise.all(
    [code, env.GUEST_CODE, env.GUIDE_CODE].map(digest)
  );
  let guestDiff = 0;
  let guideDiff = 0;
  for (let index = 0; index < submitted.length; index += 1) {
    guestDiff |= submitted[index] ^ guest[index];
    guideDiff |= submitted[index] ^ guide[index];
  }
  if (guestDiff === 0) return 'guest';
  return guideDiff === 0 ? 'guide' : null;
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
      || (trail.revealAt && !Number.isFinite(Date.parse(trail.revealAt)))) {
    throw new Error('Invalid trail configuration');
  }
  return trail;
}

async function getState(db, trailId) {
  return await db.prepare(
    'SELECT solved, released FROM trail_state WHERE trail_id = ?'
  ).bind(trailId).first() ?? { solved: 0, released: 0 };
}

function participantView(trail, { solved, released }) {
  const total = trail.steps.length;
  if (trail.revealAt && Date.now() < Date.parse(trail.revealAt)) {
    return { phase: 'upcoming', revealAt: trail.revealAt };
  }
  if (solved < total) {
    return { phase: 'question', solved, total, card: card(trail.steps[solved]) };
  }
  if (released) return { phase: 'final', solved, total, card: card(trail.final) };
  return { phase: 'waiting', solved, total, card: card(trail.waiting) };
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
    const path = new URL(request.url).pathname;
    if (!routes.has(path)) return json({ error: 'not_found' }, 404);
    if (origin && !allowedOrigins.includes(origin)) return json({ error: 'forbidden' }, 403);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (request.method !== (path === '/trail/state' ? 'GET' : 'POST')) {
      return json({ error: 'method' }, 405);
    }
    try {
      if (!codePattern.test(env.GUEST_CODE ?? '') || !codePattern.test(env.GUIDE_CODE ?? '')
          || env.GUEST_CODE === env.GUIDE_CODE) throw new Error('Invalid code configuration');
      const code = request.headers.get('Authorization')?.match(/^Bearer (.+)$/i)?.[1] ?? '';
      const role = await classify(code, env);
      if (!role) return json({ error: 'code' }, 401);
      const requiredRole = path === '/trail/release' ? 'guide' : path === '/trail/answer' ? 'guest' : null;
      if (requiredRole && role !== requiredRole) return json({ error: 'forbidden' }, 403);

      const trail = getTrail(env.TRAIL_CONFIG);
      const total = trail.steps.length;
      const db = env.DB;
      let state = await getState(db, trail.id);
      if (path === '/trail/answer') {
        if (trail.revealAt && Date.now() < Date.parse(trail.revealAt)) {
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

      if (path === '/trail/release') {
        if (state.solved !== total) return json({ error: 'too_early' }, 409);
        await db.prepare('UPDATE trail_state SET released = 1 WHERE trail_id = ? AND solved = ?')
          .bind(trail.id, total).run();
        state = await getState(db, trail.id);
      }

      return json({
        role,
        ...(role === 'guest' ? participantView(trail, state) : {
          solved: state.solved,
          total,
          released: !!state.released,
          canRelease: state.solved === total && !state.released,
        }),
      });
    } catch (error) {
      console.error('Trail request failed', error.name);
      return json({ error: 'unavailable' }, 503);
    }
  },
};

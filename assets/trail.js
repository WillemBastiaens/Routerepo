(() => {
  const storageKey = 'hidden-trails-guest';
  const endpoint = window.hiddenTrailsApi?.replace(/\/$/, '');
  const byId = (id) => document.getElementById(id);
  const login = byId('trail-login');
  const codeInput = byId('trail-code');
  const card = byId('trail-card');
  const title = byId('trail-title');
  const copy = byId('trail-copy');
  const status = byId('trail-status');
  const counter = byId('trail-counter');
  const logout = byId('trail-logout');
  const map = byId('trail-map');
  const answerForm = byId('trail-answer-form');
  const answerInput = byId('trail-answer');
  const answerButton = answerForm.querySelector('button');
  let code = '';
  let state;
  let busy = false;

  function remember(value) {
    try {
      if (value) sessionStorage.setItem(storageKey, value);
      else sessionStorage.removeItem(storageKey);
    } catch {
      // The trail also works when the browser blocks storage.
    }
  }

  function message(value) {
    status.textContent = value;
    status.hidden = !value;
  }

  function reset() {
    code = '';
    state = undefined;
    remember('');
    card.hidden = true;
    logout.hidden = true;
    login.hidden = false;
    codeInput.value = '';
  }

  function render(next) {
    const changed = !state || state.phase !== next.phase || state.solved !== next.solved;
    state = next;
    login.hidden = true;
    codeInput.value = '';
    logout.hidden = false;
    card.hidden = false;
    const upcoming = next.phase === 'upcoming';
    counter.textContent = upcoming ? '' : next.phase === 'question'
      ? 'Opdracht ' + (next.solved + 1) + ' van ' + next.total
      : 'Laatste aanwijzing';
    title.textContent = upcoming ? 'Je trail staat klaar' : next.card.title;
    copy.textContent = upcoming ? 'Je eerste aanwijzing verschijnt op ' + new Intl.DateTimeFormat(
      'nl-BE', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Europe/Brussels' }
    ).format(new Date(next.revealAt)) + '.' : next.card.text;
    map.hidden = !next.card?.map;
    if (next.card?.map) map.href = next.card.map;
    else map.removeAttribute('href');
    answerForm.hidden = next.phase !== 'question';
    if (changed) answerInput.value = '';
    if (changed) title.focus({ preventScroll: true });
  }

  async function update(path, payload) {
    if (busy) return;
    if (!endpoint) {
      message('De online trail is nog niet aangesloten. Probeer later opnieuw.');
      return;
    }
    busy = true;
    login.querySelector('button').disabled = true;
    answerButton.disabled = true;
    logout.disabled = true;
    try {
      const response = await fetch(endpoint + path, {
        method: payload === undefined ? 'GET' : 'POST',
        headers: {
          Authorization: 'Bearer ' + code,
          ...(payload === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: payload === undefined ? undefined : JSON.stringify(payload),
        cache: 'no-store',
        signal: AbortSignal.timeout(8000),
      });
      if (response.status === 401) {
        reset();
        message('Controleer je code en probeer opnieuw.');
        return;
      }
      if (response.status === 422) {
        message('Dat is nog niet het juiste antwoord. Kijk nog eens goed en probeer opnieuw.');
        answerInput.focus();
        return;
      }
      if (response.status === 409) {
        message('Deze stap is nog niet beschikbaar.');
        return;
      }
      if (!response.ok) throw new Error('Trail request failed');
      const next = await response.json();
      const stateChanged = !state || state.phase !== next.phase || state.solved !== next.solved;
      remember(code);
      if (stateChanged) render(next);
      if (stateChanged || status.dataset.connection === 'lost') {
        message(path === '/trail/answer' && next.phase === 'question'
          ? 'Juist! De volgende aanwijzing staat klaar.' : '');
      }
      delete status.dataset.connection;
    } catch {
      message('De verbinding is onderbroken. Probeer opnieuw zodra je bereik hebt.');
      status.dataset.connection = 'lost';
    } finally {
      busy = false;
      login.querySelector('button').disabled = false;
      answerButton.disabled = false;
      logout.disabled = false;
    }
  }

  login.addEventListener('submit', (event) => {
    event.preventDefault();
    code = codeInput.value.trim().toUpperCase();
    message('');
    void update('/trail/state');
  });
  answerForm.addEventListener('submit', (event) => {
    event.preventDefault();
    if (state?.phase !== 'question') return;
    message('');
    void update('/trail/answer', { step: state.solved, answer: answerInput.value });
  });
  logout.addEventListener('click', () => {
    reset();
    message('');
    codeInput.focus();
  });

  try {
    code = sessionStorage.getItem(storageKey) ?? '';
    if (code) void update('/trail/state');
  } catch {
    // Login is still available.
  }
  setInterval(() => {
    if (code && state && state.phase !== 'final' && !document.hidden) {
      void update('/trail/state');
    }
  }, 4000);
})();

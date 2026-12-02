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
  const startTime = byId('trail-start-time');
  const startTimeValue = startTime.querySelector('time');
  const startAvailability = byId('trail-start-availability');
  const startButton = byId('trail-start');
  const answerForm = byId('trail-answer-form');
  const answerInput = byId('trail-answer');
  const answerButton = answerForm.querySelector('button');
  let code = '';
  let state;
  let busy = false;

  function savedInvite() {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey));
      if (saved?.expires > Date.now()) return saved;
      localStorage.removeItem(storageKey);
    } catch {
      // Session storage is available as a fallback.
    }
  }

  function remember(value) {
    let storedLocally = false;
    try {
      if (!value) localStorage.removeItem(storageKey);
      else if (savedInvite()?.code !== value) {
        localStorage.setItem(storageKey, JSON.stringify({
          code: value, expires: Date.now() + 48 * 60 * 60 * 1000,
        }));
      }
      storedLocally = true;
    } catch {
      // Keep using this tab when persistent storage is blocked.
    }
    try {
      if (value && !storedLocally) sessionStorage.setItem(storageKey, value);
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
    const atStart = next.phase === 'start';
    const stage = upcoming || atStart ? '' : next.phase === 'question'
      ? 'Opdracht ' + (next.solved + 1) + ' van ' + next.total
      : 'Laatste aanwijzing';
    counter.textContent = next.role === 'test' ? ['Proefwandeling', stage].filter(Boolean).join(' · ') : stage;
    title.textContent = upcoming ? 'Je trail staat klaar' : next.card.title;
    copy.textContent = upcoming ? 'De startlocatie en praktische info verschijnen op ' + new Intl.DateTimeFormat(
      'nl-BE', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Europe/Brussels' }
    ).format(new Date(next.revealAt)) + '.' : next.card.text;
    startTime.hidden = !atStart;
    startButton.hidden = !atStart;
    startAvailability.hidden = !atStart || next.canStart !== false;
    if (!startAvailability.hidden) {
      const opensAt = new Intl.DateTimeFormat('nl-BE', {
        weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
        timeZone: 'Europe/Brussels',
      }).format(new Date(next.opensAt));
      startAvailability.textContent = 'De startknop werkt vanaf ' + opensAt + '.';
    }
    if (atStart) {
      startTimeValue.dateTime = next.time;
      startTimeValue.textContent = next.time.replace(':', '.') + ' uur';
    }
    map.hidden = !next.card?.map;
    map.textContent = atStart ? 'Bekijk parkeerlocatie ↗' : 'Open kaart ↗';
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
    startButton.disabled = true;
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
        message('Deze boekingscode is ongeldig. Neem de code uit je laatste bevestigingsmail over.');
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
      const stepChanged = !state || state.phase !== next.phase || state.solved !== next.solved;
      const contentChanged = stepChanged || state.canStart !== next.canStart
        || state.revealAt !== next.revealAt || state.opensAt !== next.opensAt || state.time !== next.time
        || state.card?.title !== next.card?.title || state.card?.text !== next.card?.text
        || state.card?.map !== next.card?.map || state.total !== next.total;
      if (!state) remember(code);
      if (contentChanged) render(next);
      if (stepChanged || status.dataset.connection === 'lost') {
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
      startButton.disabled = state?.canStart === false;
      logout.disabled = false;
    }
  }

  login.addEventListener('submit', (event) => {
    event.preventDefault();
    code = codeInput.value.trim().toUpperCase();
    message('');
    void update('/trail/state');
  });
  startButton.addEventListener('click', () => {
    if (state?.phase !== 'start' || state.canStart === false) return;
    message('');
    void update('/trail/state?start=1');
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
    code = savedInvite()?.code ?? sessionStorage.getItem(storageKey) ?? '';
    if (code) void update('/trail/state');
  } catch {
    // Login is still available.
  }
  setInterval(() => {
    if (code && state && !document.hidden) {
      void update(state.phase === 'question' && state.solved === 0 ? '/trail/state?start=1' : '/trail/state');
    }
  }, 4000);
})();

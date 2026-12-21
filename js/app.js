// app.js: router, toast, shared formatting. Owner: Claude.
// A view: TFU.registerView(name, { live?: bool | (route) => bool, render(root, route) => cleanup? })
// Routes: #/<name>/<args...>?<query>. "live" views re-render whenever the store changes.
window.TFU = window.TFU || {};
(function (TFU) {
  'use strict';

  const views = {};
  let current = null;
  let cleanup = null;

  TFU.registerView = (name, view) => { views[name] = view; };

  function parseHash() {
    const raw = location.hash.replace(/^#\/?/, '') || 'today';
    const [path, query = ''] = raw.split('?');
    const parts = path.split('/').filter(Boolean);
    return { name: parts[0] || 'today', args: parts.slice(1), query: new URLSearchParams(query) };
  }

  // Fields marked data-keep-draft keep unsaved typing across a live re-render (QA H1, 2026-12-13):
  // without this, a check-in saved elsewhere on Today wiped a half-typed memory.
  const typed = new WeakSet();
  document.addEventListener('input', (e) => { if (e.target.matches?.('[data-keep-draft]')) typed.add(e.target); });

  function render(keepScroll = false) {
    const route = parseHash();
    const view = views[route.name] || views.today;
    if (cleanup) { try { cleanup(); } catch (e) { console.error(e); } cleanup = null; }
    const root = document.getElementById('view');
    const y = window.scrollY;
    const active = document.activeElement;
    const focusId = keepScroll && root.contains(active) ? active.id : null;
    const checkin = keepScroll ? root.querySelector('.checkin')?.readDraft?.() : null;
    const drafts = keepScroll
      ? [...root.querySelectorAll('[data-keep-draft][id]')].filter((el) => typed.has(el)).map((el) => [el.id, el.value])
      : [];
    root.replaceChildren();
    current = { route, view };
    const r = view.render(root, route);
    if (typeof r === 'function') cleanup = r;
    if (checkin) root.querySelector('.checkin')?.restoreDraft?.(checkin);
    // Restore only text that differs from what was rendered (i.e. not yet saved), and reopen its box.
    for (const [id, value] of drafts) {
      const el = document.getElementById(id);
      if (!el || el.value === value) continue;
      el.value = value;
      typed.add(el);
      el.closest('details')?.setAttribute('open', '');
    }
    // Live re-renders keep the reader's place; a new page starts at the top.
    window.scrollTo(0, keepScroll ? y : 0);
    if (focusId && document.activeElement === document.body) {
      document.getElementById(focusId)?.focus({ preventScroll: true });
    }
    document.querySelectorAll('[data-tab]').forEach((a) => {
      if (a.dataset.tab === route.name) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
  }

  // Unsaved-changes guard: a form sets TFU.dirty = true on input and false right before it saves.
  // Leaving the route (or closing the tab) while dirty asks first. A new render always starts clean.
  TFU.dirty = false;
  let lastHash = location.hash;
  function onHashChange() {
    if (TFU.dirty && !window.confirm('Leave without saving? What you typed will be lost.')) {
      history.replaceState(null, '', lastHash || '#/today'); // does not fire hashchange
      return;
    }
    TFU.dirty = false;
    lastHash = location.hash;
    render();
  }
  window.addEventListener('beforeunload', (e) => { if (TFU.dirty) { e.preventDefault(); e.returnValue = ''; } });

  TFU.navigate = (hash) => { if (location.hash === hash) { TFU.dirty = false; render(); } else location.hash = hash; };
  TFU.refresh = () => {
    if (!current) return;
    const live = typeof current.view.live === 'function' ? current.view.live(current.route) : current.view.live !== false;
    if (live) render(true);
  };

  let toastTimer = null;
  // TFU.toast('Plan removed', { action: { label: 'Undo', onClick() {...} } }): an optional single action,
  // which keeps the toast up for 8 s (an undo window instead of a confirm dialog).
  TFU.toast = (msg, { action } = {}) => {
    const el = document.getElementById('toast');
    let actionButton;
    const lifetime = action ? 8000 : 3200;
    function hide() {
      el.classList.remove('show', 'has-action');
      actionButton?.remove();
    }
    function startTimer() {
      clearTimeout(toastTimer);
      toastTimer = setTimeout(hide, lifetime);
    }
    el.replaceChildren(TFU.h('span', null, msg));
    el.classList.toggle('has-action', !!action);
    if (action) {
      actionButton = TFU.h('button', {
        class: 'toast-action', type: 'button',
        onFocus() { clearTimeout(toastTimer); },
        onBlur() { if (el.classList.contains('show')) startTimer(); },
        onClick() { clearTimeout(toastTimer); hide(); action.onClick(); },
      }, action.label);
      el.append(actionButton);
    }
    el.classList.add('show');
    startTimer();
  };

  // ---------- formatting ----------
  const fmt = {
    time(dateObj) { return dateObj.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); },
    day(k) {
      const { dateKey, addDays, parseKey } = TFU.dates;
      const today = dateKey();
      if (k === today) return 'Today';
      if (k === addDays(today, 1)) return 'Tomorrow';
      if (k === addDays(today, -1)) return 'Yesterday';
      return parseKey(k).toLocaleDateString([], {
        weekday: 'short', day: 'numeric', month: 'short',
        year: k.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric',
      });
    },
    minutes(m) {
      // Countdowns round up: 20 seconds left reads "1 min", never "0 min" (QA hunt finding #2).
      m = Math.max(0, Math.ceil(m - 1e-9));
      if (m < 60) return `${m} min`;
      const hrs = Math.floor(m / 60), rest = m % 60;
      return rest ? `${hrs} h ${rest} min` : `${hrs} h`;
    },
    ordinal(n) {
      const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
      return n + (s[(v - 20) % 10] || s[v] || s[0]);
    },
    weekday(i) { return ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][i]; },
  };
  TFU.fmt = fmt;

  const zoneFormat = new Intl.DateTimeFormat(undefined, { timeZoneName: 'short' });
  // The zone is opt-in: the scene's two times carry it; list rows stay quiet.
  TFU.clockTime = (date, { day, zone: showZone = false } = {}) => {
    const zone = showZone && zoneFormat.formatToParts(date).find((part) => part.type === 'timeZoneName')?.value;
    return TFU.h('time', { class: 'clock-time', datetime: date.toISOString() },
      day ? [TFU.h('span', { class: 'clock-day' }, day), ' '] : null,
      TFU.h('span', { class: 'clock-value' }, fmt.time(date)),
      zone ? [' ', TFU.h('span', { class: 'clock-zone' }, zone)] : null);
  };

  // The signature: every plan reads as one sentence, its two blanks underlined in lamp amber.
  TFU.planSentence = (cue, action, { tag = 'p', id, tabindex } = {}) => {
    const blank = (text) => TFU.h('span', { class: text ? 'blank' : 'blank empty' }, text || '___');
    return TFU.h(tag, { class: 'plan-sentence', id, tabindex },
      TFU.h('span', { class: 'cue-part' }, 'When ', blank(cue), ', '),
      'I’ll ', blank(action), '.');
  };

  TFU.start = () => {
    window.addEventListener('hashchange', onHashChange);
    // Skip link: focus the content without touching the hash, since the hash is the route.
    const skip = document.querySelector('[data-skip]');
    if (skip) skip.addEventListener('click', (e) => { e.preventDefault(); document.getElementById('view').focus(); });
    TFU.store.subscribe((_, change) => {
      if (change === 'external-reset') {
        TFU.dirty = false;
        render();
        TFU.toast('Local data changed in another tab');
      } else {
        TFU.refresh();
      }
    });
    render();
    if (TFU.reminders && typeof TFU.reminders.start === 'function') TFU.reminders.start();
  };

  // Offline support + installability (X2). Service workers need http(s); on file:// the app still works, just not offline.
  // TFU.serviceWorker resolves to the registration (or null), e.g. for registration.showNotification() on Android.
  TFU.serviceWorker = ('serviceWorker' in navigator && /^https?:$/.test(location.protocol))
    ? navigator.serviceWorker.register('sw.js').catch((e) => { console.warn('[TFU] Offline support unavailable', e); return null; })
    : Promise.resolve(null);
})(window.TFU);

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

  // Where a screen reader and the Tab key carry on from when what they were on is gone.
  TFU.focusPage = (id) => {
    const heading = document.getElementById(id) || document.querySelector('#view h1');
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    // Someone using the keyboard needs to see where they are. Anyone else keeps their place.
    if (heading.matches(':focus-visible')) heading.scrollIntoView({ block: 'nearest' });
  };
  // Back to what had the focus, by its id, or the top of the page.
  function focusAgain(id) {
    document.getElementById(id)?.focus({ preventScroll: true });
    if (document.activeElement === document.body) TFU.focusPage(id);
    else if (document.activeElement.matches(':focus-visible')) document.activeElement.scrollIntoView({ block: 'nearest' });
  }
  const nameOf = (el) => el.getAttribute('aria-label') || el.textContent;
  const alike = (root, el) => [...root.querySelectorAll(el.tagName)].filter((other) => nameOf(other) === nameOf(el));

  // staying: Today switching to another plan, e.g. from a reminder. A half-typed check-in or follow-up belongs to the day, not the plan.
  function render(keepScroll = false, staying = false) {
    const route = parseHash();
    const view = views[route.name] || views.today;
    if (cleanup) { try { cleanup(); } catch (e) { console.error(e); } cleanup = null; }
    const root = document.getElementById('view');
    const y = window.scrollY;
    const active = document.activeElement;
    const held = keepScroll && active !== root && root.contains(active);
    // Never a field or a named control: typing, or a second press, would land on another plan.
    const place = held && !active.id && active.matches('button, a, summary') ? alike(root, active).indexOf(active) : -1;
    const carry = (el) => keepScroll || (staying && el.id.startsWith('fu-'));
    const near = held && active.closest('section')?.querySelector('h2[id]')?.id;
    const checkin = keepScroll || staying ? root.querySelector('.checkin')?.readDraft?.() : null;
    const drafts = [...root.querySelectorAll('[data-keep-draft][id]')].filter((el) => typed.has(el) && carry(el)).map((el) => [el.id, el.value, el.closest('details')?.open]);
    // Small forms behind a button stay open too.
    const opened = [...root.querySelectorAll('[data-keep-open][aria-expanded="true"]')].filter(carry).map((el) => el.id);
    root.replaceChildren();
    current = { route, view };
    const r = view.render(root, route);
    if (typeof r === 'function') cleanup = r;
    if (checkin) root.querySelector('.checkin')?.restoreDraft?.(checkin);
    for (const id of opened) document.getElementById(id)?.click();
    if (opened.length) { // opening one moves the focus, so put it back
      if (active.isConnected) active.focus({ preventScroll: true });
      else document.activeElement.blur();
    }
    // Restore only text that differs from what was rendered (i.e. not yet saved), and reopen its box.
    for (const [id, value, open] of drafts) {
      const el = document.getElementById(id);
      if (!el) continue;
      if (open) el.closest('details').open = true;
      typed.add(el);
      if (el.value === value) continue;
      // Already saved as it was typed, so what's stored is the newest, perhaps from another tab.
      // Writing the old text back would undo that. Only a space still being typed is put back.
      if (el.hasAttribute('data-saves-itself')) {
        if (value.trim() === el.value) el.value = value;
        continue;
      }
      el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    // Live re-renders keep the reader's place; a new page starts at the top.
    window.scrollTo(0, keepScroll ? y : 0);
    // Back to the same control, or failing that, the heading above it or the top of the page.
    if (held) {
      const same = place < 0 ? document.getElementById(active.id) : alike(root, active)[place];
      same?.focus({ preventScroll: true });
      if (document.activeElement === document.body) TFU.focusPage(near);
    }
    if (!keepScroll) {
      document.title = `${view === views.today ? 'Today' : root.querySelector('h1').textContent} - Time for Us`;
      // A new page says its name, unless it has already put the focus somewhere better.
      if (started && (document.activeElement === root || !root.contains(document.activeElement))) TFU.focusPage();
      started = true;
      toastWaits = false;
    }
    document.querySelectorAll('[data-tab]').forEach((a) => {
      if (a.dataset.tab === route.name) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
  }

  // Unsaved-changes guard: a form sets TFU.dirty = true on input and false right before it saves.
  // Leaving the route (or closing the tab) while dirty asks first. A new render always starts clean.
  TFU.dirty = false;
  // Today's small fields keep their text through a live refresh, but not through leaving.
  const unsaved = () => TFU.dirty
    || Boolean(document.querySelector('.checkin .chip[aria-pressed="true"]'))
    || [...document.querySelectorAll('#checkin-own, #checkin-note, #fu-text, #sheet-rows:not([data-saved])')].some((field) => field.value.trim() && !field.closest('[hidden]'));
  let started = false;
  let toastWaits = false;
  let lastHash = location.hash;
  function onHashChange() {
    const staying = parseHash().name === 'today' && current.route.name === 'today';
    if (!staying && unsaved() && !window.confirm('Leave without saving? What you typed will be lost.')) {
      history.replaceState(null, '', lastHash || '#/today'); // does not fire hashchange
      return;
    }
    TFU.dirty = false;
    lastHash = location.hash;
    render(false, staying);
  }
  window.addEventListener('beforeunload', (e) => { if (unsaved()) { e.preventDefault(); e.returnValue = ''; } });

  TFU.navigate = (hash) => {
    if (location.hash !== hash) { location.hash = hash; return; }
    TFU.dirty = false;
    render(false, parseHash().name === 'today');
  };
  TFU.refresh = () => {
    if (!current) return;
    const live = typeof current.view.live === 'function' ? current.view.live(current.route) : current.view.live !== false;
    if (!live) return;
    lastHash = location.hash;
    render(true);
  };

  // Working on without knowing that nothing is being saved would be the worst surprise of all.
  TFU.showSaved = (saved) => { document.getElementById('save-failed')?.toggleAttribute('hidden', saved); };

  let toastTimer = null;
  // Pressed with a key, a screen reader or by voice, an Undo waits until it's used or the page changes: 8 s is too short to get there.
  let pressed = false;
  document.addEventListener('click', (e) => { if (e.isTrusted) pressed = e.detail === 0; }, true);
  // TFU.toast('Plan removed', { action: { label: 'Undo', onClick() {...} } }): an optional single action,
  // which keeps the toast up for 8 s (an undo window instead of a confirm dialog).
  TFU.toast = (msg, { action } = {}) => {
    const el = document.getElementById('toast');
    const from = document.activeElement.id;
    let actionButton;
    const lifetime = action ? 8000 : 3200;
    toastWaits = Boolean(action) && pressed;
    function hide() {
      el.classList.remove('show', 'has-action');
      actionButton?.remove();
    }
    function startTimer() {
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => { if (toastWaits) startTimer(); else hide(); }, lifetime);
    }
    el.replaceChildren(TFU.h('span', null, msg));
    el.classList.toggle('has-action', !!action);
    if (action) {
      actionButton = TFU.h('button', {
        class: 'toast-action', type: 'button',
        onFocus() { clearTimeout(toastTimer); },
        onBlur() { if (el.classList.contains('show')) startTimer(); },
        onClick() {
          clearTimeout(toastTimer);
          hide();
          action.onClick();
          if (document.activeElement === document.body) focusAgain(from);
        },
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
        // A January date seen in December is clear without its year.
        year: Math.abs(parseKey(k) - parseKey(today)) < 180 * 864e5 ? undefined : 'numeric',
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

  // The zone is opt-in: the scene's two times carry it; list rows stay quiet.
  TFU.clockTime = (date, { day, zone: showZone = false } = {}) => {
    const zone = showZone && new Intl.DateTimeFormat(undefined, { timeZoneName: 'short' }).formatToParts(date).find((part) => part.type === 'timeZoneName')?.value;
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

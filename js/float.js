// float.js: a small countdown window that stays above other apps on a PC. Owner: Claude.
// Uses Document Picture-in-Picture (desktop Chrome and Edge). Elsewhere the button isn't shown.
// The window can sit over shared screens, so it never shows plan, cue or note text.
(function (TFU) {
  'use strict';
  const { h, store, fmt } = TFU;
  const D = TFU.dates;
  const MIN = 60_000;
  const grace = 15 * MIN; // same window as reminders.js
  const ahead = 180 * MIN; // how far past midnight it looks, so a stop set late in the evening counts down
  const early = 30 * MIN; // how long before the cue the countdown opens by itself
  let pip = null;
  let opening = false;
  let autoFor = null; // the plan time it last opened itself for, so closing it is respected
  let openedItself = false;
  let keepOpen = false; // asked for from the tray while it was opening by itself
  let sync = () => {}; // refreshes the toggle Today is showing now

  // The next pending plan's times, or undefined. After midnight counts once its cue is within three hours.
  function upcoming(now) {
    const today = D.dateKey(new Date(now));
    const soon = store.itemsForDate(D.addDays(today, 1)).filter((item) => store.cueTime(item).getTime() - ahead <= now);
    return store.itemsForDate(D.addDays(today, -1)).concat(store.itemsCuedOn(today), soon)
      .filter((item) => item.status === 'pending')
      .map((item) => ({ id: item.id, start: D.at(item.date, item.time).getTime(), cue: store.cueTime(item).getTime() }))
      .filter((time) => now < time.start + grace)
      .sort((a, b) => a.start - b.start)[0];
  }

  // What to do now: { phase, title, detail }. Generic wording only. The alert asks about its own plan.
  function state(now = Date.now(), next = upcoming(now)) {
    if (!next) return { phase: 'rest', title: 'Nothing left today', detail: 'You can close this window.' };
    if (now >= next.start) return { phase: 'plan', title: 'Time for your plan', detail: 'Work can wait.' };
    const left = fmt.minutes((next.start - now) / MIN);
    if (next.cue === next.start) return { phase: 'waiting', title: left, detail: 'until your plan' };
    if (now >= next.cue) return { phase: 'wrap-up', title: 'Time to wrap up', detail: `${left} until your plan` };
    return { phase: 'waiting', title: fmt.minutes((next.cue - now) / MIN), detail: 'until you wrap up' };
  }

  async function open() {
    const win = await window.documentPictureInPicture.requestWindow({ width: 300, height: 170 });
    const doc = win.document;
    doc.documentElement.lang = 'en';
    doc.title = 'Time for Us countdown';
    doc.head.append(h('link', { rel: 'stylesheet', href: new URL('css/app.css', document.baseURI).href }));
    const title = h('p', { class: 'float-title' });
    const detail = h('p', { class: 'float-detail' });
    const said = h('p', { class: 'visually-hidden', role: 'status' });
    // Running over is noticed here, so the plan can be moved from here. For 10 seconds the same button takes it back.
    let moved = null;
    const late = h('button', { class: 'btn small', type: 'button', onClick() {
      const { id, date, time } = moved || store.getItem(upcoming(Date.now()).id);
      moved = moved ? null : { id, date, time, until: Date.now() + 10_000 };
      if (moved) moved.to = TFU.reminders.postpone(id, 15);
      else TFU.reminders.reschedule(id, date, time);
      update();
    } });
    const toToday = h('button', { class: 'btn small', type: 'button', onClick() { window.focus(); TFU.navigate('#/today'); } }, 'Open Today');
    doc.body.className = 'float';
    doc.body.append(h('main', null,
      h('div', null, title, detail), said,
      h('div', { class: 'float-actions' }, late, toToday)));

    function update() {
      const next = state();
      // Spoken when the stage changes, not every minute over someone's work.
      if (doc.body.dataset.phase !== next.phase) said.textContent = `${next.title} ${next.detail}`;
      doc.body.dataset.phase = next.phase;
      if (title.textContent !== next.title) title.textContent = next.title;
      if (detail.textContent !== next.detail) detail.textContent = next.detail;
      if (moved) {
        // Undo takes back this move only. Done, skipped, moved again or removed since, the plan stays as it is.
        const item = store.getItem(moved.id);
        const stands = !moved.to || (item?.status === 'pending' && item.date === moved.to.date && item.time === moved.to.time);
        if (!stands || Date.now() >= moved.until) moved = null;
      }
      const hide = !moved && !['wrap-up', 'plan'].includes(next.phase);
      if (hide && doc.activeElement === late) toToday.focus();
      late.hidden = hide;
      late.textContent = moved ? 'Undo' : 'Move it 15 min';
    }
    update();
    // This window stays visible, so its timer isn't slowed down when the main window is buried.
    const timer = win.setInterval(update, 1000);
    const unsubscribe = store.subscribe(update);
    pip = win;
    win.addEventListener('pagehide', () => {
      win.clearInterval(timer);
      unsubscribe();
      pip = null;
      openedItself = false;
      sync();
    }, { once: true });
  }

  // Windows app only: open by itself near the cue, close when the evening is over, and keep the tray up to date.
  // Kept with the other settings, so a backup brings it along.
  const auto = () => store.getSettings().autoCountdown === true;
  function setAuto(on) {
    autoFor = null;
    store.setSetting('autoCountdown', on);
  }
  async function tick() {
    const now = Date.now();
    const paused = TFU.reminders.pausedToday(now);
    const { phase, title, detail } = state(now);
    window.tfuDesktop.status({ text: phase === 'rest' ? title : `${title} ${detail}`, paused });
    const next = upcoming(now);
    // Paused reminders stay paused past midnight for a plan whose cue was before it.
    const wanted = next && !paused && !TFU.reminders.pausedToday(next.cue) && now >= next.cue - early;
    if (openedItself && !wanted) {
      autoFor = null; // it wasn't the user who closed it, so it may come back
      return pip.close();
    }
    if (!auto() || pip || opening || !wanted || autoFor === next.start) return;
    autoFor = next.start;
    opening = true;
    keepOpen = false;
    try { await open(); openedItself = !keepOpen; sync(); }
    catch { /* The reminder still comes at the cue. */ }
    opening = false;
  }
  function start() {
    if (!window.tfuDesktop) return;
    setInterval(tick, 5000);
    store.subscribe(tick);
    TFU.reminders.subscribePause(tick);
    tick();
  }

  // For the tray, when there's a new stop to count down to. tick() may be opening it already.
  async function show() {
    keepOpen = true; // for the stop that was just set, not only the plan it opened for
    openedItself = false;
    if (pip || opening) return;
    opening = true;
    try { await open(); sync(); }
    catch { /* The reminder still comes. */ }
    opening = false;
  }

  // A toggle for Today, or null where the browser can't do it.
  function button() {
    if (!('documentPictureInPicture' in window)) return null;
    const label = () => (pip ? 'Close countdown window' : 'Keep a countdown on top');
    const el = h('button', {
      class: 'btn link', type: 'button', id: 'float-toggle', async onClick() {
        if (pip) return pip.close();
        try { await open(); }
        catch { TFU.toast('The countdown window couldn’t open. Try again from this page.'); }
        sync();
      },
    }, label());
    sync = () => { document.getElementById('float-toggle')?.replaceChildren(label()); };
    return h('p', { class: 'float-line' }, el, h('span', { class: 'hint' }, 'A small window above your other apps. It never shows what the plan is.'));
  }

  TFU.float = { state, button, show, start, auto, setAuto };
})(window.TFU);

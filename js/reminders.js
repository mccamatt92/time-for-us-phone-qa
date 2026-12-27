// Reminders run while a tab is open. Keep all notification text generic.
(function (TFU) {
  'use strict';

  const { dates, store } = TFU;
  const key = 'tfu.reminders.delivered';
  const pauseKey = 'tfu.reminders.paused-day';
  const pauseListeners = new Set();
  const wrapText = 'Time to wrap up.';
  const planText = 'Time for your plan.';
  const minute = 60_000;
  const grace = 15 * minute;
  // Brief: "Allow one optional repeat and give the user control of its timing." The banner can ask
  // for the same generic reminder once more after N minutes. A repeat is never offered again.
  const againKey = 'tfu.reminders.again';
  let againMemory = {};
  let banner;
  let active;
  let activeCue;
  let waiting = []; // reminders to show in the window after the one that's there
  let shown = new Map(); // the notifications on screen, by plan
  let lastCheck = 0;
  let delivered = {};
  let timer;
  let temporaryPause;
  let pauseWasActive;
  let moving = false;

  function readPause() {
    if (temporaryPause !== undefined) return temporaryPause;
    try { return localStorage.getItem(pauseKey); }
    catch { return null; }
  }

  function pausedToday(now = Date.now()) {
    return readPause() === dates.dateKey(new Date(now));
  }

  function setPausedToday(paused) {
    const day = paused ? dates.dateKey(new Date(Date.now())) : null;
    try {
      if (day) localStorage.setItem(pauseKey, day);
      else localStorage.removeItem(pauseKey);
      temporaryPause = undefined;
    } catch { temporaryPause = day; }
    if (banner) check();
  }

  function readDelivered() {
    try {
      // Earlier versions stored only the time a reminder ran out.
      return Object.fromEntries(Object.entries(JSON.parse(localStorage.getItem(key)) || {})
        .map(([cueKey, record]) => [cueKey, record.until ? record : { at: 0, until: record }]));
    } catch { return {}; }
  }

  function claim(cue, now) {
    const records = { ...delivered, ...readDelivered() };
    if (Object.hasOwn(records, cue.key)) return false;
    delivered = Object.fromEntries(Object.entries(records).filter(([, record]) => record.until + grace > now));
    delivered[cue.key] = { at: now, until: cue.until };
    writeDelivered();
    return true;
  }

  function writeDelivered() {
    try { localStorage.setItem(key, JSON.stringify(delivered)); }
    catch { /* Continue with tab-local tracking. */ }
  }

  // The clock was wrong and has been put back, so what it set off early still has to come at the right time.
  // What's due at the corrected time too has had its reminder.
  function forgetAfter(now) {
    const due = new Set(cues(now).map((cue) => cue.key));
    delivered = Object.fromEntries(Object.entries({ ...delivered, ...readDelivered() })
      .filter(([cueKey, record]) => record.at <= now + minute || due.has(cueKey)));
    writeDelivered();
  }

  // A reminder waiting in the window is still there after a restart, until it's answered.
  function keepWaiting(list) {
    delivered = { ...delivered, ...readDelivered() };
    list.filter((cue) => delivered[cue.key]).forEach((cue) => { delivered[cue.key].waiting = true; });
    writeDelivered();
  }

  function settle(id) {
    delivered = { ...delivered, ...readDelivered() };
    const open = Object.keys(delivered).filter((cueKey) => cueKey.startsWith(`${id}|`) && delivered[cueKey].waiting);
    if (!open.length) return;
    for (const cueKey of open) delete delivered[cueKey].waiting;
    writeDelivered();
  }

  function readAgain() {
    try { return { ...againMemory, ...(JSON.parse(localStorage.getItem(againKey)) || {}) }; }
    catch { return { ...againMemory }; }
  }

  function writeAgain(records) {
    againMemory = records;
    try { localStorage.setItem(againKey, JSON.stringify(records)); }
    catch { /* Keep the repeat for this tab only. */ }
  }

  // Ask for the active reminder once more in `minutes`. Returns false for a repeat or with nothing active.
  function remindAgain(minutes) {
    const cue = activeCue;
    const wait = Number(minutes);
    if (!cue || cue.repeat || !(wait > 0)) return false;
    const now = Date.now();
    const records = Object.fromEntries(Object.entries(readAgain()).filter(([, r]) => r.at + grace > now));
    records[cue.key] = { id: cue.id, at: now + wait * minute };
    writeAgain(records);
    dismiss();
    return true;
  }

  function desktopStatus() {
    return typeof window.Notification === 'function' ? Notification.permission : 'unavailable';
  }

  async function enableDesktop() {
    if (desktopStatus() === 'default') {
      try { await Notification.requestPermission(); }
      catch { /* In-page reminders are still available. */ }
    }
    return desktopStatus();
  }

  function cues(now) {
    const today = dates.dateKey(new Date(now));
    const pausedDay = readPause();
    if (pausedDay === today) return [];
    const items = store.itemsForDate(dates.addDays(today, -1)).concat(store.itemsCuedOn(today));
    const pending = items.filter((item) => item.status === 'pending');
    const list = pending.map((item) => {
      const start = dates.at(item.date, item.time).getTime();
      const wrap = store.cueTime(item).getTime();
      if (now >= start && now < start + grace) {
        return { id: item.id, key: `${item.id}|${start}|plan`, text: planText, at: start, until: start + grace };
      }
      if (item.plan.wrapUp > 0 && now >= wrap && now < start) {
        return { id: item.id, key: `${item.id}|${start}|wrap|${wrap}`, text: wrapText, at: wrap, until: start };
      }
      return null;
    });
    // A requested repeat fires only while its plan is still pending (not done, skipped or moved away).
    const starts = new Map(pending.map((item) => [item.id, dates.at(item.date, item.time).getTime()]));
    for (const [base, record] of Object.entries(readAgain())) {
      // The plan's time is in the key, so moving the plan ends it. Close to the plan's own reminder, that one is enough.
      const start = starts.get(record.id);
      const early = record.at < start;
      const until = early ? start : record.at + grace;
      if (base.startsWith(`${record.id}|${start}|`) && Math.abs(record.at - start) >= 3 * minute && now >= record.at && now < until) {
        list.push({ id: record.id, key: `${base}|again`, text: early ? wrapText : planText, at: record.at, until, repeat: true });
      }
    }
    return list.filter((cue) => cue && dates.dateKey(new Date(cue.at)) !== pausedDay).sort((a, b) => a.at - b.at);
  }

  // Opens the plan the reminder is about, not whichever one Today already shows.
  const planLink = (id) => `#/today?plan=${encodeURIComponent(id)}`;

  function closeNotification(id) {
    shown.get(id)?.notification.close();
    shown.delete(id);
  }

  function say(text) {
    banner.querySelector('[data-text]').textContent = text;
    document.getElementById('reminder-said').textContent = text;
  }

  function dismiss() {
    const inside = banner.contains(document.activeElement);
    const id = activeCue.id;
    active = null;
    activeCue = null;
    banner.hidden = true;
    say('');
    if (inside) TFU.focusPage();
    settle(id);
    closeNotification(id);
    showNext();
  }

  // One at a time in the window. The others follow as each is answered, if they're still due.
  function showNext() {
    const due = cues(Date.now());
    waiting = waiting.filter((cue) => due.some((still) => still.key === cue.key));
    if (active || !waiting.length) return;
    activeCue = waiting.shift();
    active = activeCue.key;
    const againControls = banner.querySelector('[data-again-controls]');
    if (againControls) againControls.hidden = !!activeCue.repeat;
    banner.hidden = false;
    banner.querySelector('a').setAttribute('href', planLink(activeCue.id));
    say(activeCue.text);
  }

  // The full-screen alert was answered for one plan. Another plan's reminder stays.
  function answered(id) {
    waiting = waiting.filter((cue) => cue.id !== id);
    settle(id);
    if (activeCue?.id === id) dismiss();
    else closeNotification(id);
  }

  // Moving a plan answers its reminder, even if the new wrap-up time has already passed.
  // Takes one occasion's id, or a plan's when its schedule was edited.
  function move(id, change) {
    moving = true;
    try { return change(); }
    finally {
      moving = false;
      const now = Date.now();
      cues(now).filter((cue) => cue.id === id || cue.id.startsWith(`${id}@`)).forEach((cue) => claim(cue, now));
      check();
    }
  }
  const postpone = (id, minutes) => move(id, () => store.postpone(id, minutes));
  const reschedule = (id, date, time) => move(id, () => store.reschedule(id, date, time));

  const tag = (cue) => `tfu-plan-reminder-${cue.id}`;
  function notify(cue) {
    const notification = new Notification(cue.text, { tag: tag(cue), requireInteraction: true });
    // It stays until it's answered, or closes itself once the plan is done or its time has passed.
    shown.set(cue.id, { key: cue.key, notification });
    notification.onclick = (event) => {
      event.preventDefault();
      window.focus();
      TFU.navigate(planLink(cue.id));
      answered(cue.id);
    };
  }

  // Notifications the worker showed, now or before a restart, so they close like the others.
  async function findShown() {
    try {
      for (const notification of await (await TFU.serviceWorker).getNotifications()) {
        if (notification.data?.key) shown.set(notification.data.id, { key: notification.data.key, notification });
      }
    } catch { /* There's no worker, or it can't list them. */ }
  }

  // Resolves to whether the system took it.
  async function deliver(cue) {
    try {
      notify(cue);
      return true;
    } catch {
      // Android Chrome rejects the Notification constructor even when permission is granted.
      try {
        const registration = await TFU.serviceWorker;
        if (!registration?.active || !cues(Date.now()).some((still) => still.key === cue.key)) return false;
        await registration.showNotification(cue.text, { tag: tag(cue), icon: 'assets/icon-192.png',
          data: { id: cue.id, key: cue.key, link: planLink(cue.id) } });
        await findShown();
        return true;
      } catch { return false; } // The reminder in the page still comes.
    }
  }

  async function check() {
    if (moving) return;
    const now = Date.now();
    // Windows corrects its clock now and then. A small step back is only waited out.
    if (now < lastCheck && now >= lastCheck - minute) return;
    // The first time, it may have been corrected while the app was closed.
    if (!lastCheck || now < lastCheck) forgetAfter(now);
    if (!lastCheck) {
      waiting = [...new Map(cues(now).filter((cue) => delivered[cue.key]?.waiting).map((cue) => [cue.id, cue])).values()];
      // Started with Windows, the app is only in the tray.
      if (window.tfuDesktop && desktopStatus() === 'granted') waiting.forEach(deliver);
      showNext();
    }
    lastCheck = now;
    const paused = pausedToday(now);
    if (pauseWasActive !== paused) {
      pauseWasActive = paused;
      // A copy, because a listener that redraws the page would add a new one and keep this going forever.
      [...pauseListeners].forEach((listener) => listener(paused));
    }
    const due = cues(now);
    const over = (cueKey) => !due.some((cue) => cue.key === cueKey);
    // Answered in another tab counts here too.
    const records = readDelivered();
    const answeredElsewhere = (cueKey) => records[cueKey] && !records[cueKey].waiting;
    waiting = waiting.filter((cue) => !answeredElsewhere(cue.key));
    if (active && (over(active) || answeredElsewhere(active))) dismiss();
    for (const [id, { key: cueKey }] of [...shown]) if (over(cueKey)) closeNotification(id);
    // One for each plan. The latest says what matters now.
    const fresh = [...new Map(due.filter((cue) => claim(cue, now)).map((cue) => [cue.id, cue])).values()];
    if (!fresh.length) return;
    // It covers the screen once, for wrapping up. By the plan's own time there may be a film or a call on it.
    const cover = TFU.alert?.enabled() && fresh.findLast((cue) => cue.text === wrapText || !store.getItem(cue.id).plan.wrapUp);
    const covers = cover
      && TFU.alert.show(cover.id, () => { if (cues(Date.now()).some((still) => still.key === cover.key)) notify(cover); });
    // Two plans can need something at the same moment, so each gets its own.
    const told = desktopStatus() === 'granted' && await Promise.all(fresh.filter((cue) => !covers || cue !== cover).map(deliver));
    // Windows can hide notifications without telling the app, so there the reminder also waits in the window.
    if (!window.tfuDesktop && told && told.every(Boolean)) return;
    // Newest first, and a plan that's starting before one that's a while away.
    const order = [...fresh].reverse().sort((a, b) => (b.text === planText) - (a.text === planText));
    const older = [...(active ? [activeCue] : []), ...waiting].filter((cue) => !fresh.some((item) => item.id === cue.id));
    waiting = [...order, ...older];
    keepWaiting(fresh);
    active = null;
    showNext();
  }

  function start() {
    if (timer) return;
    banner = document.getElementById('reminder');
    (banner.querySelector('[data-dismiss]') || banner.querySelector('button')).addEventListener('click', dismiss);
    banner.querySelector('a').addEventListener('click', (event) => {
      // Dismissing brings up the next reminder, which changes this link.
      event.preventDefault();
      const link = event.currentTarget.getAttribute('href');
      dismiss();
      TFU.navigate(link);
    });
    const again = banner.querySelector('[data-again]');
    again?.addEventListener('click', () => {
      const minutes = banner.querySelector('#reminder-again-min')?.value || 10;
      if (remindAgain(minutes)) TFU.toast?.(`One more reminder in ${minutes} min`);
    });
    store.subscribe(check);
    window.addEventListener('focus', check);
    window.addEventListener('storage', (event) => {
      if ([key, pauseKey, null].includes(event.key)) check();
    });
    document.addEventListener('visibilitychange', check);
    timer = setInterval(check, 5_000);
    check();
    findShown().then(check);
  }

  function clearHistory() {
    delivered = {};
    againMemory = {};
    try {
      localStorage.removeItem(key);
      localStorage.removeItem(againKey);
      localStorage.removeItem(pauseKey);
      temporaryPause = undefined;
    } catch { temporaryPause = null; }
    waiting = [];
    if (active) dismiss();
  }

  TFU.reminders = {
    start, move, answered, postpone, reschedule, desktopStatus, enableDesktop, clearHistory, pausedToday, setPausedToday, remindAgain,
    subscribePause(listener) { pauseListeners.add(listener); return () => pauseListeners.delete(listener); },
  };
})(window.TFU);

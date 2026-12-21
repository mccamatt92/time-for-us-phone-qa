// Reminders run while a tab is open. Keep all notification text generic.
(function (TFU) {
  'use strict';

  const { dates, store } = TFU;
  const key = 'tfu.reminders.delivered';
  const pauseKey = 'tfu.reminders.paused-day';
  const pauseListeners = new Set();
  const message = 'Time for your plan.';
  const minute = 60_000;
  const grace = 15 * minute;
  // Brief: "Allow one optional repeat and give the user control of its timing." The banner can ask
  // for the same generic reminder once more after N minutes. A repeat is never offered again.
  const againKey = 'tfu.reminders.again';
  let againMemory = {};
  let banner;
  let active;
  let activeCue;
  let delivered = {};
  let timer;
  let temporaryPause;
  let pauseWasActive;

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
    try { return JSON.parse(localStorage.getItem(key)) || {}; }
    catch { return {}; }
  }

  function claim(cue, now) {
    const records = { ...delivered, ...readDelivered() };
    if (Object.hasOwn(records, cue.key)) return false;
    delivered = Object.fromEntries(Object.entries(records).filter(([, until]) => until > now));
    delivered[cue.key] = cue.until;
    try { localStorage.setItem(key, JSON.stringify(delivered)); }
    catch { /* Continue with tab-local tracking. */ }
    return true;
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
        return { id: item.id, key: `${item.id}|${start}|plan`, at: start, until: start + grace };
      }
      if (item.plan.wrapUp > 0 && now >= wrap && now < start) {
        return { id: item.id, key: `${item.id}|${start}|wrap|${wrap}`, at: wrap, until: start };
      }
      return null;
    });
    // A requested repeat fires only while its plan is still pending (not done, skipped or moved away).
    const pendingIds = new Set(pending.map((item) => item.id));
    for (const [base, record] of Object.entries(readAgain())) {
      if (pendingIds.has(record.id) && now >= record.at && now < record.at + grace) {
        list.push({ id: record.id, key: `${base}|again`, at: record.at, until: record.at + grace, repeat: true });
      }
    }
    return list.filter((cue) => cue && dates.dateKey(new Date(cue.at)) !== pausedDay).sort((a, b) => a.at - b.at);
  }

  function dismiss() {
    active = null;
    activeCue = null;
    banner.hidden = true;
    banner.querySelector('[role="status"]').textContent = '';
  }

  async function check() {
    const now = Date.now();
    const paused = pausedToday(now);
    if (pauseWasActive !== paused) {
      pauseWasActive = paused;
      pauseListeners.forEach((listener) => listener(paused));
    }
    const due = cues(now);
    if (active && !due.some((cue) => cue.key === active)) dismiss();
    const fresh = due.filter((cue) => claim(cue, now));
    if (!fresh.length) return;

    if (desktopStatus() === 'granted') {
      try {
        const notification = new Notification(message, { tag: 'tfu-plan-reminder' });
        notification.onclick = (event) => {
          event.preventDefault();
          window.focus();
          TFU.navigate('#/today');
          notification.close();
        };
        return;
      } catch {
        // Android Chrome rejects the Notification constructor even when permission is granted.
        try {
          const registration = await TFU.serviceWorker;
          if (registration?.active && cues(Date.now()).some((cue) => fresh.some((item) => item.key === cue.key))) {
            await registration.showNotification(message, { tag: 'tfu-plan-reminder', icon: 'assets/icon-192.png' });
            return;
          }
        } catch { /* Fall back to the in-page reminder if worker delivery fails. */ }
      }
    }
    const remaining = cues(Date.now()).find((cue) => fresh.some((item) => item.key === cue.key));
    if (!remaining) return;
    active = remaining.key;
    activeCue = remaining;
    const againControls = banner.querySelector('[data-again-controls]');
    if (againControls) againControls.hidden = !!remaining.repeat;
    banner.hidden = false;
    banner.querySelector('[role="status"]').textContent = message;
  }

  function start() {
    if (timer) return;
    banner = document.getElementById('reminder');
    (banner.querySelector('[data-dismiss]') || banner.querySelector('button')).addEventListener('click', dismiss);
    banner.querySelector('a').addEventListener('click', dismiss);
    const again = banner.querySelector('[data-again]');
    again?.addEventListener('click', () => {
      const minutes = banner.querySelector('#reminder-again-min')?.value || 10;
      if (remindAgain(minutes)) TFU.toast?.(`One more reminder in ${minutes} min`);
    });
    store.subscribe(check);
    window.addEventListener('focus', check);
    window.addEventListener('storage', (event) => {
      if (event.key === pauseKey || event.key === null) check();
    });
    document.addEventListener('visibilitychange', check);
    timer = setInterval(check, 5_000);
    check();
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
    if (active) dismiss();
  }

  TFU.reminders = {
    start, desktopStatus, enableDesktop, clearHistory, pausedToday, setPausedToday, remindAgain,
    subscribePause(listener) { pauseListeners.add(listener); return () => pauseListeners.delete(listener); },
  };
})(window.TFU);

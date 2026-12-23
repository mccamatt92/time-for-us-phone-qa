// store.js: the shared data contract. Owner: Claude. Ask in COLLAB.md before changing behaviour.
//
// DATA MODEL (localStorage key "tfu.v1")
//   plan:       { id, cue, action, rhythm: 'once'|'daily'|'weekly'|'monthly',
//                 date (once, 'YYYY-MM-DD'), weekday (weekly, 0=Sun), dayOfMonth (monthly, 1-31),
//                 time 'HH:MM', wrapUp (minutes before, 0 = none), planB (string|''),
//                 paused, archived, startDate, createdAt, repeatOf? (completed occurrence id),
//                 nextIdea? (monthly: one private idea for next time) }
//   occurrence: { id: '<planId>@<scheduled date>', planId, date (scheduled), status: 'pending'|'done'|'skipped',
//                 when?: { date, time }  (set when rescheduled), usedPlanB, resumeNote, doneAt, rescheduled (count),
//                 completedPlan? (cue, action, time, wrapUp, planB), flowerTitle?, arrangedAt? }
//   Occurrences are created lazily, the first time the user acts on one.
//
// LEAVES: leafCount() = number of occurrences with status 'done'. Derived, never stored, so
//   completing the same occurrence twice (double tap, two tabs) still gives one leaf, and undo removes it.
//   Data lives in this browser only. There is no cross-device sync yet. Occurrence ids are deterministic
//   (planId@date), so a future sync can merge two devices' completions by id.
//
// EVENTS: subscribe(fn) runs after every saved change, including changes from another tab.
window.TFU = window.TFU || {};
(function (TFU) {
  'use strict';

  const KEY = 'tfu.v1';
  const listeners = new Set();

  // ---------- dates (always local time) ----------
  const pad = (n) => String(n).padStart(2, '0');
  function dateKey(d = new Date()) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
  function parseKey(k) { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); }
  function addDays(k, n) { const d = parseKey(k); d.setDate(d.getDate() + n); return dateKey(d); }
  function at(k, time) {
    const d = parseKey(k);
    const [hh, mm] = (time || '00:00').split(':').map(Number);
    d.setHours(hh, mm, 0, 0);
    return d;
  }
  function daysInMonth(k) { const d = parseKey(k); return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); }

  function uid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  // ---------- persistence ----------
  function blank() {
    return { version: 1, plans: [], occurrences: {}, checkins: [], reviews: [], monthlyReviews: [], followUps: [], settings: { garden: true, celebrations: true } };
  }
  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return blank();
      const s = JSON.parse(raw);
      const b = blank();
      return { ...b, ...s, settings: { ...b.settings, ...(s.settings || {}) } };
    } catch (e) {
      console.warn('[TFU] Could not read saved data, starting fresh.', e);
      return blank();
    }
  }
  let state = load();
  let checkinUndo = new WeakSet();
  let followUpUndo = new WeakSet();

  function clearUndo() {
    checkinUndo = new WeakSet();
    followUpUndo = new WeakSet();
  }

  function undoBelongsToCurrentData() {
    // The other tab's storage event may not have reached this tab when Undo is clicked.
    try {
      const saved = localStorage.getItem(KEY);
      return saved !== null && JSON.parse(saved)?.storageGeneration === state.storageGeneration;
    } catch { return false; }
  }

  function emit(change) { listeners.forEach((fn) => { try { fn(state, change); } catch (e) { console.error(e); } }); }
  function save(notify = true) {
    state.storageGeneration ??= uid();
    try { localStorage.setItem(KEY, JSON.stringify(state)); }
    catch (e) { console.error('[TFU] Save failed', e); }
    if (notify) emit();
  }
  window.addEventListener('storage', (e) => {
    if (e.key === KEY || e.key === null) {
      const next = load();
      const generationChanged = next.storageGeneration !== state.storageGeneration;
      const replaced = e.newValue === null
        || (generationChanged && (state.storageGeneration || next.storageGeneration?.startsWith('restore-')));
      if (e.newValue === null || generationChanged) clearUndo();
      state = next;
      emit(replaced ? 'external-reset' : undefined);
    }
  });

  // ---------- plans ----------
  const plans = () => state.plans;
  const activePlans = () => state.plans.filter((p) => !p.archived && !p.paused);
  const getPlan = (id) => state.plans.find((p) => p.id === id) || null;

  // The original day is part of the occurrence ID used by check-ins and notes.
  // Show the actual slot without mutating that key or a recurring plan's schedule.
  function planForDisplay(plan) {
    if (plan.rhythm !== 'once') return plan;
    const when = state.occurrences[occId(plan.id, plan.date)]?.when;
    return when ? { ...plan, date: when.date, time: when.time } : plan;
  }

  function applyOneOffEdit(plan, clean) {
    const id = occId(plan.id, plan.date);
    const occurrence = state.occurrences[id];
    if (!occurrence?.when && clean.date === plan.date) return;
    const current = planForDisplay(plan);
    if (current.date !== clean.date || current.time !== clean.time) {
      if (occurrence && occurrence.status !== 'pending') {
        throw new Error('This occasion is already recorded. Create a new plan to do it again.');
      }
      moveOccurrence(ensureOcc(id), plan, clean.date, clean.time);
    }
    clean.date = plan.date;
    clean.time = plan.time;
  }

  function planFields(data) {
    const rhythm = ['once', 'daily', 'weekly', 'monthly'].includes(data.rhythm) ? data.rhythm : 'daily';
    if (!/^\d{2}:\d{2}$/.test(data.time || '')) throw new Error('A plan needs a time.');
    if (rhythm === 'once' && !/^\d{4}-\d{2}-\d{2}$/.test(data.date || '')) throw new Error('A one-off plan needs a day.');
    const clean = {
      cue: String(data.cue || '').trim(),
      action: String(data.action || '').trim(),
      rhythm,
      date: data.date || dateKey(),
      weekday: data.weekday !== undefined && data.weekday !== '' && Number.isInteger(+data.weekday) ? +data.weekday : new Date().getDay(),
      dayOfMonth: Math.min(31, Math.max(1, +data.dayOfMonth || new Date().getDate())),
      time: data.time,
      wrapUp: Math.max(0, +data.wrapUp || 0),
      planB: String(data.planB || '').trim(),
    };
    if (!clean.cue || !clean.action) throw new Error('A plan needs both a cue and an action.');
    return clean;
  }

  function newPlan(clean) {
    return { id: uid(), ...clean, paused: false, archived: false, startDate: dateKey(), createdAt: Date.now() };
  }

  // Write the complete batch before changing the live list or firing reminders.
  function importPlans(rows) {
    const added = rows.map(row => newPlan(planFields(row)));
    const next = { ...state, storageGeneration: state.storageGeneration ?? uid(), plans: state.plans.concat(added) };
    try { localStorage.setItem(KEY, JSON.stringify(next)); }
    catch { throw new Error('Could not save these plans. Check browser storage and try again.'); }
    state = next;
    emit();
  }

  function savePlan(data, { editActualSlot = false } = {}) {
    const clean = planFields(data);
    const { rhythm } = clean;
    let plan = data.id ? getPlan(data.id) : null;
    if (plan) {
      // The editor submits the displayed slot. A metadata-only save can instead
      // pass the original plan unchanged, which must not cancel an existing move.
      const changedSlot = clean.date !== plan.date || clean.time !== plan.time;
      if (plan.rhythm === 'once' && rhythm === 'once' && (editActualSlot || changedSlot)) applyOneOffEdit(plan, clean);
      Object.assign(plan, clean);
    } else {
      plan = newPlan(clean);
      if (data.repeatOf && completedPlan(data.repeatOf)) plan.repeatOf = data.repeatOf;
      state.plans.push(plan);
    }
    save();
    return plan;
  }
  function setPaused(id, paused) { const p = getPlan(id); if (p) { p.paused = !!paused; save(); } }
  // Archive rather than delete, so leaves already earned stay in the garden.
  function archivePlan(id) { const p = getPlan(id); if (p) { p.archived = true; save(); } }
  function unarchivePlan(id) { const p = getPlan(id); if (p) { p.archived = false; save(); } }

  function isDue(plan, k) {
    if (plan.rhythm === 'once') return plan.date === k;
    if (plan.startDate && k < plan.startDate) return false;
    if (plan.rhythm === 'daily') return true;
    if (plan.rhythm === 'weekly') return parseKey(k).getDay() === plan.weekday;
    if (plan.rhythm === 'monthly') return parseKey(k).getDate() === Math.min(plan.dayOfMonth, daysInMonth(k));
    return false;
  }

  // ---------- occurrences ----------
  const occId = (planId, k) => `${planId}@${k}`;
  function ensureOcc(id) {
    if (!state.occurrences[id]) {
      const sep = id.lastIndexOf('@');
      state.occurrences[id] = { id, planId: id.slice(0, sep), date: id.slice(sep + 1), status: 'pending' };
    }
    return state.occurrences[id];
  }

  function toItem(plan, scheduled, occ) {
    return {
      id: occId(plan.id, scheduled),
      plan,
      scheduledDate: scheduled,
      date: (occ && occ.when && occ.when.date) || scheduled,
      time: (occ && occ.when && occ.when.time) || plan.time,
      status: (occ && occ.status) || 'pending',
      arranged: occ?.arrangedAt !== undefined,
      usedPlanB: !!(occ && occ.usedPlanB),
      action: occ && occ.usedPlanB && plan.planB ? plan.planB : plan.action,
      resumeNote: (occ && occ.resumeNote) || '',
      occ: occ || null,
    };
  }

  // Everything that happens on day k: scheduled items not moved away, plus items moved here.
  function itemsForDate(k) {
    const out = [];
    const seen = new Set();
    for (const p of activePlans()) {
      if (!isDue(p, k)) continue;
      const id = occId(p.id, k);
      seen.add(id);
      const o = state.occurrences[id];
      if (((o && o.when && o.when.date) || k) === k) out.push(toItem(p, k, o));
    }
    for (const o of Object.values(state.occurrences)) {
      if (seen.has(o.id) || !o.when || o.when.date !== k) continue;
      const p = getPlan(o.planId);
      if (p && !p.archived && !p.paused) out.push(toItem(p, o.date, o));
    }
    return out.sort((a, b) => a.time.localeCompare(b.time));
  }

  // When the wrap-up cue fires for an item (plan time minus wrapUp minutes).
  function cueTime(item) { return new Date(at(item.date, item.time).getTime() - (item.plan.wrapUp || 0) * 60000); }

  // Items whose cue OR plan time falls on day k: day k's items, plus next-day items whose
  // wrap-up cue starts on day k (e.g. a 00:00 plan with a 10-minute cue at 23:50).
  function itemsCuedOn(k) {
    const early = itemsForDate(addDays(k, 1)).filter((i) => dateKey(cueTime(i)) === k);
    return itemsForDate(k).concat(early);
  }

  function scheduledOnOrAfter(plan, day) {
    if (plan.rhythm === 'once') return plan.date >= day ? plan.date : null;
    const first = plan.startDate > day ? plan.startDate : day;
    // The longest supported recurrence gap is one month.
    for (let offset = 0; offset < 31; offset++) {
      const candidate = addDays(first, offset);
      if (isDue(plan, candidate)) return candidate;
    }
    return null;
  }

  // Preview the next regular slot without writing a plan or overwriting a moved occasion.
  function previewSlot(plan, now = new Date()) {
    let day = scheduledOnOrAfter(plan, dateKey(now));
    while (day) {
      const occurrence = plan.id && state.occurrences[occId(plan.id, day)];
      const time = at(day, plan.time);
      if (time >= now && (plan.rhythm === 'once' || !occurrence?.when) && (occurrence?.status ?? 'pending') === 'pending') {
        return { date: day, time: plan.time, plan };
      }
      if (day >= '9999-12-31') break;
      day = scheduledOnOrAfter(plan, addDays(day, 1));
    }
    return null;
  }

  // First pending item after day k (exclusive), including dated plans and moves farther out.
  function nextItemAfter(k) {
    const first = addDays(k, 1);
    const plans = activePlans();
    const activeIds = new Set(plans.map((plan) => plan.id));
    let nextDay = null;
    for (const o of Object.values(state.occurrences)) {
      if (o.when?.date >= first && (o.status ?? 'pending') === 'pending' && activeIds.has(o.planId)
        && (!nextDay || o.when.date < nextDay)) nextDay = o.when.date;
    }

    for (const plan of plans) {
      let day = scheduledOnOrAfter(plan, first);
      while (day && (!nextDay || day < nextDay)) {
        const o = state.occurrences[occId(plan.id, day)];
        if (!o || ((o.status ?? 'pending') === 'pending' && (!o.when || o.when.date === day))) {
          nextDay = day;
          break;
        }
        day = scheduledOnOrAfter(plan, addDays(day, 1));
      }
    }
    return nextDay ? itemsForDate(nextDay).find((item) => item.status === 'pending') : null;
  }

  function planSnapshot(occurrence) {
    const plan = getPlan(occurrence.planId);
    if (!plan) return null;
    const item = toItem(plan, occurrence.date, occurrence);
    return {
      cue: plan.cue,
      action: item.action,
      time: item.time,
      wrapUp: plan.wrapUp || 0,
      planB: item.usedPlanB ? '' : plan.planB || '',
    };
  }

  function completedPlan(id) {
    const o = state.occurrences[id];
    if (o?.status !== 'done') return null;
    const snapshot = o.completedPlan || planSnapshot(o);
    return snapshot ? { ...snapshot } : null;
  }

  function complete(id) {
    const o = ensureOcc(id);
    if (o.status === 'done') return;
    o.status = 'done';
    o.doneAt = Date.now();
    o.completedPlan = planSnapshot(o);
    save();
  }

  function setArranged(id, arranged) {
    const sep = id.lastIndexOf('@');
    const plan = getPlan(id.slice(0, sep));
    const date = id.slice(sep + 1);
    const existing = state.occurrences[id];
    if (plan?.rhythm !== 'weekly' || plan.archived || plan.paused
      || (existing ? existing.status !== 'pending' : !isDue(plan, date))) return;
    if ((existing?.arrangedAt !== undefined) === arranged) return;
    const occurrence = ensureOcc(id);
    if (arranged) occurrence.arrangedAt = Date.now();
    else delete occurrence.arrangedAt;
    save();
  }

  function setFlowerTitle(id, title) {
    const snapshot = completedPlan(id);
    if (!snapshot) return false;
    const o = state.occurrences[id];
    o.completedPlan = snapshot;
    const clean = String(title || '').trim().slice(0, 80);
    if (clean) o.flowerTitle = clean;
    else delete o.flowerTitle;
    save();
    return true;
  }

  // Monthly goal (brief): "After the shared time, save one optional idea for next month.
  // Rescheduling keeps the idea available." It lives on the plan, so moving an occasion never loses it.
  function setPlanIdea(planId, text) {
    const plan = getPlan(planId);
    if (!plan) return false;
    const clean = String(text || '').trim().slice(0, 140);
    if (clean) plan.nextIdea = clean;
    else delete plan.nextIdea;
    save();
    return true;
  }

  function skip(id) { const o = ensureOcc(id); o.status = 'skipped'; delete o.doneAt; save(); }
  function undo(id) { const o = ensureOcc(id); o.status = 'pending'; delete o.doneAt; save(); }
  function moveOccurrence(o, plan, date, time) {
    // Rejoining the regular schedule lets future edits to the series apply again.
    if (plan && date === o.date && time === plan.time && isDue(plan, date)) delete o.when;
    else o.when = { date, time };
    o.status = 'pending';
    o.rescheduled = (o.rescheduled || 0) + 1;
  }
  function reschedule(id, date, time) {
    const o = ensureOcc(id);
    moveOccurrence(o, getPlan(o.planId), date, time);
    save();
  }
  function setUsePlanB(id, on) { const o = ensureOcc(id); o.usedPlanB = !!on; save(); }
  // Saved without notifying, so typing in a textarea never re-renders the view under the cursor.
  function setResumeNote(id, text) { const o = ensureOcc(id); o.resumeNote = String(text || ''); save(false); }

  // Most recent non-empty "park your work" note from an earlier day, if any.
  function lastResumeNote(beforeKey = dateKey()) {
    let best = null;
    for (const o of Object.values(state.occurrences)) {
      if (!o.resumeNote || !o.resumeNote.trim() || o.resumeNoteCleared) continue;
      const d = (o.when && o.when.date) || o.date;
      if (d >= beforeKey) continue;
      if (!best || d > best.date) best = { id: o.id, date: d, text: o.resumeNote };
    }
    return best;
  }
  // Clear means gone: erase the private text too (it used to stay in storage and in exports, just hidden).
  function clearResumeNote(id) { const o = state.occurrences[id]; if (o) { o.resumeNoteCleared = true; o.resumeNote = ''; save(); } }

  const occurrences = () => Object.values(state.occurrences);
  const leafCount = () => occurrences().filter((o) => o.status === 'done').length;

  // ---------- settings & data rights ----------
  const getSettings = () => ({ ...state.settings });
  function setSetting(key, value) { state.settings[key] = value; save(); }
  // ---------- private check-ins and weekly reviews (X1) ----------
  // checkin: { id, at, date, words: string[] (1-2), note, occId? }. Every entry earns the same nothing: no scoring.
  // review:  { id, at, date, present, easier, change }. A review's `change` is the one experiment for next week.
  // An occurrence can carry triedChange: <reviewId> when the user tried that change on that occasion.
  const checkins = () => state.checkins.slice().sort((a, b) => b.at - a.at);
  function checkinContent(words, note) {
    const cleanWords = [...new Set(words.map((w) => String(w).trim().toLowerCase()).filter(Boolean))].slice(0, 2);
    const cleanNote = String(note).trim();
    if (!cleanWords.length && !cleanNote) throw new Error('Pick a word or write a note.');
    return { words: cleanWords, note: cleanNote };
  }
  function addCheckin({ words = [], note = '', occId = null } = {}) {
    const entry = { ...checkinContent(words, note), id: uid(), at: Date.now(), date: dateKey(), occId: occId || null };
    state.checkins.push(entry);
    save();
    return entry;
  }
  function editCheckin(id, { words = [], note = '' } = {}) {
    const entry = state.checkins.find((c) => c.id === id);
    if (!entry) return null;
    Object.assign(entry, checkinContent(words, note));
    save();
    return entry;
  }
  // Returns the removed entry so the UI can offer Undo (restoreCheckin puts it back unchanged).
  function deleteCheckin(id) {
    const entry = state.checkins.find((c) => c.id === id) || null;
    if (!entry) return null;
    checkinUndo.add(entry);
    state.checkins = state.checkins.filter((c) => c.id !== id);
    save();
    return entry;
  }
  function restoreCheckin(entry) {
    if (!checkinUndo.delete(entry) || !undoBelongsToCurrentData() || state.checkins.some((c) => c.id === entry.id)) return;
    state.checkins.push(entry);
    save();
  }

  const reviews = () => state.reviews.slice().sort((a, b) => b.at - a.at);
  function addReview({ present = '', easier = '', change = '' } = {}) {
    const review = { id: uid(), at: Date.now(), date: dateKey(), present: String(present).trim(), easier: String(easier).trim(), change: String(change).trim() };
    state.reviews.push(review);
    save();
    return review;
  }
  function deleteReview(id) {
    state.reviews = state.reviews.filter((r) => r.id !== id);
    for (const o of Object.values(state.occurrences)) if (o.triedChange === id) delete o.triedChange;
    save();
  }
  // The change to try right now: the newest review with a change, from the last 14 days.
  function activeChange(now = Date.now()) {
    return reviews().find((r) => r.change && now - r.at < 14 * 864e5) || null;
  }
  function setTriedChange(occId, reviewId) {
    const o = ensureOcc(occId);
    if (reviewId) o.triedChange = reviewId; else delete o.triedChange;
    save();
  }
  // "Found My Rhythm": a completed occasion, after a review, on which the user tried that review's change.
  // Returns { occurrence, review } for the first such occasion, or null.
  function rhythmEarned() {
    const byId = new Map(state.reviews.map((r) => [r.id, r]));
    const hits = Object.values(state.occurrences)
      .filter((o) => o.status === 'done' && o.triedChange && byId.has(o.triedChange) && (o.doneAt || 0) > byId.get(o.triedChange).at)
      .sort((a, b) => a.doneAt - b.doneAt);
    return hits.length ? { occurrence: hits[0], review: byId.get(hits[0].triedChange) } : null;
  }
  // A review is due when there's been no review for 6 days and something happened (done or skipped) this week.
  function reviewDue(now = Date.now()) {
    const last = reviews()[0];
    if (last && now - last.at < 6 * 864e5) return false;
    const weekAgo = dateKey(new Date(now - 7 * 864e5));
    return Object.values(state.occurrences).some((o) => (o.status === 'done' || o.status === 'skipped') && ((o.when && o.when.date) || o.date) >= weekAgo);
  }

  // ---------- monthly review (X9) ----------
  // monthly: { id, at, date, month: 'YYYY-MM', more, letGo, repeatOf?: occurrenceId, paused?: planId }
  // Brief: "What would I like more of next month? What can I let go of?" Pick a moment to repeat and
  // optionally pause a recurring goal that feels like an obligation. Both stay editable: the repeat is
  // planned through "Do this again", and a paused plan resumes from Plans or the review history.
  const monthlyReviews = () => state.monthlyReviews.slice().sort((a, b) => b.at - a.at);
  function addMonthlyReview({ more = '', letGo = '', repeatOf = null, pause = null } = {}) {
    const today = dateKey();
    const entry = {
      id: uid(), at: Date.now(), date: today, month: today.slice(0, 7),
      more: String(more).trim().slice(0, 280), letGo: String(letGo).trim().slice(0, 280),
    };
    if (repeatOf && completedPlan(repeatOf)) entry.repeatOf = repeatOf;
    const plan = pause ? getPlan(pause) : null;
    if (plan && plan.rhythm !== 'once' && !plan.archived) { plan.paused = true; entry.paused = plan.id; }
    state.monthlyReviews.push(entry);
    save();
    return entry;
  }
  // Deleting the record never resumes a paused plan or removes a planned repeat: those are the user's plans now.
  function deleteMonthlyReview(id) {
    state.monthlyReviews = state.monthlyReviews.filter((r) => r.id !== id);
    save();
  }
  // Due around the turn of the month (the last 5 days or the first 5), when no monthly review was saved
  // in the last 20 days and at least one plan was kept in the last 30. Skipping costs nothing.
  function monthlyReviewDue(now = Date.now()) {
    const last = monthlyReviews()[0];
    if (last && now - last.at < 20 * 864e5) return false;
    const d = new Date(now);
    const dayOfMonth = d.getDate();
    const daysInMonth = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    if (dayOfMonth > 5 && dayOfMonth <= daysInMonth - 5) return false;
    const monthAgo = dateKey(new Date(now - 30 * 864e5));
    return Object.values(state.occurrences).some((o) => o.status === 'done' && ((o.when && o.when.date) || o.date) >= monthAgo);
  }

  // ---------- follow-ups (X6, brief: "Remember the follow-up") ----------
  // followUp: { id, text, askOn: 'YYYY-MM-DD', createdAt, status: 'open'|'asked'|'cleared', doneAt? }
  // A private detail the user wants to ask about later ("interview on Thursday" → ask on Friday).
  // Never in notifications; deleting ("Clear") removes the text entirely, "Asked" keeps only that it happened.
  const followUps = () => state.followUps.slice().sort((a, b) => a.askOn.localeCompare(b.askOn) || a.createdAt - b.createdAt);
  function addFollowUp({ text = '', askOn = addDays(dateKey(), 1) } = {}) {
    const clean = String(text).trim().slice(0, 120);
    if (!clean) throw new Error('Write a few words to remember.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(askOn)) throw new Error('Choose a day to ask.');
    const f = { id: uid(), text: clean, askOn, createdAt: Date.now(), status: 'open' };
    state.followUps.push(f);
    save();
    return f;
  }
  // Open follow-ups whose day has come (including overdue ones), oldest first.
  const followUpsDue = (k = dateKey()) => followUps().filter((f) => f.status === 'open' && f.askOn <= k);
  const followUpsUpcoming = (k = dateKey()) => followUps().filter((f) => f.status === 'open' && f.askOn > k);
  function markFollowUpAsked(id) {
    const f = state.followUps.find((x) => x.id === id);
    if (!f) return;
    f.status = 'asked'; f.doneAt = Date.now(); f.text = ''; // the private detail isn't kept once it has served its purpose
    save();
  }
  function snoozeFollowUp(id, askOn) { const f = state.followUps.find((x) => x.id === id); if (f) { f.askOn = askOn; save(); } }
  // Clear = delete. Returns the removed entry for Undo.
  function clearFollowUp(id) {
    const f = state.followUps.find((x) => x.id === id) || null;
    if (!f) return null;
    followUpUndo.add(f);
    state.followUps = state.followUps.filter((x) => x.id !== id);
    save();
    return f;
  }
  function restoreFollowUp(f) {
    if (!followUpUndo.delete(f) || !undoBelongsToCurrentData() || state.followUps.some((x) => x.id === f.id)) return;
    state.followUps.push(f);
    save();
  }

  function exportData() {
    const { storageGeneration, ...backup } = state;
    return JSON.stringify(backup, null, 2);
  }

  function parseBackup(text) {
    let data;
    try { data = JSON.parse(text); }
    catch { throw new Error('Choose a Time for Us JSON backup.'); }

    const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
    const strings = (value, ...keys) => keys.every((key) => typeof value[key] === 'string');
    const id = (value) => typeof value === 'string' && /^[a-z\d-]+$/i.test(value);
    const day = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && dateKey(parseKey(value)) === value;
    const clock = (value) => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
    const timestamp = (value) => Number.isFinite(value) && Math.abs(value) <= 8.64e15;
    const wrap = (value) => Number.isFinite(value) && value >= 0;
    const flag = (value) => typeof value === 'boolean';
    const optional = (value, validate) => value === undefined || validate(value);
    const snapshot = (value) => record(value) && strings(value, 'cue', 'action', 'planB') && clock(value.time) && wrap(value.wrapUp);
    const validEntries = (list, fields) => Array.isArray(list)
      && list.every((entry) => record(entry) && id(entry.id) && fields(entry))
      && new Set(list.map((entry) => entry.id)).size === list.length;
    const invalid = () => { throw new Error('This backup has missing or invalid data.'); };

    if (!record(data) || data.version !== 1) throw new Error('This version of Time for Us cannot open that backup.');
    const empty = blank();
    const checkins = data.checkins === undefined ? empty.checkins : data.checkins;
    const reviews = data.reviews === undefined ? empty.reviews : data.reviews;
    const followUps = data.followUps === undefined ? empty.followUps : data.followUps;
    const monthlyReviews = data.monthlyReviews === undefined ? empty.monthlyReviews : data.monthlyReviews;
    const settings = { ...empty.settings, ...data.settings };

    if (!validEntries(data.plans, (p) => strings(p, 'cue', 'action')
      && Boolean(p.cue.trim()) && Boolean(p.action.trim()) && clock(p.time)
      && ['once', 'daily', 'weekly', 'monthly'].includes(p.rhythm) && (p.rhythm !== 'once' || day(p.date))
      && optional(p.startDate, day) && optional(p.wrapUp, wrap)
      && optional(p.paused, flag) && optional(p.archived, flag)
      && optional(p.planB, (value) => typeof value === 'string')
      && optional(p.nextIdea, (value) => typeof value === 'string')
      && optional(p.weekday, (value) => Number.isInteger(value) && value >= 0 && value <= 6)
      && optional(p.dayOfMonth, (value) => Number.isInteger(value) && value >= 1 && value <= 31))) invalid();
    const planIds = new Set(data.plans.map((plan) => plan.id));
    if (!record(data.occurrences) || !Object.entries(data.occurrences).every(([key, o]) =>
      record(o) && planIds.has(o.planId) && day(o.date) && key === o.id && key === occId(o.planId, o.date)
      && ['pending', 'done', 'skipped'].includes(o.status) && optional(o.doneAt, timestamp)
      && optional(o.arrangedAt, timestamp)
      && optional(o.usedPlanB, flag) && optional(o.resumeNoteCleared, flag)
      && (o.completedPlan == null || snapshot(o.completedPlan))
      && optional(o.resumeNote, (value) => typeof value === 'string')
      && optional(o.flowerTitle, (value) => typeof value === 'string')
      && (o.when == null || (record(o.when) && day(o.when.date) && clock(o.when.time))))) invalid();
    if (!validEntries(checkins, (c) => day(c.date) && timestamp(c.at) && strings(c, 'note')
      && Array.isArray(c.words) && c.words.length <= 2 && c.words.every((word) => typeof word === 'string'))
      || !validEntries(reviews, (r) => day(r.date) && timestamp(r.at) && strings(r, 'present', 'easier', 'change'))
      || !validEntries(monthlyReviews, (m) => day(m.date) && timestamp(m.at) && strings(m, 'more', 'letGo')
        && typeof m.month === 'string' && /^\d{4}-\d{2}$/.test(m.month)
        && optional(m.repeatOf, (value) => typeof value === 'string') && optional(m.paused, id))
      || !validEntries(followUps, (f) => day(f.askOn) && timestamp(f.createdAt) && strings(f, 'text')
        && ['open', 'asked', 'cleared'].includes(f.status))
      || !optional(data.settings, record) || typeof settings.garden !== 'boolean'
      || typeof settings.celebrations !== 'boolean') invalid();

    return { ...empty, plans: data.plans, occurrences: data.occurrences, checkins, reviews, monthlyReviews, followUps, settings };
  }

  function restoreBackup(text) {
    const next = parseBackup(text);
    next.storageGeneration = `restore-${uid()}`;
    // Keep the current in-memory state if storage is unavailable or full.
    try { localStorage.setItem(KEY, JSON.stringify(next)); }
    catch { throw new Error('This browser could not save the backup. Your current data is still here.'); }
    state = next;
    clearUndo();
    emit();
  }

  function deleteAllData() {
    localStorage.removeItem(KEY);
    state = blank();
    clearUndo();
    emit();
  }

  TFU.dates = { dateKey, parseKey, addDays, at };
  TFU.store = {
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    plans, activePlans, getPlan, planForDisplay, savePlan, importPlans, setPaused, archivePlan, unarchivePlan, isDue,
    itemsForDate, itemsCuedOn, cueTime, nextItemAfter, previewSlot, occurrences,
    complete, setArranged, skip, undo, reschedule, setUsePlanB, setResumeNote, lastResumeNote, clearResumeNote,
    leafCount, completedPlan, setFlowerTitle, setPlanIdea, getSettings, setSetting, exportData, parseBackup, restoreBackup, deleteAllData,
    checkins, addCheckin, editCheckin, deleteCheckin, restoreCheckin, reviews, addReview, deleteReview,
    activeChange, setTriedChange, rhythmEarned, reviewDue,
    monthlyReviews, addMonthlyReview, deleteMonthlyReview, monthlyReviewDue,
    followUps, addFollowUp, followUpsDue, followUpsUpcoming, markFollowUpAsked, snoozeFollowUp, clearFollowUp, restoreFollowUp,
  };
})(window.TFU);

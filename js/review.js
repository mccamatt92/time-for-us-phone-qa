// review.js: private check-ins, the weekly review (X1) and the monthly review (X9, #/review/month). Owner: Claude.
// From the brief: a 10-second "How do I feel right now?" and a 1-minute weekly review that ends in ONE change to try.
// Everything here is private: never in notifications, never in analytics (there are none), deletable entry by entry.
// "sad" earns exactly what "happy" does (nothing), and skipping a review never costs a leaf.
(function (TFU) {
  'use strict';
  const { h, store, fmt } = TFU;
  const D = TFU.dates;
  const WORDS = ['calm', 'glad', 'excited', 'tired', 'drained', 'worried', 'frustrated', 'unsure', 'overwhelmed'];

  TFU.cueChange = 'Move my wrap-up cue earlier';
  // Reviews saved before the wording changed said by how much.
  TFU.isCueChange = (text) => /^Move my wrap-up cue (10 minutes )?earlier$/.test(text);

  // ---------- check-in: one or two words, optional note, optional link to tonight's plan ----------
  TFU.checkinCard = ({ occId = null, action = '' } = {}) => {
    const picked = [];
    let saving = false;
    const chips = WORDS.map((w) => h('button', {
      class: 'chip', type: 'button', 'aria-pressed': 'false', onClick() { toggle(w); },
    }, w));
    const own = h('input', { type: 'text', id: 'checkin-own', name: 'own-word', maxlength: 24, autocomplete: 'off', placeholder: 'my own word…', 'aria-label': 'My own word' });
    const note = h('input', { type: 'text', id: 'checkin-note', name: 'note', maxlength: 200, autocomplete: 'off', placeholder: 'Optional note, e.g. nearly cancelled, glad we didn’t…', 'aria-label': 'Optional note' });
    const link = occId ? h('input', { type: 'checkbox', id: 'checkin-link' }) : null;
    const feedback = h('span', { class: 'small muted', role: 'status' });
    const save = h('button', {
      class: 'btn primary small', type: 'button', onClick() {
        try {
          saving = true;
          store.addCheckin({ words: selectedWords(), note: note.value, occId: link && link.checked ? occId : null });
          TFU.toast('Saved. Only you can see this.');
        } catch (e) { TFU.toast(e.message); }
        finally { saving = false; }
      },
    }, 'Save');
    const more = h('div', { class: 'checkin-more', hidden: true },
      h('div', { class: 'checkin-fields' }, own, note),
      link ? h('label', { class: 'setting-toggle', for: 'checkin-link' }, link, `About “${action}”`) : null,
      h('div', { class: 'actions' },
        save,
        h('a', { class: 'btn quiet small', href: '#/review' }, 'Weekly review')));

    function selectedWords() {
      const custom = own.value.trim().toLowerCase();
      return custom && !picked.includes(custom) ? [...picked, custom] : picked;
    }

    function updateLimit() {
      save.disabled = selectedWords().length > 2;
      feedback.textContent = save.disabled ? 'Remove a selected word to make room for your own' : '';
      more.hidden = false;
    }

    function toggle(w) {
      const i = picked.indexOf(w);
      if (i >= 0) picked.splice(i, 1);
      else picked.push(w);
      const dropped = picked.length > 2 && picked.shift();
      chips.forEach((c) => c.setAttribute('aria-pressed', String(picked.includes(c.textContent))));
      updateLimit();
      if (dropped) feedback.textContent = `Two at most, so “${dropped}” was removed`;
    }
    own.addEventListener('input', updateLimit);

    const today = store.checkins().filter((c) => c.date === D.dateKey());
    const card = h('section', { class: 'card checkin', 'aria-labelledby': 'checkin-h' },
      h('div', { class: 'row between' },
        h('h2', { id: 'checkin-h' }, 'How do I feel right now?'),
        today.length ? h('span', { class: 'small muted' }, `Today: ${today.map((c) => c.words.join(' & ') || 'a note').join(', ')}`) : null),
      h('div', { class: 'chips', role: 'group', 'aria-label': 'Pick one or two words' }, chips,
        h('button', { class: 'chip', type: 'button', onClick() { more.hidden = false; own.focus(); } }, 'my own word')),
      feedback, more);
    // The router carries this only across a live refresh, never navigation or a data reset.
    // Saving emits synchronously. Let that refresh install a blank card.
    card.readDraft = () => {
      if (saving || more.hidden) return null;
      const field = [own, note].find((input) => input === document.activeElement);
      return {
        words: [...picked], own: own.value, note: note.value, linked: link?.checked ? occId : null,
        selection: field && [field.id, field.selectionStart, field.selectionEnd],
      };
    };
    card.restoreDraft = (draft) => {
      draft.words.forEach(toggle);
      own.value = draft.own;
      note.value = draft.note;
      if (link) link.checked = draft.linked === occId;
      updateLimit();
      if (draft.selection) {
        const [id, start, end] = draft.selection;
        (id === own.id ? own : note).setSelectionRange(start, end);
      }
    };
    return card;
  };

  // ---------- weekly review ----------
  function reviewablePlans() {
    return store.occurrences().filter((o) => o.status !== 'pending' || o.arrangedAt !== undefined);
  }

  const occurrenceDay = (o) => o.when?.date || o.date;

  function weekRows(end, length = 7) {
    const days = Array.from({ length }, (_, i) => D.addDays(end, i - length + 1));
    const occs = reviewablePlans();
    const ins = store.checkins();
    return days.map((day) => {
      const plans = occs.filter((o) => occurrenceDay(o) === day)
        .map((o) => {
          const completed = store.completedPlan(o.id);
          const plan = store.getPlan(o.planId);
          const action = completed?.action || (o.usedPlanB && plan?.planB) || plan?.action || 'a plan you removed';
          return { o, action, completed };
        });
      const entries = ins.filter((c) => c.date === day).sort((a, b) => a.at - b.at);
      return { day, plans, entries };
    });
  }

  function summary(rows) {
    const counts = new Map();
    rows.forEach((r) => r.entries.forEach((c) => c.words.forEach((w) => counts.set(w, (counts.get(w) || 0) + 1))));
    const done = rows.reduce((n, r) => n + r.plans.filter((p) => p.o.status === 'done').length, 0);
    const checkins = rows.reduce((n, r) => n + r.entries.length, 0);
    const words = [...counts].sort((a, b) => b[1] - a[1]).map(([w, n]) => `“${w}”${n > 1 ? ` ${n}×` : ''}`);
    const parts = [];
    if (done) parts.push(`${done} ${done === 1 ? 'plan' : 'plans'} kept`);
    if (words.length) parts.push(`check-in words: ${words.join(', ')}`);
    else if (checkins) parts.push(`${checkins} ${checkins === 1 ? 'check-in' : 'check-ins'}`);
    return parts.join(', ');
  }

  const times = (n) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);

  function planEntry({ o, action, completed, count = 1 }, source) {
    const arranged = o.arrangedAt !== undefined;
    const status = o.status === 'done' ? 'Kept'
      : o.status === 'skipped' ? 'Skipped' : 'Arranged';
    return h('div', { class: 'week-plan' },
      h('p', null,
        h('span', { class: 'small muted' }, arranged && o.status !== 'pending' ? `Arranged, then ${status.toLowerCase()}` : status, count > 1 ? ` ${times(count)}` : ''),
        action),
      completed ? h('a', { class: 'btn link small week-repeat',
        href: `#/plans/new?repeat=${encodeURIComponent(o.id)}&source=${source}`,
        'aria-label': `Do this again: ${action}` }, 'Do this again') : null);
  }

  function suggestions() {
    const out = [];
    if (store.activePlans().some((p) => p.wrapUp)) out.push(TFU.cueChange);
    if (store.activePlans().some((p) => p.planB)) out.push('Offer Plan B sooner on long days');
    out.push('Leave my phone charging at plan time', 'Write tomorrow’s first task before I close the laptop');
    return out.slice(0, 3);
  }

  function checkinEditor(onSave) {
    let currentId;
    let reviewWasDirty;
    const words = ['First word', 'Second word'].map((label, index) => h('input', {
      id: `edit-checkin-word-${index}`, type: 'text', maxlength: 24, autocomplete: 'off',
      placeholder: `${label}…`, onInput() { TFU.dirty = true; },
    }));
    const note = h('textarea', {
      id: 'edit-checkin-note', rows: 3, maxlength: 200, autocomplete: 'off',
      placeholder: 'Optional note…', onInput() { TFU.dirty = true; },
    });
    const error = h('p', { class: 'error', role: 'status' });
    const dialog = h('dialog', {
      class: 'edit-dialog', 'aria-labelledby': 'edit-checkin-heading',
      onClose() { TFU.dirty = reviewWasDirty; },
    },
      h('h2', { id: 'edit-checkin-heading' }, 'Edit check-in'),
      h('form', {
        onSubmit(event) {
          event.preventDefault();
          try {
            const entry = store.editCheckin(currentId, { words: words.map((word) => word.value), note: note.value });
            if (!entry) {
              error.textContent = 'This check-in is no longer available';
              return;
            }
            dialog.close();
            TFU.dirty = reviewWasDirty;
            onSave(currentId);
            TFU.toast('Check-in updated');
          } catch (reason) { error.textContent = reason.message; }
        },
      },
        h('label', { for: words[0].id }, 'First word'), words[0],
        h('label', { for: words[1].id }, 'Second word'), words[1],
        h('label', { for: note.id }, 'Note'), note,
        error,
        h('div', { class: 'actions' },
          h('button', { type: 'submit', class: 'btn primary small' }, 'Save check-in'),
          h('button', { type: 'button', class: 'btn quiet small', onClick() { dialog.close(); } }, 'Cancel'))));
    return {
      dialog,
      open(entry) {
        currentId = entry.id;
        reviewWasDirty = TFU.dirty;
        words.forEach((word, index) => { word.value = entry.words[index] || ''; });
        note.value = entry.note || '';
        error.textContent = '';
        dialog.showModal();
        words[0].focus();
      },
    };
  }

  // ---------- monthly review (X9) ----------
  // Brief: about two minutes. "What would I like more of next month? What can I let go of?"
  // Pick a moment to repeat (planned through "Do this again") and optionally pause a recurring plan.
  const dayName = new Intl.DateTimeFormat(undefined, { dateStyle: 'long' });
  const monthName = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });

  // Brief: "Use plain summaries such as 'You logged calm after two walks this month.'" Only check-ins the
  // user linked to a plan count, and nothing is inferred about causes or the partner's feelings.
  function linkedSummaries(since, today) {
    const pairs = new Map();
    const finished = new Map(store.occurrences().filter((o) => o.status === 'done').map((o) => [o.id, o.doneAt]));
    for (const c of store.checkins()) {
      if (c.date < since || c.date > today || !c.occId) continue;
      const action = store.completedPlan(c.occId)?.action
        || store.getPlan(c.occId.slice(0, c.occId.lastIndexOf('@')))?.action;
      if (!action) continue;
      for (const word of c.words) {
        const key = JSON.stringify([word, action]);
        if (!pairs.has(key)) pairs.set(key, { word, action, entries: [] });
        pairs.get(key).entries.push(c);
      }
    }
    return [...pairs.values()].sort((a, b) => b.entries.length - a.entries.length).slice(0, 3).map(({ word, action, entries }) => {
      const after = entries.every((c) => Number.isFinite(finished.get(c.occId)) && finished.get(c.occId) <= c.at);
      const line = after
        ? `You logged “${word}” after ${action}, ${times(entries.length)}.`
        : `You linked “${word}” to “${action}” ${times(entries.length)}.`;
      return h('details', null, h('summary', null, line),
        entries.map((entry) => h('div', { class: 'month-checkin' },
          TFU.clockTime(new Date(entry.at), { day: fmt.day(entry.date) }),
          h('div', null, h('p', null, entry.words.join(' & ')),
            entry.note ? h('p', { class: 'muted' }, entry.note) : null))));
    });
  }

  function renderMonth(root) {
    const today = D.dateKey();
    const since = D.addDays(today, -29);
    const kept = store.occurrences()
      .filter((o) => o.status === 'done' && occurrenceDay(o) >= since && store.completedPlan(o.id))
      .sort((a, b) => occurrenceDay(b).localeCompare(occurrenceDay(a)) || (b.doneAt || 0) - (a.doneAt || 0));
    // One choice per moment: a plan kept three times is offered once, at its latest occasion.
    const counts = new Map();
    const nameOf = (o) => store.completedPlan(o.id).action.trim().toLowerCase();
    const moments = kept.filter((o) => {
      const count = counts.get(nameOf(o)) || 0;
      counts.set(nameOf(o), count + 1);
      return !count;
    });
    const dayLabel = (o) => fmt.day(occurrenceDay(o)).replace(/^(Today|Yesterday)$/, (d) => d.toLowerCase());
    const recurring = store.activePlans().filter((p) => p.rhythm !== 'once');
    const overview = summary(weekRows(today, 30));

    const more = h('textarea', { id: 'mr-more', name: 'more', rows: 2, maxlength: 280, autocomplete: 'off', placeholder: 'e.g. short walks after dinner…' });
    const letGo = h('textarea', { id: 'mr-letgo', name: 'let-go', rows: 2, maxlength: 280, autocomplete: 'off', placeholder: 'e.g. the Sunday call that always runs late…' });
    const radio = (value, id, label, checked = false) => h('label', { class: 'setting-toggle', for: id },
      h('input', { type: 'radio', name: 'repeat', id, value, checked }), label);
    const repeatChoices = h('fieldset', { class: 'month-choices' },
      h('legend', null, 'A moment to repeat', h('span', { class: 'hint' }, 'Optional')),
      kept.length
        ? [radio('', 'mr-repeat-none', 'Not this month', true),
          moments.slice(0, 8).map((o, i) => radio(o.id, `mr-repeat-${i}`,
            h('span', null, store.completedPlan(o.id).action, h('span', { class: 'small muted' }, `, ${dayLabel(o)}`))))]
        : h('p', { class: 'small muted' }, 'No kept plans in the last 30 days yet. That’s fine.'));
    const pause = h('select', { id: 'mr-pause', name: 'pause' },
      h('option', { value: '' }, 'Keep them all'),
      recurring.map((p) => h('option', { value: p.id }, p.action)));
    for (const field of [more, letGo, pause]) field.addEventListener('input', () => { TFU.dirty = true; });
    repeatChoices.addEventListener('change', () => { TFU.dirty = true; });

    const stored = store.monthlyReviews();
    const history = h('section', { class: 'review-history', hidden: !stored.length },
      h('h2', null, 'Past monthly reviews'),
      stored.map((r) => {
        const repeat = r.repeatOf ? store.completedPlan(r.repeatOf) : null;
        const paused = r.paused ? store.getPlan(r.paused) : null;
        const resume = paused && paused.paused && !paused.archived ? h('button', {
          class: 'btn quiet small', type: 'button', onClick(e) {
            store.setPaused(paused.id, false);
            e.currentTarget.replaceWith(h('span', { class: 'small muted' }, 'Resumed'));
            TFU.toast('Plan resumed');
          },
        }, 'Resume') : null;
        return h('details', { class: 'review-record' },
          h('summary', null,
            // Two saved in one month would otherwise look like the same review.
            stored.some((other) => other !== r && other.month === r.month)
              ? h('time', { datetime: r.date }, dayName.format(D.parseKey(r.date)))
              : h('time', { datetime: r.month }, monthName.format(D.parseKey(r.month + '-01'))),
            h('span', null, r.more || r.letGo || 'No notes')),
          h('div', { class: 'review-record-body' },
            r.more ? h('div', null, h('h3', null, 'More of next month'), h('p', null, r.more)) : null,
            r.letGo ? h('div', null, h('h3', null, 'What I can let go of'), h('p', null, r.letGo)) : null,
            repeat ? h('div', null, h('h3', null, 'Moment to repeat'), h('p', null, repeat.action),
              h('a', { class: 'btn small', href: `#/plans/new?repeat=${encodeURIComponent(r.repeatOf)}` }, 'Do this again')) : null,
            paused ? h('div', null, h('h3', null, 'Paused'), h('p', null, paused.action), resume) : null,
            h('button', {
              class: 'btn quiet small', type: 'button', onClick(e) {
                if (!confirm('Delete this monthly review? Paused plans stay paused.')) return;
                store.deleteMonthlyReview(r.id);
                e.currentTarget.closest('.review-record').remove();
                history.hidden = !store.monthlyReviews().length;
                (history.querySelector('summary') || more).focus();
                TFU.toast('Monthly review deleted');
              },
            }, 'Delete review')));
      }));

    root.append(
      h('header', { class: 'page-head' },
        h('div', null, h('h1', null, 'Monthly review'), h('p', null, 'Private to you, and about two minutes long')),
        h('a', { class: 'btn quiet', href: '#/review' }, 'Weekly review')),
      h('div', { class: 'review-layout' },
        h('section', { class: 'card review-week', 'aria-labelledby': 'month-heading' },
          h('h2', { id: 'month-heading' }, 'Your last 30 days'),
          h('p', { class: 'small muted', id: 'month-summary' }, overview || 'Nothing recorded yet. Gaps are fine.'),
          (() => {
            const lines = linkedSummaries(since, today);
            return lines.length ? h('ul', { class: 'month-links', id: 'month-links' }, lines.map((line) => h('li', null, line))) : null;
          })(),
          kept.length ? h('ol', { class: 'week' }, moments.map((o) => {
            const completed = store.completedPlan(o.id);
            return h('li', { class: 'week-day' },
              h('time', { class: 'week-date', datetime: occurrenceDay(o) }, fmt.day(occurrenceDay(o))),
              h('div', { class: 'week-items' }, planEntry({ o, action: completed.action, completed, count: counts.get(nameOf(o)) }, 'month')));
          })) : null),
        h('form', {
          class: 'card review-form', onSubmit(e) {
            e.preventDefault();
            const repeatOf = repeatChoices.querySelector('input:checked')?.value || null;
            TFU.dirty = false;
            const entry = store.addMonthlyReview({ more: more.value, letGo: letGo.value, repeatOf, pause: pause.value || null });
            const pausedPlan = entry.paused ? store.getPlan(entry.paused) : null;
            if (entry.repeatOf) {
              TFU.toast('Saved. Choose a day for the repeat.');
              TFU.navigate(`#/plans/new?repeat=${encodeURIComponent(entry.repeatOf)}`);
            } else {
              TFU.toast(pausedPlan ? 'Saved. That plan is paused; resume it from Plans any time.' : 'Monthly review saved.');
              TFU.navigate('#/today');
            }
          },
        },
          h('h2', null, 'Reflect'),
          h('label', { for: 'mr-more' }, 'What would I like more of next month?'), more,
          h('label', { for: 'mr-letgo' }, 'What can I let go of?'), letGo,
          repeatChoices,
          recurring.length ? [
            h('label', { for: 'mr-pause' }, 'Pause a recurring plan that feels like an obligation', h('span', { class: 'hint' }, 'Optional. It keeps its leaves and resumes from Plans.')),
            pause] : null,
          h('div', { class: 'actions' },
            h('button', { class: 'btn primary', type: 'submit' }, 'Save review'),
            h('a', { class: 'btn quiet', href: '#/today' }, 'Skip this month')),
          h('p', { class: 'small muted' }, 'Skipping leaves your garden as it is.'))),
      history);
  }

  TFU.registerView('review', {
    live: false, // a form: never re-render under the user's cursor
    render(root, route) {
      if (route?.args[0] === 'month') return renderMonth(root);
      const today = D.dateKey();
      let end = today;
      const returnId = route?.query.get('evening');
      const evening = store.occurrences().find(o => o.id === returnId);
      if (evening) {
        // Date-only keys are parsed as UTC so the week remains stable across DST.
        const weeksBack = Math.max(0, Math.floor((Date.parse(today) - Date.parse(occurrenceDay(evening))) / (7 * 86400000)));
        end = D.addDays(today, -7 * weeksBack);
      }
      const shortDate = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
      const weekSummary = h('p', { class: 'small muted', tabindex: -1 });
      const range = h('p', { class: 'small muted', id: 'review-range', role: 'status' });
      const list = h('ol', { class: 'week' });
      const previousWeek = h('button', { type: 'button', class: 'btn small', onClick() {
        end = D.addDays(end, -7);
        refreshWeek();
        if (previousWeek.disabled) nextWeek.focus();
      } }, 'Previous week');
      const nextWeek = h('button', { type: 'button', class: 'btn small', onClick() {
        end = D.addDays(end, 7);
        refreshWeek();
        if (nextWeek.disabled) (previousWeek.disabled ? range : previousWeek).focus();
      } }, 'Next week');
      range.tabIndex = -1;
      const editor = checkinEditor((id) => {
        refreshWeek();
        document.getElementById(`edit-${id}`)?.focus();
      });

      function renderEntry(entry, day) {
        const words = entry.words.length ? entry.words.join(' & ') : 'Note';
        const when = `${fmt.day(day)} at ${fmt.time(new Date(entry.at))}`;
        return h('div', { class: 'week-entry' },
          h('p', { class: 'week-entry-copy' }, words,
            entry.note ? h('span', { class: 'muted' }, `: ${entry.note}`) : null),
          h('div', { class: 'week-entry-actions' },
            h('button', {
              class: 'btn quiet small', type: 'button', id: `edit-${entry.id}`,
              'aria-label': `Edit check-in from ${when}`, onClick() { editor.open(entry); },
            }, 'Edit'),
            h('button', {
              class: 'btn quiet small', type: 'button', 'aria-label': `Delete check-in from ${when}`,
              onClick() {
                // Undo window instead of a confirm dialog (web-design-guidelines: destructive actions).
                const removed = store.deleteCheckin(entry.id);
                refreshWeek();
                range.focus();
                TFU.toast('Check-in deleted', { action: { label: 'Undo', onClick() { store.restoreCheckin(removed); refreshWeek(); } } });
              },
            }, 'Delete')));
      }

      // Forgetting to press Done shouldn't lose the evening.
      function unmarkedEntry(item) {
        return h('div', { class: 'week-plan' },
          h('p', null, h('span', { class: 'small muted' }, item.arranged ? 'Arranged, not marked' : 'Not marked'), item.action),
          h('button', { class: 'btn link small week-repeat', type: 'button', 'aria-label': `It happened: ${item.action}, ${fmt.day(item.date)}`,
            onClick() {
              store.complete(item.id);
              refreshWeek();
              range.focus();
              TFU.toast('Marked as done', { action: { label: 'Undo', onClick() { store.undo(item.id); refreshWeek(); } } });
            } }, 'It happened'));
      }

      function refreshWeek() {
        const rows = weekRows(end).map((row) => ({ ...row, unmarked: row.day < today
          ? store.itemsForDate(row.day).filter((item) => item.status === 'pending') : [] }));
        const first = rows[0].day;
        range.textContent = shortDate.formatRange?.(D.parseKey(first), D.parseKey(end))
          || `${shortDate.format(D.parseKey(first))} – ${shortDate.format(D.parseKey(end))}`;
        previousWeek.disabled = !store.checkins().some((c) => c.date < first)
          && !reviewablePlans().some((o) => occurrenceDay(o) < first)
          // Evenings nobody marked count too.
          && !store.activePlans().some((p) => (p.rhythm === 'once' ? p.date : p.startDate) < first);
        nextWeek.disabled = end === today;
        weekSummary.textContent = summary(rows);
        list.replaceChildren(...rows.map((row) => h('li', { class: 'week-day' },
          h('time', { class: 'week-date', datetime: row.day }, fmt.day(row.day)),
          h('div', { class: 'week-items' },
            !row.plans.length && !row.entries.length && !row.unmarked.length ? h('span', { class: 'small muted' }, 'No entries') : null,
            row.plans.filter(({ o }) => !row.unmarked.some((item) => item.id === o.id)).map(plan => planEntry(plan, 'week')),
            row.unmarked.map(unmarkedEntry),
            row.entries.map((entry) => renderEntry(entry, row.day))))));
      }
      refreshWeek();

      const present = h('textarea', { id: 'rv-present', name: 'present', rows: 2, autocomplete: 'off', placeholder: 'e.g. the ten-minute walk on Tuesday…' });
      const easier = h('textarea', { id: 'rv-easier', name: 'easier', rows: 2, autocomplete: 'off', placeholder: 'e.g. the cue came while I was mid-call…' });
      const change = h('input', { type: 'text', id: 'rv-change', name: 'change', maxlength: 140, autocomplete: 'off', placeholder: 'One small change…' });
      // Unsaved-changes guard (app.js): typing marks the form dirty; saving clears it first.
      for (const field of [present, easier, change]) field.addEventListener('input', () => { TFU.dirty = true; });

      const storedReviews = store.reviews();
      const history = h('section', { class: 'review-history', hidden: !storedReviews.length },
        h('h2', null, 'Past reviews'),
        storedReviews.map((r) => h('details', { class: 'review-record' },
          h('summary', null,
            h('time', { datetime: r.date }, shortDate.format(D.parseKey(r.date))),
            h('span', null, r.change || 'No change chosen')),
          h('div', { class: 'review-record-body' },
            r.present ? h('div', null, h('h3', null, 'When I felt present'), h('p', null, r.present)) : null,
            r.easier ? h('div', null, h('h3', null, 'What helped or got in the way'), h('p', null, r.easier)) : null,
            h('button', {
              class: 'btn quiet small', type: 'button', onClick(e) {
                if (!confirm('Delete this review?')) return;
                store.deleteReview(r.id);
                e.currentTarget.closest('.review-record').remove();
                history.hidden = !store.reviews().length;
                (history.querySelector('summary') || present).focus();
                TFU.toast('Review deleted');
              },
            }, 'Delete review')))));

      root.append(
        h('header', { class: 'page-head' },
          h('div', null, h('h1', null, 'Weekly review'), h('p', null, 'Private to you, and about a minute long')),
          h('a', { class: 'btn quiet', href: '#/review/month' }, 'Monthly review')),
        h('div', { class: 'review-layout' },
          h('section', { class: 'card review-week', 'aria-labelledby': 'review-week-heading' },
            h('h2', { id: 'review-week-heading' }, 'Your week'),
            range,
            weekSummary,
            list,
            h('nav', { class: 'actions review-period', 'aria-label': 'Browse previous weeks' }, previousWeek, nextWeek)),
          h('form', {
          class: 'card review-form', onSubmit(e) {
            e.preventDefault();
            TFU.dirty = false;
            store.addReview({ present: present.value, easier: easier.value, change: change.value });
            TFU.toast(TFU.isCueChange(change.value.trim()) ? 'Saved. To move the cue itself, choose Edit plan on Today.'
              : change.value.trim() ? 'Saved. Your change will show on Today.' : 'Review saved.');
            TFU.navigate('#/today');
          },
        },
          h('h2', null, 'Reflect'),
          h('label', { for: 'rv-present' }, 'When did I feel most present?'), present,
          h('label', { for: 'rv-easier' }, 'What made it easier or harder to switch gears?'), easier,
          h('label', { for: 'rv-change' }, 'One change to try next week', h('span', { class: 'hint' }, 'Optional')),
          h('div', { class: 'chips' }, suggestions().map((s) => h('button', {
            class: 'chip', type: 'button', onClick() { change.value = s; TFU.dirty = true; change.focus(); },
          }, s))),
          change,
          h('div', { class: 'actions' },
            h('button', { class: 'btn primary', type: 'submit' }, 'Save review'),
            h('a', { class: 'btn quiet', href: '#/today' }, 'Skip this week')),
          h('p', { class: 'small muted' }, 'Skipping leaves your garden as it is.'))),
        history, editor.dialog);
    },
  });
})(window.TFU);

// plans.js: the Plans list, the plan form and onboarding templates. Owner: Claude.
// Routes: #/plans · #/plans?view=upcoming · #/plans/new[?template=key or ?repeat=occurrenceId] · #/plans/edit/<id>
(function (TFU) {
  'use strict';
  const { h, store, fmt } = TFU;
  const D = TFU.dates;

  // Editable starting points from the brief ("The first three minutes"). Plain examples, not recommendations.
  TFU.planTemplates = {
    'stop-work': {
      label: 'Stop work on time', blurb: 'Get a cue to wrap up and leave yourself a note',
      plan: { cue: 'it’s time to wrap up', action: 'write down tomorrow’s first task and close the laptop', rhythm: 'days', days: [1, 2, 3, 4, 5], time: '20:00', wrapUp: 10, planB: 'make two cups of tea and sit together for ten minutes' },
    },
    'take-lead': {
      label: 'Take the lead on plans', blurb: 'Suggest a time and take care of the arrangements',
      plan: { cue: 'we’re both free on Sunday evening', action: 'take a walk together at the time we agreed', rhythm: 'weekly', weekday: 0, time: '19:00', wrapUp: 0, planB: 'have a cup of tea together instead' },
    },
    distance: {
      label: 'Stay in touch from afar', blurb: 'Make time for a call or a voice note',
      plan: { cue: 'I plug in my laptop after my shift', action: 'send the voice note we agreed on', rhythm: 'daily', time: '22:00', wrapUp: 10, planB: 'send a one-line message and suggest a time tomorrow' },
    },
  };

  // "Monday to Friday", or short names such as "Tue, Thu".
  function describeDays(days) {
    if (days.join() === '1,2,3,4,5') return `${fmt.weekday(1)} to ${fmt.weekday(5)}`;
    return [1, 2, 3, 4, 5, 6, 0].filter((n) => days.includes(n)).map((n) => fmt.weekday(n).slice(0, 3)).join(', ');
  }

  function describeRhythm(p) {
    const time = fmt.time(D.at(D.dateKey(), p.time));
    switch (p.rhythm) {
      case 'once': return `${fmt.day(p.date)} at ${time}`;
      case 'daily': return `Every day at ${time}`;
      case 'days': return `${describeDays(p.days)} at ${time}`;
      case 'weekly': return `Every ${fmt.weekday(p.weekday)} at ${time}`;
      case 'monthly': return `Monthly on the ${fmt.ordinal(p.dayOfMonth)} at ${time}`;
      default: return time;
    }
  }

  TFU.arrangementToggle = (item, label, descriptionId = null) => {
    const id = `arranged-${item.id}`;
    return h('label', { class: 'setting-toggle', for: id },
      h('input', {
        type: 'checkbox', id, checked: item.arranged, 'aria-describedby': descriptionId,
        onChange(e) {
          store.setArranged(item.id, e.currentTarget.checked);
          document.getElementById(id)?.focus({ preventScroll: true });
        },
      }),
      h('span', null, label));
  };

  const removedUrl = '#/plans?view=removed';

  function planHeader(root, view) {
    root.append(
      h('header', { class: 'page-head' },
        h('div', null, h('h1', null, 'Plans')),
        h('a', { class: 'btn primary', href: '#/plans/new' }, 'New plan')),
      h('nav', { class: 'plan-nav', 'aria-label': 'Plan views' },
        h('a', { href: '#/plans', 'aria-current': view === 'manage' ? 'page' : null }, 'Manage plans'),
        h('a', { href: '#/plans?view=upcoming', 'aria-current': view === 'upcoming' ? 'page' : null }, 'Upcoming'),
        h('a', { href: removedUrl, 'aria-current': view === 'removed' ? 'page' : null }, 'Removed')));
  }

  function moveOccasion(item) {
    const dialog = h('dialog', {
      class: 'edit-dialog move-dialog', 'aria-labelledby': 'move-title', onClose() { dialog.remove(); },
    },
      h('h2', { id: 'move-title' }, item.plan.rhythm === 'once' ? 'Move this plan' : 'Move this occasion'),
      h('p', null, item.action),
      item.plan.rhythm !== 'once' ? h('p', { class: 'small muted' }, 'Other dates stay as planned.') : null,
      TFU.rescheduleForm(item, () => dialog.close(), (date) => {
        // Saving rebuilds the agenda. Follow the occasion even when it leaves the visible range.
        const button = document.getElementById(`move-${item.id}`);
        if (button) button.focus();
        else TFU.navigate(`#/plans?view=upcoming&from=${date}`);
      }, true));
    document.getElementById('view').append(dialog);
    dialog.showModal();
  }

  function agendaEntry(item, shownOnToday) {
    const heading = `agenda-${item.id}`;
    const time = D.at(item.date, item.time);
    // From the list, the focus goes to the day: the button that was pressed has gone.
    const change = (act, message, action) => {
      act(item.id);
      TFU.focusPage(`agenda-day-${item.date}`);
      TFU.toast(message, action);
    };
    if (item.status === 'skipped') {
      return h('li', { class: 'agenda-item' },
        TFU.clockTime(time),
        h('div', { class: 'agenda-action' }, h('h3', { id: heading, class: 'strike' }, item.action), h('p', { class: 'small muted agenda-cue' }, 'Skipped')),
        h('div', { class: 'agenda-actions' }, h('button', {
          class: 'btn small', type: 'button', 'aria-label': `Undo skipping ${item.action} on ${fmt.day(item.date)}`,
          onClick() { change(store.undo, 'That plan is open again.'); },
        }, 'Undo')));
    }
    const cue = store.cueTime(item);
    const cueDay = D.dateKey(cue);
    const reminder = new URLSearchParams({ reminder: item.id, date: item.date });
    const action = shownOnToday
      ? h('a', { class: 'btn small', href: `#/today?plan=${encodeURIComponent(item.id)}`, 'aria-label': `Open on Today: ${item.action}` }, 'Open')
      : h('a', { class: 'btn small', href: `#/plans/edit/${encodeURIComponent(item.plan.id)}`, 'aria-label': `${item.plan.rhythm === 'once' ? 'Edit plan' : 'Edit all dates'}: ${item.action}` }, item.plan.rhythm === 'once' ? 'Edit plan' : 'Edit all dates');
    return h('li', { class: 'agenda-item' },
      TFU.clockTime(time),
      h('div', { class: 'agenda-action' },
        h('h3', { id: heading }, item.action),
        item.occ?.when ? h('p', { class: 'small muted agenda-cue' },
          item.scheduledDate === item.date ? 'Time changed' : `Moved from ${fmt.day(item.scheduledDate)}`) : null,
        item.plan.wrapUp ? h('p', { class: 'small muted agenda-cue' }, 'Wrap up ',
          TFU.clockTime(cue, { day: cueDay !== item.date ? fmt.day(cueDay) : null })) : null,
        store.canArrange(item.plan) ? TFU.arrangementToggle(item, 'Arranged', heading) : null),
      h('div', { class: 'agenda-actions' },
        h('div', { class: 'row' }, action, h('button', {
          class: 'btn small', type: 'button', id: `move-${item.id}`, 'aria-haspopup': 'dialog',
          'aria-label': `Move ${item.action} on ${fmt.day(item.date)}`, onClick() { moveOccasion(item); },
        }, 'Move'), item.plan.rhythm === 'once' ? null : h('button', {
          class: 'btn small', type: 'button', 'aria-label': `Skip ${item.action} on ${fmt.day(item.date)}`,
          onClick() { change(store.skip, 'Skipped for that day only', { action: { label: 'Undo', onClick() { store.undo(item.id); } } }); },
        }, 'Skip')),
        h('a', { href: `#/settings?${reminder}`, class: 'small muted', 'aria-label': `Calendar reminder: ${item.action}` }, 'Calendar reminder')));
  }

  function agendaDay(day, today) {
    return /^\d{4}-\d{2}-\d{2}$/.test(day) && day >= today &&
      day <= '9999-12-18' && D.dateKey(D.parseKey(day)) === day;
  }

  function renderAgenda(root, query) {
    const now = new Date();
    const today = D.dateKey(now);
    const onToday = new Set(store.itemsCuedOn(today).map((item) => item.id));
    const requested = query.get('from');
    const start = agendaDay(requested, today) ? requested : today;
    const last = D.addDays(start, 13);
    const next = store.nextItemAfter(last);
    const href = (day) => '#/plans?view=upcoming' + (day > today ? `&from=${day}` : '');
    const dates = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
    const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'short' });
    const monthYear = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
    const strip = h('div', { class: 'agenda-strip' });
    root.append(h('nav', { class: 'agenda-range', 'aria-label': 'Agenda dates' },
      h('strong', null, dates.formatRange(D.parseKey(start), D.parseKey(last))),
      start > today ? h('a', { href: href(today) }, 'Today') : null,
      D.addDays(start, -14) > today ? h('a', { href: href(D.addDays(start, -14)) }, 'Previous 14 days') : null,
      next ? h('a', { href: href(D.addDays(last, 1)) }, 'Next 14 days') : null), strip);
    root.append(h('p', { class: 'agenda-hint small muted' }, 'Choose an open date to add a plan. Underlined dates already have one.'));
    let hasRows = false;
    for (let offset = 0; offset < 14; offset++) {
      const day = D.addDays(start, offset);
      const date = D.parseKey(day);
      const listed = store.itemsForDate(day).filter((item) => item.status !== 'done' && D.at(item.date, item.time) >= now);
      const items = listed.filter((item) => item.status === 'pending');
      const id = `agenda-day-${day}`;
      const what = items.length ? `${items.length} ${items.length === 1 ? 'plan' : 'plans'}` : 'add a plan';
      const jump = items.length ? { type: 'button', onClick() {
        const heading = document.getElementById(id);
        heading.focus({ preventScroll: true });
        heading.scrollIntoView({ block: 'start' });
      } } : { href: `#/plans/new?date=${day}&from=${start}` };
      strip.append(h(items.length ? 'button' : 'a', {
        ...jump, 'aria-label': `${weekday.format(date)} ${date.getDate()}, ${monthYear.format(date)}, ${what}`, 'aria-current': day === today ? 'date' : null,
      }, h('span', null, weekday.format(date)), h('b', null, date.getDate())));
      if (!listed.length) continue;
      hasRows = true;
      root.append(h('section', { class: 'agenda-day', 'aria-labelledby': id },
        h('h2', { id, tabindex: '-1' }, h('time', { datetime: day }, fmt.day(day))),
        h('a', { class: 'btn link small', href: `#/plans/new?date=${day}&from=${start}`, 'aria-label': `Add a plan for ${dates.format(date)}` }, 'Add a plan'),
        h('ol', { class: 'agenda-list' }, listed.map((item) => agendaEntry(item, onToday.has(item.id))))));
    }

    if (hasRows) return;
    root.append(h('section', { class: 'card rest' },
      h('h2', null, start === today ? 'Nothing planned in the next two weeks' : 'Nothing planned for these dates'),
      next ? h('p', { class: 'muted' }, 'Next plan: ', h('a', { href: href(next.date) }, next.action),
        ' on ', TFU.clockTime(D.at(next.date, next.time), { day: dates.format(D.parseKey(next.date)) }))
        : h('a', { href: '#/plans/new' }, 'Create a plan')));
  }

  // ---------- list ----------
  function recoveryActions(plan) {
    return h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'btn small', 'aria-label': `Restore: ${plan.action}`, onClick() {
        store.unarchivePlan(plan.id);
        document.querySelector('.plan-nav [aria-current]')?.focus();
        TFU.toast(plan.paused ? 'Restored to Plans, still paused.' : 'Restored to Plans.');
      } }, 'Restore'),
      h('a', { class: 'btn quiet small', href: `#/plans/new?copy=${encodeURIComponent(plan.id)}`, 'aria-label': `Use for a new date: ${plan.action}` }, 'Use for a new date'));
  }

  let pastOpen = false; // kept while the app is open, so removing one doesn't fold the list

  function renderList(root, removed) {
    const all = store.plans().filter((p) => Boolean(p.archived) === removed).map(store.planForDisplay);

    if (removed) {
      root.append(h('p', { class: 'removed-help muted' }, all.length
        ? 'Restore the original schedule or start a new plan for another day. Your notes stay with the original.'
        : 'No removed plans. Plans you remove will appear here.'));
      if (!all.length) return;
    }

    if (!all.length) {
      root.append(h('div', { class: 'card rest' },
        TFU.planSentence('', ''),
        h('p', { class: 'small muted', style: 'margin-top:8px' }, 'Start with one small thing. ', store.plans().length ? h('a', { href: '#/plans/new' }, 'Create a plan') : h('a', { href: '#/today' }, 'See examples'))));
      return;
    }

    const arrangeable = new Set(all.filter((p) => !removed && store.canArrange(p) && !p.paused).map((p) => p.id));
    const upcoming = new Map();
    const today = D.dateKey();
    const soon = Array.from({ length: 8 }, (_, offset) => D.addDays(today, offset));
    const dated = all.filter((p) => p.rhythm === 'once' && p.date >= today).map((p) => p.date);
    for (const day of new Set([...soon, ...dated])) {
      for (const item of store.itemsForDate(day)) {
        if (item.status === 'pending' && arrangeable.has(item.plan.id) && !upcoming.has(item.plan.id)) {
          upcoming.set(item.plan.id, item);
        }
      }
    }

    // One-off plans that are over would push the current ones down, so they're folded away, newest first.
    const isPast = (p) => !removed && p.rhythm === 'once' && p.date < today;
    const past = all.filter(isPast).sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
    const row = (p) => h('article', { class: 'plan-row' },
      h('div', { class: 'plan-when' },
        h('div', null, describeRhythm(p).replace(/ at .*$/, '')),
        TFU.clockTime(D.at(p.rhythm === 'once' ? p.date : today, p.time)),
        p.paused ? h('div', null, h('span', { class: 'pill' }, 'Paused')) : null),
      h('div', null,
        TFU.planSentence(p.cue, p.action, { tag: 'h2' }),
        // One fact a line (Hallmark 63: no middle-dot meta strings).
        h('div', { class: 'details' },
          h('p', null, p.wrapUp ? `Wrap-up cue ${p.wrapUp} min before` : 'No wrap-up cue'),
          p.planB ? h('p', null, `Plan B: ${p.planB}`) : null,
          p.rhythm === 'monthly' && p.nextIdea ? h('p', { class: 'plan-idea' }, `Idea for next time: ${p.nextIdea}`) : null),
        upcoming.has(p.id) ? TFU.arrangementToggle(upcoming.get(p.id), `Arranged for ${fmt.day(upcoming.get(p.id).date).replace(/^T(?=oday|omorrow)/, 't')}`) : null,
        removed ? recoveryActions(p) : h('div', { class: 'actions' },
          h('a', { class: 'btn quiet small', href: `#/plans/edit/${encodeURIComponent(p.id)}`, 'aria-label': `Edit: ${p.action}` }, 'Edit'),
          isPast(p) ? h('a', { class: 'btn quiet small', href: `#/plans/new?copy=${encodeURIComponent(p.id)}`, 'aria-label': `Use for a new date: ${p.action}` }, 'Use for a new date')
          : h('button', { class: 'btn quiet small', type: 'button', id: `pause-${p.id}`, 'aria-label': `${p.paused ? 'Resume' : 'Pause'}: ${p.action}`, onClick() {
            const pause = !p.paused;
            store.setPaused(p.id, pause);
            TFU.toast(pause ? 'Paused until you resume it' : 'Resumed');
          } }, p.paused ? 'Resume' : 'Pause'),
          h('button', {
            class: 'btn quiet small', type: 'button', 'aria-label': `Remove: ${p.action}`, onClick() {
              // Undo window instead of a confirm dialog. Earned leaves stay either way (archive, not delete).
              store.archivePlan(p.id);
              TFU.toast('Plan removed. Your leaves stay.', { action: { label: 'Undo', onClick() { store.unarchivePlan(p.id); } } });
            },
          }, 'Remove'))));
    const current = all.filter((p) => !isPast(p));
    const input = h('input', { type: 'search', id: 'plan-search', 'aria-label': 'Search plans',
      placeholder: 'Search plans', autocomplete: 'off', 'data-keep-draft': true });
    const count = h('output', { for: input.id });
    const currentList = current.length ? h('div', { class: 'card plan-list' }, current.map(row))
      : h('p', { class: 'muted' }, 'No current plans. ', h('a', { href: '#/plans/new' }, 'Create a plan'));
    root.append(h('div', { class: 'plan-search', role: 'search' }, input, count), currentList);

    // Capture the user's choice before the native toggle. Search opens matches temporarily.
    const summary = h('summary', { onClick() {
      if (!input.value.trim()) pastOpen = !history.open;
    } });
    const history = h('details', { class: 'past-plans' }, summary,
      h('div', { class: 'card plan-list' }, past.map(row)));
    if (past.length) root.append(history);

    // Search only the plan fields, never private check-ins or the text of action buttons.
    const rows = root.querySelectorAll('.plan-row');
    const index = current.concat(past).map(p =>
      [p.action, p.cue, p.planB, p.nextIdea, describeRhythm(p)].join(' ').toLocaleLowerCase());
    function filterPlans() {
      const term = input.value.trim().toLocaleLowerCase();
      let matches = 0, pastMatches = 0;
      rows.forEach((element, i) => {
        element.hidden = !index[i].includes(term);
        if (!element.hidden) {
          matches++;
          if (i >= current.length) pastMatches++;
        }
      });
      currentList.hidden = term !== '' && matches === pastMatches;
      history.hidden = pastMatches === 0;
      history.open = term ? pastMatches > 0 : pastOpen;
      summary.textContent = 'Past plans (' + pastMatches + ')';
      count.textContent = !matches ? 'No matches' : term ? matches + ' of ' + all.length
        : all.length === 1 ? '1 plan' : all.length + ' plans';
    }
    input.addEventListener('input', filterPlans);
    filterPlans();
  }

  // ---------- form ----------
  function field(label, input, hint) {
    input.id = input.id || 'f-' + input.name;
    return h('div', null, h('label', { for: input.id }, label, hint ? h('span', { class: 'hint' }, hint) : null), input); // .hint sits on its own line
  }
  function select(name, options, current) {
    return h('select', { name }, options.map(([v, l]) => h('option', { value: String(v), selected: String(v) === String(current) }, l)));
  }

  function renderForm(root, plan, isNew, { repeatOf = null, copying = false, from = null, repeatReturn = '#/garden', editReturn = '#/plans' } = {}) {
    // Made to repeat, a dated plan keeps its day: Friday's dinner becomes every Friday's.
    const dated = plan.rhythm === 'once' && D.parseKey(plan.date);
    const p = {
      cue: '', action: '', rhythm: 'daily', days: [1, 2, 3, 4, 5], date: D.dateKey(), weekday: new Date().getDay(),
      dayOfMonth: new Date().getDate(), time: '20:00', wrapUp: 10, planB: '', ...plan,
      ...(dated && { weekday: dated.getDay(), dayOfMonth: dated.getDate(), days: [dated.getDay()] }),
    };
    // Made a one-off, a repeating plan starts from its next evening, wherever that was moved to.
    let next = p;
    if (p.rhythm !== 'once' && !isNew) {
      const moved = store.occurrences().filter((o) => o.planId === p.id && o.status === 'pending' && o.when).map((o) => o.when);
      next = [store.previewSlot(p), ...moved].filter((slot) => D.at(slot.date, slot.time) >= new Date())
        .sort((a, b) => D.at(a.date, a.time) - D.at(b.date, b.time))[0];
      p.date = next.date;
    }

    const cue = h('input', { type: 'text', name: 'cue', value: p.cue, required: true, maxlength: 140, autocomplete: 'off', placeholder: 'I plug in my laptop…' });
    const action = h('input', { type: 'text', name: 'action', value: p.action, required: true, maxlength: 200, autocomplete: 'off', placeholder: 'call at the time we agreed…' });
    const rhythm = select('rhythm', [['daily', 'Every day'], ['days', 'On certain days'], ['weekly', 'Every week'], ['monthly', 'Every month'], ['once', 'Just once']], p.rhythm);
    const dateF = field('Day', h('input', { type: 'date', name: 'date', value: p.date }));
    const weekdayF = field('Day of the week', select('weekday', [1, 2, 3, 4, 5, 6, 0].map((i) => [i, fmt.weekday(i)]), p.weekday));
    const domF = field('Day of the month', select('dayOfMonth', Array.from({ length: 31 }, (_, i) => [i + 1, fmt.ordinal(i + 1)]), p.dayOfMonth),
      'short months use their last day');
    const daysF = h('fieldset', { class: 'day-choices' }, h('legend', null, 'Days'),
      [1, 2, 3, 4, 5, 6, 0].map((i) => h('label', { class: 'setting-toggle' },
        h('input', { type: 'checkbox', name: 'days', value: String(i), checked: p.days.includes(i) }), fmt.weekday(i))));
    const chosenDays = () => new FormData(form).getAll('days').map(Number);
    const whenSlot = h('div');
    function syncRhythm() {
      whenSlot.replaceChildren({ once: dateF, days: daysF, weekly: weekdayF, monthly: domF }[rhythm.value] || '');
    }
    // The time follows too, unless another one has been typed.
    let wasOnce = p.rhythm === 'once';
    rhythm.addEventListener('input', () => {
      const once = rhythm.value === 'once';
      const [from, to] = once ? [p, next] : [next, p];
      const switched = once !== wasOnce;
      wasOnce = once;
      if (switched && form.elements.time.value === from.time) form.elements.time.value = to.time;
    });
    rhythm.addEventListener('input', syncRhythm);
    rhythm.addEventListener('change', syncRhythm);
    syncRhythm();

    // Live preview of the signature sentence as the two blanks are typed.
    const preview = h('div', { class: 'sentence-preview', 'aria-hidden': 'true' });
    const syncPreview = () => preview.replaceChildren(TFU.planSentence(cue.value.trim(), action.value.trim()));
    cue.addEventListener('input', syncPreview);
    action.addEventListener('input', syncPreview);
    syncPreview();

    const schedule = h('div', { class: 'schedule-preview', role: 'status', 'aria-atomic': 'true' });
    function showSchedule() {
      const inputs = form.elements;
      const time = inputs.time.value;
      const date = inputs.date?.value;
      schedule.replaceChildren();
      if (!time || (rhythm.value === 'once' && !/^\d{4}-\d{2}-\d{2}$/.test(date))) return;
      const days = chosenDays();
      if (rhythm.value === 'days' && !days.length) return;
      const draft = {
        id: isNew ? null : p.id, startDate: !isNew && dated && plan.date > D.dateKey() ? plan.date : p.startDate, rhythm: rhythm.value, time, date, days,
        weekday: Number(inputs.weekday?.value), dayOfMonth: Number(inputs.dayOfMonth?.value),
        wrapUp: Number(inputs.wrapUp.value),
      };
      const now = new Date();
      const slot = store.previewSlot(draft, now);
      if (!slot) {
        schedule.textContent = D.at(date, time) < now ? 'That time has passed.' : 'This occasion was moved or already recorded.';
        return;
      }
      const start = D.at(slot.date, time);
      const cueAt = store.cueTime(slot);
      const stamp = (label, instant) => h('div', null, h('span', null, label),
        TFU.clockTime(instant, { day: fmt.day(D.dateKey(instant)), zone: true }));
      if (draft.wrapUp) schedule.append(stamp('Wrap up', cueAt));
      schedule.append(stamp('Plan starts', start));
      const conflicts = store.itemsForDate(slot.date).filter((item) =>
        item.plan.id !== draft.id && item.status === 'pending' && item.time === time);
      const warn = (message) => schedule.append(h('p', null, message));
      if (p.paused) warn('This plan is paused. Resume it in Plans to use this schedule.');
      else if (cueAt < now) warn('The wrap-up time has already passed.');
      if (conflicts.length) warn(`Also at this time: ${conflicts.map((item) => item.action).join(', ')}`);
    }
    const error = h('p', { class: 'error', role: 'alert' });
    // A problem shows right under its field, because focusing the field can scroll the Save button out of sight.
    const problem = h('p', { class: 'error', id: 'plan-problem', role: 'alert' });
    function clearProblem() {
      form.querySelector('[aria-invalid]')?.removeAttribute('aria-invalid');
      problem.remove();
    }
    function fail(input, message) {
      clearProblem();
      problem.textContent = message;
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', problem.id);
      (input.closest('fieldset')?.lastElementChild || input).after(problem);
      input.focus();
    }
    const form = h('form', {
      class: 'plan-editor',
      novalidate: true,
      onSubmit(e) {
        e.preventDefault();
        const data = Object.fromEntries(new FormData(form).entries());
        if (!data.cue.trim() || !data.action.trim()) return data.cue.trim() ? fail(action, 'Add what you’ll do.') : fail(cue, 'Add when this happens.');
        if (!/^\d{2}:\d{2}$/.test(data.time || '')) return fail(form.elements.time, 'Choose a time for the plan.');
        if (data.rhythm === 'once' && !/^\d{4}-\d{2}-\d{2}$/.test(data.date || '')) return fail(form.elements.date, 'Choose a day for this one-off plan.');
        if (data.rhythm === 'once' && (isNew || data.date !== p.date || data.time !== p.time || p.rhythm !== 'once')
            && D.at(data.date, data.time) < new Date()) {
          return fail(data.date < D.dateKey() ? form.elements.date : form.elements.time, 'Choose a future day and time for this plan.');
        }
        const days = chosenDays();
        if (data.rhythm === 'days' && !days.length) return fail(daysF.querySelector('input'), 'Choose at least one day.');
        try {
          const save = () => store.savePlan({ ...data, days, id: isNew ? undefined : p.id, repeatOf }, { editActualSlot: true });
          if (isNew) save(); else TFU.reminders.move(p.id, save);
          TFU.dirty = false;
          TFU.toast(isNew ? 'Plan saved' : 'Changes saved');
          TFU.navigate(from ? '#/plans?view=upcoming&from=' + (data.date || from) : isNew ? '#/today' : editReturn);
        } catch (err) { error.textContent = err.message; }
      },
    },
      preview,
      h('div', { class: 'card form-section' },
        h('h2', null, 'Your plan'),
        h('div', { class: 'sentence-field' },
          h('label', { for: 'f-cue' }, 'When'), Object.assign(cue, { id: 'f-cue' }),
          h('label', { for: 'f-action' }, 'I’ll'), Object.assign(action, { id: 'f-action' })),
        h('p', { class: 'small muted', style: 'margin-top:12px' }, '“When” is your own signal, like “dinner is cleared”. The app reminds you at the time you set below.')),
      h('div', { class: 'card form-section' },
        h('h2', null, 'Schedule'),
        h('div', { class: 'inline-fields' },
          field('How often', rhythm),
          field('Time', h('input', { type: 'time', name: 'time', value: p.time, required: true }))),
        whenSlot,
        field('Remind me to wrap up', select('wrapUp', [[0, 'None'], [5, '5 minutes before'], [10, '10 minutes before'], [15, '15 minutes before'], [30, '30 minutes before'], [45, '45 minutes before'], [60, '1 hour before']], p.wrapUp),
          'A heads-up to finish what you’re doing'), schedule),
      h('div', { class: 'card form-section' },
        h('h2', null, 'If the evening changes'),
        field('Plan B', h('input', { type: 'text', name: 'planB', value: p.planB, maxlength: 200, autocomplete: 'off', placeholder: 'a ten-minute call instead…' }),
          'Optional. A smaller version that keeps the point.')),
      error,
      h('div', { class: 'actions' },
        h('button', { class: 'btn primary', type: 'submit' }, isNew ? 'Save plan' : 'Save changes'),
        h('a', { class: 'btn quiet', href: from ? '#/plans?view=upcoming&from=' + from : copying ? (copying === 'Removed' ? removedUrl : '#/plans') : repeatOf ? repeatReturn : isNew ? '#/today' : editReturn }, 'Cancel')));

    form.addEventListener('input', () => { TFU.dirty = true; clearProblem(); });
    schedule.parentElement.addEventListener('input', showSchedule);
    rhythm.addEventListener('change', showSchedule);
    showSchedule();

    root.append(h('header', { class: 'page-head' },
      h('div', null, h('h1', null, isNew ? 'New plan' : 'Edit plan'),
        h('p', null, copying ? `Choose another date. The original stays in ${copying}.`
          : repeatOf ? 'Choose a new day and time for this moment' : 'One small, concrete plan works better than a big intention'))), form);
    cue.focus();
  }

  TFU.registerView('plans', {
    live: (route) => !route.args.length, // never re-render a form while the user is typing
    render(root, route) {
      const [mode, id] = route.args;
      if (mode === 'new') {
        const date = route.query.get('date');
        const from = route.query.get('from');
        const today = D.dateKey();
        if (route.query.get('timeTogether') === '1') {
          return renderForm(root, { rhythm: 'once', date: D.addDays(today, 1),
            cue: 'we’re both free', action: 'spend time together' }, true);
        }
        if (agendaDay(date, today) && agendaDay(from, today)) {
          return renderForm(root, { rhythm: 'once', date }, true, { from });
        }
        const source = store.getPlan(route.query.get('copy'));
        if (source) {
          const { cue, action, time, wrapUp, planB } = store.planForDisplay(source);
          return renderForm(root, {
            cue, action, time, wrapUp, planB, rhythm: 'once', date: D.addDays(D.dateKey(), 1),
          }, true, { copying: source.archived ? 'Removed' : 'Past plans' });
        }
        const repeatOf = route.query.get('repeat');
        const completed = repeatOf && store.completedPlan(repeatOf);
        if (completed) {
          const sourceView = route.query.get('source');
          const repeatReturn = sourceView === 'week' ? `#/review?evening=${encodeURIComponent(repeatOf)}`
            : sourceView === 'month' ? '#/review/month'
            : sourceView === 'today' ? '#/today' : '#/garden';
          return renderForm(root, { ...completed, rhythm: 'once', date: D.addDays(D.dateKey(), 1) }, true, { repeatOf, repeatReturn });
        }
        const t = TFU.planTemplates[route.query.get('template')];
        return renderForm(root, t ? t.plan : {}, true);
      }
      if (mode === 'edit') {
        let planId;
        try {
          planId = decodeURIComponent(id || '');
        } catch {
          // A truncated edit link can contain an incomplete percent escape.
        }
        const plan = store.getPlan(planId);
        if (plan) {
          const selected = route.query.get('plan');
          const editReturn = route.query.get('source') === 'today'
            ? (selected ? '#/today?plan=' + encodeURIComponent(selected) : '#/today')
            : '#/plans';
          return renderForm(root, store.planForDisplay(plan), false, { editReturn });
        }
      }
      const requested = route.query.get('view');
      const view = ['upcoming', 'removed'].includes(requested) ? requested : 'manage';
      planHeader(root, view);
      if (view === 'upcoming') renderAgenda(root, route.query);
      else renderList(root, view === 'removed');
    },
  });
})(window.TFU);

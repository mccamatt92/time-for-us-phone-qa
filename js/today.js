// today.js: the Today screen and first-run onboarding. Owner: Claude.
// Today opens on the next plan, a dusk photograph, and the time until the plan.
// Pending items never disappear when a reminder is dismissed, so a missed cue is always recoverable here.
(function (TFU) {
  'use strict';
  const { h, store, fmt } = TFU;
  const D = TFU.dates;
  const MIN = 60000;
  const recentPlanWindow = 15 * MIN;

  const SCENE_PHOTO = 'assets/dusk-desk.jpg';

  function anchors(item) {
    const start = D.at(item.date, item.time).getTime();
    const cue = item.plan.wrapUp ? store.cueTime(item).getTime() : start - 15 * MIN;
    return [cue - 180 * MIN, cue, start, start + 120 * MIN];
  }

  // Short status: what to do about the next plan, right now.
  function status(item, now) {
    const t = now.getTime();
    const start = D.at(item.date, item.time).getTime();
    const cue = store.cueTime(item).getTime();
    const today = D.dateKey(now);
    if (item.date !== today && D.dateKey(new Date(cue)) !== today) return `${fmt.day(item.date)} at ${fmt.time(new Date(start))}`;
    if (item.plan.wrapUp && t < cue) return `Wrap up in ${fmt.minutes((cue - t) / MIN)}`;
    if (t < start) return item.plan.wrapUp ? 'Time to wrap up' : `In ${fmt.minutes((start - t) / MIN)}`;
    if (t < start + 120 * MIN) return 'It’s time';
    return 'Earlier today. Still worth doing?';
  }

  function duskScene(item, { now = () => new Date(), label = 'Next plan' } = {}) {
    const [opening, cue, start, end] = anchors(item);
    const pos = (t) => Math.min(1, Math.max(0, (t - opening) / (end - opening)));
    const statusEl = h('p', { class: 'dusk-status' });
    const dates = h('dl', { class: 'dusk-times' });

    function addTime(name, value) {
      const date = new Date(value);
      const day = D.dateKey(date);
      dates.append(h('div', null, h('dt', null, name), h('dd', null,
        TFU.clockTime(date, { day: day !== D.dateKey(now()) ? fmt.day(day) : null, zone: true }))));
    }
    if (item.plan.wrapUp) addTime('Wrap up', cue);
    addTime('Plan', start);

    const mark = (value) => h('span', { class: 'dusk-mark', style: '--mark: ' + pos(value) });
    const el = h('section', { class: 'dusk', 'aria-labelledby': 'dusk-sentence' },
      h('div', { class: 'dusk-copy' },
        h('h2', { class: 'dusk-label' }, item.usedPlanB ? 'Plan B' : label),
        TFU.planSentence(item.plan.cue, item.action, { id: 'dusk-sentence', tabindex: -1 }),
        item.plan.rhythm === 'monthly' && item.plan.nextIdea
          ? h('p', { class: 'dusk-idea' }, h('span', { class: 'muted' }, 'Your idea from last time: '), item.plan.nextIdea) : null,
        statusEl),
      h('div', { class: 'dusk-window', 'aria-hidden': 'true' },
        h('img', { class: 'scene-photo', src: SCENE_PHOTO, alt: '', width: 1200, height: 1500, fetchpriority: 'high',
          onError(e) { e.currentTarget.hidden = true; },
        })),
      h('div', { class: 'dusk-schedule' },
        h('div', { class: 'dusk-timeline', 'aria-hidden': 'true' },
          item.plan.wrapUp ? h('span', { class: 'dusk-wrap-window', style: `--start:${pos(cue)};--span:${pos(start) - pos(cue)}` }) : null,
          item.plan.wrapUp ? mark(cue) : null, mark(start)),
        dates));

    function tick() {
      const n = now();
      const t = n.getTime();
      el.dataset.phase = t < cue ? 'waiting' : t < start ? 'wrap-up' : t < end ? 'plan' : 'late';
      el.style.setProperty('--progress', pos(t));
      statusEl.textContent = status(item, n);
    }
    tick();
    return { el, tick };
  }

  // ---------- controls under the scene ----------
  TFU.rescheduleForm = function (item, onCancel, onMoved = focusNextPlan, fromAgenda = false) {
    const now = new Date();
    const later = new Date(now.getTime() + 60 * MIN);
    later.setMinutes(later.getMinutes() < 30 ? 30 : 60, 0, 0);
    const pad = (n) => String(n).padStart(2, '0');
    const dateIn = h('input', { type: 'date', id: 'rs-date', name: 'date', value: D.dateKey(later), required: true, min: D.dateKey(now) });
    const timeIn = h('input', { type: 'time', id: 'rs-time', name: 'time', value: `${pad(later.getHours())}:${pad(later.getMinutes())}`, required: true });
    if (fromAgenda) {
      dateIn.value = item.date;
      timeIn.value = item.time;
    }
    const regular = D.at(item.scheduledDate, item.plan.time);
    const canReturn = item.occ?.when && regular > now && store.isDue(item.plan, item.scheduledDate);
    const preview = h('div', { class: 'move-preview', role: 'status' });
    const submit = h('button', { class: 'btn primary', type: 'submit' }, 'Move it');
    function update() {
      const date = dateIn.value, time = timeIn.value;
      preview.replaceChildren();
      submit.disabled = true;
      if (!date || !time) return;
      const start = D.at(date, time);
      if (date.length !== 10 || D.dateKey(start) !== date || start.getHours() !== Number(time.slice(0, 2))) {
        preview.textContent = 'Choose a valid local date and time.';
        return;
      }
      if (start <= new Date()) {
        preview.textContent = 'Choose a time in the future.';
        return;
      }
      submit.disabled = date === item.date && time === item.time;
      if (item.plan.wrapUp) {
        const cue = store.cueTime({ date, time, plan: item.plan });
        preview.append('Wrap up ', TFU.clockTime(cue, { day: fmt.day(D.dateKey(cue)), zone: true }));
      }
      const clash = store.itemsForDate(date).find((other) =>
        other.id !== item.id && other.status === 'pending' && other.time === time);
      if (clash) preview.append(h('p', null, `Also at this time: ${clash.action}`));
    }
    update();
    return h('form', {
      class: 'reschedule',
      onInput: update,
      onSubmit(e) {
        e.preventDefault();
        update();
        if (submit.disabled) return;
        store.reschedule(item.id, dateIn.value, timeIn.value);
        onMoved(dateIn.value);
        TFU.toast(`Moved to ${fmt.day(dateIn.value)} at ${fmt.time(D.at(dateIn.value, timeIn.value))}`);
      },
    },
      h('div', { class: 'inline-fields' },
        h('div', null, h('label', { for: 'rs-date' }, 'Day'), dateIn),
        h('div', null, h('label', { for: 'rs-time' }, 'Time'), timeIn)),
      canReturn ? h('button', {
        type: 'button', class: 'btn small', onClick() {
          dateIn.value = item.scheduledDate;
          timeIn.value = item.plan.time;
          update();
          submit.focus();
        },
      }, `Use scheduled time · ${fmt.day(item.scheduledDate)} at ${fmt.time(regular)}`) : null,
      preview,
      h('div', { class: 'actions' },
        submit,
        h('button', { class: 'btn quiet', type: 'button', onClick: onCancel }, 'Cancel')));
  };

  function focusNextPlan() {
    const title = document.getElementById('dusk-sentence') || document.getElementById('today-summary');
    title?.focus();
  }

  // This week's experiment from the weekly review (X1). Ticking it on an occasion you then complete
  // earns "Found My Rhythm", whether or not the change helped.
  function changeToggle(item) {
    const review = store.activeChange();
    if (!review) return null;
    const box = h('input', {
      type: 'checkbox', id: 'tried-change', checked: !!(item.occ && item.occ.triedChange === review.id),
      onChange(e) { store.setTriedChange(item.id, e.currentTarget.checked ? review.id : null); },
    });
    return h('label', { class: 'setting-toggle change-toggle', for: 'tried-change' }, box,
      h('span', null, 'Trying this week’s change: ', h('strong', null, review.change)));
  }

  function controls(item) {
    const slot = h('div');
    const noteId = 'note-' + item.id.replace(/[^a-z0-9]/gi, '');
    const toggle = h('button', {
      class: 'btn', type: 'button', 'aria-expanded': 'false', onClick() {
        const open = slot.childElementCount > 0;
        slot.replaceChildren();
        toggle.setAttribute('aria-expanded', String(!open));
        if (!open) {
          slot.append(TFU.rescheduleForm(item, () => { slot.replaceChildren(); toggle.setAttribute('aria-expanded', 'false'); toggle.focus(); }));
          slot.querySelector('input').focus();
        }
      },
    }, 'Another time');

    return h('section', { class: 'card today-controls', 'aria-label': 'Plan actions' },
      h('div', { class: 'actions' },
        h('button', {
          class: 'btn primary', type: 'button', onClick() {
            store.complete(item.id);
            focusNextPlan();
            const s = store.getSettings();
            TFU.toast(s.garden && s.celebrations ? 'Done. A new leaf in your garden.' : 'Done.',
              { action: { label: 'Remember it', onClick() { openRemember(item.id); } } });
          },
        }, item.plan.rhythm === 'weekly' ? 'Happened' : 'Done'),
        toggle,
        h('button', { class: 'btn quiet', type: 'button', onClick() {
          store.skip(item.id);
          focusNextPlan();
          TFU.toast('Skipped, nothing lost');
        } }, 'Skip')),
      slot,
      item.plan.rhythm === 'weekly' ? TFU.arrangementToggle(item, 'Arranged') : null,
      item.plan.planB ? h('p', { class: 'planb-line' },
        item.usedPlanB
          ? h('button', { id: 'today-plan-b', class: 'btn link', type: 'button', onClick() { store.setUsePlanB(item.id, false); } }, 'Back to the original plan')
          : ['Evening changed? ', h('button', { id: 'today-plan-b', class: 'btn link', type: 'button', onClick() { store.setUsePlanB(item.id, true); } }, `Plan B: ${item.plan.planB}`)])
        : null,
      changeToggle(item),
      h('details', { class: 'note-field', open: Boolean(item.resumeNote.trim()) },
        h('summary', { id: noteId + '-label' }, 'Note for tomorrow'),
        h('p', { class: 'hint', id: noteId + '-hint' }, 'Where to pick your work back up'),
        h('textarea', {
          id: noteId, name: 'resume-note', rows: 2, value: item.resumeNote,
          'aria-labelledby': noteId + '-label', 'aria-describedby': noteId + '-hint',
          placeholder: 'Pick up at the budget section…', autocomplete: 'off',
          onInput(e) { store.setResumeNote(item.id, e.target.value); },
        })));
  }

  const safeId = (id) => id.replace(/[^a-z0-9]/gi, '');

  // Brief, after a shared moment: "What would I want to remember about this?" Save one line, or just
  // close the app. The line is the flower title, so it appears in Flower memories with "Do this again".
  // Monthly plans also keep one idea for next month on the plan itself (a reschedule never loses it).
  function rememberBox(item) {
    const key = safeId(item.id);
    const title = item.occ?.flowerTitle || '';
    const monthly = item.plan.rhythm === 'monthly';
    const garden = store.getSettings().garden;
    const memory = h('input', {
      type: 'text', id: `remember-${key}`, name: 'memory', maxlength: 80, autocomplete: 'off', 'data-keep-draft': true,
      value: title, placeholder: 'e.g. rainy Sunday breakfast…',
    });
    const idea = monthly ? h('input', {
      type: 'text', id: `idea-${key}`, name: 'idea', maxlength: 140, autocomplete: 'off', 'data-keep-draft': true,
      value: item.plan.nextIdea || '', placeholder: 'e.g. try the bakery on the corner…',
    }) : null;
    return h('details', { class: 'remember', id: `remember-box-${key}` },
      h('summary', null, title ? `Remembered: ${title}` : 'What would I want to remember?'),
      h('form', {
        onSubmit(e) {
          e.preventDefault();
          store.setFlowerTitle(item.id, memory.value);
          if (idea) store.setPlanIdea(item.plan.id, idea.value);
          TFU.toast('Saved. Only you can see this.');
        },
      },
        h('label', { for: memory.id }, 'One line to remember',
          h('span', { class: 'hint' }, garden ? 'Optional. It shows in your garden.' : 'Optional.')),
        memory,
        idea ? [h('label', { for: idea.id }, 'One idea for next month',
          h('span', { class: 'hint' }, 'Optional. It stays with the plan, even if you move it.')), idea] : null,
        h('div', { class: 'actions' }, h('button', { class: 'btn small primary', type: 'submit' }, 'Save'))));
  }

  function openRemember(id) {
    const box = document.getElementById(`remember-box-${safeId(id)}`);
    if (!box) return;
    box.open = true;
    box.querySelector('input')?.focus();
  }

  function smallRow(item) {
    const done = item.status !== 'pending';
    const action = store.completedPlan(item.id)?.action || item.action;
    return h('div', { class: 'list-item' },
      h('div', { class: 'grow' },
        h('div', { class: item.status === 'skipped' ? 'strike' : '' }, action),
        h('div', { class: 'small muted' },
          TFU.clockTime(D.at(item.date, item.time), { day: item.date === D.dateKey() ? null : fmt.day(item.date) }),
          item.arranged ? ', arranged' : '',
          item.status === 'done' ? (item.plan.rhythm === 'weekly' ? ', happened' : ', done') : item.status === 'skipped' ? ', skipped' :'')),
      done
        ? h('button', { class: 'btn small', type: 'button', onClick() { store.undo(item.id); } }, 'Undo')
        : h('a', {
          class: 'btn small', href: `#/today?plan=${encodeURIComponent(item.id)}`,
          'aria-label': `Open plan: ${action}`,
        }, 'Open'),
      item.status === 'done' ? h('div', { class: 'finished-plan-tools' },
        h('a', { class: 'btn link small', href: `#/plans/new?repeat=${encodeURIComponent(item.id)}&source=today`,
          'aria-label': `Do this again: ${action}` }, 'Do this again'),
        rememberBox(item)) : null);
  }

  // ---------- first run ----------
  function onboarding(root) {
    const T = TFU.planTemplates || {};
    // Let the reader try each cue without touching their real plans or reminders.
    const today = D.dateKey();
    const example = {
      id: 'example', date: today, time: '22:00', status: 'pending', usedPlanB: false,
      action: 'send the voice note we agreed on',
      plan: { cue: 'I plug in my laptop after my shift', wrapUp: 10 },
    };
    const start = D.at(today, example.time);
    const wrap = store.cueTime(example);
    const before = new Date(wrap.getTime() - 6 * MIN);
    let previewTime = before;
    const scene = duskScene(example, { now: () => previewTime, label: 'An example plan' });
    scene.el.querySelector('.dusk-status').setAttribute('role', 'status');
    const stages = [
      ['Before the cue', before],
      ['Wrap-up cue', wrap],
      ['Plan time', start],
    ];
    const preview = h('fieldset', { class: 'onboarding-preview' },
      h('legend', null, 'Try the example'),
      stages.map(([label, moment]) => h('label', null,
        h('input', { type: 'radio', name: 'onboarding-preview', checked: moment === before,
          onChange() { previewTime = moment; scene.tick(); } }),
        label)));

    const visual = h('div', { class: 'onboarding-visual' }, scene.el, preview);

    root.append(h('section', { class: 'onboarding' },
      h('div', { class: 'onboarding-copy' },
        h('h1', null, 'Close the laptop.', h('br'), 'Keep the plan.'),
        h('p', { class: 'onboarding-intro' }, 'Make a plan together. Set a cue to stop working and leave yourself a note for tomorrow.'),
        h('a', { class: 'btn primary write-plan', href: '#/plans/new' }, 'Write my own plan'),
        h('h2', { class: 'onboarding-start' }, 'Start with an example'),
        h('div', { class: 'choice-grid' },
          Object.entries(T).map(([key, t]) => h('button', {
            class: 'choice', type: 'button', onClick() { TFU.navigate(`#/plans/new?template=${key}`); },
          }, h('strong', null, t.label), h('span', null, t.blurb))))),
      visual));
  }

  // ---------- remember the follow-up (X6) ----------
  // Brief: "Let the user enter their own detail in seconds: 'Interview on Thursday.' Offer a Friday cue to ask
  // how it went, then let them clear the note." The text stays private: it never goes into notifications.
  function followUpCard(today) {
    const due = store.followUpsDue(today);
    const upcoming = store.followUpsUpcoming(today);
    const tomorrow = D.addDays(today, 1);

    const text = h('input', { type: 'text', id: 'fu-text', name: 'follow-up', maxlength: 120, autocomplete: 'off', placeholder: 'e.g. interview on Thursday…' });
    const when = h('input', { type: 'date', id: 'fu-when', name: 'ask-on', value: tomorrow, min: today, required: true });
    const error = h('p', { class: 'error', role: 'alert' });
    const form = h('form', {
      class: 'followup-form', hidden: true, onSubmit(e) { // collapsed until asked for, so Today stays light
        e.preventDefault();
        try {
          store.addFollowUp({ text: text.value, askOn: when.value });
          document.getElementById('fu-h').focus();
          TFU.toast(`Follow-up saved for ${fmt.day(when.value).toLowerCase()}.`);
        } catch (err) { error.textContent = err.message; text.focus(); }
      },
    },
      h('div', { class: 'followup-fields' },
        h('div', null, h('label', { for: 'fu-text' }, 'Something to ask about'), text),
        h('div', null, h('label', { for: 'fu-when' }, 'Ask on'), when)),
      error,
      h('div', { class: 'actions' }, h('button', { class: 'btn small', type: 'submit' }, 'Remember')));

    function clearButton(f) {
      return h('button', {
        class: 'btn small quiet', type: 'button', 'aria-label': `Clear follow-up: ${f.text}`,
        onClick() {
          const removed = store.clearFollowUp(f.id);
          TFU.toast('Follow-up cleared', { action: { label: 'Undo', onClick() { store.restoreFollowUp(removed); } } });
        },
      }, 'Clear');
    }

    const moveDate = h('input', { type: 'date', id: 'fu-move-date', min: today, required: true });
    const moveHeading = h('h2', { id: 'fu-move-heading' }, 'Move follow-up');
    let moving;
    const moveDialog = h('dialog', { class: 'edit-dialog', 'aria-labelledby': moveHeading.id },
      moveHeading,
      h('form', { onSubmit(e) {
        e.preventDefault();
        moveDialog.close();
        store.snoozeFollowUp(moving.id, moveDate.value);
        document.getElementById('fu-h').focus();
        TFU.toast(`Follow-up moved to ${fmt.day(moveDate.value).toLowerCase()}.`);
      } },
      h('label', { for: moveDate.id }, 'Ask on'), moveDate,
      h('div', { class: 'actions' },
        h('button', { type: 'submit', class: 'btn primary small' }, 'Save date'),
        h('button', { type: 'button', class: 'btn quiet small', onClick() { moveDialog.close(); } }, 'Cancel'))));

    function moveButton(f) {
      return h('button', {
        class: 'btn quiet small', type: 'button', 'aria-label': `Move follow-up: ${f.text}`,
        'aria-haspopup': 'dialog',
        onClick() {
          moving = f;
          moveDate.value = f.askOn < today ? tomorrow : f.askOn;
          moveDialog.showModal();
        },
      }, 'Move');
    }

    const rows = due.map((f) => h('div', { class: 'list-item followup' },
      h('div', { class: 'grow' },
        h('div', null, 'Ask how it went: ', h('strong', null, f.text)),
        f.askOn < today ? h('div', { class: 'small muted' }, `From ${fmt.day(f.askOn).toLowerCase()}`) : null),
      h('div', { class: 'row followup-actions' },
        h('button', { class: 'btn small primary', type: 'button', onClick() { store.markFollowUpAsked(f.id); TFU.toast('Asked. The note is cleared.'); } }, 'Asked'),
        h('button', { class: 'btn small quiet', type: 'button', onClick() { store.snoozeFollowUp(f.id, tomorrow); } }, 'Tomorrow'),
        moveButton(f),
        clearButton(f))));
    const upcomingRows = upcoming.map((f) => h('div', { class: 'list-item followup' },
      h('div', { class: 'grow' },
        h('div', null, f.text),
        h('div', { class: 'small muted' }, 'Ask ', h('time', { datetime: f.askOn }, fmt.day(f.askOn)))),
      h('div', { class: 'row followup-actions' }, moveButton(f), clearButton(f))));

    const add = h('button', {
      class: 'btn quiet small', type: 'button', 'aria-expanded': String(!form.hidden), 'aria-controls': 'fu-form',
      onClick(e) { form.hidden = !form.hidden; e.currentTarget.setAttribute('aria-expanded', String(!form.hidden)); if (!form.hidden) text.focus(); },
    }, 'Remember something to ask');
    form.id = 'fu-form';

    return h('section', { class: 'card followups', 'aria-labelledby': 'fu-h' },
      h('div', { class: 'row between' },
        h('h2', { id: 'fu-h', tabindex: '-1' }, due.length ? 'Remember to ask' : 'Follow-ups'),
        upcoming.length ? h('span', { class: 'small muted' }, `${upcoming.length} coming up`) : null),
      due.length ? h('div', null, rows) : (upcoming.length ? null : h('p', { class: 'small muted' }, 'Jot down something they mentioned, and get a gentle prompt to ask how it went.')),
      upcoming.length ? h('div', { role: 'group', 'aria-label': 'Upcoming follow-ups' }, upcomingRows) : null,
      add,
      form,
      moveDialog);
  }

  // ---------- view ----------
  TFU.registerView('today', {
    live: true,
    render(root, route) {
      if (!store.plans().some((p) => !p.archived) && !store.followUps().some((f) => f.status === 'open')) {
        onboarding(root);
        return;
      }

      const now = new Date();
      const today = D.dateKey(now);
      // Includes tomorrow's items whose wrap-up cue starts today (e.g. a midnight plan).
      const items = store.itemsCuedOn(today);
      const pending = items.filter((i) => i.status === 'pending');
      const finished = items.filter((i) => i.status !== 'pending');
      const requested = route.query.get('plan');
      // An earlier missed plan stays available without obscuring a plan that's coming up.
      const focus = pending.find((item) => item.id === requested)
        || pending.find((item) => D.at(item.date, item.time).getTime() >= now.getTime() - recentPlanWindow)
        || pending.at(-1);
      let tickScene;

      root.append(h('header', { class: 'page-head' },
        h('div', null, h('h1', null, 'Today'),
          h('p', null, now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' }))),
        h('a', { class: 'btn quiet', href: '#/plans/new' }, 'New plan')));

      // H1 (Hallmark): one evening view. The main column leads with the sky; the side holds tonight's list.
      const main = h('div', { class: 'today-main' });
      const side = h('aside', { class: 'today-side', 'aria-label': 'Tonight' });
      root.append(h('div', { class: 'today-grid' }, main, side));

      const parked = store.lastResumeNote(today);
      if (parked) {
        main.append(h('div', { class: 'yday-note' },
          h('span', { class: 'label' }, `${fmt.day(parked.date)}’s note`),
          h('p', null, parked.text),
          h('button', { class: 'btn quiet small', type: 'button', onClick() { store.clearResumeNote(parked.id); } }, 'Clear')));
      }

      if (focus) {
        const scene = focus.id === requested ? duskScene(focus, { label: 'Selected plan' }) : duskScene(focus);
        tickScene = scene.tick;
        main.append(scene.el, controls(focus));
        if (pending.length > 1) side.append(h('section', null, h('h2', null, 'Other plans'), h('div', { class: 'card' }, pending.filter((item) => item.id !== focus.id).map(smallRow))));
      } else {
        const next = store.nextItemAfter(today);
        main.append(h('section', { class: 'card rest' },
          h('h2', { id: 'today-summary', tabindex: -1 }, items.length ? 'Nothing left for today' : 'Nothing planned today'),
          next
            ? [TFU.planSentence(next.plan.cue, next.action),
              h('p', { class: 'small muted' }, TFU.clockTime(D.at(next.date, next.time), { day: fmt.day(next.date) })),
              h('a', { class: 'btn small', href: '#/plans?view=upcoming' }, 'View upcoming plans')]
            : h('p', null, 'No upcoming plans. ', h('a', { href: '#/plans' }, 'Add or resume one'))));
      }

      if (finished.length) side.append(h('section', null, h('h2', null, 'Earlier today'), h('div', { class: 'card' }, finished.map(smallRow))));

      // Weekly review prompt (X1): once a week, only after something happened, dismissible for this session.
      // Around the turn of the month the monthly review (X9) takes this slot, so Today never shows two prompts.
      if (store.monthlyReviewDue() && !sessionStorage.getItem('tfu.monthlyLater')) {
        side.append(h('section', { class: 'review-due' },
          h('div', { class: 'grow' },
            h('h2', null, 'Monthly review'),
            h('p', { class: 'small muted' }, 'About two minutes: what you’d like more of, and what you can let go of.')),
          h('a', { class: 'btn', href: '#/review/month' }, 'Start'),
          h('button', { class: 'btn quiet', type: 'button', onClick(e) { sessionStorage.setItem('tfu.monthlyLater', '1'); e.currentTarget.closest('.review-due').remove(); } }, 'Later')));
      } else if (store.reviewDue() && !sessionStorage.getItem('tfu.reviewLater')) {
        side.append(h('section', { class: 'review-due' },
          h('div', { class: 'grow' },
            h('h2', null, 'Weekly review'),
            h('p', { class: 'small muted' }, 'About a minute: look back at your week and pick one change to try.')),
          h('a', { class: 'btn', href: '#/review' }, 'Start'),
          h('button', { class: 'btn quiet', type: 'button', onClick(e) { sessionStorage.setItem('tfu.reviewLater', '1'); e.currentTarget.closest('.review-due').remove(); } }, 'Later')));
      }

      side.append(followUpCard(today));

      // 10-second check-in, available whether or not a plan happened.
      if (TFU.checkinCard) side.append(TFU.checkinCard({ occId: focus?.id || null }));

      function updateToday() {
        if (D.dateKey() !== today) TFU.refresh();
        else tickScene?.();
      }
      function onVisible() {
        if (document.visibilityState === 'visible') updateToday();
      }
      const timer = setInterval(updateToday, 30_000);
      document.addEventListener('visibilitychange', onVisible);
      return () => {
        clearInterval(timer);
        document.removeEventListener('visibilitychange', onVisible);
      };
    },
  });
})(window.TFU);

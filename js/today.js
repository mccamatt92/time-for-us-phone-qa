// today.js: the Today screen and first-run onboarding. Owner: Claude.
// Today opens on the next plan, a dusk photograph, and the time until the plan.
// Pending items never disappear when a reminder is dismissed, so a missed cue is always recoverable here.
(function (TFU) {
  'use strict';
  const { h, store, fmt } = TFU;
  const D = TFU.dates;
  const MIN = 60000;
  const recentPlanWindow = 15 * MIN;
  const startedPlanWindow = 120 * MIN;
  // A day in the middle of a sentence: "tomorrow", but still "Tue 9 Jun".
  const inline = (day) => fmt.day(day).replace(/^(Today|Tomorrow|Yesterday)$/, (word) => word.toLowerCase());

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

  function duskScene(item, { now = () => new Date(), label, editUrl }) {
    const [opening, cue, start, end] = anchors(item);
    const pos = (t) => Math.min(1, Math.max(0, (t - opening) / (end - opening)));
    const statusEl = h('p', { class: 'dusk-status' });
    const labelEl = h('h2', { class: 'dusk-label' });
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
        editUrl ? h('div', { class: 'dusk-heading' }, labelEl,
          h('a', { class: 'dusk-edit', href: editUrl }, item.plan.rhythm === 'once' ? 'Edit plan' : 'Edit all dates')) : labelEl,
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
      labelEl.textContent = item.usedPlanB ? 'Plan B' : label || (t < start ? 'Next plan' : 'Your plan');
      statusEl.textContent = status(item, n);
    }
    tick();
    return { el, tick };
  }

  // ---------- controls under the scene ----------
  const moveId = (item) => `another-time-${safeId(item.id)}`; // per plan, so a refresh never reopens it on another one
  TFU.rescheduleForm = function (item, onCancel, onMoved = focusNextPlan, fromAgenda = false) {
    const now = new Date();
    const later = new Date(now.getTime() + 60 * MIN);
    later.setMinutes(later.getMinutes() < 30 ? 30 : 60, 0, 0);
    const pad = (n) => String(n).padStart(2, '0');
    const dateIn = h('input', { type: 'date', id: 'rs-date', name: 'date', 'data-keep-draft': true, max: '9999-12-31', value: D.dateKey(later), required: true, min: D.dateKey(now) });
    const timeIn = h('input', { type: 'time', id: 'rs-time', name: 'time', 'data-keep-draft': true, value: `${pad(later.getHours())}:${pad(later.getMinutes())}`, required: true });
    // Changing the day keeps the time. Only a plan whose time has passed needs a new one.
    if (fromAgenda || D.at(item.date, item.time) > now) {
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
        document.getElementById(moveId(item))?.setAttribute('aria-expanded', 'false'); // so it isn't reopened
        TFU.reminders.reschedule(item.id, dateIn.value, timeIn.value);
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
      }, `Use scheduled time, ${fmt.day(item.scheduledDate)} at ${fmt.time(regular)}`) : null,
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
  function changeToggle(item, editUrl) {
    const review = store.activeChange();
    if (!review) return null;
    const box = h('input', {
      type: 'checkbox', id: 'tried-change', checked: !!(item.occ && item.occ.triedChange === review.id),
      onChange(e) { store.setTriedChange(item.id, e.currentTarget.checked ? review.id : null); },
    });
    return [h('label', { class: 'setting-toggle change-toggle', for: 'tried-change' }, box,
      h('span', null, 'Trying this week’s change: ', h('strong', null, review.change))),
    TFU.isCueChange(review.change) ? h('a', { class: 'btn link small', href: editUrl }, 'Edit plan') : null];
  }

  function noteField(item, open = false) {
    const noteId = 'note-' + safeId(item.id);
    return h('details', { class: 'note-field', open: open || Boolean(item.resumeNote.trim()) },
      h('summary', { id: noteId + '-label' }, 'Note for tomorrow'),
      h('p', { class: 'hint', id: noteId + '-hint' }, 'Where to pick your work back up'),
      h('textarea', {
        id: noteId, name: 'resume-note', rows: 2, value: item.resumeNote,
        'aria-labelledby': noteId + '-label', 'aria-describedby': noteId + '-hint',
        placeholder: 'Pick up at the budget section…', autocomplete: 'off',
        onInput(e) { store.setResumeNote(item.id, e.target.value); },
      }));
  }

  function controls(item, editUrl) {
    const slot = h('div');
    const start = D.at(item.date, item.time).getTime();
    const cue = store.cueTime(item).getTime();
    // Between the cue and the plan, the note is what helps someone stop, so it comes first and open.
    const note = noteField(item, Date.now() >= cue);
    const noteFirst = Date.now() >= cue && Date.now() < start;
    // Appears once it's time to wrap up, when a meeting or a task runs over.
    const late = h('p', { class: 'planb-line late-line' }, 'Running late? ', h('button', {
      id: `late-${item.id}`, class: 'btn link', type: 'button', onClick() {
        const moved = TFU.reminders.postpone(item.id, 15);
        focusNextPlan();
        TFU.toast(`Moved to ${fmt.time(D.at(moved.date, moved.time))}`,
          { action: { label: 'Undo', onClick() { TFU.reminders.reschedule(item.id, item.date, item.time); } } });
      },
    }, 'Move it 15 min'));
    const toggle = h('button', {
      id: moveId(item), 'data-keep-open': true, class: 'btn', type: 'button', 'aria-expanded': 'false', onClick() {
        const open = slot.childElementCount > 0;
        slot.replaceChildren();
        toggle.setAttribute('aria-expanded', String(!open));
        if (!open) {
          slot.append(TFU.rescheduleForm(item, () => { slot.replaceChildren(); toggle.setAttribute('aria-expanded', 'false'); toggle.focus(); }));
          slot.querySelector('input').focus();
        }
      },
    }, 'Another time');

    const happened = item.plan.rhythm === 'weekly';
    const done = h('button', { id: `done-${item.id}`, class: 'btn', type: 'button', onClick() {
      store.complete(item.id);
      focusNextPlan();
      const s = store.getSettings();
      TFU.toast(s.garden && s.celebrations ? 'Done. A new leaf in your garden.' : 'Done.',
        { action: { label: 'Remember it', onClick() {
          // The message outlives the page it was on.
          if (document.querySelector('.today-main')) return openRemember(item.id);
          window.addEventListener('hashchange', () => openRemember(item.id), { once: true });
          TFU.navigate('#/today');
        } } });
    } });

    const el = h('section', { class: 'card today-controls', 'aria-label': 'Plan actions' },
      noteFirst ? note : null,
      h('div', { class: 'actions' },
        done,
        toggle,
        h('button', { id: `skip-${item.id}`, class: 'btn quiet', type: 'button', onClick() {
          store.skip(item.id);
          focusNextPlan();
          TFU.toast('Skipped, nothing lost', { action: { label: 'Undo', onClick() { store.undo(item.id); } } });
        } }, 'Skip')),
      slot,
      late,
      store.canArrange(item.plan) ? TFU.arrangementToggle?.(item, 'Arranged') : null,
      item.plan.planB ? h('p', { class: 'planb-line' },
        item.usedPlanB
          ? h('button', { id: 'today-plan-b', class: 'btn link', type: 'button', onClick() { store.setUsePlanB(item.id, false); } }, 'Back to the original plan')
          : ['Evening changed? ', h('button', { id: 'today-plan-b', class: 'btn link', type: 'button', onClick() { store.setUsePlanB(item.id, true); } }, `Plan B: ${item.plan.planB}`)])
        : null,
      changeToggle(item, editUrl),
      TFU.float.button(),
      noteFirst ? null : note,
      partnerMessage(item));
    const tick = () => {
      late.hidden = Date.now() < cue || Date.now() > start + startedPlanWindow;
      // At the cue, "Done" would read as "I've stopped working". It's about the plan, so it waits for the plan.
      const started = Date.now() >= start;
      done.classList.toggle('primary', started);
      done.textContent = started ? (happened ? 'Happened' : 'Done') : (happened ? 'Already happened' : 'Already done');
    };
    tick();
    return { el, tick };
  }

  // A message to copy and send however they usually talk. The app itself never sends anything.
  function partnerMessage(item) {
    const id = 'message-' + safeId(item.id);
    const text = h('textarea', {
      id, name: 'partner-message', rows: 2, autocomplete: 'off', 'data-keep-draft': true,
      value: `${fmt.day(item.date)} at ${fmt.time(D.at(item.date, item.time))}: let’s ${item.action}. Does that work for you?`,
    });
    return h('details', { class: 'note-field' },
      h('summary', null, 'Message for your partner'),
      h('label', { class: 'hint', for: id }, 'Change it if you like, then copy it into your chat'),
      text,
      h('div', { class: 'actions' }, h('button', {
        class: 'btn small', type: 'button', async onClick() {
          try {
            await navigator.clipboard.writeText(text.value);
            TFU.toast('Copied. Paste it into your chat.');
          } catch {
            text.select();
            TFU.toast('Couldn’t copy. The text is selected, so press Ctrl+C.');
          }
        },
      }, 'Copy message')));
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
      type: 'text', id: `remember-${key}`, name: 'memory', maxlength: 80, autocomplete: 'off', 'data-keep-draft': true, 'data-saves-itself': true,
      value: title, placeholder: 'e.g. rainy Sunday breakfast…',
    });
    const idea = monthly ? h('input', {
      type: 'text', id: `idea-${key}`, name: 'idea', maxlength: 140, autocomplete: 'off', 'data-keep-draft': true, 'data-saves-itself': true,
      value: item.plan.nextIdea || '', placeholder: 'e.g. try the bakery on the corner…',
    }) : null;
    function save(notify) {
      store.setFlowerTitle(item.id, memory.value, notify);
      if (idea) store.setPlanIdea(item.plan.id, idea.value, notify);
    }
    const box = h('details', { class: 'remember', id: `remember-box-${key}` },
      h('summary', null, title ? `Remembered: ${title}` : 'What would I want to remember?'),
      h('form', {
        onSubmit(e) {
          e.preventDefault();
          box.open = false;
          save(true);
          document.getElementById(box.id).querySelector('summary').focus();
          TFU.toast('Saved. Only you can see this.');
        },
        // Kept as it's typed, so leaving or shutting down can't lose it.
        onInput() { save(false); },
      },
        h('label', { for: memory.id }, 'One line to remember',
          h('span', { class: 'hint' }, garden ? 'Optional. It shows in your garden.' : 'Optional.')),
        memory,
        idea ? [h('label', { for: idea.id }, 'One idea for next month',
          h('span', { class: 'hint' }, 'Optional. It stays with the plan, even if you move it.')), idea] : null,
        h('div', { class: 'actions' }, h('button', { class: 'btn small primary', type: 'submit' }, 'Save'))));
    return box;
  }

  function openRemember(id) {
    const box = document.getElementById(`remember-box-${safeId(id)}`);
    if (!box) {
      // After midnight it's off today's list, but its flower is still in the garden.
      if (document.querySelector('.today-main') && store.completedPlan(id)) TFU.navigate('#/garden');
      return;
    }
    box.open = true;
    box.querySelector('input')?.focus();
  }

  // `note` asks for an empty note field on a finished plan. One with text always keeps its own.
  function smallRow(item, note) {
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
        ? h('button', { class: 'btn small', type: 'button', 'aria-label': `Undo: ${action}`, onClick() {
          store.undo(item.id);
          TFU.toast('That plan is open again.');
        } }, 'Undo')
        : h('a', {
          class: 'btn small', href: `#/today?plan=${encodeURIComponent(item.id)}`,
          'aria-label': `Open plan: ${action}`,
        }, 'Open'),
      item.status === 'done' ? h('div', { class: 'finished-plan-tools' },
        h('a', { class: 'btn link small', href: `#/plans/new?repeat=${encodeURIComponent(item.id)}&source=today`,
          'aria-label': `Do this again: ${action}` }, 'Do this again'),
        rememberBox(item),
        item.date === D.dateKey() && (note || item.resumeNote.trim()) ? noteField(item) : null) : null);
  }

  // ---------- first run ----------
  // Windows app only: an empty app with daily copies on this PC has probably lost its data, so offer the newest copy.
  // Deleting all data deletes the copies too, so this never undoes that.
  function bringBack() {
    if (!window.tfuDesktop || store.plans().length || store.checkins().length) return null;
    const line = h('p', { class: 'bring-back', hidden: true });
    const { backups } = window.tfuDesktop;
    backups.list().then((days) => {
      if (!days.length) return;
      line.append('Had plans here before? ', h('button', { class: 'btn link', type: 'button', async onClick() {
        for (const day of days) {
          try {
            store.restoreBackup(await backups.read(day));
            TFU.toast(`Your plans are back, as they were ${inline(day)}`);
            return;
          } catch { /* A damaged copy: try the one before it. */ }
        }
        TFU.toast('None of the copies on this PC could be read.');
      } }, 'Bring back your last copy'));
      line.hidden = false;
    });
    return line;
  }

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
        bringBack(),
        h('a', { class: 'btn primary write-plan', href: '#/plans/new' }, 'Write my own plan'),
        h('p', { class: 'onboarding-now' }, 'Working right now? ', h('button', { class: 'btn link', type: 'button', onClick() {
          TFU.stopIn(60);
          focusNextPlan();
        } }, 'Stop in 1 hour')),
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

    const text = h('input', { type: 'text', id: 'fu-text', name: 'follow-up', 'data-keep-draft': true, maxlength: 120, autocomplete: 'off', placeholder: 'e.g. interview on Thursday…' });
    const when = h('input', { type: 'date', id: 'fu-when', name: 'ask-on', 'data-keep-draft': true, value: tomorrow, min: today, max: '9999-12-31', required: true });
    const error = h('p', { class: 'error', role: 'alert' });
    const form = h('form', {
      class: 'followup-form', hidden: true, onSubmit(e) { // collapsed until asked for, so Today stays light
        e.preventDefault();
        const entry = { text: text.value, askOn: when.value };
        // Saving refreshes Today, so close this first or it would come back filled in.
        add.setAttribute('aria-expanded', 'false');
        text.value = '';
        when.value = tomorrow;
        try {
          store.addFollowUp(entry);
          TFU.focusPage('fu-h');
          TFU.toast(`Follow-up saved for ${inline(entry.askOn)}.`);
        } catch (err) { add.setAttribute('aria-expanded', 'true'); text.value = entry.text; when.value = entry.askOn; error.textContent = err.message; text.focus(); }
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
          TFU.focusPage('fu-h');
          TFU.toast('Follow-up cleared', { action: { label: 'Undo', onClick() { store.restoreFollowUp(removed); } } });
        },
      }, 'Clear');
    }

    const moveDate = h('input', { type: 'date', id: 'fu-move-date', min: today, max: '9999-12-31', required: true });
    const moveHeading = h('h2', { id: 'fu-move-heading' }, 'Move follow-up');
    let moving;
    const moveDialog = h('dialog', { class: 'edit-dialog', 'aria-labelledby': moveHeading.id },
      moveHeading,
      h('form', { onSubmit(e) {
        e.preventDefault();
        moveDialog.close();
        store.snoozeFollowUp(moving.id, moveDate.value);
        TFU.focusPage('fu-h');
        TFU.toast(`Follow-up moved to ${inline(moveDate.value)}.`);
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
        f.askOn < today ? h('div', { class: 'small muted' }, `From ${inline(f.askOn)}`) : null),
      h('div', { class: 'row followup-actions' },
        h('button', { class: 'btn small primary', type: 'button', 'aria-label': `Asked: ${f.text}`, onClick() {
          const putBack = store.markFollowUpAsked(f.id);
          TFU.focusPage('fu-h');
          TFU.toast('Asked. The note is cleared.', { action: { label: 'Undo', onClick: putBack } });
        } }, 'Asked'),
        h('button', { class: 'btn small quiet', type: 'button', 'aria-label': `Tomorrow: ${f.text}`, onClick() {
          store.snoozeFollowUp(f.id, tomorrow);
          TFU.focusPage('fu-h');
          TFU.toast('Follow-up moved to tomorrow.');
        } }, 'Tomorrow'),
        moveButton(f),
        clearButton(f))));
    const upcomingRows = upcoming.map((f) => h('div', { class: 'list-item followup' },
      h('div', { class: 'grow' },
        h('div', null, f.text),
        h('div', { class: 'small muted' }, 'Ask ', h('time', { datetime: f.askOn }, inline(f.askOn)))),
      h('div', { class: 'row followup-actions' }, moveButton(f), clearButton(f))));

    const add = h('button', {
      id: 'fu-add', 'data-keep-open': true, class: 'btn quiet small', type: 'button', 'aria-expanded': String(!form.hidden), 'aria-controls': 'fu-form',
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

  // Windows app only: a new customer would otherwise find the countdown and the full-screen alert only in Settings.
  // Asked once, after the first plan. The choices save as they're ticked.
  const alertsKey = 'tfu.alerts.asked';
  let choosing = false;
  function alertsNote() {
    if (!window.tfuDesktop || localStorage.getItem(alertsKey)) return null;
    // Someone who already found them in Settings has nothing to choose.
    if (!choosing && (TFU.float.auto() || TFU.alert.enabled())) return null;
    choosing = true;
    const toggle = (id, on, change, text) => h('label', { class: 'setting-toggle', for: id },
      h('input', { type: 'checkbox', id, checked: on, onChange(event) { change(event.currentTarget.checked); } }), text);
    return h('section', { class: 'startup-note', 'aria-labelledby': 'alerts-h' },
      h('h2', { id: 'alerts-h' }, 'How should the app get your attention?'),
      h('p', { class: 'muted' }, 'You’ll get a notification. If those are easy to miss, add something bigger.'),
      toggle('ask-countdown', TFU.float.auto(), TFU.float.setAuto, 'Show a countdown for the last 30 minutes'),
      toggle('ask-cover', TFU.alert.enabled(), TFU.alert.setEnabled, 'Cover the screen when it’s time to wrap up'),
      h('div', { class: 'actions' },
        h('button', { class: 'btn small', type: 'button', onClick() {
          localStorage.setItem(alertsKey, '1');
          choosing = false;
          TFU.refresh();
          TFU.toast('You can change this in Settings');
        } }, 'Done'),
        h('button', { class: 'btn quiet small', type: 'button', onClick() { TFU.alert.show(); } }, 'Preview full screen')));
  }

  // Windows app only: reminders need the app running, and a restart stops it. Asked once, when there's a plan to miss.
  // A stop without filling in a plan first, from here or from the tray (desktop/main.js). It's an ordinary one-off plan, so it can be edited.
  TFU.stopIn = (minutes) => {
    const stop = new Date(Math.ceil((Date.now() + minutes * MIN) / (5 * MIN)) * 5 * MIN);
    const time = [stop.getHours(), stop.getMinutes()].map((n) => String(n).padStart(2, '0')).join(':');
    const plan = store.savePlan({ cue: 'my time is up', action: 'close the laptop and come to you', rhythm: 'once', date: D.dateKey(stop), time, wrapUp: 10 });
    const paused = TFU.reminders.pausedToday();
    TFU.reminders.setPausedToday(false); // asking for this one means wanting to hear it
    TFU.toast(`Stop at ${fmt.time(stop)}`, { action: { label: 'Undo', onClick() {
      store.archivePlan(plan.id);
      TFU.reminders.setPausedToday(paused);
    } } });
  };
  function quickStop() {
    return h('section', { class: 'quick-stop', 'aria-labelledby': 'quick-stop' },
      h('h2', { id: 'quick-stop' }, 'Still working?'),
      h('p', { class: 'muted' }, 'Choose when to stop. You’ll get a cue 10 minutes before.'),
      h('div', { class: 'actions' }, [[30, '30 min'], [60, '1 hour'], [120, '2 hours']].map(([minutes, label]) =>
        h('button', { class: 'btn', type: 'button', 'aria-label': `Stop in ${label}`, onClick() {
          TFU.stopIn(minutes);
          focusNextPlan();
        } }, label))));
  }

  const startupKey = 'tfu.startup.asked';
  function startupNote() {
    if (!window.tfuDesktop || localStorage.getItem(startupKey)) return null;
    const answer = (then) => () => {
      localStorage.setItem(startupKey, '1');
      note.remove();
      then();
    };
    const note = h('section', { class: 'startup-note', hidden: !window.tfuDesktop.store },
      h('h2', null, 'Keep reminders on after a restart'),
      h('p', { class: 'muted' }, 'Reminders need Time for Us running. It can start with Windows and wait quietly in the tray.'),
      h('div', { class: 'actions' }, h('button', { class: 'btn small', type: 'button', onClick: answer(async () => {
        if (await window.tfuDesktop.startup(true)) TFU.toast('Time for Us will start with Windows');
      }) }, window.tfuDesktop.store ? 'Start with Windows…' : 'Start with Windows'),
      h('button', { class: 'btn quiet small', type: 'button', onClick: answer(() => {}) }, 'Not now')));
    // The Store version can't look this up: asking would open Windows Settings.
    if (note.hidden) window.tfuDesktop.startup().then((on) => { note.hidden = on; });
    return note;
  }

  // ---------- view ----------
  TFU.registerView('today', {
    live: true,
    render(root, route) {
      if (!store.plans().length && !store.followUps().some((f) => f.status === 'open')) {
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
      // Yesterday's plans can still be marked, and one that ran past midnight is still the current one.
      const before = store.itemsForDate(D.addDays(today, -1));
      const startOf = (item) => D.at(item.date, item.time).getTime();
      const open = before.filter((i) => i.status === 'pending');
      // A plan that has started stays in front for two hours, or until it's time to wrap up for the next one.
      function mainPlan(at) {
        const list = open.filter((i) => at - startOf(i) < startedPlanWindow).concat(pending);
        const started = list.filter((i) => startOf(i) <= at).at(-1);
        const next = list.find((i) => startOf(i) > at);
        if (!started || !next) return next || started;
        const age = at - startOf(started);
        return age < recentPlanWindow || (age < startedPlanWindow && at < store.cueTime(next)) ? started : next;
      }
      const usual = mainPlan(now.getTime());
      // Changes when another plan takes over, and when the main one reaches its cue.
      const turn = (item, at) => item && item.id + (store.cueTime(item).getTime() <= at);
      const shownTurn = turn(usual, now.getTime());
      const focus = open.concat(pending).find((item) => item.id === requested) || usual;
      let tickScene = () => {};
      let tickControls = () => {};

      root.append(h('header', { class: 'page-head' },
        h('div', null, h('h1', null, 'Today'),
          h('p', null, now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' }))),
        h('a', { class: 'btn quiet', href: '#/plans/new' }, 'New plan')));

      // H1 (Hallmark): one evening view. The main column leads with the sky; the side holds tonight's list.
      const main = h('div', { class: 'today-main' });
      const side = h('aside', { class: 'today-side', 'aria-label': 'Tonight' });
      root.append(h('div', { class: 'today-grid' }, main, side));

      side.append(...[alertsNote() || startupNote()].filter(Boolean));

      const pausedNote = h('p', { class: 'paused-note', hidden: !TFU.reminders?.pausedToday() }, 'Reminders are paused until midnight. ',
        h('button', { class: 'btn link', type: 'button', onClick() {
          TFU.reminders.setPausedToday(false);
          TFU.toast('Reminders are on');
        } }, 'Turn them on'));
      main.append(pausedNote);

      for (const parked of store.resumeNotes(today)) {
        main.append(h('div', { class: 'yday-note' },
          h('span', { class: 'label' }, `${fmt.day(parked.date)}’s note`),
          h('p', null, parked.text),
          h('button', { class: 'btn quiet small', type: 'button', onClick() {
            const putBack = store.clearResumeNote(parked.id);
            TFU.toast('Note cleared', { action: { label: 'Undo', onClick: putBack } });
          } }, 'Clear')));
      }

      if (focus) {
        const selected = focus.id === requested;
        const editUrl = '#/plans/edit/' + encodeURIComponent(focus.plan.id) + '?source=today'
          + (selected ? '&plan=' + encodeURIComponent(focus.id) : '');
        const scene = duskScene(focus, { label: selected ? 'Selected plan' : undefined, editUrl });
        tickScene = scene.tick;
        const actions = controls(focus, editUrl);
        tickControls = actions.tick;
        main.append(scene.el, actions.el);
        const others = pending.filter((item) => item.id !== focus.id);
        if (others.length) side.append(h('section', null, h('h2', null, 'Other plans'), h('div', { class: 'card' }, others.map((item) => smallRow(item)))));
      } else {
        const next = store.nextItemAfter(today);
        const garden = finished.some((item) => item.status === 'done') && TFU.gardenPicture();
        main.append(h('section', { class: 'card rest' }, h('div', null,
          h('h2', { id: 'today-summary', tabindex: -1 }, items.length ? 'Nothing left for today' : 'Nothing planned today'),
          next
            ? [TFU.planSentence(next.plan.cue, next.action),
              h('p', { class: 'small muted' }, TFU.clockTime(D.at(next.date, next.time), { day: fmt.day(next.date) })),
              h('a', { class: 'btn small', href: '#/plans?view=upcoming' }, 'View upcoming plans')]
            : h('p', null, 'No upcoming plans. ', h('a', { href: '#/plans' }, 'Add or resume one'))), garden || null));
        // Not right before the next one, such as a stop just after midnight.
        if (!next || store.cueTime(next) - now > 180 * MIN) main.append(quickStop());
      }

      // One empty note is enough: on the plan in front, or else on the last one that's done.
      const doneToday = finished.filter((item) => item.status === 'done');
      const noteOn = !focus && !doneToday.some((item) => item.resumeNote.trim()) && doneToday.at(-1)?.id;
      if (finished.length) side.append(h('section', null, h('h2', null, 'Earlier today'), h('div', { class: 'card' }, finished.map((item) => smallRow(item, item.id === noteOn)))));
      const late = before.filter((i) => i.id !== focus?.id && (i.status === 'pending' || i.occ.doneAt > now - 180 * MIN));
      if (late.length) side.append(h('section', null, h('h2', null, 'Yesterday'), h('div', { class: 'card' }, late.map((item) => smallRow(item)))));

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
      // It can be linked to the plan under way or just finished, or else to the next one.
      const done = before.concat(finished).filter((i) => i.status === 'done').sort((a, b) => a.occ.doneAt - b.occ.doneAt).at(-1);
      const about = done && !(focus && startOf(focus) <= now) ? done : focus;
      if (TFU.checkinCard) side.append(TFU.checkinCard({ occId: about?.id, action: about?.action }));
      side.append(...[TFU.sponsorCard()].filter(Boolean));

      // Never switch plans under someone who is typing, moving a plan or using a dialog. The timer tries again.
      // Five minutes without touching it means they've left, and yesterday mustn't still be here in the morning.
      let touched = 0;
      const touch = () => { touched = Date.now(); };
      for (const type of ['focusin', 'input', 'pointerdown']) main.parentElement.addEventListener(type, touch);
      function busy() {
        if (Date.now() - touched > 5 * MIN) return false;
        const field = document.activeElement;
        return Boolean(root.querySelector('dialog[open], [id^="another-time"][aria-expanded="true"]'))
          || (root.contains(field) && field.matches('textarea, select, input:not([type="checkbox"])'));
      }

      function updateToday() {
        const moved = D.dateKey() !== today || turn(mainPlan(Date.now()), Date.now()) !== shownTurn;
        if (moved && !busy()) {
          // A plan opened by hand gives way too. Unlike navigating, a refresh keeps what's been typed elsewhere.
          if (requested) history.replaceState(null, '', '#/today');
          TFU.refresh();
        } else {
          tickScene();
          tickControls();
        }
      }
      function onVisible() {
        if (document.visibilityState === 'visible') updateToday();
      }
      const timer = setInterval(updateToday, 30_000);
      const stopWatchingPause = TFU.reminders?.subscribePause((paused) => { pausedNote.hidden = !paused; });
      document.addEventListener('visibilitychange', onVisible);
      return () => {
        clearInterval(timer);
        stopWatchingPause?.();
        document.removeEventListener('visibilitychange', onVisible);
      };
    },
  });
})(window.TFU);

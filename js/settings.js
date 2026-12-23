(function (TFU) {
  'use strict';

  const { h, store, reminders, dates, fmt } = TFU;

  function setting(key, text, checked) {
    return h('label', { class: 'setting-toggle' },
      h('input', {
        type: 'checkbox', checked,
        onChange(event) { store.setSetting(key, event.currentTarget.checked); },
      }),
      text);
  }

  function download(contents, type, filename) {
    const url = URL.createObjectURL(new Blob([contents], { type }));
    const link = h('a', { href: url, download: filename });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }

  function exportData() {
    download(store.exportData(), 'application/json', `time-for-us-${dates.dateKey()}.json`);
  }

  function confirmation(id, title, description, action, confirm, { destructive = false } = {}) {
    const heading = `${id}-heading`;
    const detail = `${id}-detail`;
    const cancel = h('button', { type: 'button', class: 'btn quiet', autofocus: true, onClick() { dialog.close(); } }, 'Cancel');
    const dialog = h('dialog', { class: 'edit-dialog settings-confirmation', 'aria-labelledby': heading, 'aria-describedby': detail },
      h('h2', { id: heading }, title),
      h('p', { class: 'muted', id: detail }, description),
      h('div', { class: 'actions' }, cancel,
        h('button', {
          type: 'button', class: destructive ? 'btn danger' : 'btn primary',
          onClick() { dialog.close(); confirm(); },
        }, action)));
    return dialog;
  }

  function backupControls() {
    let contents = null;
    const status = h('p', { class: 'small muted', role: 'status' });
    const confirm = confirmation('restore-data', 'Restore this backup?',
      'This replaces the plans, notes, and settings in this browser with the contents of the selected file.',
      'Replace local data', () => {
        if (contents === null) return;
        try {
          store.restoreBackup(contents);
          TFU.navigate('#/settings');
          document.getElementById('settings-data-heading')?.focus();
          TFU.toast('Backup restored');
        } catch (error) { status.textContent = error.message; }
      });
    const restore = h('button', {
      class: 'btn', type: 'button', disabled: true,
      onClick() {
        if (contents !== null) confirm.showModal();
      },
    }, 'Restore this backup');
    const picker = h('input', {
      type: 'file', id: 'backup-file', accept: '.json,application/json',
      async onChange() {
        const file = picker.files[0];
        contents = null;
        restore.disabled = true;
        status.textContent = file ? 'Reading backup…' : '';
        if (!file) return;
        try {
          const text = await file.text();
          if (!picker.isConnected || picker.files[0] !== file) return;
          const backup = store.parseBackup(text);
          const count = (items, one, many = `${one}s`) => `${items.length} ${items.length === 1 ? one : many}`;
          const counts = [
            count(backup.plans, 'plan'), count(backup.checkins, 'check-in'),
            count(backup.reviews, 'review'), count(backup.followUps, 'follow-up'),
          ];
          status.textContent = `Backup contains ${counts.join(', ')}.`;
          contents = text;
          restore.disabled = false;
        } catch (error) {
          if (picker.isConnected && picker.files[0] === file) status.textContent = error.message;
        }
      },
    });
    return h('details', { class: 'settings-disclosure' },
      h('summary', null, 'Restore a backup'),
      h('div', { class: 'settings-backup' },
        h('label', { for: picker.id }, 'Choose a JSON backup'), picker,
        status, h('div', { class: 'actions' }, restore)),
      confirm);
  }

  function nextCalendarItem(now) {
    const today = dates.dateKey(now);
    return store.itemsForDate(today).find((item) => item.status === 'pending' && dates.at(item.date, item.time) >= now)
      || store.nextItemAfter(today);
  }

  function chosenCalendarItem(selection, now) {
    if (!selection) return nextCalendarItem(now);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(selection.day ?? '')) return null;
    return store.itemsForDate(selection.day).find((item) =>
      item.id === selection.id && item.status === 'pending' && dates.at(item.date, item.time) >= now);
  }

  function calendarTime(date) {
    return date.toISOString().replace(/[-:]|\.\d{3}/g, '');
  }

  function exportCalendar(status, selection) {
    const now = new Date();
    const item = chosenCalendarItem(selection, now);
    if (!item) {
      status.textContent = selection ? 'This plan is no longer upcoming' : 'No upcoming plan to export';
      return;
    }
    const start = dates.at(item.date, item.time);
    const cue = store.cueTime(item);
    const reminder = cue > now ? cue : start;
    const event = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Time for Us//Plan reminder//EN',
      'BEGIN:VEVENT',
      `UID:${item.plan.id}-${item.scheduledDate}@time-for-us.local`,
      `DTSTAMP:${calendarTime(now)}`,
      `DTSTART:${calendarTime(start)}`,
      'SUMMARY:Time for your plan',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `TRIGGER;VALUE=DATE-TIME:${calendarTime(reminder)}`,
      'DESCRIPTION:Time for your plan',
      'END:VALARM',
      'END:VEVENT',
      'END:VCALENDAR',
      '',
    ].join('\r\n');
    download(event, 'text/calendar;charset=utf-8', `time-for-us-${item.date}.ics`);
    status.textContent = `Plan reminder downloaded for ${fmt.day(item.date)} at ${fmt.time(start)}. Check the alert after importing it.`;
  }

  function calendarControls(selection) {
    const status = h('p', { class: 'small muted', role: 'status' });
    const item = selection ? chosenCalendarItem(selection, new Date()) : null;
    return h('div', { class: 'settings-option' },
      h('h3', { id: 'calendar-heading', tabindex: selection ? -1 : null }, 'Calendar reminder'),
      item ? h('div', { class: 'settings-calendar-plan' },
        h('p', null, item.action),
        TFU.clockTime(dates.at(item.date, item.time), { day: fmt.day(item.date) })) : null,
      selection && !item
        ? h('p', { class: 'muted' }, 'This plan is no longer upcoming. ', h('a', { href: '#/plans?view=upcoming' }, 'Choose another plan'))
        : h('p', { class: 'muted' }, 'The calendar entry is titled “Time for your plan”. Private details stay here.'),
      h('button', { class: 'btn', type: 'button', disabled: Boolean(selection && !item),
        onClick() { exportCalendar(status, selection); },
      }, 'Download calendar reminder'),
      status);
  }

  function desktopControls() {
    const help = h('p', { class: 'muted', role: 'status', tabindex: -1 });
    const button = h('button', {
      class: 'btn', type: 'button',
      async onClick() {
        const wasFocused = document.activeElement === button;
        button.disabled = true;
        await reminders.enableDesktop();
        update();
        if (wasFocused && button.isConnected) (button.hidden ? help : button).focus();
      },
    }, 'Allow browser notifications');

    function update() {
      const status = reminders.desktopStatus();
      button.disabled = status !== 'default';
      button.hidden = status !== 'default';
      help.textContent = {
        default: 'Reminders appear in the app. You can also allow browser notifications.',
        denied: 'Notifications are blocked in this browser. You’ll see reminders in the app.',
        granted: 'Browser notifications are allowed. You can change this in your browser’s site settings.',
        unavailable: 'This browser shows reminders inside the app.',
      }[status];
    }
    update();
    return h('div', { class: 'settings-option' }, h('h3', null, 'Browser notifications'), help, button);
  }

  function section(id, title, description, ...options) {
    return h('section', { class: 'settings-section', 'aria-labelledby': id },
      h('div', { class: 'settings-heading' },
        h('h2', { id, tabindex: id === 'settings-data-heading' ? -1 : null }, title),
        h('p', { class: 'muted' }, description)),
      h('div', { class: 'settings-options' }, options));
  }

  function dataControls() {
    const status = h('p', { class: 'small muted', role: 'status' });
    const confirm = confirmation('delete-data', 'Delete all local data?',
      'This permanently removes the plans, notes, garden progress, and settings from this browser.',
      'Delete local data', () => {
        try {
          store.deleteAllData();
          reminders.clearHistory();
          TFU.navigate('#/today');
          TFU.toast('Your data was deleted from this browser');
        } catch (error) { status.textContent = error.message; }
      }, { destructive: true });

    return [
      h('div', { class: 'settings-option' },
        h('h3', null, 'Back up or move your data'),
        h('p', { class: 'muted' }, 'A backup includes your private notes. Keep the file somewhere only you can open it.'),
        h('button', { class: 'btn', type: 'button', onClick: exportData }, 'Export my data'),
        TFU.sheetControls(download),
        backupControls()),
      h('div', { class: 'settings-option' },
        h('h3', null, 'Clear this browser'),
          h('button', { class: 'btn quiet danger', type: 'button', onClick() { confirm.showModal(); } }, 'Delete all data'),
        status, confirm),
    ];
  }

  // Both partners use one device. Only shared Yes choices reach the deck.
  function afterHours() {
    const ideas = {
      Romantic: [
        ['One song', 'Choose a song from early in your relationship. Slow dance until the last note.'],
        ['A little time travel', 'Take turns describing the moment you first wanted a second date.'],
        ['Two postcards', 'Write each other a postcard from an imaginary weekend away. Read them over dessert.'],
      ],
      Flirty: [
        ['First impressions', 'Pretend you just met across the room. Take turns trying out your best opening line.'],
        ['The almost kiss', 'Sit close and trade compliments. If you both want to, finish with a kiss.'],
        ['Secret admirer', 'Send a playful invitation to the person sitting beside you. Let them choose how to reply.'],
      ],
      Spicy: [
        ['Wait for the chorus', 'Put on a song you both know. Dance close, but save the first kiss for the chorus.', 'For the second verse, whisper what you’d like to happen when the music stops.'],
        ['The unsent text', 'Finish this sentence in a whisper. “If we’d had five more minutes alone last time, I would have…”', 'Let your partner pick one part they’d like to try tonight. Ask before acting it out.'],
        ['Room service', 'Pretend your living room is a hotel suite. Offer a menu of three treats, from a midnight snack to a slow kiss.', 'Invite a special request that isn’t on the menu. Decide together whether to serve it.'],
        ['Leave it on', 'Each pick one thing you love seeing the other wear. Put it on and tell each other exactly why it works.', 'Take turns giving a private runway show. Let your partner choose the music.'],
        ['Set the pace', 'Offer a shoulder massage. Ask where touch feels welcome and let the receiver guide the pressure.'],
        ['A private wish', 'Share a fantasy you enjoy thinking about. Listen without expecting to act on it.'],
        ['Kiss by invitation', 'Take turns asking for a kiss exactly where you’d like one. Wait for a clear yes each time.'],
      ],
      'Light kink': [
        ['The password', 'Choose a word that means “kiss me” for the next five minutes. Work it into an ordinary conversation and see who breaks character first.', 'Add a second word for “come closer”. Each cue is an invitation you can decline.'],
        ['Hands to yourself', 'Sit facing each other for one minute. Keep your hands in your own lap and take turns describing a kiss you’d like.', 'Let one partner direct the kiss with three words. Try “closer”, “slower” and “again”.'],
        ['The art thief', 'One of you has stolen a priceless painting. The other is a charming detective. Flirt your way through three questions without revealing where it is.', 'Negotiate a trade for the last clue. A whispered secret or a kiss might seal the deal.'],
        ['A little authority', 'Pick a director and a star. The director gets three requests for a private photo shoot without a camera. Try “hold my gaze” or “turn slowly”.', 'Switch roles. The new director gets to choose the soundtrack and ask for a final pose.'],
        ['Your wish', 'Pick three things you both enjoy, like a slow dance, a kiss or a whispered compliment. For one song, one of you gives playful orders from that list. Then offer to switch.'],
        ['Eyes closed', 'Agree on two textures, like silk and soft cotton, and a spot on your hand or arm. Close your eyes if you like and guess which one your partner is using.'],
        ['The velvet rope', 'One of you guards the door to an imaginary private club. The other has to charm their way in. Decide together what the secret password earns you.'],
      ],
    };
    const levels = Object.keys(ideas);
    const descriptions = {
      Romantic: 'Affection, memories and small gestures.',
      Flirty: 'Teasing, compliments and playful invitations.',
      Spicy: 'Sensual touch, teasing and talking about desire.',
      'Light kink': 'Playful role-play, sensory games and taking turns leading.',
    };
    const heading = h('h2', { id: 'hours-title', tabindex: -1 });
    const content = h('div');
    const close = h('button', { type: 'button', class: 'btn quiet small', onClick: endSession }, 'Close');
    const body = h('div', { class: 'hours-body' }, heading, content);
    const dialog = h('dialog', {
      class: 'edit-dialog hours', 'aria-labelledby': heading.id,
      onCancel(event) { event.preventDefault(); endSession(); },
    }, h('div', { class: 'row between hours-header' }, h('span', { class: 'hours-label' }, 'After Hours'), close), body);

    function endSession() {
      dialog.close();
      content.replaceChildren();
      heading.textContent = '';
    }

    function show(title, ...children) {
      heading.textContent = title;
      content.replaceChildren(...children);
      body.scrollTop = 0;
      heading.focus({ preventScroll: true });
    }

    function choose(first) {
      const groups = levels.map((level, index) => {
        const descriptionId = `hours-mood-${index}`;
        return h('fieldset', { 'aria-describedby': descriptionId }, h('legend', null, level),
          h('p', { class: 'hours-mood-description', id: descriptionId }, descriptions[level]),
          ['Yes', 'Maybe', 'No'].map(value => h('label', null,
            h('input', { type: 'radio', name: level, value, required: true, autocomplete: 'off' }), value)));
      });
      show(first ? 'Your turn' : 'You go first',
        h('p', null, 'Pick privately. Only two yeses put a mood in the mix. Maybe and No both leave it out.'),
        h('form', { onSubmit(e) {
          e.preventDefault();
          const answers = new FormData(e.currentTarget);
          const yes = levels.filter(level => answers.get(level) === 'Yes');
          if (first) return reveal(yes.filter(level => first.includes(level)));
          show('Pass the phone', h('p', null, 'Your choices are hidden. Give your partner a moment to choose.'),
            h('button', { class: 'btn primary', onClick() { choose(yes); } }, 'I’m ready'));
        } }, groups, h('button', { class: 'btn primary' }, first ? 'Surprise us' : 'Hide my choices')));
    }

    function reveal(shared) {
      if (!shared.length) {
        show('Let’s leave it here', h('p', null, 'No shared yes this time. No explanation needed.'));
        return;
      }
      const deck = shared.flatMap(level => ideas[level].map(([title, text, twist]) => ({ level, title, text, twist })));
      const shortlist = new Set();
      // Shuffle once so returning to a card keeps the rest of the session in order.
      for (let i = deck.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [deck[i], deck[j]] = [deck[j], deck[i]];
      }

      function shortlistToggle(index, update) {
        return h('label', { class: 'hours-keep' },
          h('input', { type: 'checkbox', checked: shortlist.has(index),
            'aria-label': `Shortlist ${deck[index].title}`,
            onChange(event) {
              if (event.currentTarget.checked) shortlist.add(index);
              else shortlist.delete(index);
              update();
            } }),
          'Shortlist');
      }

      function shortlistLink(current) {
        const button = h('button', { type: 'button', class: 'btn link', onClick() { showShortlist(current); } });
        const update = () => { button.textContent = `View shortlist (${shortlist.size})`; };
        update();
        return { button, update };
      }

      function ideaRow(index, update) {
        return h('li', { class: 'hours-list-row' },
          h('button', { type: 'button', class: 'btn link', onClick() { draw(index); } }, deck[index].title),
          shortlistToggle(index, update));
      }

      function draw(index) {
        const idea = deck[index];
        const saved = shortlistLink(index);
        show(idea.title, h('div', { class: 'row between hours-card-meta' },
          h('span', { class: 'hours-label' }, idea.level),
          h('span', { class: 'hours-position' }, `${index + 1} of ${deck.length}`)),
          h('p', { class: 'hours-idea' }, idea.text),
          idea.twist ? h('details', { class: 'hours-twist' },
            h('summary', null, 'Turn up the heat'),
            h('p', null, idea.twist)) : null,
          h('p', { class: 'small muted' }, 'Check in before you start. Either of you can stop at any time.'),
          h('div', { class: 'actions' },
            index + 1 < deck.length ? h('button', { class: 'btn primary', onClick() { draw(index + 1); } }, 'Another idea') : null,
            index > 0 ? h('button', { class: 'btn quiet', onClick() { draw(index - 1); } }, 'Previous idea') : null,
            h('a', { class: 'btn', href: '#/plans/new?timeTogether=1', onClick: endSession }, 'Plan time together')),
          h('div', { class: 'hours-card-tools' }, shortlistToggle(index, saved.update), saved.button,
            h('button', { type: 'button', class: 'btn link', onClick() { browse(index); } }, 'Browse shared ideas')),
          h('p', { class: 'small muted' }, 'The plan will say “spend time together”. The idea stays here.'));
      }
      function browse(current) {
        const saved = shortlistLink(current);
        const groups = shared.map(level => h('section', { class: 'hours-group' },
          h('h3', null, level),
          h('ul', null, deck.map((idea, index) => ({ idea, index }))
            .filter(({ idea }) => idea.level === level)
            .map(({ index }) => ideaRow(index, saved.update)))));
        show('Shared ideas',
          h('div', { class: 'hours-card-tools' },
            h('button', { type: 'button', class: 'btn quiet small', onClick() { draw(current); } }, 'Back to current idea'),
            saved.button),
          ...groups);
      }

      function showShortlist(current) {
        const indices = [...shortlist];
        const back = h('button', { type: 'button', class: 'btn link', onClick() { browse(current); } }, 'Browse shared ideas');
        show('Your shortlist',
          h('p', { class: 'muted' }, indices.length
            ? 'Choose an idea together or pick one at random. This list clears when you end the session.'
            : 'Shortlist ideas you both want to consider. You can add them from the shared ideas list.'),
          h('div', { class: 'hours-card-tools' },
            indices.length ? h('button', { type: 'button', class: 'btn primary',
              onClick() { draw(indices[Math.floor(Math.random() * indices.length)]); } }, 'Pick from shortlist') : null,
            back),
          h('div', { class: 'hours-group' },
            h('ul', null, indices.map(index => ideaRow(index, () => showShortlist(current))))));
      }
      draw(0);
    }

    const option = h('div', { class: 'settings-option' },
      h('button', { class: 'btn', 'aria-haspopup': 'dialog', onClick() {
        dialog.showModal();
        show('What feels right tonight?',
          h('p', null, 'Mix romance, flirting, spice and light kink. Choose separately on one device, then discover an idea together.'),
          h('p', null, 'Agree on limits first. Either of you can say “pause” and stop.'),
          h('p', { class: 'small muted' }, 'Your answers aren’t saved. Closing or leaving this page ends the session.'),
          h('button', { class: 'btn primary', onClick() { choose(); } }, 'We’re both 18+ and want to play'));
      } }, 'Open After Hours'), dialog);
    // A cached page can keep its DOM and in-memory answers across a back navigation.
    window.addEventListener('pagehide', endSession);
    return {
      option,
      dispose() {
        window.removeEventListener('pagehide', endSession);
        endSession();
      },
    };
  }

  TFU.registerView('settings', {
    render(root, route) {
      const preferences = store.getSettings();
      const id = route.query.get('reminder');
      const selection = id ? { id, day: route.query.get('date') } : null;
      const paused = h('input', {
        type: 'checkbox', id: 'pause-reminders', checked: reminders.pausedToday(),
        onChange(event) { reminders.setPausedToday(event.currentTarget.checked); },
      });
      const pauseControl = h('div', { class: 'settings-option' },
        h('label', { class: 'setting-toggle', for: paused.id }, paused, 'Pause reminders today'),
        h('p', { class: 'small muted' }, 'App and browser reminders resume at midnight. Your plans stay on Today.'));
      const unsubscribe = reminders.subscribePause((isPaused) => { paused.checked = isPaused; });
      const calendar = calendarControls(selection);
      const hours = afterHours();
      root.append(
        h('header', { class: 'page-head' }, h('div', null, h('h1', null, 'Settings'), h('p', null, 'Everything stays in this browser'))),
        section('settings-reminders-heading', 'Reminders', 'Keep Time for Us open for app reminders. Browser and calendar alerts use generic wording.',
          selection ? [calendar, pauseControl, desktopControls()] : [pauseControl, desktopControls(), calendar]),
        section('settings-garden-heading', 'Garden', 'Choose what you see after a plan happens.',
          setting('garden', 'Show my garden', preferences.garden),
          setting('celebrations', 'Celebrate a completed plan', preferences.celebrations)),
        section('settings-hours-heading', 'After Hours', 'Optional date ideas for two adults.', hours.option),
        section('settings-data-heading', 'Your data', 'Back up, transfer, or clear the data on this device.', ...dataControls()));
      if (selection) calendar.querySelector('h3').focus();
      return () => { unsubscribe(); hours.dispose(); };
    },
    live: false,
  });
})(window.TFU);

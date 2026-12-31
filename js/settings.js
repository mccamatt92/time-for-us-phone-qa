(function (TFU) {
  'use strict';

  const { h, store, reminders, dates, fmt } = TFU;
  // The Windows app (desktop/preload.js) sets tfuDesktop. It keeps its own data, apart from any browser.
  const words = window.tfuDesktop
    ? { place: 'app', alerts: 'Windows notifications', allow: 'Windows notifications', manage: 'Do not disturb hides them, but not the countdown or the full-screen alert. You can change this in Windows Settings.', open: 'Closing the window keeps reminders on. Quit from the tray to stop them.' }
    : { place: 'browser', alerts: 'Browser notifications', allow: 'browser notifications', manage: 'You can change this in your browser’s site settings.', open: 'Keep Time for Us open for app reminders.' };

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

  // The Windows app's automatic copies, newest first.
  function dailyCopies(choose) {
    if (!window.tfuDesktop) return null;
    const list = h('div', { class: 'daily-copies' });
    window.tfuDesktop.backups.list().then((days) => {
      if (!days.length) return;
      list.append(h('p', null, 'Daily copies on this PC'), ...days.map((day) => h('button', {
        class: 'btn small', type: 'button', onClick() { choose(day); },
      }, fmt.day(day))));
      const labels = ['Before your last restore', 'Before the restore before it', 'Before the third-last restore'];
      return Promise.all(TFU.backup.names.map((name, i) => window.tfuDesktop.backups.read(name).then(() =>
        h('button', { class: 'btn small', type: 'button', onClick() { choose(name); } }, labels[i]), () => null)))
        .then((older) => list.append(...older.filter(Boolean)));
    });
    return list;
  }

  const copiesLeft = 'Some daily copies on this PC couldn’t be deleted. Try again in a moment.';
  function dailyBackupSetting() {
    if (!window.tfuDesktop) return null;
    const box = h('input', { type: 'checkbox', id: 'daily-backup', checked: TFU.backup.enabled(),
      async onChange() { if (!(await TFU.backup.setEnabled(box.checked))) TFU.toast(copiesLeft); } });
    return h('div', { class: 'settings-option' },
      h('label', { class: 'setting-toggle', for: box.id }, box, 'Keep a daily copy on this PC'),
      h('p', { class: 'small muted' }, 'Covers the last 7 days you used the app, including private notes you’ve since cleared. Turning this off deletes the copies.'));
  }

  function backupControls() {
    let contents = null;
    let chosen = null;
    const status = h('p', { class: 'small muted', role: 'status' });
    const confirm = confirmation('restore-data', 'Restore this backup?',
      `This replaces the plans, notes, and settings in this ${words.place} with the contents of the selected file.`,
      'Replace local data', async () => {
        if (contents === null) return;
        try {
          await TFU.backup.beforeRestore();
          store.restoreBackup(contents);
          TFU.backup.afterRestore(TFU.backup.names.includes(chosen));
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
    // Checks a backup and says what's in it before it can be restored.
    function offer(text) {
      const backup = store.parseBackup(text);
      const count = (items, one, many = `${one}s`) => `${items.length} ${items.length === 1 ? one : many}`;
      const counts = [
        count(backup.plans, 'plan'), count(backup.checkins, 'check-in'),
        count(backup.reviews, 'review'), count(backup.followUps, 'follow-up'),
      ];
      status.textContent = `Backup contains ${counts.join(', ')}.`;
      contents = text;
      restore.disabled = false;
    }
    async function chooseCopy(name) {
      contents = null;
      chosen = name;
      restore.disabled = true;
      try { offer(await window.tfuDesktop.backups.read(name)); }
      catch { status.textContent = 'This copy couldn’t be read. Try another one.'; }
    }
    const picker = h('input', {
      type: 'file', id: 'backup-file', accept: '.json,application/json',
      async onChange() {
        const file = picker.files[0];
        contents = chosen = null;
        restore.disabled = true;
        status.textContent = file ? 'Reading backup…' : '';
        if (!file) return;
        try {
          const text = await file.text();
          if (!picker.isConnected || picker.files[0] !== file) return;
          offer(text);
        } catch (error) {
          if (picker.isConnected && picker.files[0] === file) status.textContent = error.message;
        }
      },
    });
    return h('details', { class: 'settings-disclosure' },
      h('summary', null, 'Restore a backup'),
      h('div', { class: 'settings-backup' },
        dailyCopies(chooseCopy),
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
    status.textContent = window.tfuDesktop ? 'Check the alert after you import it.' : `Plan reminder downloaded for ${fmt.day(item.date)} at ${fmt.time(start)}. Check the alert after importing it.`;
  }

  function calendarControls(selection) {
    const status = h('p', { class: 'small muted', role: 'status' });
    const item = selection ? chosenCalendarItem(selection, new Date()) : null;
    return h('div', { class: 'settings-option' },
      h('h3', { id: 'calendar-heading', tabindex: -1 }, 'Calendar reminder'),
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
    }, `Allow ${words.allow}`);

    function update() {
      const status = reminders.desktopStatus();
      button.disabled = status !== 'default';
      button.hidden = status !== 'default';
      help.textContent = {
        default: 'Reminders appear in the app. You can also allow ' + words.allow + '.',
        denied: `Notifications are blocked for this ${words.place}. You’ll see reminders in Time for Us.`,
        granted: `${words.alerts} are allowed. ${words.manage}`,
        unavailable: 'Reminders appear inside Time for Us.',
      }[status];
    }
    update();
    return h('div', { class: 'settings-option' }, h('h3', null, words.alerts), help, button);
  }

  // Only the Windows app can start by itself or cover the screen.
  function windowsControls() {
    if (!window.tfuDesktop) return null;
    // Windows itself turns startup on for the Store version, so that one gets a button to the right page.
    function startupControl() {
      if (window.tfuDesktop.store) {
        return h('button', { class: 'btn small', type: 'button', onClick() { window.tfuDesktop.startup(); } }, 'Start with Windows…');
      }
      const startup = h('input', { type: 'checkbox', id: 'startup',
        async onChange() { startup.checked = await window.tfuDesktop.startup(startup.checked); } });
      window.tfuDesktop.startup().then((on) => { startup.checked = on; });
      return h('label', { class: 'setting-toggle', for: startup.id }, startup, 'Start with Windows');
    }
    const box = h('input', { type: 'checkbox', id: 'full-alert', checked: TFU.alert.enabled(),
      onChange() { TFU.alert.setEnabled(box.checked); } });
    const float = h('input', { type: 'checkbox', id: 'float-auto', checked: TFU.float.auto(),
      onChange() { TFU.float.setAuto(float.checked); } });
    const option = (...parts) => h('div', { class: 'settings-option' }, parts);
    return [option(startupControl(),
      h('p', { class: 'small muted' }, 'Opens quietly in the tray, so a reminder never depends on you opening the app.')),
      option(h('label', { class: 'setting-toggle', for: float.id }, float, 'Open the countdown for the last 30 minutes'),
      h('p', { class: 'small muted' }, 'It opens by itself before it’s time to wrap up. Drag it where you like, and it stays there next time.')),
      option(h('label', { class: 'setting-toggle', for: box.id }, box, 'Cover the screen when it’s time to wrap up'),
      h('p', { class: 'small muted' }, 'For evenings when a small alert is easy to miss. Press Esc to close it.'),
      h('button', { class: 'btn small', type: 'button', onClick() { TFU.alert.show(); } }, 'Preview it'))];
  }

  function section(id, title, description, ...options) {
    return h('section', { class: 'settings-section', 'aria-labelledby': id },
      h('div', { class: 'settings-heading' },
        h('h2', { id, tabindex: -1 }, title),
        h('p', { class: 'muted' }, description)),
      h('div', { class: 'settings-options' }, options));
  }

  function shortcuts(root, hours) {
    function jump(label, selector) {
      const target = root.querySelector(selector);
      return target && h('button', { type: 'button', 'aria-label': label,
        onClick() {
          const disclosure = target.closest('details');
          if (disclosure) disclosure.open = true;
          target.focus({ preventScroll: true });
          target.scrollIntoView({ block: 'start' });
        },
      }, label);
    }
    return h('nav', { class: 'settings-jumps', 'aria-label': 'Settings shortcuts' },
      jump('Calendar', '#calendar-heading'),
      jump(hours?.title, '#settings-hours-heading'),
      jump('Import plans', '#sheet-import-summary'),
      jump('Backups', '#settings-data-heading'));
  }

  function dataControls() {
    const status = h('p', { class: 'small muted', role: 'status' });
    const confirm = confirmation('delete-data', 'Delete all local data?',
      `This permanently removes the plans, notes, garden progress, and settings from this ${words.place}.${window.tfuDesktop ? ' The daily copies go too.' : ''}`,
      'Delete local data', async () => {
        try {
          store.deleteAllData();
          reminders.clearHistory();
          localStorage.removeItem('tfu.startup.asked');
          localStorage.removeItem('tfu.alerts.asked');
          document.getElementById('sheet-rows').value = '';
          const all = !window.tfuDesktop || await TFU.backup.clear();
          TFU.navigate('#/today');
          TFU.toast(all ? `Your data was deleted from this ${words.place}` : copiesLeft);
        } catch (error) { status.textContent = error.message; }
      }, { destructive: true });

    return [
      dailyBackupSetting(),
      h('div', { class: 'settings-option' },
        h('h3', null, 'Back up or move your data'),
        h('p', { class: 'muted' }, 'A backup includes your private notes. Keep the file somewhere only you can open it.'),
        h('button', { class: 'btn', type: 'button', onClick: exportData }, 'Export my data'),
        TFU.sheetControls(download),
        backupControls()),
      h('div', { class: 'settings-option' },
        h('h3', null, `Clear this ${words.place}`),
          h('button', { class: 'btn quiet danger', type: 'button', onClick() { confirm.showModal(); } }, 'Delete all data'),
        status, confirm),
    ];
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
        h('p', { class: 'small muted' }, 'Reminders resume at midnight. Your plans stay on Today.'));
      const unsubscribe = reminders.subscribePause((isPaused) => { paused.checked = isPaused; });
      const calendar = calendarControls(selection);
      const hours = TFU.afterHours?.();
      root.append(
        h('header', { class: 'page-head' }, h('div', null, h('h1', null, 'Settings'), h('p', null, `Everything stays in this ${words.place}`))),
        section('settings-reminders-heading', 'Reminders', `${words.open} Alerts never say what the plan is.`,
          selection ? [calendar, pauseControl, desktopControls()] : [pauseControl, windowsControls(), desktopControls(), calendar]),
        section('settings-garden-heading', 'Garden', 'Choose what you see after a plan happens.',
          setting('garden', 'Show my garden', preferences.garden),
          setting('celebrations', 'Celebrate a completed plan', preferences.celebrations)),
        ...(hours ? [section('settings-hours-heading', hours.title, hours.about, hours.option)] : []),
        section('settings-data-heading', 'Your data', 'Back up, transfer, or clear the data on this device.', ...dataControls()),
        ...(window.tfuDesktop ? [h('p', { class: 'small muted' }, `Ctrl+N starts a new plan, and Ctrl+1 to Ctrl+4 switch screens. For larger or smaller text, hold Ctrl and press + or -. Version ${window.tfuDesktop.version}`)] : []));
      root.querySelector('.page-head').after(shortcuts(root, hours));
      if (selection) calendar.querySelector('h3').focus();
      return () => { unsubscribe(); hours?.dispose(); };
    },
    live: false,
  });
})(window.TFU);

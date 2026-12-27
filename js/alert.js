// alert.js: an optional full-screen wrap-up alert in the Windows app. Owner: Claude.
// Off until it's chosen in Settings. Like every alert, it never says what the plan is.
(function (TFU) {
  'use strict';
  const { h, store } = TFU;
  const grace = 15 * 60_000; // same window as reminders.js
  let win = null;
  let count = 0;

  // Kept with the other settings, so a backup brings it along.
  const enabled = () => Boolean(window.tfuDesktop) && store.getSettings().fullAlert === true;
  const setEnabled = (on) => store.setSetting('fullAlert', on);

  // Returns true when the alert is on screen. With no id it's a preview, and nothing it does is saved.
  // onEscape runs when it's closed without an answer, so the reminder can wait somewhere quieter.
  function show(id = null, onEscape = () => {}) {
    if (win) win.close();
    win = window.open('about:blank', `tfu-alert-${++count}`); // never the name of one that's still closing
    if (!win) return false;
    const doc = win.document;
    const own = win;
    const item = id && store.getItem(id);
    const close = () => own.close();
    const answer = () => { if (item) TFU.reminders.answered(id); close(); };
    doc.documentElement.lang = 'en';
    doc.title = 'Time to wrap up';
    doc.head.append(h('link', { rel: 'stylesheet', href: new URL('css/app.css', document.baseURI).href }));
    const title = h('h1', { id: 'alert-title', 'aria-live': 'polite' });
    const detail = h('p', { class: 'float-detail', id: 'alert-detail' });
    const note = h('textarea', {
      id: 'alert-note', rows: 3, autocomplete: 'off', value: item ? item.resumeNote : '',
      onInput() { if (item) store.setResumeNote(id, note.value); },
    });
    doc.body.className = 'alert';
    doc.body.append(h('main', { role: 'dialog', 'aria-labelledby': 'alert-title', 'aria-describedby': 'alert-detail alert-esc' },
      title, detail,
      h('label', { for: 'alert-note' }, 'Where will you pick this up tomorrow?'),
      note,
      h('div', { class: 'actions' },
        h('button', { class: 'btn primary', type: 'button', onClick: answer }, 'I’m wrapping up'),
        h('button', { class: 'btn', type: 'button', onClick() { if (item) TFU.reminders.postpone(id, 15); answer(); } }, 'Move the plan 15 min')),
      h('p', { class: 'small muted', id: 'alert-esc' }, 'Press Esc to close')));
    doc.addEventListener('keydown', (event) => {
      // An Esc in its first second was meant for whatever this just covered.
      if (event.key !== 'Escape' || (item && event.timeStamp < 1000)) return;
      onEscape();
      close();
    });

    function update() {
      const now = item ? store.getItem(id) : null;
      // Done, skipped, moved or long past: there's nothing left to ask.
      if (item && (now?.status !== 'pending' || now.date !== item.date || now.time !== item.time
        || Date.now() >= TFU.dates.at(item.date, item.time).getTime() + grace)) return close();
      const next = item ? TFU.float.state(Date.now(), { start: TFU.dates.at(item.date, item.time).getTime(), cue: store.cueTime(item).getTime() }) : { title: 'Time to wrap up', detail: 'This is a preview. Nothing here is saved.' };
      if (title.textContent !== next.title) title.textContent = next.title;
      if (detail.textContent !== next.detail) detail.textContent = next.detail;
    }
    const timer = own.setInterval(update, 1000);
    const unsubscribe = store.subscribe(update);
    own.addEventListener('pagehide', () => {
      own.clearInterval(timer);
      unsubscribe();
      if (win === own) win = null;
      if (item) TFU.refresh(); // Today shows the note that was just written
    }, { once: true });
    update();
    // Typing meant for another app lands in the note, never on a button.
    note.focus();
    return true;
  }

  TFU.alert = { enabled, setEnabled, show };
})(window.TFU);

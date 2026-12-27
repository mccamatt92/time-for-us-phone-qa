// backup.js: automatic daily copies in the Windows app. Owner: Claude.
// The shell keeps one file per day used, the newest seven, in the app's own data folder on this PC.
// They hold private text, so turning this off or deleting all data deletes them too.
(function (TFU) {
  'use strict';
  const { store } = TFU;
  const key = 'tfu.backup.off';
  const names = ['before-restore', 'before-restore-2', 'before-restore-3'];
  const restoredKey = 'tfu.backup.restored';
  let last = null;

  const enabled = () => localStorage.getItem(key) !== '1';
  // Saves only when something changed, and never lets an empty app replace a real copy.
  async function save() {
    const data = store.exportData();
    if (!enabled() || data === last || !(store.plans().length || store.checkins().length)) return;
    try {
      await window.tfuDesktop.backups.save(TFU.dates.dateKey(), data);
      last = data;
    } catch { /* The next minute tries again. */ }
  }
  // A short fingerprint, so an untouched restore can be recognised without storing it twice.
  function fingerprint() {
    let sum = 0;
    const data = store.exportData();
    for (let i = 0; i < data.length; i++) sum = (Math.imul(sum, 31) + data.charCodeAt(i)) | 0;
    return `${data.length}:${sum}`;
  }
  // Kept apart from the daily copies, so restoring the wrong one can be put right.
  // Trying several copies in a row keeps what was here before the first. A change in between looks like
  // new data worth keeping, so the last three are kept and your own can't be pushed out by one tick of a box.
  async function beforeRestore() {
    if (!window.tfuDesktop || !enabled() || localStorage.getItem(restoredKey) === fingerprint()) return;
    const { read, save: write } = window.tfuDesktop.backups;
    try {
      const kept = [];
      // Only a copy that doesn't exist may be passed over. One that can't be read right now must not be replaced.
      for (const name of names) kept.push(await read(name).catch((error) => { if (!/ENOENT/.test(error.message)) throw error; }));
      // Each different copy once, so repeats never push one out. Oldest first, so stopping halfway loses nothing.
      const next = [...new Set([store.exportData(), ...kept])].filter(Boolean).slice(0, names.length);
      for (let i = next.length - 1; i >= 0; i--) if (next[i] !== kept[i]) await write(names[i], next[i]);
    } catch { throw new Error('Your current data couldn’t be copied first, so nothing was restored. Try again in a moment.'); }
  }
  // With your own data back in place, the next restore has to save it again.
  function afterRestore(own) {
    if (own) localStorage.removeItem(restoredKey);
    else if (window.tfuDesktop && enabled()) localStorage.setItem(restoredKey, fingerprint());
  }
  // Resolves to false if a file couldn't be deleted.
  async function clear() {
    last = null;
    localStorage.removeItem(restoredKey);
    try {
      await window.tfuDesktop.backups.clear();
      return true;
    } catch { return false; }
  }
  function setEnabled(on) {
    if (!on) {
      localStorage.setItem(key, '1');
      return clear();
    }
    localStorage.removeItem(key);
    return save().then(() => true);
  }
  function start() {
    if (!window.tfuDesktop) return;
    save();
    setInterval(save, 60_000);
  }

  TFU.backup = { names, enabled, setEnabled, start, clear, beforeRestore, afterRestore };
})(window.TFU);

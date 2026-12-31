(function (TFU) {
  'use strict';
  const { h, dates, store } = TFU;
  const header = 'Date,Time,Cue,Action,Wrap up,Plan B';
  const limit = 128 * 1024;

  // Sheets copies a tab-separated range and exports comma-separated files.
  // Match a whole field, including doubled quotes and embedded line breaks.
  function records(text) {
    const source = text.trim().replace(/\r\n?/g, '\n') + '\n';
    const first = source.split('\n', 1)[0];
    // Excel separates with semicolons where a comma is the decimal mark.
    const mark = first.includes('\t') ? '\t' : first.includes(',') ? ',' : ';';
    // Quotation marks inside a cell are just text. Only a leading one wraps it.
    const field = new RegExp(`(?:"((?:[^"]|"")*)"|([^"${mark}\\n][^${mark}\\n]*|))(${mark}|\\n)`, 'y');
    const rows = [];
    let row = [];
    while (field.lastIndex < source.length) {
      const match = field.exec(source);
      if (!match) throw new Error('Check the quotation marks in your sheet.');
      row.push((match[1]?.replace(/""/g, '"') ?? match[2]).replace(/\s+/g, ' ').trim());
      if (match[3] === '\n') {
        rows.push(row);
        row = [];
      }
    }
    return rows;
  }

  // Sheets copies dates and times as they look, so 14/06/2026 and 7:30 PM arrive as often as 2026-06-14 and 19:30.
  const slashed = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/;
  const yearFirst = /^(\d{4})[./-](\d{1,2})[./-](\d{1,2})$/;
  const pad = (n) => String(n).padStart(2, '0');
  // One date past the 12th settles the order for the whole sheet. Otherwise it's the order this PC uses.
  function monthFirst(column) {
    const pairs = column.map((cell) => slashed.exec(cell)).filter(Boolean);
    if (pairs.some((pair) => pair[1] > 12)) return false;
    if (pairs.some((pair) => pair[2] > 12)) return true;
    return new Intl.DateTimeFormat().formatToParts()[0].type === 'month';
  }
  function readDate(cell, american) {
    const parts = yearFirst.exec(cell);
    if (parts) return [parts[1], pad(parts[2]), pad(parts[3])].join('-');
    const [, a, b, year] = slashed.exec(cell) || [];
    return year ? [year, pad(american ? a : b), pad(american ? b : a)].join('-') : cell;
  }
  function readTime(cell) {
    const [, hour, minute, half] = /^(\d{1,2}):(\d{2})(?::\d{2})?(?: ?([ap])\.?m\.?)?$/i.exec(cell) || [];
    if (!hour || (half && (hour < 1 || hour > 12))) return '';
    return pad(half ? hour % 12 + (half.toLowerCase() === 'p' ? 12 : 0) : hour) + ':' + minute;
  }

  function preview(text) {
    if (text.length > limit) throw new Error('Paste a smaller range of cells.');
    const [labels, ...rows] = records(text);
    while (labels.length > 1 && !labels.at(-1)) labels.pop(); // an empty column at the end
    const names = labels.map(label => label.toLowerCase());
    const allowed = header.toLowerCase().split(',');
    if (!allowed.slice(0, 4).every(key => names.includes(key)) ||
        new Set(names).size !== names.length || names.some(key => !allowed.includes(key))) {
      throw new Error('Check the header row against the template. Use each column once.');
    }
    if (rows.filter(cells => cells.some(Boolean)).length > 100) throw new Error('Import up to 100 rows at a time.');
    const key = p => JSON.stringify([p.date, p.time, p.cue, p.action, p.wrapUp, p.planB]);
    const seen = new Set(store.plans().filter(p => p.rhythm === 'once').map(store.planForDisplay).map(key));
    const american = monthFirst(rows.map(cells => cells[names.indexOf('date')]));
    const plans = [], skipped = [];
    rows.forEach((cells, i) => {
      if (!cells.some(Boolean)) return;
      const fail = reason => { throw new Error('Row ' + (i + 2) + ' — ' + reason); };
      if (cells.slice(names.length).some(Boolean)) fail('Check for extra cells.');
      const [day, clock, cue, action, wrap, planB] = allowed.map(name => cells[names.indexOf(name)] || '');
      const date = readDate(day, american), time = readTime(clock);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || dates.dateKey(dates.parseKey(date)) !== date || date < dates.dateKey())
        fail('Use today or a future date, like 2030-06-14 or 14/06/2030.');
      if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time) || dates.at(date, time).getHours() !== Number(time.slice(0, 2)))
        fail('Use a valid local time, like 19:30 or 7:30 PM.');
      if (!cue || !action || cue.length > 140 || action.length > 200 || planB.length > 200)
        fail('Include a cue (up to 140 characters) and an action (up to 200). Plan B can use up to 200.');
      if (!['', '0', '5', '10', '15', '30', '45', '60'].includes(wrap)) fail('Use 0, 5, 10, 15, 30, 45 or 60 minutes for Wrap up.');
      const plan = { date, time, cue, action, wrapUp: Number(wrap || 10), planB, rhythm: 'once' };
      const id = key(plan);
      if (seen.has(id)) skipped.push(i + 2);
      else plans.push(plan);
      seen.add(id);
    });
    if (!plans.length && !skipped.length) throw new Error('Include at least one plan under the headers.');
    return { plans, skipped };
  }

  TFU.sheetControls = function (download) {
    const status = h('p', { role: 'status' });
    const list = h('div', { class: 'sheet-preview' });
    const input = h('textarea', { id: 'sheet-rows', rows: 4, placeholder: header, spellcheck: 'false',
      onInput() { picker.value = ''; reset(); } });
    const picker = h('input', { type: 'file', id: 'sheet-file', accept: '.csv,text/csv',
      async onChange() {
        reset();
        const file = picker.files[0];
        if (!file) return;
        input.value = '';
        if (file.size > limit) {
          status.textContent = 'Choose a CSV up to 128 KB.';
          return;
        }
        picker.disabled = input.disabled = review.disabled = true;
        try {
          input.value = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
          show();
        } catch { status.textContent = 'Choose a readable UTF-8 CSV file.'; }
        finally { picker.disabled = input.disabled = review.disabled = false; }
      } });
    const review = h('button', { type: 'button', class: 'btn', onClick: show }, 'Preview plans');
    const actions = h('div');
    function reset() {
      input.removeAttribute('data-saved');
      status.textContent = '';
      list.replaceChildren();
      actions.replaceChildren();
    }
    function clear() {
      reset();
      picker.value = input.value = '';
      input.focus();
    }
    function show() {
      reset();
      try {
        const { plans, skipped } = preview(input.value);
        input.toggleAttribute('data-saved', !plans.length); // all here already, so leaving loses nothing
        status.textContent = plans.length + ' ready to add.' +
          (skipped.length ? ' Skipping duplicate rows — ' + skipped.join(', ') + '.' : '');
        for (const p of plans) {
          list.append(h('div', null,
            h('time', null, dates.parseKey(p.date).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' }) + ', ' + TFU.fmt.time(dates.at(p.date, p.time))),
            h('p', null, 'When ' + p.cue + ', I’ll ' + p.action),
            h('p', { class: 'small muted' }, p.wrapUp ? 'Wrap up ' + p.wrapUp + ' min before' : 'No reminder to wrap up'),
            p.planB && h('p', { class: 'small muted' }, 'Plan B: ' + p.planB)));
        }
        if (plans.length) actions.append(h('div', { class: 'actions' },
          h('button', { type: 'button', class: 'btn primary', onClick() {
            try {
              // The date or existing plans may have changed since preview.
              const current = preview(input.value);
              if (JSON.stringify(current.plans) !== JSON.stringify(plans)) return show();
              store.importPlans(plans);
              clear();
              status.textContent = 'Added ' + plans.length + ' to Plans.';
            } catch (error) { status.textContent = error.message; }
          } }, plans.length === 1 ? 'Add 1 plan' : 'Add ' + plans.length + ' plans'),
          h('button', { type: 'button', class: 'btn quiet', onClick: clear }, 'Cancel')));
      } catch (error) { status.textContent = error.message; }
    }
    return h('details', { class: 'settings-disclosure' },
      h('summary', { id: 'sheet-import-summary' }, 'Import from Google Sheets'),
      h('div', { class: 'settings-backup sheet-import' },
        h('p', null, 'Add up to 100 one-off plans on this device. Your sheet stays private.'),
        h('button', { type: 'button', class: 'btn', onClick() {
          download(header + '\r\n' + dates.addDays(dates.dateKey(), 1) +
            ',19:30,I finish work,walk to the harbour,10,make tea together\r\n', 'text/csv', 'time-for-us-plans.csv');
        } }, 'Download CSV template'),
        h('p', { class: 'small muted' }, 'Include Date, Time, Cue and Action. Optional columns are Wrap up (minutes: 10 if blank, 0 for none) and Plan B.'),
        h('label', { for: picker.id }, 'Choose a CSV file'), picker,
        h('label', { for: input.id }, 'Or paste rows with headers'), input,
        review, status, list, actions));
  };
})(window.TFU);

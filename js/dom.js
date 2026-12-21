// dom.js: tiny element builder. Owner: Claude.
// h('button', { class: 'btn', onClick: fn }, 'Label', childNode, [moreChildren])
// Text children are always inserted as text nodes, so user input is never parsed as HTML.
window.TFU = window.TFU || {};
(function (TFU) {
  'use strict';

  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'value') el.value = v;
        else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
        else if (typeof v === 'boolean' && k in el) el[k] = v;
        else el.setAttribute(k, v === true ? '' : String(v));
      }
    }
    for (const c of children.flat(Infinity)) {
      if (c == null || c === false) continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }

  TFU.h = h;
})(window.TFU);

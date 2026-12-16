import { MAX_FILE_BYTES, MAX_FILE_MB, MAX_FILES } from '../../../protocol/limits'
import { duration } from '../../../protocol/time'
import { HARNESS_NAMES } from '../../../protocol/types'
import { INLINE } from '../http/respond'
import { markdown, steps } from './logic'

// The browser side shared by the chat and an agent's page, inlined in both, which define input, errorEl, ERRORS and
// gone(): drawing a message and its answer, sending, and the input box. Everything is built from text nodes.
export const DRAW_SCRIPT = `
  ${markdown.toString()}
  ${steps.toString()}
  ${duration.toString()}
  var HARNESS_NAMES = ${JSON.stringify(HARNESS_NAMES)};
  var ORIGINS = { local: 'sent locally', remote: 'sent remotely', terminal: 'typed in the terminal' };
  var MAX_FILES = ${MAX_FILES}, MAX_FILE_BYTES = ${MAX_FILE_BYTES}, MAX_FILE_MB = ${MAX_FILE_MB}, INLINE = ${JSON.stringify(INLINE)};
  var TIME = new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit' });
  // Enter sends where there is a keyboard; on a touch screen it starts a new line and the button sends.
  var keySends = matchMedia('(hover: hover) and (pointer: fine)').matches;

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function setText(node, text) { if (node.textContent !== text) node.textContent = text; }
  // Puts nodes into parent in this order, moving only those out of place, so selections and scroll positions survive.
  function place(parent, nodes) {
    nodes.forEach(function (n, i) { if (parent.children[i] !== n) parent.insertBefore(n, parent.children[i] || null); });
    while (parent.children.length > nodes.length) parent.lastChild.remove();
  }
  function runs(a) { return [HARNESS_NAMES[a.harness] || a.harness].concat(a.model || []).join(' · '); }
  function pill(node, a) {
    node.hidden = !a;
    if (a) setText(node, node.title = runs(a));
  }
  function atBottom(node) { return node.scrollTop + node.clientHeight >= node.scrollHeight - 4; }
  function clock(ms) { return TIME.format(ms); }
  function spans(line) {
    return line.map(function (s) {
      if (s.kind === 'text') return document.createTextNode(s.text);
      var n = el(s.kind, '', s.text);
      if (s.kind === 'a') { n.setAttribute('href', s.href); n.target = '_blank'; n.rel = 'noopener noreferrer'; }
      return n;
    });
  }
  function rich(node, text) {
    if (node.source === text) return;
    node.source = text;
    node.replaceChildren.apply(node, markdown(text).map(function (b) {
      if (b.kind === 'table') return table(b.rows);
      var n = el(b.kind);
      if (b.kind === 'ul' || b.kind === 'ol') b.lines.forEach(function (l) { var li = el('li'); li.append.apply(li, spans(l)); n.append(li); });
      else b.lines.forEach(function (l, i) { if (i) n.append(el('br')); n.append.apply(n, spans(l)); });
      return n;
    }));
  }
  function table(rows) {
    var t = el('table');
    rows.forEach(function (row, r) {
      var tr = el('tr');
      row.forEach(function (cell) { var c = el(r ? 'td' : 'th'); c.append.apply(c, spans(cell)); tr.append(c); });
      t.append(tr);
    });
    return t;
  }
  // The start of a reply as one line of text.
  function plain(text) {
    return markdown(text.slice(0, 300)).map(function (b) {
      return (b.rows ? b.rows.flat() : b.lines).map(function (l) { return l.map(function (s) { return s.text; }).join(''); }).join(' ');
    }).join(' ');
  }
  // The step a running message is on.
  function step(m) {
    var lines = m.progress || [];
    return (lines[lines.length - 1] || 'Working').replace(/^→ /, '');
  }
  function failure(m) { return 'Failed' + (m.exitCode != null ? ' (exit ' + m.exitCode + ')' : '') + (m.error ? ': ' + m.error : ''); }

  // An agent's answer to message m, in view a (made when absent): head, if given, then its steps under one line (the
  // step it is on while it works, else how many) that folds them away, the reply, and why there is none yet.
  function answer(a, m, waiting, head) {
    if (!a) {
      a = { box: el('div', 'answer'), steps: el('details', 'steps'), summary: el('summary'), label: el('span'), log: el('div', 'log'),
        body: el('div', 'md'), state: el('div', 'state') };
      a.summary.append(a.label);
      a.steps.append(a.summary, a.log);
      a.steps.open = true;
    }
    var all = m.progress || [], working = m.status === 'running', lines = working ? all : steps(all, m.reply || '');
    var n = Math.max(m.progressCount || 0, all.length) - (all.length - lines.length);
    a.steps.classList.toggle('working', working);
    setText(a.label, working ? step(m) : n + (n === 1 ? ' step' : ' steps'));
    if (a.n !== n) {
      var pinned = atBottom(a.log);
      a.log.textContent = lines.join('\\n');
      if (pinned) a.log.scrollTop = a.log.scrollHeight;
      a.n = n;
    }
    rich(a.body, m.reply || '');
    var failed = m.status === 'failed', state = failed ? failure(m) : m.status === 'queued' ? waiting : '';
    setText(a.state, state);
    a.state.className = failed ? 'state failed' : 'state';
    place(a.box, (head ? [head] : []).concat(working || n ? [a.steps] : [], m.reply ? [a.body] : [], state ? [a.state] : []));
    return a;
  }
  function size(bytes) {
    return bytes < 1024 ? bytes + ' B' : bytes < 1048576 ? Math.round(bytes / 1024) + ' KB' : (bytes / 1048576).toFixed(1) + ' MB';
  }
  // The files sent with m, which is at url, into box: a picture shows itself, anything else its name and size. A copied
  // turn's files stay on the server it was sent to, so they are only named.
  function attached(box, m, url) {
    var files = m.files || [];
    if (box.shown === files.length) return;
    box.shown = files.length;
    box.replaceChildren.apply(box, files.map(function (f, n) {
      var a = el(m.origin ? 'span' : 'a', 'file');
      if (m.origin || INLINE.indexOf(f.type) < 0) a.append(el('span', 'name', f.name), el('span', 'size', size(f.size)));
      if (m.origin) return a;
      a.href = url + '/files/' + n; a.rel = 'noopener';
      if (INLINE.indexOf(f.type) < 0) { a.download = f.name; return a; }
      var img = el('img');
      img.src = a.href; img.alt = f.name; img.loading = 'lazy';
      a.className = 'file image'; a.target = '_blank'; a.append(img);
      return a;
    }));
  }
  // Message m to an agent, in view t (made when absent): the text, its files, what to say under it, and the answer.
  // A turn in a room has the room's posts for its text, which the room shows, so here it is only named.
  function turn(t, m, meta, waiting, url) {
    if (m.origin === 'line') return t || { li: el('li', 'line', m.text) };
    t = t || { li: el('li'), you: el('div', 'you'), files: el('div', 'files'), meta: el('div', 'meta') };
    setText(t.you, m.text);
    attached(t.files, m, url);
    setText(t.meta, meta.concat(m.room ? 'a turn in the room ' + m.room : [], ORIGINS[m.origin] || []).join(' · '));
    t.view = answer(t.view, m, waiting);
    place(t.li, (m.text ? [t.you] : []).concat(m.files ? [t.files] : [], [t.meta, t.view.box]));
    return t;
  }

  function post(url, body, onError, files, method) {
    var form = files && files.length ? new FormData() : null;
    if (form) {
      form.append('text', body.text);
      files.forEach(function (f) { form.append('file', f, f.name); });
    }
    return fetch(url, form ? { method: 'POST', body: form }
      : { method: method || 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (res) {
        if (res.ok) return res.status === 204 ? {} : res.json();
        if (res.status === 401) { gone(); return null; }
        return res.json().catch(function () { return {}; }).then(function (j) {
          onError(ERRORS[res.status] || j.error || 'Could not send (' + res.status + ')');
          return null;
        });
      })
      .catch(function () { onError('Network error, try again'); return null; });
  }

  // Files for the next message, picked with the button, pasted or dropped anywhere on the page, shown as chips in the
  // box until it is sent. changed() runs when they change; refused(text) says why one was left out.
  function attach(changed, refused) {
    var picked = [], picker = document.getElementById('picker'), chips = document.getElementById('chips'), box = chips.parentNode;
    function draw() {
      chips.hidden = !picked.length;
      chips.replaceChildren.apply(chips, picked.map(function (f, i) {
        var li = el('li', 'chip'), remove = el('button', 'remove', '×');
        if (f.type.indexOf('image/') === 0) {
          var img = el('img');
          img.src = URL.createObjectURL(f); img.alt = '';
          img.onload = img.onerror = function () { URL.revokeObjectURL(img.src); };
          li.append(img);
        }
        remove.type = 'button';
        remove.setAttribute('aria-label', 'Remove ' + f.name);
        remove.addEventListener('click', function () { picked.splice(i, 1); draw(); changed(); });
        li.append(el('span', 'name', f.name), remove);
        return li;
      }));
    }
    function add(files) {
      [].forEach.call(files, function (f) {
        if (picked.length >= MAX_FILES) refused('Up to ' + MAX_FILES + ' files a message');
        else if (f.size > MAX_FILE_BYTES) refused(f.name + ' is over ' + MAX_FILE_MB + ' MB');
        else picked.push(f);
      });
      draw();
      changed();
    }
    var dragging = function (e) { return e.dataTransfer && [].indexOf.call(e.dataTransfer.types, 'Files') >= 0; };
    document.getElementById('attach').addEventListener('click', function () { picker.click(); });
    picker.addEventListener('change', function () { add(picker.files); picker.value = ''; });
    input.addEventListener('paste', function (e) { if (e.clipboardData && e.clipboardData.files.length) { e.preventDefault(); add(e.clipboardData.files); } });
    document.addEventListener('dragover', function (e) { if (dragging(e)) { e.preventDefault(); box.classList.add('drop'); } });
    document.addEventListener('dragleave', function (e) { if (!e.relatedTarget) box.classList.remove('drop'); });
    document.addEventListener('drop', function (e) {
      box.classList.remove('drop');
      if (dragging(e)) { e.preventDefault(); add(e.dataTransfer.files); }
    });
    return { files: function () { return picked; }, clear: function () { picked = []; draw(); } };
  }

  // The input grows with what is typed, up to the height its style allows. Returns set, which fills it.
  function compose(button, submit) {
    function grow() { input.style.height = 'auto'; input.style.height = input.scrollHeight + 'px'; }
    input.enterKeyHint = keySends ? 'send' : 'enter';
    input.addEventListener('input', grow);
    input.addEventListener('keydown', function (e) {
      if (keySends && e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!button.disabled) submit(); }
    });
    button.addEventListener('click', submit);
    grow();
    return function (text) { input.value = text; grow(); };
  }
`

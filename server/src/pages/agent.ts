import { DRAW_SCRIPT } from './draw'
import { LIVE_SCRIPT } from './live'
import { ABOUT, ATTACH, CHIPS, SEND_ICON, escapeHtml, head } from './style'

const SCRIPT = `
(function () {
  var path = location.pathname;
  var build = document.body.dataset.build;
  var draftKey = 'volo:draft:' + path;
  var reloadedKey = 'volo:reloaded:' + path;
  // What the server said when it could not answer (503), shown until it answers again.
  var down = '';
  var ERRORS = {
    404: 'This link no longer works',
    413: 'Message or files too large',
    429: 'Too many messages, try again shortly'
  };
  var input = document.getElementById('text');
  var send = document.getElementById('send');
  var errorEl = document.getElementById('error');
  var list = document.getElementById('list');
  var scroller = document.getElementById('scroll');
  var about = document.getElementById('about');
  var rows = {};
  var rev = 0;
  var sending = false;
${DRAW_SCRIPT}
${LIVE_SCRIPT}
  function gone() { errorEl.textContent = ERRORS[404]; }
  function render(m) {
    var t = rows[m.id] = turn(rows[m.id], m, [clock(m.createdAt)], 'Queued', path + '/messages/' + m.id);
    if (!t.li.isConnected) list.append(t.li);
  }
  function show(f) {
    var pinned = atBottom(scroller);
    f.messages.forEach(render);
    pill(about, f.agent);
    if (pinned) scroller.scrollTop = scroller.scrollHeight;
    rev = f.rev;
  }
  function ready() { send.disabled = sending || (!input.value.trim() && !files.files().length); }

  function submit() {
    sending = true;
    ready();
    errorEl.textContent = '';
    post(path, { text: input.value.trim() }, function (e) { errorEl.textContent = e; }, files.files()).then(function (m) {
      sending = false;
      if (m) { set(''); files.clear(); render(m); scroller.scrollTop = scroller.scrollHeight; }
      ready();
    });
  }

  var set = compose(send, submit);
  var files = attach(ready, function (e) { errorEl.textContent = e; });
  input.addEventListener('input', ready);
  ready();
  live(function () { return '/feed?since=' + rev + '&build=' + build; }, '/messages', show, gone);
})();
`

const html = (a: string, build: string) => `<!doctype html>
<html lang="en">
${head(a, 'body{display:flex;flex-direction:column;height:100dvh}')}
<body data-build="${build}">
<header class="bar"><span class="seal">volo</span><h1 class="title">${a}</h1></header>
<div id="scroll"><ul id="list" class="conversation"></ul></div>
<div class="composer">
<div class="box">${CHIPS}<textarea id="text" rows="1" placeholder="Message" aria-label="Message"></textarea>
<div class="tools">${ATTACH}${ABOUT}<button id="send" class="send" type="button" aria-label="Send" disabled>${SEND_ICON}</button></div></div>
<p id="error" class="error" role="alert"></p>
</div>
<script>${SCRIPT}</script>
</body>
</html>
`

// FNV-1a of the page template: changes with any deploy that changes the page, so an open page notices it.
export const PAGE_BUILD = ([...html('', '')].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 0x01000193), 0x811c9dc5) >>> 0)
  .toString(36)

export const page = (address: string) => html(escapeHtml(address), PAGE_BUILD)

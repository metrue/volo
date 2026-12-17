import { NAME_RE } from '../../../protocol/identity'
import { extension } from '../extension'
import { DRAW_SCRIPT } from './draw'
import { GONE, LIVE_SCRIPT } from './live'
import { cardState, roomStatus } from './logic'
import { ABOUT, ATTACH, CHIPS, SEND_ICON, head } from './style'

// What an extension adds to the chat for an account: a card above Sign out, buttons beside it, their look, and the
// script that fills them (the body of a function, see showUsage below).
export type Card = { style: string; card: string; actions: string; script: string }
const NONE: Card = { style: '', card: '', actions: '', script: '' }

// On a phone the conversations are a drawer over the chat, opened from the menu button; from 900px wide they stay open
// beside it.
const style = (card: Card) => `body{display:flex;height:100dvh;overflow:hidden}
#side{position:fixed;inset:0 auto 0 0;z-index:20;display:flex;flex-direction:column;width:min(85vw,20rem);overflow-y:auto;
padding:max(.75rem,env(safe-area-inset-top)) .6rem max(.75rem,env(safe-area-inset-bottom));background:var(--side);border-right:1px solid var(--line);
visibility:hidden;transform:translateX(-100%);transition:transform .2s ease,visibility .2s}
.drawer #side{visibility:visible;transform:none}
#scrim{position:fixed;inset:0;z-index:10;background:rgba(28,26,23,.32)}
.brand{margin:0;padding:.35rem .6rem 1rem;font-size:1.15rem}
.row{display:flex;align-items:flex-start;gap:.7rem;width:100%;padding:.55rem .6rem;text-align:left;border-radius:.6rem}
.row:hover{background:var(--card)}
.row[aria-current],.over{background:var(--you)}
#rooms .row[draggable]{padding-left:1.9rem}
#room-name{width:100%;padding:.5rem .6rem;font:inherit;color:inherit;background:var(--raised);border:1px solid var(--line);border-radius:.6rem}
#room-error{padding:.3rem .6rem 0;white-space:normal;color:var(--danger)}
.row>.dot,.row>.all{margin-top:.5rem}
.all{width:.55rem;height:.55rem;flex:none;border:1.5px solid var(--fg);border-radius:.1rem}
.who{display:flex;flex-direction:column;flex:1;min-width:0}
.line{display:flex;align-items:baseline;gap:.5rem}
.line>:first-child{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500}
.when{flex:none;font-size:.75rem;color:var(--muted)}
.sub,.runs{font-size:.8125rem;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.runs{font-size:.75rem}
.label{display:flex;align-items:center;justify-content:space-between;padding:1.1rem .6rem .35rem;font-size:.8125rem;color:var(--muted)}
#new-room{width:1.5rem;height:1.5rem;font-size:1.1rem;line-height:1;color:var(--muted);border-radius:.4rem}
#new-room:hover{color:var(--fg);background:var(--card)}
#free{border-radius:.6rem}
.dot{display:inline-block;width:.5rem;height:.5rem;flex:none;border-radius:50%}
.dot.idle,.dot.done{background:var(--ok)}
.dot.running{background:var(--run);animation:pulse 1.4s infinite}
.dot.offline{border:1.5px solid var(--off)}
.dot.failed{background:var(--danger)}
.conversation>li.note{align-items:center;font-size:.8rem;color:var(--muted)}
#foot{margin-top:auto;padding:1rem .6rem 0}
#info{font-size:.875rem;background:var(--raised);border:1px solid var(--line);border-radius:1.1rem}
${card.style}#left{max-width:44rem;margin:0 auto .4rem;padding:0 1.1rem;font-size:.8125rem;color:var(--muted)}
#foot button{margin:.5rem 1rem 0 0;font-size:.875rem;color:var(--muted)}
#foot button:hover{color:var(--fg)}
#pane{display:flex;flex-direction:column;flex:1;min-width:0}
.round{display:grid;place-items:center;width:2.75rem;height:2.75rem;flex:none;border-radius:50%;background:var(--raised);border:1px solid var(--line);box-shadow:0 1px 4px rgba(43,40,37,.06)}
.round svg{width:1.25rem;height:1.25rem}
#head{display:flex;align-items:center;gap:.5rem;flex:1;min-width:0}
#info{display:grid;grid-template-columns:auto 1fr;gap:.3rem 1rem;max-width:44rem;margin:0 1rem .5rem;padding:.9rem 1.1rem}
#info dt{color:var(--muted)}
#info dd{margin:0;overflow-wrap:anywhere}
#info>.chip{grid-column:1/-1;justify-self:start;color:var(--danger)}
.empty{margin:auto;max-width:22rem;padding:2rem 1rem;text-align:center}
.empty p{margin:.35rem 0}
#empty-big{font-size:1.25rem;font-weight:600}
#empty-small{color:var(--muted)}
.from{display:flex;align-items:center;gap:.5rem;font-size:.9375rem}
.from>.name{font-weight:600}
.to{display:flex;flex-wrap:wrap;align-items:center;gap:.35rem}
.chip{display:flex;align-items:center;gap:.4rem;flex:none;height:2.25rem;padding:0 .9rem;font-size:.875rem;white-space:nowrap;background:var(--card);border-radius:1.125rem}
.chip:hover{background:var(--line)}
.chip[aria-pressed=true]{color:var(--bg);background:var(--fg)}
li.ask{display:flex;flex-direction:column;gap:.4rem;margin-top:.75rem;padding:.9rem 1.1rem;background:var(--raised);border:1px solid var(--line);border-radius:1.1rem}
.ask>strong{font-weight:600}
.ask pre{max-height:12rem;margin:0;padding:.5rem .7rem;overflow-y:auto;font:.8125rem/1.5 var(--mono);white-space:pre-wrap;overflow-wrap:anywhere;background:var(--card);border-radius:.6rem}
.ask .to{gap:.5rem;margin-top:.2rem}
.ask .allow{color:var(--bg);background:var(--fg)}
.ask .chip:disabled{opacity:.5;cursor:default}
#suggest{position:absolute;bottom:100%;left:1rem;z-index:5;min-width:14rem;margin:0 0 .3rem;padding:.3rem;list-style:none;background:var(--bg);border:1px solid var(--line);border-radius:.8rem}
#suggest li{padding:.45rem .7rem;border-radius:.5rem;cursor:pointer}
#suggest li:hover{background:var(--card)}
#suggest span{margin-left:.4rem;font-size:.75rem;color:var(--muted)}
@media(min-width:900px){#side{position:static;visibility:visible;transform:none;transition:none}#menu,#scrim{display:none}.bar{padding-left:1.5rem}#info{width:100%;margin:0 auto .5rem}#suggest{left:2rem}}
`

const MENU_ICON = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 6h14M3 10h14M3 14h14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>'
const MORE_ICON = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 10h.01M10 10h.01M15 10h.01" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>'

const script = (card: Card) => `
(function () {
  ${cardState.toString()}
  ${roomStatus.toString()}

  var path = '/d';
  var title = document.title;
  var build = document.body.dataset.build;
  var draftKey = 'volo:draft:' + path;
  var reloadedKey = 'volo:reloaded:' + path;
  var lastKey = 'volo:last:' + path;
  // What the server said when it could not answer (503), shown until it answers again.
  var down = '';
  var ERRORS = { 404: 'No such agent', 413: 'Message or files too large', 429: 'Too many messages, try again shortly' };
  var STATES = { running: 'Working', idle: 'Ready', offline: 'Offline' };
  var $ = function (id) { return document.getElementById(id); };
  var input = $('input'), go = $('go'), errorEl = $('error'), suggest = $('suggest'), turns = $('turns'), about = $('about');
  var agents = $('agents'), free = $('free'), scroller = $('scroll'), menu = $('menu'), scrim = $('scrim'), more = $('more'), info = $('info');
  var roomList = $('rooms'), posts = $('posts'), pause = $('pause'), newRoom = $('new-room'), roomName = $('room-name'), roomError = $('room-error');
  var NAME = ${NAME_RE}, DRAGGED = 'application/x-volo-agent';
  // open: the agent whose conversation is shown, or null; room: the room shown, or null. The URL's #fragment names it:
  // an agent's id, or room:<name>. The last one shown opens next time; with none, the list says what to do.
  // rooms: each room's state and posts, as its feed sent them.
  var room = null, roomNames = [], rooms = {}, roomRows = {}, postRows = {}, roomAsks = {};
  // lists: each agent's messages in the order sent, made again only when its messages change.
  var workers = [], messages = {}, lists = {}, open = null, rows = {}, loaded = false;
  var sending = false, sendError = '', turnRows = {}, askRows = {}, turnsOf = null;
  // usage: what the server says of the account's use, which the card an extension adds shows; canSend: that card's
  // word on whether a message may be sent now.
  var usage = null, canSend = true;
${DRAW_SCRIPT}
${LIVE_SCRIPT}
  function short(address) { return address.split('@')[0]; }
  // An agent's name alone, unless another agent shares it.
  function nameOf(address) {
    var n = short(address);
    return workers.filter(function (w) { return short(w.address) === n; }).length > 1 ? address : n;
  }
  function listOf(id) {
    if (lists[id]) return lists[id];
    var byId = messages[id] || {};
    return lists[id] = Object.keys(byId).map(function (k) { return byId[k]; }).sort(function (a, b) { return a.createdAt - b.createdAt; });
  }
  function merge(id, list) {
    var byId = messages[id] = messages[id] || {};
    list.forEach(function (m) { byId[m.id] = m; });
    delete lists[id];
  }
  function namesIn(state) { return state.agents.map(function (a) { return nameOf(a.address); }); }
  function current(node, on) { if (on) node.setAttribute('aria-current', 'page'); else node.removeAttribute('aria-current'); }
  function roomOf(id) {
    return roomNames.filter(function (n) { return rooms[n] && rooms[n].state.agents.some(function (a) { return a.id === id; }); })[0];
  }
  function membersOf(name) { return workers.filter(function (w) { return roomOf(w.id) === name; }); }
  // Puts the agent in the room, or with name null in no room.
  function move(id, name) {
    var from = roomOf(id);
    if (name && name !== from) change(name, { add: [id] });
    else if (!name && from) change(from, { remove: [id] });
  }
  // An agent dragged onto node moves to the room name, or with name null out of its room.
  function droppable(node, name) {
    node.addEventListener('dragover', function (e) {
      if ([].indexOf.call(e.dataTransfer.types, DRAGGED) < 0) return;
      e.preventDefault();
      node.classList.add('over');
    });
    node.addEventListener('dragleave', function () { node.classList.remove('over'); });
    node.addEventListener('drop', function (e) {
      var id = e.dataTransfer.getData(DRAGGED);
      node.classList.remove('over');
      if (!id) return;
      e.preventDefault();
      move(id, name);
    });
  }
  // Only the captain changes a room: who is in it, and whether it goes on.
  function change(name, body) { return post(path + '/rooms/' + name, body, function (e) { sendError = e; label(); }, null, 'PUT'); }
  function stateOf(w) { return cardState(w, listOf(w.id)); }
  function opened() { return open && workers.find(function (x) { return x.id === open; }); }
  function stateText(w, state) {
    if (w.asks) return 'Asks to use ' + w.asks[0].tool;
    if (state !== 'offline') return STATES[state];
    return (w.note || (w.live ? 'Session closed' : STATES.offline)) + (w.queued ? ', ' + w.queued + ' waiting' : '');
  }
  function ago(ms) {
    var s = (Date.now() - ms) / 1000;
    if (s < 60) return 'now';
    if (s < 3600) return Math.floor(s / 60) + 'm';
    if (s < 86400) return Math.floor(s / 3600) + 'h';
    return new Date(ms).toLocaleDateString([], { month: 'short', day: 'numeric' });
  }
  function waiting(w) { return !w.online ? w.note || 'Waiting for ' + nameOf(w.address) + ' to come online' : 'Queued'; }
  // What an agent's row says under its name: the step it is on, else how its last message went.
  function preview(w, list, state) {
    var last = list[list.length - 1];
    if (w.asks || state === 'offline') return stateText(w, state);
    if (state === 'running') return step(list.filter(function (m) { return m.status === 'running'; }).pop());
    if (!last) return 'No messages yet';
    if (last.status === 'failed') return failure(last);
    if (last.status === 'queued') return 'Queued';
    if (last.room) return 'A turn in the room ' + last.room;
    return plain(last.reply || last.text);
  }

  function renderRow(w) {
    var r = rows[w.id];
    if (!r) {
      r = rows[w.id] = { a: el('button', 'row'), dot: el('span', 'dot'), name: el('span'), when: el('span', 'when'), runs: el('span', 'runs'), sub: el('span', 'sub') };
      var line = el('span', 'line'), who = el('span', 'who');
      line.append(r.name, r.when);
      who.append(line, r.runs, r.sub);
      r.a.append(r.dot, who);
      r.a.type = 'button';
      r.a.addEventListener('click', function () { view(w.id); });
      r.a.draggable = true;
      r.a.addEventListener('dragstart', function (e) { e.dataTransfer.setData(DRAGGED, w.id); e.dataTransfer.effectAllowed = 'move'; });
    }
    var list = listOf(w.id), state = stateOf(w), last = list[list.length - 1];
    r.dot.className = 'dot ' + state;
    r.a.title = w.address;
    setText(r.name, nameOf(w.address));
    setText(r.when, last ? ago(last.finishedAt || last.createdAt) : '');
    setText(r.runs, runs(w) + ' · ' + w.address.split('@')[1]);
    setText(r.sub, preview(w, list, state));
    current(r.a, open === w.id);
    return r.a;
  }

  function roomSub(known) {
    var s = known.state;
    return roomStatus(s, known.posts, nameOf) + ' · ' + s.turns + (s.limit === null ? '' : ' of ' + s.limit) + ' turns';
  }
  function stopped(s) { return s.quiet || s.paused; }
  function renderRoomRow(name) {
    var r = roomRows[name], known = rooms[name];
    if (!r) {
      r = roomRows[name] = { a: el('button', 'row'), name: el('span'), when: el('span', 'when'), sub: el('span', 'sub') };
      var line = el('span', 'line'), who = el('span', 'who');
      line.append(r.name, r.when);
      who.append(line, r.sub);
      r.a.append(el('span', 'all'), who);
      r.a.type = 'button';
      r.a.addEventListener('click', function () { view('room:' + name); });
      droppable(r.a, name);
    }
    var last = known && known.posts[known.posts.length - 1];
    setText(r.name, name);
    setText(r.when, last ? ago(last.at) : '');
    setText(r.sub, !known ? '' : known.state.agents.length ? roomStatus(known.state, known.posts, nameOf) : 'No agents');
    current(r.a, room === name);
    return [r.a].concat(membersOf(name).map(renderRow));
  }
  // A room is one conversation in order: your messages, each agent's post under its name, and who is working now, with
  // the steps of its turn as its own feed brings them.
  function renderPosts(known) {
    var byKey = {}, asks = {}, end = byKey.end = postRows.end || el('li', 'note');
    setText(end, roomStatus(known.state, known.posts, nameOf));
    function from(key, state, name, sub) {
      var row = byKey[key] = postRows[key];
      if (!row) {
        row = byKey[key] = { li: el('li'), head: el('div', 'from'), dot: el('span', 'dot'), name: el('span', 'name'), sub: el('span', 'sub') };
        row.head.append(row.dot, row.name, row.sub);
      }
      row.dot.className = 'dot ' + state;
      setText(row.name, name);
      setText(row.sub, sub);
      return row;
    }
    place(posts, known.posts.map(function (p) {
      if (p.from === 'captain') {
        var mine = byKey[p.seq] = postRows[p.seq] || { li: el('li'), you: el('div', 'you'), meta: el('div', 'meta') };
        setText(mine.you, p.text);
        setText(mine.meta, clock(p.at));
        place(mine.li, [mine.you, mine.meta]);
        return mine.li;
      }
      var row = from(p.seq, 'done', nameOf(p.from), clock(p.at));
      row.view = answer(row.view, { status: 'done', reply: p.text }, '', row.head);
      place(row.li, [row.view.box]);
      return row.li;
    }).concat(known.state.agents.filter(function (a) { return a.working; }).map(function (a) {
      var row = from('working:' + a.id, 'running', nameOf(a.address), 'working for ' + duration(Date.now() - a.working));
      var m = listOf(a.id).filter(function (m) { return m.status === 'running' && m.room === known.state.name; }).pop();
      var w = workers.find(function (x) { return x.id === a.id; });
      row.view = answer(row.view, m || { status: 'running' }, '', row.head);
      place(row.li, [row.view.box].concat(w ? asking(w, roomAsks, asks) : []));
      return row.li;
    }), known.state.agents.filter(function (a) { return a.failed !== undefined && !a.working; }).map(function (a) {
      var row = from('failed:' + a.id, 'failed', nameOf(a.address), 'posted nothing');
      row.view = answer(row.view, { status: 'failed', error: a.failed }, '', row.head);
      place(row.li, [row.view.box]);
      return row.li;
    }), known.posts.length && stopped(known.state) ? [end] : []));
    postRows = byKey;
    roomAsks = asks;
  }

  function renderTurns(w) {
    if (turnsOf !== open) { turnRows = {}; askRows = {}; turnsOf = open; }
    var byId = {}, asks = {};
    place(turns, listOf(w.id).map(function (m) {
      return (byId[m.id] = turn(turnRows[m.id], m, [clock(m.createdAt)], waiting(w),
        messageUrl(w.id, m.id))).li;
    }).concat(asking(w, askRows, asks)));
    turnRows = byId;
    askRows = asks;
  }
  // The permission prompts w's session waits on: after its turns, and in its room under its turn. The owner answers
  // each in either place or in its terminal. kept holds the cards drawn last time.
  function asking(w, kept, byId) {
    var id = w.id;
    return (w.asks || []).map(function (a) {
      var c = kept[a.id];
      if (!c) {
        c = { li: el('li', 'ask'), allow: el('button', 'chip allow', 'Allow'), deny: el('button', 'chip', 'Deny') };
        var go = el('div', 'to');
        go.append(c.allow, c.deny);
        c.li.append.apply(c.li, [el('strong', '', 'Asks to use ' + a.tool), el('div', '', a.text)].concat(a.input ? el('pre', '', a.input) : [], go));
        [c.allow, c.deny].forEach(function (b) {
          b.type = 'button';
          b.addEventListener('click', function () { decide(id, a.id, b === c.allow, c); });
        });
      }
      return (byId[a.id] = c).li;
    });
  }
  function decide(id, ask, allow, c) {
    c.allow.disabled = c.deny.disabled = true;
    post(path + '/workers/' + encodeURIComponent(id) + '/asks/' + encodeURIComponent(ask), { allow: allow }, function (e) {
      c.allow.disabled = c.deny.disabled = false;
      sendError = e;
      label();
    });
  }

  function renderHead(w) {
    var dot = $('head-dot');
    var known = room && rooms[room];
    dot.hidden = !w;
    more.hidden = !w && !room;
    more.setAttribute('aria-label', room ? 'Room details' : 'Agent details');
    pause.hidden = !known;
    if (known) setText(pause, known.state.paused ? 'Resume' : 'Pause');
    if (room) {
      setText($('title'), room);
      setText($('sub'), known ? roomSub(known) : '');
      return;
    }
    if (!w) {
      var working = workers.filter(function (x) { return stateOf(x) === 'running'; }).length;
      setText($('title'), workers.length ? workers.length + (workers.length === 1 ? ' agent' : ' agents') + (working ? ' · ' + working + ' working' : '')
        : 'No agents yet');
      setText($('sub'), '');
      return;
    }
    var state = stateOf(w);
    dot.className = 'dot ' + state;
    setText($('title'), nameOf(w.address));
    setText($('sub'), stateText(w, state) + ' · ' + w.address.split('@')[1]);
  }

  function renderEmpty(w) {
    var none = loaded && (!room || rooms[room]) && !(room ? posts.children.length : w && turns.children.length);
    $('empty').hidden = !none;
    if (!none) return;
    var big = $('empty-big'), small = $('empty-small');
    if (room) {
      var inRoom = namesIn(rooms[room].state);
      setText(big, 'Nothing said in ' + room + ' yet');
      setText(small, inRoom.length ? 'What you write reaches every agent in it: ' + inRoom.join(', ') + '.'
        : 'Drag an agent onto the room in the list, or open an agent and pick the room under ⋯.');
    } else if (w) {
      setText(big, 'No messages with ' + nameOf(w.address) + ' yet');
      setText(small, w.workdir || w.cwd ? 'It works in ' + (w.workdir || w.cwd) + '.' : '');
    } else if (!workers.length) {
      setText(big, 'No agents yet');
      small.replaceChildren('Start one on your machine with ', el('code', '', 'volo up'), ', and it shows up here.');
    } else {
      setText(big, 'Pick an agent or a room');
      setText(small, 'Open an agent to message it. To talk to several at once, press + beside Rooms and drag them in.');
    }
  }

  function render() {
    var pinned = atBottom(scroller);
    var w = opened();
    if (loaded && (open && !w || room && roomNames.indexOf(room) < 0)) { location.replace('#'); return; }
    place(roomList, [].concat.apply([], roomNames.map(renderRoomRow)));
    place(agents, workers.filter(function (x) { return !roomOf(x.id); }).map(renderRow));
    turns.hidden = !open;
    posts.hidden = !room;
    renderHead(w);
    if (room) { if (rooms[room]) renderPosts(rooms[room]); } else if (w) renderTurns(w);
    renderEmpty(w);
    // Not while a button in them is held down, which would lose the press.
    if (!info.hidden && !info.querySelector(':active')) details(true);
    label();
    if (pinned) scroller.scrollTop = scroller.scrollHeight;
  }

  function drawer(on) {
    document.body.classList.toggle('drawer', on);
    scrim.hidden = !on;
    menu.setAttribute('aria-expanded', String(on));
    if (on) ($('side').querySelector('[aria-current]') || newRoom).focus({ preventScroll: true });
  }
  // A room to pick for agent w: the one it is in is pressed, and pressing that takes it out.
  function roomChips(w) {
    var box = el('div', 'to'), inRoom = roomOf(w.id);
    roomNames.forEach(function (name) {
      var b = el('button', 'chip', name);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(name === inRoom));
      b.addEventListener('click', function () { move(w.id, name === inRoom ? null : name); });
      box.append(b);
    });
    return box;
  }
  function closing(name) {
    var b = el('button', 'chip', 'Delete room');
    b.type = 'button';
    b.addEventListener('click', function () {
      if (confirm('Delete the room ' + name + '? Its conversation goes, and its agents stay.'))
        fetch(path + '/rooms/' + name, { method: 'DELETE' }).then(function (res) { if (res.status === 401) gone(); });
    });
    return b;
  }
  // The open agent's or room's details, under the header.
  function details(on) {
    var w = on && opened(), known = on && room && rooms[room];
    info.hidden = !w && !known;
    more.setAttribute('aria-expanded', String(!info.hidden));
    var pairs = w ? [['Address', w.address], ['About', w.about], ['Folder', w.cwd], ['Works in', w.workdir],
      ['Harness', HARNESS_NAMES[w.harness] || w.harness], ['Model', w.model], ['Sandbox', w.sandbox],
      ['Running for', (w.online || w.note) && w.startedAt && duration(Date.now() - w.startedAt)], ['Reachable', (w.links || []).join(' and ')],
      ['Room', roomNames.length && roomChips(w)]]
      : known ? [['Agents', namesIn(known.state).join(', ') || 'None yet'], ['Posts', 'Kept for 7 days']] : [];
    info.replaceChildren.apply(info, pairs.filter(function (p) { return p[1]; }).reduce(function (nodes, p) {
      var dd = el('dd');
      dd.append(p[1]);
      return nodes.concat(el('dt', '', p[0]), dd);
    }, []).concat(known ? closing(room) : []));
  }
  function view(hash) {
    drawer(false);
    location.hash = hash;
  }
  function route() {
    var hash = decodeURIComponent(location.hash.slice(1));
    room = hash.indexOf('room:') === 0 ? hash.slice(5) : null;
    open = hash && !room ? hash : null;
    if (hash) localStorage.setItem(lastKey, hash); else localStorage.removeItem(lastKey);
    sendError = '';
    details(false);
    drawer(false);
    render();
    scroller.scrollTop = scroller.scrollHeight;
    if (keySends) input.focus({ preventScroll: true });
  }
  window.addEventListener('hashchange', route);
  droppable(free, null);
  menu.addEventListener('click', function () { drawer(true); });
  scrim.addEventListener('click', function () { drawer(false); });
  more.addEventListener('click', function () { details(info.hidden); });
  pause.addEventListener('click', function () { change(room, { paused: !rooms[room].state.paused }); });
  // A new room is named in the list, and is there, empty, once the server has made it.
  function naming(on) {
    roomName.hidden = !on;
    roomError.hidden = true;
    roomName.value = '';
    if (on) roomName.focus();
  }
  newRoom.addEventListener('click', function () { naming(true); });
  roomName.addEventListener('blur', function () { if (!roomName.value) naming(false); });
  roomName.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { e.stopPropagation(); naming(false); }
    if (e.key !== 'Enter') return;
    var name = roomName.value.trim().toLowerCase();
    function refuse(text) { roomError.hidden = false; setText(roomError, text); }
    if (!NAME.test(name)) { refuse('A name is letters, digits and dashes, 31 at most.'); return; }
    post(path + '/rooms/' + name, { add: [] }, refuse, null, 'PUT').then(function (j) {
      if (!j) return;
      naming(false);
      if (roomNames.indexOf(name) < 0) { roomNames = roomNames.concat(name).sort(); watchRooms(); }
      view('room:' + name);
    });
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { drawer(false); suggest.hidden = true; } });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) document.title = title; });

  function filled() { return input.value.trim() || (files && files.files().length); }
  function messageUrl(id, mid) { return path + '/workers/' + encodeURIComponent(id) + '/messages/' + mid; }
  function label() {
    var w = opened();
    pill(about, w);
    $('attach').hidden = !open;
    if (room) {
      var withFiles = files && files.files().length;
      input.placeholder = 'Message everyone in ' + room + ', @name who it is for';
      go.disabled = sending || !canSend || !input.value.trim() || !!withFiles;
      errorEl.textContent = withFiles ? 'A room takes text only for now' : sendError;
      suggesting(membersOf(room));
      return;
    }
    input.placeholder = w ? 'Message ' + nameOf(w.address) : open ? '' : workers.length ? 'Pick an agent or a room to write to' : 'No agents to message yet';
    go.disabled = sending || !canSend || !filled() || !w;
    errorEl.textContent = sendError;
    suggest.hidden = true;
  }
  // After an @ at the end of the message, the agents of list whose address starts with what follows it; picking one
  // writes its name there.
  function suggesting(list) {
    var m = /(^|\\s)@([a-z0-9-]*)$/i.exec(input.value);
    suggest.replaceChildren();
    if (m) list.filter(function (w) { return w.address.indexOf(m[2].toLowerCase()) === 0; }).forEach(function (w) {
      var li = el('li', '', '@' + nameOf(w.address));
      li.append(el('span', '', stateText(w, stateOf(w))));
      li.addEventListener('mousedown', function (e) {
        e.preventDefault();
        set(input.value.slice(0, input.value.length - m[2].length) + nameOf(w.address) + ' ');
        input.focus();
        label();
      });
      suggest.append(li);
    });
    suggest.hidden = !suggest.children.length;
  }
  input.addEventListener('input', function () { sendError = ''; label(); });
  input.addEventListener('blur', function () { suggest.hidden = true; });

  // To the open room, or the open agent.
  function submit() {
    var text = input.value.trim(), id = open, name = room;
    var url = name ? path + '/rooms/' + name + '/posts' : path + '/workers/' + encodeURIComponent(id) + '/messages';
    sending = true;
    sendError = '';
    label();
    post(url, { text: text }, function (e) { sendError = e; }, files.files()).then(function (j) {
      sending = false;
      if (j) {
        set('');
        files.clear();
        if (id) merge(id, [j]);
      }
      render();
      if (j) scroller.scrollTop = scroller.scrollHeight;
    });
  }
  var set = compose(go, submit);
  var files = attach(label, function (e) { sendError = e; label(); });

  // The directory pushes the agents' ids on one socket, and each agent its messages and status on its own, from the
  // revision it last sent.
  var revs = {}, statuses = {}, ids = [];
  function refresh() {
    workers = ids.map(function (id) { return statuses[id]; }).filter(Boolean).sort(function (a, b) { return a.address < b.address ? -1 : 1; });
    var first = !loaded && ids.every(function (id) { return revs[id] !== undefined; });
    if (first) loaded = true;
    render();
    if (first) scroller.scrollTop = scroller.scrollHeight;
  }
  function forget(id) { delete statuses[id]; delete messages[id]; delete lists[id]; delete rows[id]; delete revs[id]; }
  // One live feed for each listed key: opened when listed, tried again when it drops, forgotten when its end is gone.
  function feeds(url, onFrame, keys, forget) {
    var live = {};
    function watch(key) {
      var ws = live[key] = socket(url(key), function (f) { onFrame(key, f); refresh(); }, function (e, opened, delay) {
        if (live[key] !== ws) return;
        delete live[key];
        if (e.code === ${GONE}) { forget(key); refresh(); return; }
        setTimeout(function () { if (!live[key] && keys().indexOf(key) >= 0) watch(key); }, delay);
      });
    }
    return function () {
      Object.keys(live).forEach(function (key) {
        if (keys().indexOf(key) >= 0) return;
        var ws = live[key];
        delete live[key];
        ws.close();
        forget(key);
      });
      keys().forEach(function (key) { if (!live[key]) watch(key); });
    };
  }
  var watchAgents = feeds(function (id) { return '/workers/' + encodeURIComponent(id) + '/feed?since=' + (revs[id] || ''); }, function (id, f) {
    revs[id] = f.rev;
    statuses[id] = f.status;
    merge(id, f.messages);
  }, function () { return ids; }, forget);
  var watchRooms = feeds(function (name) {
    var known = rooms[name], last = known && known.posts[known.posts.length - 1];
    return '/rooms/' + name + '/feed?since=' + (last ? last.seq : '');
  }, function (name, f) {
    var known = rooms[name] = rooms[name] || { posts: [] };
    if (document.hidden && known.state && !stopped(known.state) && stopped(f.state)) document.title = '● ' + title;
    known.state = f.state;
    known.posts = known.posts.concat(f.posts);
  }, function () { return roomNames; }, function (name) { delete rooms[name]; delete roomRows[name]; });
  // An extension's limit on sending: its hint above the box, and whether a message may be sent now.
  function left(hint, ok) {
    $('left').hidden = !hint;
    setText($('left'), hint);
    canSend = ok;
  }
  // The card's script is the body of a function given these, which answers with what shows a usage.
  var showUsage = ${card.script ? `(function (page) {${card.script}})({ $: $, setText: setText, post: post, clock: clock, gone: gone, left: left })` : 'function () {}'};
  function listed(f) {
    ids = f.ids;
    roomNames = (f.rooms || []).slice().sort();
    usage = f.usage;
    showUsage(usage);
    watchAgents();
    watchRooms();
    refresh();
  }

  var last = localStorage.getItem(lastKey);
  if (!location.hash && last) history.replaceState(null, '', '#' + encodeURIComponent(last));
  route();
  // The rows say how long ago each conversation moved.
  setInterval(function () { showUsage(usage); if (loaded) render(); }, 60000);
  // Signed out, here or elsewhere: / says how to sign in again.
  function gone() { location.replace('/'); }
  $('signout').addEventListener('click', function () { fetch(path + '/signout', { method: 'POST' }).then(gone, gone); });
  live(function () { return '/feed?build=' + build; }, '/feed', listed, gone);
})();
`

const html = (build: string, card: Card) => `<!doctype html>
<html lang="en">
${head('volo', style(card))}
<body data-build="${build}">
<div id="scrim" hidden></div>
<aside id="side">
<h1 class="brand"><span class="seal">volo</span></h1>
<nav aria-label="Conversations">
<div class="label">Rooms<button id="new-room" type="button" aria-label="New room" title="New room">+</button></div>
<input id="room-name" aria-label="Room name" placeholder="Name it, like web" maxlength="31" autocapitalize="none" autocomplete="off" spellcheck="false" hidden>
<p id="room-error" class="sub" role="alert" hidden></p>
<div id="rooms"></div>
<div id="free"><div class="label">Agents</div><div id="agents"></div></div>
</nav>
<div id="foot">
${card.card}<button id="signout" type="button">Sign out</button>${card.actions}
</div>
</aside>
<main id="pane">
<header class="bar">
<button id="menu" class="round" type="button" aria-label="Conversations" aria-controls="side" aria-expanded="false">${MENU_ICON}</button>
<div id="head"><span id="head-dot" class="dot" hidden></span><span class="who"><h2 id="title" class="title"></h2><span id="sub" class="sub"></span></span></div>
<button id="pause" class="chip" type="button" hidden></button>
<button id="more" class="round" type="button" aria-label="Agent details" aria-controls="info" aria-expanded="false" hidden>${MORE_ICON}</button>
</header>
<dl id="info" hidden></dl>
<div id="scroll"><div id="empty" class="empty" hidden><p id="empty-big"></p><p id="empty-small"></p></div><ul id="turns" class="conversation" hidden></ul><ul id="posts" class="conversation" hidden></ul></div>
<div class="composer">
<ul id="suggest" hidden></ul>
<p id="left" hidden></p>
<div class="box">${CHIPS}<textarea id="input" rows="1" autocomplete="off" aria-label="Message"></textarea>
<div class="tools">${ATTACH}${ABOUT}<button id="go" class="send" type="button" aria-label="Send" disabled>${SEND_ICON}</button></div></div>
<p id="error" class="error" role="alert"></p>
</div>
</main>
<script>${script(card)}</script>
</body>
</html>
`

// The page is made once, at the first request: by then the extension is installed. Its build is FNV-1a of the template,
// as for the worker page: an open chat reloads after a deploy that changes it.
let made: { build: string; page: string } | undefined
function chat() {
  if (made) return made
  const card = extension().chat ?? NONE
  const build = ([...html('', card)].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 0x01000193), 0x811c9dc5) >>> 0).toString(36)
  return made = { build, page: html(build, card) }
}
export const chatBuild = () => chat().build
export const chatPage = () => chat().page

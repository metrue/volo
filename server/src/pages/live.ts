import type { AgentStatus, Message, Post, RoomState, Usage } from '../../../protocol/types'

// A page's or chat's live socket carries only pushes from the server (and pings, answered without waking it).
// An agent pushes what changed since the revision the socket last saw, without stderr, and its status to a chat;
// the chat's list of agents and rooms comes from the directory.
export type FeedFrame = { type: 'feed'; rev: number; messages: Omit<Message, 'stderr'>[]; status?: AgentStatus
  agent?: Pick<AgentStatus, 'harness' | 'model'> }
export type AgentsFrame = { type: 'agents'; ids: string[]; rooms: string[]; usage: Usage | null }
// A room pushes its state, and the posts after the last one the socket saw.
export type RoomFrame = { type: 'room'; state: RoomState; posts: Post[] }

// Close codes: the page is from an older deploy (the reason is the current build), or its link no longer works.
export const RELOAD = 4002, GONE = 4004

// The browser side, inlined in both pages, which define path, build, input, errorEl, ERRORS, down and the session keys.
export const LIVE_SCRIPT = `
  // After a server deploy, reload into the new page once, keeping what was typed.
  function reloadInto(b) {
    try {
      if (!b || b === build || sessionStorage.getItem(reloadedKey) === b) return false;
      sessionStorage.setItem(reloadedKey, b);
      sessionStorage.setItem(draftKey, input.value);
    } catch (e) { return false; }
    location.reload();
    return true;
  }
  try {
    var draft = sessionStorage.getItem(draftKey);
    if (draft !== null) { input.value = draft; sessionStorage.removeItem(draftKey); }
  } catch (e) {}

  // Every socket to the server is pinged so it stays open; the server answers pings without waking. onClose is given
  // when to retry: soon if the socket had opened, with jitter so a server deploy does not bring every page back at once.
  var sockets = [];
  setInterval(function () { sockets.forEach(function (ws) { if (ws.readyState === 1) ws.send('ping'); }); }, 30000);
  function socket(p, onFrame, onClose) {
    var ws = new WebSocket(location.origin.replace(/^http/, 'ws') + path + p), opened = false;
    sockets.push(ws);
    ws.onopen = function () {
      opened = true;
      if (down && errorEl.textContent === down) errorEl.textContent = '';
      down = '';
    };
    ws.onmessage = function (e) { if (e.data !== 'pong') onFrame(JSON.parse(e.data)); };
    ws.onclose = function (e) {
      sockets.splice(sockets.indexOf(ws), 1);
      onClose(e, opened, opened ? 1000 + Math.random() * 2000 : 5000);
    };
    return ws;
  }

  // The page's own socket: a server of another build reloads the page, gone() is called when the page's link or the
  // chat's session no longer works, and a socket that never opened asks the server over HTTP (probe) why, since a
  // socket is told no status.
  function live(url, probe, onFrame, gone) {
    function connect() {
      socket(url(), onFrame, function (e, opened, delay) {
        if (e.code === ${RELOAD} && reloadInto(e.reason)) return;
        if (e.code === ${GONE}) { gone(); return; }
        setTimeout(opened ? connect : diagnose, delay);
      });
    }
    function diagnose() {
      fetch(path + probe + '?build=' + build)
        .then(function (res) {
          if (res.status === 404 || res.status === 401) { gone(); return; }
          if (res.status === 503) return res.json().then(function (j) { errorEl.textContent = down = j.error; setTimeout(diagnose, 5000); });
          if (!reloadInto(res.headers.get('X-Volo-Build'))) connect();
        })
        .catch(function () { setTimeout(diagnose, 5000); });
    }
    connect();
  }
`

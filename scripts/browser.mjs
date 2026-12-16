// Headless Chrome for the tests that walk a page as a person does: driven over its debugging protocol with real clicks
// and keys. CHROME names the browser when it is not found.
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sleep } from './standin.mjs'

// name: the test, for its failures; step(): what it is doing now. Resolves with the page's helpers, a folder of its own
// (work) and close().
export async function openChrome(name, step) {
  const fail = (message) => { throw new Error(`${name}: ${message}`) }
  const chrome = process.env.CHROME ?? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium-browser', '/usr/bin/chromium'].find(existsSync)
  if (!chrome) fail('no Chrome found; set CHROME to its binary')
  const work = mkdtempSync(join(tmpdir(), 'volo-chrome-'))
  // Chrome is told it has a mouse: a CI runner has none, and the chat sends on Enter only with one.
  const MOUSE = '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4'
  const browser = spawn(chrome, ['--headless=new', MOUSE, '--remote-debugging-port=0', `--user-data-dir=${join(work, 'profile')}`, '--no-first-run', '--no-sandbox', '--disable-gpu', 'about:blank'], { stdio: 'ignore', detached: true })

  // One page of Chrome: send(method, params) resolves with the result, and events are kept for wait().
  async function page() {
    const portFile = join(work, 'profile/DevToolsActivePort')
    for (let i = 0; i < 120 && !existsSync(portFile); i++) await sleep(250)
    if (!existsSync(portFile)) fail('Chrome did not open its debugging port')
    const [port, path] = readFileSync(portFile, 'utf8').split('\n')
    const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`)
    await new Promise((open, refused) => { socket.onopen = open; socket.onerror = () => refused(new Error(`${name}: Chrome refused the connection`)) })
    const waiting = new Map(), events = []
    let next = 0, sessionId
    socket.onmessage = ({ data }) => {
      const m = JSON.parse(data)
      if (!m.id) { events.push(m); return }
      const { done, refused } = waiting.get(m.id)
      waiting.delete(m.id)
      m.error ? refused(new Error(`${name}: ${m.error.message}`)) : done(m.result)
    }
    const send = (method, params = {}) => new Promise((done, refused) => {
      waiting.set(++next, { done, refused })
      socket.send(JSON.stringify({ id: next, method, params, sessionId }))
    })
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    ({ sessionId } = await send('Target.attachToTarget', { targetId, flatten: true }))
    await send('Page.enable')
    await send('Runtime.enable')
    return { send, events }
  }

  const { send, events } = await page()

  async function js(expression) {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (exceptionDetails) fail(`${step()}: the page threw ${exceptionDetails.exception?.description ?? exceptionDetails.text}`)
    return result.value
  }
  // Waits until the page makes expression true, and fails with what the page shows if it never does.
  async function until(expression, what, ms = 20_000) {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if (await js(expression)) return
    const state = await js(`JSON.stringify({ box: document.querySelector('#input')?.value, focus: document.activeElement?.id, error: document.querySelector('#error')?.innerText, mouse: matchMedia('(hover: hover) and (pointer: fine)').matches })`)
    fail(`${step()}: ${what}. The page has ${state} and shows:\n${await js('document.body.innerText.slice(0, 1500)')}`)
  }
  const text = (selector) => `(document.querySelector(${JSON.stringify(selector)})?.innerText ?? '')`
  const shows = (selector, words) => `${text(selector)}.includes(${JSON.stringify(words)})`
  // The element matching selector that is named words, itself or in one of its spans; the first one when no words are given.
  const found = (selector, words) => `[...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => ${words === undefined ? 'true' : `[e, ...e.querySelectorAll('span')].some((s) => s.textContent.trim() === ${JSON.stringify(words)})`})`

  // The middle of the element, where nothing covers it. It waits up to 3 seconds for the element to be there and to stay
  // where it is, as a person waits for a list to slide in: a click sent while the page is still filling lands on
  // whatever has moved under it.
  async function where(selector, words) {
    let at, before
    for (const end = Date.now() + 3000; Date.now() < end; await sleep(100)) {
      before = at
      at = await spot(selector, words)
      if (typeof at !== 'string' && before?.x === at.x && before?.y === at.y) return at
    }
    fail(`${step()}: ${selector}${words ? ` "${words}"` : ''} ${typeof at === 'string' ? at : 'keeps moving'}`)
  }
  const mouse = (type, at, buttons) => send('Input.dispatchMouseEvent', { type, ...at, button: 'left', buttons, clickCount: 1 })
  // A real click: the pointer goes to the middle of the element, and the click counts only if nothing covers it there.
  async function click(selector, words) {
    const at = await where(selector, words)
    for (const type of ['mouseMoved', 'mousePressed']) await mouse(type, at, 1)
    await mouse('mouseReleased', at, 0)
  }
  // The next event of method Chrome sends, taken from the events kept, within 4 seconds.
  async function wait(method, what) {
    for (let i = 0; i < 40; i++, await sleep(100)) {
      const at = events.findIndex((e) => e.method === method)
      if (at >= 0) return events.splice(at, 1)[0].params
    }
    fail(`${step()}: ${what}`)
  }
  // Where to click the element, or why it cannot be clicked.
  function spot(selector, words) {
    return js(`(() => {
      const e = ${found(selector, words)}
      if (!e) return 'is not on the page'
      e.scrollIntoView({ block: 'center' })
      const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2
      if (!r.width || !r.height) return 'has no size'
      const top = document.elementFromPoint(x, y)
      return e.contains(top) || top?.contains(e) ? { x, y } : 'is covered by ' + (top ? top.tagName.toLowerCase() + '#' + top.id : 'nothing')
    })()`)
  }
  // A real drag: the pointer presses the element, moves onto the target and lets go, with Chrome's drag events between.
  async function drag(selector, words, target, targetWords) {
    const from = await where(selector, words), to = await where(target, targetWords)
    await send('Input.setInterceptDrags', { enabled: true })
    await mouse('mousePressed', from, 1)
    for (const at of [{ x: from.x + 10, y: from.y + 10 }, to]) await mouse('mouseMoved', at, 1)
    const { data } = await wait('Input.dragIntercepted', 'the drag did not start')
    for (const type of ['dragEnter', 'dragOver', 'drop']) await send('Input.dispatchDragEvent', { type, ...to, data })
    await mouse('mouseReleased', to, 0)
    await send('Input.setInterceptDrags', { enabled: false })
  }
  const type = (words) => send('Input.insertText', { text: words })
  async function enter() {
    const key = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }
    await send('Input.dispatchKeyEvent', { type: 'keyDown', ...key, text: '\r' })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...key })
  }
  async function close() {
    // Chrome's helper processes outlive it and write to the profile, so its whole group goes.
    try { process.kill(-browser.pid, 'SIGKILL') } catch {}
    await sleep(500)
    rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  }
  return { work, send, js, until, text, shows, found, click, wait, drag, type, enter, close }
}

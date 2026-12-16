// Walks the chat in a real browser: headless Chrome, driven over its debugging protocol with real clicks and keys,
// against a local server whose agents answer themselves. It covers the lines of journeys.md that only a browser shows:
// the list, one agent's conversation and its prompts, a file by the + button, the last conversation opening again, a
// room with its members under it and their prompts, dragging an agent in and out of it, and a phone's width.
// Usage: node scripts/chat-test.mjs   (after "npm run build")
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openChrome } from '../../scripts/browser.mjs'
import { standin } from '../../scripts/standin.mjs'

const fail = (message) => { throw new Error(`chat test: ${message}`) }
const server = await standin(20000 + Math.floor(Math.random() * 12000), ['api', 'docs'], true)
let step = 'starting Chrome'
const { work, send, js, until, text, shows, found, click, wait, drag, type, enter, close } = await openChrome('chat test', () => step)

async function say(words) {
  await click('#input')
  await type(words)
  await enter()
}
// The sign-in link opens the chat on the last conversation shown in this browser, titled title.
async function signIn(width, height, title) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 })
  const { url } = await (await fetch(`${server.base}/signin`, { method: 'POST', headers: server.owner, body: JSON.stringify({ token: server.token }) })).json()
  await send('Page.navigate', { url })
  await until(`${text('#title')} === ${JSON.stringify(title)}`, `the sign-in link did not open the chat on ${title}`)
}
const LAST = '#posts > li.note:last-child'
// A red square, 8 pixels a side.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR42mO4oKCAFTEMLQkAvk5EAYUHFA8AAAAASUVORK5CYII='

try {
  step = 'signing in on a wide screen'
  await signIn(1200, 800, '2 agents')
  await until(`${shows('#agents', 'api')} && ${shows('#agents', 'docs')} && ${shows('#agents', 'Claude Code')}`, 'the list does not show both agents with their harness')
  await until(shows('#empty', 'Pick an agent or a room'), 'with nothing open, the chat does not say what to do')

  step = 'one agent\'s conversation'
  await click('#agents button', 'api')
  await until(`${shows('#title', 'api')} && ${shows('#sub', 'Ready')} && ${shows('#sub', 'box')}`, 'the header does not say api is ready on box')
  await say('hello api')
  await until(shows('#turns', 'You said: hello api'), 'api did not answer')
  await until(shows('#turns', '1 step'), 'an answer does not show its one step, the reply left out')
  await click('#more')
  await until(`!document.querySelector('#info').hidden && ${shows('#info', 'api@box')}`, 'the details do not show the agent\'s address')
  await click('#more')

  step = 'a permission prompt'
  await say('ask: npm test')
  await until(`${shows('#turns .ask', 'Asks to use Bash')} && ${shows('#turns .ask', 'npm test')}`, 'the prompt does not show after api\'s turns')
  await click('#turns .ask button', 'Allow')
  await until(`${shows('#turns', 'Ran npm test')} && !document.querySelector('#turns .ask')`, 'Allow did not reach api, or its prompt stayed')

  step = 'a file by the + button'
  const picture = join(work, 'red.png')
  writeFileSync(picture, Buffer.from(PNG, 'base64'))
  await send('Page.setInterceptFileChooserDialog', { enabled: true })
  await click('#attach')
  const chooser = await wait('Page.fileChooserOpened', 'the + button did not open the file picker')
  await send('DOM.setFileInputFiles', { files: [picture], backendNodeId: chooser.backendNodeId })
  await send('Page.setInterceptFileChooserDialog', { enabled: false })
  await until(shows('#chips', 'red.png'), 'the picked file does not show in the box')
  await say('see this')
  await until(shows('#turns', 'You said: see this (red.png)'), 'the agent did not get the file')
  await until(`[...document.querySelectorAll('#turns img')].some((i) => i.complete && i.naturalWidth === 8)`, 'the image does not show in the conversation')

  step = 'a reload'
  await send('Page.reload')
  await until(`${shows('#title', 'api')} && ${shows('#turns', 'You said: see this')}`, 'a reload did not come back to api\'s conversation')
  await send('Page.navigate', { url: `${server.base}/` })
  await until(`${shows('#title', 'api')} && location.hash === '#api-box'`, 'the chat did not open on the last conversation')

  step = 'a room'
  await click('#new-room')
  await click('#room-name')
  await type('web')
  await enter()
  // The feed can list the room before the answer that hides the name box, and its row grows a line once the room's
  // own feed arrives: either moves the rows after a drag has read where they are.
  await until(`${shows('#rooms', 'No agents')} && document.querySelector('#room-name').hidden`, 'the new room is not in the list')
  await drag('#agents button', 'api', '#rooms button', 'web')
  await until(`${shows('#rooms', 'api')} && !${shows('#agents', 'api')}`, 'api dragged onto the room was not moved under it, out of Agents')
  await click('#agents button', 'docs')
  await until(shows('#title', 'docs'), 'docs\'s conversation did not open')
  await click('#more')
  await click('#info button', 'web')
  await until(`${shows('#rooms', 'docs')} && !${shows('#agents', 'docs')}`, 'docs was not moved under the room from ⋯, out of Agents')
  await click('#more')
  await click('#rooms button', 'web')
  await until(shows('#title', 'web'), 'the room did not open')
  if (!await js(`document.querySelector('#attach').hidden`)) fail(`${step}: a room takes text only, and shows the + button`)
  // Out of sight, so a room that stops marks the tab.
  await js(`Object.defineProperty(document, 'hidden', { value: true, configurable: true })`)
  await say('ship it')
  await until(`${text('#posts')}.split('Heard in web').length === 3`, 'both agents did not post to the room')
  await until(`/^Quiet · \\d+ of 100 turns$/.test(${text('#sub')}) && ${text(LAST)} === 'Quiet'`, 'the room did not go quiet with its turns counted, on its last line too')
  if (!await js(`document.title.startsWith('● ')`)) fail(`${step}: a room that stopped out of sight did not mark the tab`)
  await js(`delete document.hidden; document.dispatchEvent(new Event('visibilitychange'))`)
  await until(`!document.title.startsWith('● ')`, 'looking at the tab did not clear its mark')
  await click('#pause')
  await until(`${shows('#sub', 'Paused')} && ${shows('#pause', 'Resume')} && ${text(LAST)} === 'Paused'`, 'Pause did not pause the room')
  await click('#pause')
  await until(`${shows('#sub', 'Quiet · 0 of 100 turns')} && ${shows('#pause', 'Pause')}`, 'Resume did not let the room go on')

  step = 'permission prompts in a room'
  await say('ask: ls')
  await until(`document.querySelectorAll('#posts .ask').length === 2`, 'the members\' prompts do not show in the room')
  await click('#posts .ask button', 'Allow')
  await until(`document.querySelectorAll('#posts .ask').length === 1`, 'Allow did not take its prompt away')
  await click('#posts .ask button', 'Deny')
  await until(`${shows('#posts', 'Ran ls')} && ${shows('#posts', 'Did not run ls')} && !document.querySelector('#posts .ask')`,
    'Allow and Deny did not both reach the room\'s members')

  step = 'dragging an agent out of the room'
  await drag('#rooms button', 'docs', '#free')
  await until(`${shows('#agents', 'docs')} && !${shows('#rooms', 'docs')}`, 'docs dragged onto Agents did not leave the room')

  step = 'signing out'
  await click('#signout')
  await until(`!document.querySelector('#input')`, 'Sign out left the chat open')

  step = 'a phone'
  await signIn(390, 800, 'web')
  if (await js('document.documentElement.scrollWidth > innerWidth')) fail(`${step}: the chat is wider than the screen`)
  await click('#menu')
  await until(`document.body.classList.contains('drawer')`, 'the menu button did not open the list')
  await click('#agents button', 'docs')
  await until(`${shows('#title', 'docs')} && !document.body.classList.contains('drawer')`, 'picking an agent did not open it and close the list')
  await click('#input')
  await type('from a phone')
  await click('#go')
  await until(shows('#turns', 'from a phone'), 'the round button did not send the message')
  console.log('chat test: passed')
} finally {
  server.stop()
  await close()
}
process.exit(0)

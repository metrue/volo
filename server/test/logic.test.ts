import { expect, test } from 'vitest'
import { cardState, markdown, roomStatus, steps } from '../src/pages/logic'
import type { RoomState } from '../../protocol/types'

const msg = (id: string, createdAt: number, extra: object = {}) => ({ id, text: 'hi all', status: 'queued' as const, createdAt, ...extra })

test('a card is running, idle or offline', () => {
  const online = { online: true }, offline = { online: false }
  expect(cardState(online, [msg('a', 1, { status: 'done' }), msg('b', 2, { status: 'running' })])).toBe('running')
  expect(cardState(offline, [msg('b', 2, { status: 'running' })])).toBe('running')
  expect(cardState(online, [msg('a', 1, { status: 'done' })])).toBe('idle')
  expect(cardState(offline, [msg('a', 1, { status: 'queued' })])).toBe('offline')
})

test('markdown: paragraphs, headings, lists, quotes and fenced code', () => {
  const text = (t: string) => ({ kind: 'text', text: t })
  expect(markdown('# Done\n\nFirst line\nsecond\n\n- one\n- two\n1. a\n> said\n```\n<b>x</b>\n\n```')).toEqual([
    { kind: 'h4', lines: [[text('Done')]] },
    { kind: 'p', lines: [[text('First line')], [text('second')]] },
    { kind: 'ul', lines: [[text('one')], [text('two')]] },
    { kind: 'ol', lines: [[text('a')]] },
    { kind: 'blockquote', lines: [[text('said')]] },
    { kind: 'pre', lines: [[text('<b>x</b>\n')]] },
  ])
})

test('markdown: a table is a header row, a delimiter row and the rows after it, with spans in its cells', () => {
  const text = (t: string) => ({ kind: 'text', text: t })
  expect(markdown('Results:\n| Test | Status |\n|:-----|-------:|\n| `ls` | **pass** |\nlog | ok\n\nafter')).toEqual([
    { kind: 'p', lines: [[text('Results:')]] },
    { kind: 'table', rows: [[[text('Test')], [text('Status')]], [[{ kind: 'code', text: 'ls' }], [{ kind: 'b', text: 'pass' }]], [[text('log')], [text('ok')]]] },
    { kind: 'p', lines: [[text('after')]] },
  ])
  expect(markdown('a | b\nnot a delimiter')).toEqual([{ kind: 'p', lines: [[text('a | b')], [text('not a delimiter')]] }])
  expect(markdown('use a | b here\n---')).toEqual([{ kind: 'p', lines: [[text('use a | b here')], [text('---')]] }])
  expect(markdown('| a \\| b | c |\n|---|---|\n| 1 |\n| 1 | 2 | 3 |')).toEqual([{ kind: 'table',
    rows: [[[text('a | b')], [text('c')]], [[text('1')], []], [[text('1')], [text('2')]]] }])
})

test('markdown spans: code, bold, italics and http(s) links only; snake_case and HTML stay text', () => {
  expect(markdown('Run `npm test` **now**, see *this* [PR](https://github.com/a/b/pull/1) or https://x.test/y.')).toEqual([{ kind: 'p', lines: [[
    { kind: 'text', text: 'Run ' }, { kind: 'code', text: 'npm test' }, { kind: 'text', text: ' ' }, { kind: 'b', text: 'now' },
    { kind: 'text', text: ', see ' }, { kind: 'em', text: 'this' }, { kind: 'text', text: ' ' },
    { kind: 'a', text: 'PR', href: 'https://github.com/a/b/pull/1' }, { kind: 'text', text: ' or ' },
    { kind: 'a', text: 'https://x.test/y', href: 'https://x.test/y' }, { kind: 'text', text: '.' },
  ]] }])
  expect(markdown('[x](javascript:alert(1)) <img src=x onerror=alert(1)> file_name_here 2 * 3 * 4')).toEqual([{ kind: 'p', lines: [[
    { kind: 'text', text: '[x](javascript:alert(1)) <img src=x onerror=alert(1)> file_name_here 2 * 3 * 4' },
  ]] }])
})

test.each([
  ['a reply the agent closed with is not a step', ['→ Read a.ts', 'It is in a.ts.'], 'It is in a.ts.', ['→ Read a.ts']],
  ['nor is one given over several lines, or cut at 500 characters', ['Line one. Line two, cut…'], 'Line one.\n\nLine two, cut short here.', []],
  ['what the agent said before a tool stays', ['Looking.', '→ Read a.ts'], 'Looking.', ['Looking.', '→ Read a.ts']],
  ['a last line that says something else stays', ['→ Read a.ts', 'Checking.'], 'Done.', ['→ Read a.ts', 'Checking.']],
  ['a turn with no reply keeps its log', ['→ Read a.ts'], '', ['→ Read a.ts']],
])('the steps under an answer: %s', (_, lines, reply, shown) => expect(steps(lines, reply)).toEqual(shown))

const room = (agents: RoomState['agents'], o: Partial<RoomState> = {}): RoomState => ({ name: 'web', agents, turns: 2, limit: 100, quiet: true, ...o })
const api = { id: 'api-air', address: 'api@air' }, docs = { id: 'docs-air', address: 'docs@air' }
const short = (address: string) => address.split('@')[0]
test.each<[string, RoomState, string[], string]>([
  ['paused by the captain', room([api], { paused: 'captain' }), ['captain'], 'Paused'],
  ['paused at its turns', room([api], { paused: 'turns' }), ['captain', 'api@air'], 'Paused after 100 turns'],
  ['working', room([{ ...api, working: 1 }, { ...docs, waiting: true }], { quiet: false }), ['captain'], 'Working: api'],
  ['waiting, one behind a message of its own', room([{ ...api, waiting: true, busy: true }, { ...docs, waiting: true }], { quiet: false }), ['captain'],
    'Waiting for api (busy with its own message), docs'],
  ['quiet with an agent offline', room([api, { ...docs, offline: true }]), ['captain'], 'Waiting for docs to come online'],
  ['quiet after everyone passed', room([api, docs]), ['api@air', 'captain'], 'Quiet: everyone passed'],
  ['quiet after an answer', room([api, docs]), ['captain', 'api@air'], 'Quiet'],
  ['quiet after a failed turn', room([{ ...api, failed: 'exit 1' }, docs]), ['captain'], 'Quiet'],
  ['quiet with no agents', room([]), ['captain'], 'Quiet'],
])('a room tells its captain what it does: %s', (_case, state, from, said) => {
  expect(roomStatus(state, from.map((f) => ({ from: f })), short)).toBe(said)
})

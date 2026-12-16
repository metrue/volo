import { expect, test } from 'vitest'
import { fileName, fileType } from '../src/protocol/files.js'

test('a file name loses folders, control and broken characters and leading dots, in one normal form', () => {
  expect(fileName('../../etc/passwd', 0)).toBe('passwd')
  expect(fileName('..\\..\\x', 0)).toBe('x')
  expect(fileName('..', 2)).toBe('file-3')
  expect(fileName('a\u0000b\nc\ud800.txt', 0)).toBe('abc.txt')
  expect(fileName('é.txt', 0)).toBe('é.txt')
})

test('a long name keeps its last 200 bytes of whole characters, and stays named the same when named again', () => {
  const emoji = fileName('😀'.repeat(100) + 'a.txt', 0)
  expect(emoji).toBe('😀'.repeat(48) + 'a.txt')
  const cjk = fileName('文'.repeat(300) + '.md', 0)
  expect(new TextEncoder().encode(cjk).length).toBeLessThanOrEqual(200)
  expect(fileName('x'.repeat(300) + '.' + 'y'.repeat(199), 0)).toBe('y'.repeat(199))
  for (const name of [emoji, cjk]) expect(fileName(name, 0)).toBe(name)
})

test('a file is typed by its name', () => {
  expect([fileType('a.PNG'), fileType('a.svg'), fileType('notes'), fileType('x.html')])
    .toEqual(['image/png', 'application/octet-stream', 'application/octet-stream', 'application/octet-stream'])
})

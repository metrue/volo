import { expect, test } from 'vitest'
import { agentIdentity } from '../../protocol/identity'
import { newSecret, safeEqualHex, sha256Hex } from '../src/secrets'

test('newSecret is 43 url-safe chars and unique', () => {
  const a = newSecret(), b = newSecret()
  expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/); expect(a).not.toBe(b)
})
test('sha256Hex', async () => expect(await sha256Hex('abc')).toBe(
  'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'))
test('safeEqualHex', () => {
  expect(safeEqualHex('ab', 'ab')).toBe(true)
  expect(safeEqualHex('ab', 'ac')).toBe(false); expect(safeEqualHex('ab', 'bb')).toBe(false); expect(safeEqualHex('ab', 'abc')).toBe(false)
})
test('agentIdentity', () => {
  expect(agentIdentity('Reviewer', 'Air')).toEqual({ address: 'reviewer@air', id: 'reviewer-air' })
  for (const bad of ['', '-x', 'a b', 'a/b', 'a@b', '../x', 'x'.repeat(32)])
    expect(agentIdentity(bad, 'air')).toHaveProperty('error')
})

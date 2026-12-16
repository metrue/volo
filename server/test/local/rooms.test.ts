import { expect, test } from 'vitest'
import { call, register } from '../frames'

const OWNER = 'owner-secret'
const put = (room: string, add: string[]) => call('PUT', `/rooms/${room}`, { token: OWNER, body: { add } })
const refusal = async (r: Response) => [r.status, (await r.json() as { error: string }).error]
const THERE = 'an agent with an address on a remote server has its rooms there.'
const MAKE = 'Make the room in the chat there, or with "volo room add" on a machine logged in to it.'

test('the local server puts no agent with a remote address in a room, and says how to make it there', async () => {
  const away = (await register(OWNER, 'api', { rooms: true, links: ['local', 'remote'] })).body
  const here = (await register(OWNER, 'web', { rooms: true, links: ['local'] })).body
  expect(await refusal(await put('near', [here.id, away.id])))
    .toEqual([409, `${away.address}: ${THERE} ${MAKE}`])
  expect(await (await call('GET', '/rooms', { token: OWNER })).json()).toEqual([])
  expect((await put('crew', [here.id])).status).toBe(200)
  expect(await refusal(await put('crew', [away.id])))
    .toEqual([409, `${away.address}: ${THERE} This room was made here before; remove it with "volo room rm crew" first. ${MAKE}`])
})

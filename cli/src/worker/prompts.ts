import type { Ask } from '../protocol/types.js'
import type { Event } from './turn.js'

// The permission prompts a session waits on, told whole on each change. The owner's answer to one is handed on by
// verdict, which says whether it could be, and closes it: decide gives the prompt answered.
export function prompts(onEvent: (e: Event) => void, verdict: (id: string, allow: boolean) => boolean) {
  let open: Ask[] = []
  const show = (asks: Ask[]) => onEvent({ type: 'asks', asks: open = asks })
  const shut = (id: string) => show(open.filter((a) => a.id !== id))
  return {
    add: (ask: Ask) => show([...open, ask]),
    shut,
    clear: () => { if (open.length) show([]) },
    decide(id: string, allow: boolean): Ask | undefined {
      const asked = open.find((a) => a.id === id)
      if (!asked || !verdict(id, allow)) return undefined
      shut(id)
      return asked
    },
  }
}
export const asking = (tool: string) => `asks to use ${tool}`
export const decided = (allow: boolean, tool: string) => `${allow ? 'allowed' : 'denied'} from the chat: ${tool}`

import { toolLine } from '../adapters/progress.js'
import { STOPPED, type Signal, type Texts } from './session.js'

export type Hook = { hook_event_name?: unknown; [field: string]: unknown }

export const CLAUDE: Texts = {
  name: 'Claude Code',
  starting: "Claude Code is starting; if this stays, its hooks are off (disableAllHooks, or your organization's settings)",
  noChannel: "waiting for volo's channel: allow it at Claude Code's development-channel prompt",
  channelStopped: "volo's channel stopped in this session; in the terminal: /mcp → volo → Reconnect",
  waiting: 'not started yet: Claude Code holds a message while a menu or dialog is open in its terminal, and runs it once that closes',
}

const FROM_VOLO = /^<channel source="volo" message_id="([^"]+)"/
const text = (v: unknown) => typeof v === 'string' ? v : ''
const call = (h: Hook) => JSON.stringify([h.tool_name, h.tool_input])

// A Claude Code hook as what the session needs of it. Every hook says the session's folder; one the session has no use
// for says only that.
export const signal = (h: Hook): Signal => ({ ...typeof h.cwd === 'string' && { cwd: h.cwd }, ...said(h) })

function said(h: Hook): Signal {
  const turn = text(h.prompt_id)
  switch (h.hook_event_name) {
    case 'SessionStart': return { type: 'start', fresh: h.source !== 'compact', ...typeof h.model === 'string' && { model: h.model } }
    case 'UserPromptSubmit': {
      const prompt = text(h.prompt), message = FROM_VOLO.exec(prompt)?.[1]
      return { type: 'prompt', turn, text: prompt, ...message && { message } }
    }
    case 'PreToolUse': return { type: 'tool', turn, line: toolLine(h.tool_name, h.tool_input) }
    case 'PermissionRequest': return { type: 'waiting', turn, tool: text(h.tool_name), call: call(h) }
    case 'PostToolUse': case 'PostToolUseFailure': return { type: 'ran', call: call(h) }
    case 'Stop': return { type: 'done', turn, reply: text(h.last_assistant_message) }
    case 'StopFailure': {
      const shown = [h.last_assistant_message, h.message, h.error_message, h.error].find((v) => typeof v === 'string' && v)
      return { type: 'done', turn, error: text(shown) || 'the turn failed' }
    }
    case 'Interrupt': return { type: 'done', turn, error: STOPPED }
    case 'Notification': return { type: h.notification_type === 'idle_prompt' ? 'idle' : 'folder' }
    case 'SessionEnd': return { type: 'end' }
    default: return { type: 'folder' }
  }
}

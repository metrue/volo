export const HARNESSES = ['claude', 'codex', 'pi', 'cursor'] as const
export type Harness = (typeof HARNESSES)[number]
export const HARNESS_NAMES: Record<Harness, string> = { claude: 'Claude Code', codex: 'Codex', pi: 'Pi', cursor: 'Cursor' }
// A server an agent is on, as the others know it: the one on its machine, or any other.
export const LINK_NAMES = ['local', 'remote'] as const
export type LinkName = (typeof LINK_NAMES)[number]

export const isHarness = (v: unknown): v is Harness => (HARNESSES as readonly unknown[]).includes(v)
export const isLinkName = (v: unknown): v is LinkName => (LINK_NAMES as readonly unknown[]).includes(v)
// Where a copied turn came from: the agent's other server, or the terminal its harness session runs in (a live agent,
// `volo claude`). A line is no turn but a mark between turns, such as where a new harness session began.
export const ORIGINS = [...LINK_NAMES, 'terminal', 'line'] as const
export type Origin = (typeof ORIGINS)[number]
export const isOrigin = (v: unknown): v is Origin => (ORIGINS as readonly unknown[]).includes(v)

export type Message = {
  id: string; text: string; status: 'queued' | 'running' | 'done' | 'failed'
  createdAt: number; finishedAt?: number
  reply?: string; exitCode?: number; error?: string; stderr?: string
  progress?: string[]; progressCount?: number
  origin?: Origin
  files?: FileInfo[]
  // A room turn: the room's posts since the agent's place, joined when the worker takes it.
  room?: string
}
// A file sent with a message; the server that took the message keeps its bytes, which the worker fetches by its place n.
export type FileInfo = { name: string; type: string; size: number }
export type CopyBody = { sourceId: string; text: string; createdAt: number; origin: Origin; reply?: ReplyBody; files?: FileInfo[] }
export type AgentStatus = { id: string; address: string; harness: Harness
  online: boolean; lastSeen: number | null; queued: number; cwd?: string; links?: LinkName[]; startedAt?: number
  // Its worker knows room turns.
  rooms?: boolean
  // The model its harness used in its last turn since it started, as the harness names it.
  model?: string
  // Where its harness worked in that turn, when it said it worked outside cwd: a worktree, say.
  workdir?: string
  // What its harness's own sandbox was set to when its worker started, as its options say; volo sets none.
  sandbox?: string
  // What it is for, in its owner's words or its folder's README: what a dispatcher reads to choose it.
  about?: string
  // It is a session someone opened in a terminal, and why it takes no messages now while its worker is there.
  live?: true; note?: string
  // The permission prompts its session waits on, oldest first, while its worker is there.
  asks?: Ask[] }
// A permission prompt: the tool its harness would run, what it would do, and a preview of its input. Only the owner answers it.
export type Ask = { id: string; tool: string; text: string; input?: string }
// What a worker reports about itself on register and boot.
export type Running = { harness: Harness; cwd?: string; links?: LinkName[]; version?: string; rooms?: boolean; live?: boolean; sandbox?: string; about?: string }
export type ReplyBody = { exitCode: number | null; reply: string; stderr: string; error?: string; model?: string; workdir?: string }
// A room: agents and their owner, the captain, in one conversation. A post is the captain's (from 'captain') or an agent's.
export const CAPTAIN = 'captain'
export type Post = { seq: number; from: string; text: string; at: number }
export type RoomState = { name: string
  // working: when the turn it is running began; waiting: it was handed a turn it has not taken yet, and busy: a message
  // of its own runs first; offline: it was handed a turn while offline, which it takes when it is back; failed: why
  // its last turn gave no reply.
  agents: { id: string; address: string; working?: number; waiting?: true; busy?: true; offline?: true; failed?: string }[]
  // The turns handed since the captain last spoke, their limit (null for none), and why the room hands none now.
  turns: number; limit: number | null; paused?: 'captain' | 'turns' | 'plan'
  quiet: boolean }
// What an account may send in a day, on a server that keeps accounts and sets such limits: volo cloud does, and a
// server you run has none. A send over one is refused with Limited, and a chat is told the day's use as Usage.
export type Limits = { messagesPerDay: number; fileBytesPerDay: number; terminalTurnsPerDay: number }
export type Limited = { error: string; limit: keyof Limits; resetsAt: number }
// More than the plan allows, given by whoever runs the server until a time or (null) for good.
export type Grant = { plan?: string; messagesPerDay?: number; until: number | null }
export type Usage = {
  login: string; plan: string; limits: Limits; messagesToday: number; fileBytesToday: number; terminalTurnsToday: number
  resetsAt: number; grant?: Grant
  subscription?: 'none' | 'active' | 'ending' | 'past_due' // only where a plan is sold
  endsAt?: number // when an ending subscription's paid month runs out
}

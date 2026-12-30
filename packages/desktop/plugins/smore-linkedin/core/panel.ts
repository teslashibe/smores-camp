import type { Card, Activation, Reply } from "./queue"
import type { Policy, Sender } from "../adapter"
import type { Conversation, InboxFilter, Thread } from "../inbox"
import type { Settings, Phase } from "./types"

export type SenderChoice = Sender & { can_send: boolean; status: string; confirmed_linkedin_sends_count?: number }
export type Tab = "Outreach" | "Inbox" | "Settings"
export type Filter = "New" | "Enrolled" | "Skipped" | "All"
export type Action = "open" | "signIn" | "limited" | "paste" | "reopen" | "cancel" | "choose" | "reload" | "reconnect" |
  "tab" | "filter" | "inboxFilter" | "tick" | "source" | "profile" | "edit" | "save" | "back" | "skip" |
  "enroll" | "batch" | "sequence" | "thread" | "refresh" | "reply" | "dictate" | "mark" | "check" |
  "settings" | "connect" | "sender" | "workspace" | "signOut" | "learning" | "threshold" | "cadence" | "microphone"
export type Act = (action: Action, id?: string) => void
export type Decision = { title: string; exact: string; accept: string; notice: string; decide: (confirmed: boolean) => void }
export interface Panel {
  phase: Phase
  authMessage: string
  waiting: boolean
  campWorkspace?: string | null
  campWorkspaceName?: string
  waitingForOllie: boolean
  removalFailed: boolean
  limited: boolean
  workspace: string
  workspaceName?: string
  settings: Settings
  senders: SenderChoice[]
  sender?: SenderChoice
  canConnect: boolean
  tools: ReadonlySet<string>
  policy?: Policy
  message: string
  busy: boolean
  recording: boolean
  review?: Decision
  tab: Tab
  filter: Filter
  inboxFilter: InboxFilter
  cards: Card[]
  activations: Activation[]
  conversations: Conversation[]
  selected?: Conversation
  thread?: Thread
  pending?: Reply
  earlierReply?: boolean
  blocked?: string
  editing?: Card
  note: Editor
  after: Editor
  reply: Editor
  badge: number
}

export function policySummary(policy: Policy) {
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
  const hours = policy.windows.map(w => `${days[w.day]} ${w.start}–${w.end}`).join(", ")
  return `${policy.enabled ? "Enabled" : "Off"} · ${policy.time_zone}\n${hours || "No working hours"}\n` +
    `${policy.weekly_invitation_limit} invitations per week · ${policy.daily_limit} requests per day · ${policy.invitation_note_limit} characters per note`
}

export const noPersonalMessage = "No personal message. Previously approved account messages or sequences may still run."

export function sequenceSummary(a: Activation) {
  const r = a.review
  return [
    `After acceptance: ${r.after_accept_delay_seconds} seconds · Follow-up: ${r.follow_up_delay_seconds} seconds`,
    ...r.steps.map(step => `${step.replaceAll("_", " ")}\n${r.templates[step]}\nPreview: ${r.previews[step]}`),
  ].join("\n\n")
}

import type { Card, Activation, Reply, CrmStatus } from "./queue"
import type { CampaignChoice, Policy, Sender } from "../adapter"
import type { Conversation, InboxFilter, Thread } from "../inbox"
import type { Settings, Phase } from "./types"
import type { Directory, Overview, Period } from "./dashboard"

export type SenderChoice = Sender & { can_send: boolean; status: string; confirmed_linkedin_sends_count?: number }
export type Tab = "Dashboard" | "Leads" | "Lists" | "Outreach" | "Inbox" | "Settings"
export type Filter = "New" | "Enrolled" | "Skipped" | "All"
export type Action = "open" | "signIn" | "paste" | "reopen" | "cancel" | "choose" | "reload" |
  "tab" | "filter" | "inboxFilter" | "tick" | "source" | "profile" | "edit" | "save" | "back" | "skip" | "import" |
  "period" | "overview" | "campaignLeads" | "person" | "personProfile" | "personThread" | "personFilter" | "morePeople" | "needsReply" |
  "crm" | "localCampaign" | "queueLeads" |
  "list" | "showList" | "showLead" | "listFilter" | "defaults" | "renameList" | "campaign" | "campaignName" | "refreshLists" |
  "enroll" | "batch" | "sequence" | "thread" | "refresh" | "reply" | "dictate" | "mark" | "check" |
  "settings" | "connect" | "sender" | "workspace" | "signOut" | "learning" | "threshold" | "cadence" | "microphone"
export type Act = (action: Action, id?: string) => void
export type Decision = { title: string; exact: string; accept: string; notice: string; decide: (confirmed: boolean) => void }
export interface Panel {
  phase: Phase
  authMessage: string
  waiting: boolean
  campWorkspace?: string | null
  waitingForOllie: boolean
  cachedInbox?: boolean
  cachedThread?: boolean
  cachedOverview?: boolean
  cachedDirectory?: boolean
  partialInbox?: boolean
  dataDirectory?: string
  period?: Period
  overview?: Overview
  directory?: Directory
  personId?: string
  personFilter?: string
  peopleLimit?: number
  campaignFilter?: CampaignChoice
  localCampaigns?: CampaignChoice[]
  contactCrm?: Record<string, CrmStatus>
  inboxLoaded?: boolean
  listId?: string
  selectedList?: string
  selectedLead?: string
  listFilter?: string
  showDefaults?: boolean
  manualRevoke?: boolean
  leadSearch?: Editor
  campaigns?: CampaignChoice[]
  authorizingCampaign?: { name: string; readonly waiting: boolean; cancel(): void; reopen(): void; paste(): void }
  account?: { status: string; name: string; follow_up_delay_seconds: number }
  defaults?: { steps: string[]; after_accept_delay_seconds: number; follow_up_delay_seconds: number }
  removalFailed: boolean
  limited: boolean
  readOnly?: boolean
  workspace: string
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
  search: Editor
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

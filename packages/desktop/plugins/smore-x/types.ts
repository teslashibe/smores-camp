export type OutreachMode = "reply" | "dm"
export type Field = OutreachMode | "notes"
export type Screen = "draft" | "list"
export type OutreachStatus = "pending" | "approved" | "skipped" | "queued" | "sent" | "checking" | "submitted"
export type FilterTab = "all" | OutreachStatus | "blocked" | "history"

export interface Post {
  name: string
  handle: string
  postUrl: string
  postDate: string
  text: string
  links?: string[]
  mediaCount?: number
}
export interface RelatedPost extends Post {
  kind: "root" | "parent" | "quote" | "followup" | "reply"
}
export interface Context extends Post {
  thread: RelatedPost[]
}

export interface OutreachSender {
  handle: string
  connectionId: string
  accountId: string
}

export interface OutreachItem {
  id: string
  name: string
  handle: string
  postUrl: string
  postDate: string
  topic: string
  originalPost: string
  mode: OutreachMode
  status: OutreachStatus
  dmStatus?: OutreachStatus
  optedInAt?: string
  approvedText?: string
  handoffId?: string
  previousHandoffs?: { id: string; mode: OutreachMode; text: string; status: OutreachStatus; batchId?: string }[]
  batchId?: string
  replyUrl?: string
  originalReply: string
  replyText: string
  originalDm: string
  dmText: string
  notes: string
}

export type OutreachQueue = {
  schemaVersion: number
  campaign: string
  model: string
  channel: string
  updatedAt: string
  items: OutreachItem[]
} & (
  | { delivery: "manual"; sender?: never }
  | { delivery?: "smore"; sender: OutreachSender }
)

export interface OutreachEditDiff {
  id: string
  handle: string
  field: "reply" | "dm"
  before: string
  after: string
  notes: string
}

export interface OutreachViewState {
  selectedId: string
  filter: FilterTab
}

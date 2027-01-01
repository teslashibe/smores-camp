import type { Filter, Item } from "./types"

export type Page = "Trends" | "Post" | "Threads" | "Settings"
export const pages: readonly Page[] = ["Trends", "Post", "Threads", "Settings"]
export const filters: readonly Filter[] = ["New", "Replied", "Skipped", "All"]
export const searchHelp = "Search comments and drafts"

export function tabName(page: Page) {
  return page === "Post" ? "Posts" : page
}

export function fromTab(id: string): Page | undefined {
  return pages.find(page => tabName(page) === id)
}

export function visible(items: Item[], filter: Filter, query = "") {
  const needle = query.trim().toLowerCase()
  return items.filter(item => {
    if (filter === "Replied" && item.state !== "sent") return false
    if (filter === "Skipped" && item.state !== "skipped") return false
    if (filter === "New" && item.state !== "pending") return false
    if (!needle) return true
    return [item.title, item.context, item.body, item.fields.subreddit, item.fields.author, item.fields.prompt]
      .some(value => value?.toLowerCase().includes(needle))
  }).sort((a, b) => b.timestamp - a.timestamp)
}

export function counts(replies: readonly Item[], drafts: readonly Item[]): Record<Page, number> {
  return {
    Trends: 0,
    Post: drafts.filter(item => item.state === "pending").length,
    Threads: replies.filter(item => item.state === "pending").length,
    Settings: 0,
  }
}

export function emptyState(kind: "Threads" | "Posts", query: string, filter: Filter, live: boolean) {
  if (query.trim()) return kind === "Posts" ?
    { title: "No matching drafts", note: "Try another word, or clear the search." } : { title: "No matching comments", note: "Try another word, or clear the search." }
  if (kind === "Posts") return live ?
    { title: "No drafts yet", note: "Start a post, or ask Rufus in chat to draft one. Nothing is published until you review it." } :
    { title: "Choose a Reddit account", note: "Pick an account above to see its drafts." }
  if (filter === "New") return { title: "No new comments", note: "Run a check or wait for the next scheduled check." }
  if (filter === "Replied") return { title: "No replies yet", note: "Replies you send from here appear in this view." }
  if (filter === "Skipped") return { title: "No skipped comments", note: "Comments you skip are kept here until the next check." }
  return { title: "No comments yet", note: "Track a post to load its comments." }
}

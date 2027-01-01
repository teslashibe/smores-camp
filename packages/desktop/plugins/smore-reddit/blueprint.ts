import type { Blueprint } from "./core/types"

const id = "smore-reddit"
const slash = `/${id}`
const toolsByScope = {
  "reddit:signals:read": [
    "smore_get_watching",
    "smore_search_subreddits",
    "smore_get_signals",
    "smore_get_pain_points",
    "smore_get_solution_requests",
    "smore_get_top_posts",
  ],
  "reddit:signals:write": ["smore_set_watching"],
  "reddit:posts:read": ["smore_get_draft"],
  "reddit:posts:write": ["smore_draft_reddit_post", "smore_draft_reddit_reply", "smore_choose_draft"],
  "viral:score": ["predict_viral_score"],
  "reddit:outreach:read": [
    "smore_list_reddit_connections",
    "smore_get_reddit_posting_context",
    "smore_get_reddit_outreach",
    "smore_get_reddit_posts_state",
    "smore_get_reddit_post_metrics",
    "smore_get_reddit_post_insights",
    "smore_get_reddit_post_comments",
  ],
  "reddit:outreach:send": ["smore_submit_reddit_outreach"],
}

const badger = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
  <circle cx="12" cy="12" r="12" fill="#FFDAC0"/>
  <circle cx="6" cy="6.6" r="2.9" fill="#28383D"/>
  <circle cx="18" cy="6.6" r="2.9" fill="#28383D"/>
  <circle cx="6" cy="6.6" r="1.6" fill="#ED9E79"/>
  <circle cx="18" cy="6.6" r="1.6" fill="#ED9E79"/>
  <path d="M12 3.4C6.6 3.4 3.4 7.8 2.5 14.8Q4.6 18.5 10 20H14Q19.4 18.5 21.5 14.8C20.6 7.8 17.4 3.4 12 3.4Z" fill="#63787A"/>
  <path d="M12 3.4C8.2 3.4 5.4 6.8 4.9 10.7Q4.6 13 3.4 14.6Q5 16.9 8.6 18.8Q12 23.3 15.4 18.8Q19 16.9 20.6 14.6Q19.4 13 19.1 10.7C18.6 6.8 15.8 3.4 12 3.4Z" fill="#FFF9ED"/>
  <path d="M6.2 6.7Q7.4 4.8 9.4 4C11.3 7.7 10.1 12.5 11 16.7C8.9 15.7 6.3 14.6 6 12.2C5.7 10 6.9 8.8 6.2 6.7ZM17.8 6.7Q16.6 4.8 14.6 4C12.7 7.7 13.9 12.5 13 16.7C15.1 15.7 17.7 14.6 18 12.2C18.3 10 17.1 8.8 17.8 6.7Z" fill="#28383D"/>
  <circle cx="8.5" cy="11.6" r="1.45" fill="#FFF9ED"/>
  <circle cx="15.5" cy="11.6" r="1.45" fill="#FFF9ED"/>
  <circle cx="8.7" cy="11.7" r=".92" fill="#142126"/>
  <circle cx="15.3" cy="11.7" r=".92" fill="#142126"/>
  <path d="M10 16.8Q10 16 12 16Q14 16 14 16.8C14 17.7 12.9 18.4 12 18.4C11.1 18.4 10 17.7 10 16.8Z" fill="#142126"/>
  <path d="M10.9 19Q12 20 13.1 19" fill="none" stroke="#28383D" stroke-width=".55" stroke-linecap="round"/>
</svg>`

const schedule = ["d-0900", "wd-0900", "twice", "hourly"]

export const blueprint: Blueprint = {
  id,
  name: "S’more Reddit",
  role: "Explore Reddit trends, check drafts against live rules and reply to comments with Rufus.",
  slash,
  shortcut: "alt+shift+r",
  scopes: Object.keys(toolsByScope),
  requiredTools: Object.values(toolsByScope).flat(),
  listHelp: "Enter one subreddit name per line, without the r/ prefix.",
  settings: [
    { key: "connectionId", label: "Reddit connection", initial: "" },
    { key: "sender", label: "Reddit username", initial: "" },
  ],
  teammate: {
    id: "rufus",
    pluginId: id,
    name: "Rufus",
    role: "Reddit outreach",
    faceSvg: badger,
    line: "Finds trends, checks drafts against subreddit rules and tracks new comments",
    says: `Open ${slash} to see what your communities are talking about.`,
    panelId: `${id}:main`,
    slash,
    requiresSmoreAuth: true,
    jobs: [
      { id: "trend-scan", title: "Trend scan", line: "What your watched communities are talking about", choices: schedule,
        prompt: "Trend scan. Read the watched subreddits with smore_get_watching, then run smore_get_signals, smore_get_pain_points and smore_get_solution_requests for each. Summarize the themes, the best posting window and anything that needs the user. Draft nothing and post nothing." },
      { id: "comment-check", title: "Comment check", line: "New comments on your tracked posts that may need a reply", choices: schedule,
        prompt: "Comment check. Run smore_get_reddit_posting_context and smore_get_reddit_posts_state for the tracked posts, then read new comments with smore_get_reddit_post_comments. List the comments that may need a reply, with a link to each. Reply from chat only when the user asks; direct them to /smore-reddit to review and send." },
    ],
  },
}

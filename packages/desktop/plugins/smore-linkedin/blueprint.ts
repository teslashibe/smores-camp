import type { Blueprint, Teammate } from "./core/types"

const otter = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
  <rect width="24" height="24" rx="12" fill="#D6F1EE"/>
  <g fill="#79432E">
    <circle cx="4.8" cy="8.3" r="2.4"/>
    <circle cx="19.2" cy="8.3" r="2.4"/>
  </g>
  <g fill="#E8A373">
    <circle cx="4.8" cy="8.3" r="1.25"/>
    <circle cx="19.2" cy="8.3" r="1.25"/>
  </g>
  <path fill="#AE6842" d="M12 3.7C6.6 3.7 3 7.9 3 13C3 17.9 6.9 20.5 12 20.5C17.1 20.5 21 17.9 21 13C21 7.9 17.4 3.7 12 3.7Z"/>
  <path fill="#F4CD9E" d="M3.1 14.3C7.1 15.3 8.4 12.5 12 12.5C15.6 12.5 16.9 15.3 20.9 14.3C20.3 18.3 16.8 20.5 12 20.5C7.2 20.5 3.7 18.3 3.1 14.3Z"/>
  <path fill="#FFF2D8" d="M12 12.3C8.8 10.1 5.7 13.1 6.6 15.6C7.3 17.6 10 18.1 12 17C14 18.1 16.7 17.6 17.4 15.6C18.3 13.1 15.2 10.1 12 12.3Z"/>
  <g fill="#30221F">
    <circle cx="8" cy="10" r="1.25"/>
    <circle cx="16" cy="10" r="1.25"/>
    <path d="M9.8 12.7C9.8 11.5 14.2 11.5 14.2 12.7C14.2 13.6 12.7 14.3 12 14.3C11.3 14.3 9.8 13.6 9.8 12.7Z"/>
  </g>
  <g fill="#FFFFFF">
    <circle cx="7.65" cy="9.65" r=".35"/>
    <circle cx="15.65" cy="9.65" r=".35"/>
  </g>
  <g fill="none" stroke-width=".7" stroke-linecap="round" stroke-linejoin="round">
    <path stroke="#30221F" d="M12 14V15M9.8 15.6Q10.9 16.6 12 15Q13.1 16.6 14.2 15.6"/>
    <path stroke="#5E382B" d="M7.8 14.5L1.8 13.3M7.8 16L2.7 17.3M16.2 14.5L22.2 13.3M16.2 16L21.3 17.3"/>
  </g>
</svg>
`

const id = "smore-linkedin"
const slash = "/smore-linkedin"
const role = "LinkedIn outreach"
const teammate: Teammate = {
  id: "ollie",
  pluginId: id,
  name: "Ollie",
  role,
  faceSvg: otter,
  line: "Finds reasons to reach out and flags LinkedIn replies that need you",
  says: "Who would you like to meet on LinkedIn?",
  panelId: `${id}:main`,
  slash,
  requiresSmoreAuth: true,
  jobs: [
    {
      id: "signal-hunt",
      title: "Signal hunt",
      line: "Find new leads and show what makes each one worth contacting",
      choices: ["wd-0900", "twice", "hourly"],
      prompt: "Use the smore-linkedin-leads skill. Ask which senders to analyze, recommending all workspace senders. Exclude everyone already in outreach. Cite each signal with its source URL and observation date. Stage profiles with empty messages until the sender has written 100 invitations and 100 after-accept messages. Only draft with permission. Never enroll anyone, activate a sequence or send a message.",
    },
    {
      id: "inbox-check",
      title: "Inbox check",
      line: "Summarize LinkedIn conversations waiting for your reply",
      choices: ["twice", "hourly", "wd-0900"],
      prompt: "Read all pages of my LinkedIn inbox in S’more. Summarize the conversations waiting on me, who wrote and what needs an answer. Point me to Inbox in /smore-linkedin to reply. Leave the conversations unchanged and never send anything.",
    },
  ],
}

const send = "linkedin:outreach:send"
const write = "linkedin:automation:write"
const approve = "linkedin:automation:approve"
const optionalScopes = [
  send,
  "linkedin:outreach:cancel",
  write,
  approve,
  "outbound:lists:read",
  "research:read",
]

export const blueprint = {
  id,
  name: "S’more LinkedIn",
  role,
  slash,
  shortcut: "alt+shift+l",
  scopes: ["linkedin:outreach:read", "linkedin:activity:read", "linkedin:inbox:read", ...optionalScopes],
  optionalScopes,
  requiredTools: ["smore_list_linkedin_connections"],
  workspaceDiscovery: { tool: "smore_list_linkedin_connections", scope: "linkedin:outreach:read" },
  permits(name: string, scopes: readonly string[]) {
    if (name.startsWith("smore_lookup_")) return scopes.includes("research:read")
    if (["smore_draft_linkedin_message", "smore_get_draft", "smore_choose_draft"].includes(name)) {
      return scopes.includes(send) || scopes.includes(write)
    }
    return true
  },
  toolScopes: {
    smore_create_linkedin_campaign: [write, send],
    smore_append_linkedin_campaign: [write, send],
    smore_save_linkedin_template: [write, approve],
    smore_set_linkedin_automation_defaults: [write, approve],
    smore_apply_linkedin_automation: [write, approve, send],
    smore_mark_linkedin_conversation: [send],
    smore_submit_linkedin_message: [send],
    smore_refresh_linkedin_inbox: [write],
    smore_sync_linkedin_activity: [write],
  },
  teammate,
} satisfies Blueprint

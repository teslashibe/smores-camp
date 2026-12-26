// What the boards of the add-a-team-member page (view_add.js) fix: the sample each forced screen
// shows, where a board breaks the lines it wraps, and where it puts each step's tip.

// What each forced screen shows: its board's own content, sample only. A forced screen is read-only.
const SAMPLE = {
    "camp-team": { step: "team", on: ["scout", "hoot"] },
    "camp-own": {
        step: "own",
        name: "Juniper",
        face: "bird",
        role: "Weekly update",
        said: "Every Friday afternoon, read what we shipped this week on GitHub and write a short update in Notion for me to send to the team",
        chip: "Write a weekly update",
        bubble: "Friday at 4, your update will be waiting",
        when: "Fridays at 4:00 pm",
        does: "Reads this week’s merged pull requests, then writes an update in Notion for you to send",
        uses: ["GitHub", "Notion", "Scheduler"],
    },
    "camp-jobs": {
        step: "jobs",
        name: "Juniper",
        face: "bird",
        role: "Weekly update",
        // `w`: the board's select is as wide as its longest time.
        jobs: [
            { id: "job-1", title: "Weekly update", line: "What shipped this week, written up in Notion for you to send", on: true, when: "Fridays at 4:00 pm", w: 163.27 },
            { id: "job-2", title: "Review reminders", line: "Pull requests that have waited two days for a review", on: false, when: "Weekdays at 10:00 am", w: 175.95 },
            { id: "job-3", title: "Monday plan", line: "What the team means to ship this week", on: false, when: "Mondays at 9:00 am", w: 163.27 },
        ],
    },
    "camp-tools": {
        step: "tools",
        name: "Juniper",
        face: "bird",
        role: "Weekly update",
        tools: [
            ["smores", "Gmail", "Read mail and draft replies"],
            ["smores", "LinkedIn", "Campaigns and your inbox"],
            ["smores", "Reddit", "Mentions and posts"],
            ["smores", "Research", "Sources and a written report"],
            ["opencode", "Scheduler", "Runs jobs at set times"],
            ["opencode", "Memory", "Remembers between sessions"],
            ["opencode", "Notifier", "Tells you when a job is done"],
            ["opencode", "Web search", "Looks things up on the web"],
            ["mcp", "GitHub", "Issues, pull requests and code"],
            ["mcp", "Google Calendar", "Read and add events"],
            ["mcp", "Notion", "Read and write pages"],
            ["mcp", "Playwright", "Open and read web pages"],
        ],
        on: ["Scheduler", "GitHub", "Notion"],
    },
};

// Where the board breaks words that wrap, at the one width it draws them: a card 184 points wide,
// the read-back in a right column 648 wide. The host counts the space before a wrapped line's break
// in the text's width, which the board's measure leaves out, and it never leaves one word alone on
// a last line, which the board does. At those widths the lines are broken here, as the board breaks
// them; at any other width the host wraps them.
const BOARD_BREAKS = {
    "Handles your email, calendar and Gmail work": [184, "Handles your email,\ncalendar and Gmail work"],
    "Searches online, plans trips and books flights": [184, "Searches online, plans\ntrips and books flights"],
    "Plans your training and changes it when you check in": [184, "Plans your training and\nchanges it when you\ncheck in"],
    "Files receipts and chases late invoices": [184, "Files receipts and\nchases late invoices"],
    "Say what you want done and Camp sets it up": [184, "Say what you want done\nand Camp sets it up"],
    "Reads this week’s merged pull requests, then writes an update in Notion for you to send": [648, "Reads this week’s merged pull requests, then writes an update in Notion for you to\nsend"],
};

function atBoard(words, w) {
    const at = BOARD_BREAKS[words];
    return at && Math.abs(w - at[0]) < 0.01 ? at[1] : words;
}

// Each step's tip as its board places it, 264 wide. `anchor` is the key of what it points at; the
// tools tip points at a tool's card, picked when it opens.
const TIPS = {
    team: { id: "add-tip-team", anchor: "add-own-who", side: "top", align: "center", gap: 4.58, offset: 0 },
    own: { id: "add-tip-own", anchor: "add-own-got", side: "left", align: "start", gap: 40, offset: 28.33 },
    jobs: { id: "add-tip-jobs", anchor: "add-job-field", side: "bottom", align: "start", gap: 20.33, offset: 16 },
    tools: { id: "add-tip-tools", anchor: "", side: "left", align: "start", gap: 40, offset: 17 },
};

module.exports = { SAMPLE, atBoard, TIPS };

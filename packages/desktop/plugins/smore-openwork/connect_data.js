// The words and data of the ten connect dialogs (boards DesktopConnectAnti, Gpt, Claude, ClaudeWeb,
// Ali, Or, Ollama, Lm, Own and Free). `view_connect.js` and `view_connect_keys.js` draw them.
// Every word a person reads is a key of the plugin's catalog (`locales/en.json`, the `connect.*`
// and `command.connect.*` keys), read with `t(key, values)`; the tables below hold those keys.
// The flows themselves (ids, addresses, key saving) stay in `providers.js`.

let I18n = null;

/** Once, from `view_connect.js` `install`: the catalog the words are read from. */
function init(ctx) {
    I18n = ctx.GetService("I18n");
}

/** A phrase of the catalog in the interface language. `{{name}}` in it takes `values.name`. */
function t(key, values) {
    return I18n ? I18n.T(key, values) : key;
}

// Every phrase that names the Mac, with the board's words in the catalog under `connect.mac.*`:
//   claudeFound  "Found Claude Code signed in on this Mac"
//   foundBadge   "Found on this Mac"
//   noClaude     "No Claude Code on this Mac?"
//   running      "{{name}} is running on this Mac"
//   keptHere     "Kept on this Mac"
//   openOllama   "Open the Ollama app on this Mac"
// A forced screen prints these words; a live window reads them through `here`, which says
// "this computer" on Windows and Linux.
const MAC = {
    claudeFound: "connect.mac.claudeFound",
    foundBadge: "connect.mac.foundBadge",
    noClaude: "connect.mac.noClaude",
    running: "connect.mac.running",
    keptHere: "connect.mac.keptHere",
    openOllama: "connect.mac.openOllama",
};

function here(camp, forced, key, values) {
    const phrase = t(key, values);
    return forced ? phrase : phrase.replace("this Mac", camp.text.thisComputer);
}

// What a forced screen shows that no live state holds, by screen name. A live window never reads this.
const SAMPLES = {
    // The sign-in is under way and its link is known, so Copy link can be pressed.
    "connect-anti": { waiting: true, link: true },
    "connect-gpt": { waiting: true, link: true },
    // Claude Code is on the computer and nobody is signed in to it.
    "connect-claudeweb": { claude: { found: false, email: "" } },
    // Twelve free models have loaded, each with what it holds, and no OpenRouter key is saved.
    "connect-free": {
        free: [
            ["Hy4 flash", "1M"],
            ["Seaglass Alpha", "1M"],
            ["Nemotron 3.5 Super VL", "1M"],
            ["Tinsel Alpha", "1M"],
            ["Tidepool Alpha", "1M"],
            ["Muse Ember 1.1", "1M"],
            ["Nemotron 3.5 Lightning", "262K"],
            ["Flint 40B", "262K"],
            ["Iceman", "262K"],
            ["Big Pickle", "200K"],
            ["MiMo-V2.6-Flash", "200K"],
            ["DeepSeek V4.1 Flash", "200K"],
        ],
    },
};

const COMMON = {
    title: "connect.title",
    count: "connect.count",
    back: "connect.back",
    copied: "connect.copied",
    checking: "connect.checking",
};

// What one of the boards' controls answers when this build has nothing behind it.
const NOT_READY = {
    claudeAccount: "connect.notReady.claudeAccount",
    paste: "connect.notReady.paste",
    freeNothing: "connect.notReady.free",
};

// The local probe gives up after this many seconds (`timeout` in providers.js `probeLocalServerAsync`).
const PROBE_SECONDS = 3;
const GAVE_UP = "connect.gaveUp";

const BROWSER = {
    waiting: "connect.browser.waiting",
    waitingFor: "connect.browser.waitingFor",
    failed: "connect.browser.failed",
    tryAgain: "connect.browser.tryAgain",
    checking: "connect.browser.checking",
    signedIn: "connect.browser.signedIn",
    checkModels: "connect.browser.checkModels",
    retryTitle: "connect.browser.retry",
    retrySub: "connect.browser.retry.line",
    copyLink: "connect.browser.copyLink",
    openAgain: "connect.browser.openAgain",
    pasteTitle: "connect.browser.paste",
    pasteSub: "connect.browser.paste.line",
    pastePlaceholder: "connect.browser.paste.placeholder",
};

// One entry per platform, by its key in `providers.FLOWS`. `name` is what a toast and a local
// server's lines call it.
const PLATFORMS = {
    venice: { name: "platforms.card.venice" },
    anti: {
        mark: "antigravity",
        name: "connect.name.anti",
        description: "connect.anti.description",
        title: "connect.anti.title",
        sub: "connect.anti.line",
        rows: [],
    },
    gpt: {
        mark: "openai",
        name: "connect.name.gpt",
        description: "connect.gpt.description",
        title: "connect.gpt.title",
        sub: "connect.gpt.line",
        paste: true,
        rows: [
            ["connect.gpt.tokens", "connect.gpt.tokens.line"],
            ["connect.gpt.models", "connect.gpt.models.line"],
        ],
    },
    claude: {
        mark: "claude",
        name: "connect.name.claude",
        title: "connect.claude.title",
        found: {
            description: MAC.claudeFound,
            signedInAs: "connect.claude.signedInAs",
            signedIn: "connect.claude.signedIn",
            badge: MAC.foundBadge,
            rows: [
                ["connect.claude.code", "connect.claude.code.line"],
                ["connect.claude.models", "connect.claude.models.line"],
            ],
            otherTitle: "connect.claude.another",
            otherSub: "connect.claude.another.line",
            other: "connect.claude.addAccount",
            cta: "connect.claude.use",
        },
        missing: {
            description: "connect.claude.missing.description",
            sub: "connect.claude.missing.line",
            badge: "connect.claude.missing.badge",
            runTitle: "connect.claude.missing.run",
            runSub: "connect.claude.missing.run.line",
            // Typed into a terminal as it stands, so it is not a phrase of the catalog.
            command: "claude auth login",
            copy: "connect.claude.missing.copy",
            installTitle: MAC.noClaude,
            installSub: "connect.claude.missing.install.line",
            install: "connect.claude.missing.install",
            installUrl: "https://code.claude.com/docs/en/setup",
            cta: "connect.claude.missing.check",
            still: "connect.claude.missing.still",
        },
    },
    ali: {
        mark: "alibaba",
        name: "connect.name.ali",
        description: "connect.ali.description",
        title: "connect.ali.title",
        sub: "connect.ali.line",
        site: "connect.ali.site",
        siteUrl: "https://modelstudio.console.alibabacloud.com/",
        regionTitle: "connect.ali.region",
        regionSub: "connect.ali.region.line",
        keyTitle: "connect.ali.key",
        keySub: "connect.ali.key.line",
        cta: "connect.ali.connect",
    },
    or: {
        mark: "openrouter",
        name: "connect.name.or",
        description: "connect.or.description",
        title: "connect.or.title",
        sub: "connect.or.line",
        site: "connect.or.site",
        siteUrl: "https://openrouter.ai/keys",
        keyTitle: "connect.or.key",
        keySub: "connect.or.key.line",
        paidTitle: "connect.or.paid",
        paidSub: "connect.or.paid.line",
        paidBadge: "connect.or.paid.badge",
        freeTitle: "connect.or.free",
        freeSub: "connect.or.free.line",
        cta: "connect.or.connect",
    },
    ollama: {
        mark: "ollama",
        name: "connect.name.ollama",
        addr: "http://localhost:11434",
        startTitle: "connect.ollama.start",
        startSub: MAC.openOllama,
        startAway: "connect.ollama.start.away",
        cta: "connect.ollama.connect",
    },
    lm: {
        mark: "lmstudio",
        name: "connect.name.lm",
        addr: "http://localhost:1234",
        startTitle: "connect.lm.start",
        startSub: "connect.lm.start.line",
        startAway: "connect.lm.start.line",
        cta: "connect.lm.connect",
    },
    own: {
        mark: "key",
        name: "connect.name.own",
        description: "connect.own.description",
        title: "connect.own.title",
        sub: "connect.own.line",
        nameTitle: "connect.own.name",
        nameSub: "connect.own.name.line",
        namePlaceholder: "connect.own.name.placeholder",
        urlTitle: "connect.own.url",
        urlSub: "connect.own.url.line",
        urlPlaceholder: "connect.own.url.placeholder",
        keyTitle: "connect.own.key",
        keySub: MAC.keptHere,
        cta: "connect.own.connect",
    },
};

// The words every local server shares. `{{name}}` is the platform's, `{{host}}` its address
// without the scheme and `{{n}}` how many models it has (`found` takes `count` for its form).
// `runningAway` is `running` for an address on another machine.
const LOCAL = {
    running: MAC.running,
    runningAway: "connect.local.running.away",
    stopped: "connect.local.stopped",
    looking: "connect.local.looking",
    notChecked: "connect.local.notChecked",
    found: "connect.local.found",
    nothing: "connect.local.nothing",
    asking: "connect.local.asking",
    unchecked: "connect.local.unchecked",
    badgeUp: "connect.local.badge.up",
    badgeDown: "connect.local.badge.down",
    badgeUnchecked: "connect.local.badge.unchecked",
    again: "connect.local.again",
    addrTitle: "connect.local.address",
    addrSub: "connect.local.address.line",
};

const KEY_PLACEHOLDER = "connect.key.placeholder";

const FREE = {
    description: "connect.free.description",
    campTitle: "connect.free.camp",
    // Takes `count` for its form and `{{n}}` for the number.
    campSub: "connect.free.camp.line",
    campNone: "connect.free.camp.none",
    campLabel: "connect.free.camp.label",
    connected: "connect.free.connected",
    notLoaded: "connect.free.notLoaded",
    context: "connect.free.context",
    orTitle: "connect.free.or",
    orSub: "connect.free.or.line",
    orLabel: "connect.free.or.label",
    addKey: "connect.free.addKey",
    note: "connect.free.note",
    paidTitle: "connect.free.paid",
    paidSub: "connect.free.paid.line",
    done: "connect.free.done",
};

// The plugin commands, in the order of the platform list: the command ids are `connect-` and
// `disconnect-` before each name, and their titles `command.connect.<name>` and `command.disconnect.<name>`.
const COMMANDS = ["venice", "anti", "gpt", "claude", "ali", "or", "ollama", "lm", "own", "free"];

const DISCONNECT = {
    done: "connect.disconnect.done",
    nothing: "connect.disconnect.nothing",
    failed: "connect.disconnect.failed",
    noServer: "connect.disconnect.noServer",
};

module.exports = { init, t, MAC, here, SAMPLES, COMMON, NOT_READY, PROBE_SECONDS, GAVE_UP, BROWSER, PLATFORMS, LOCAL, KEY_PLACEHOLDER, FREE, COMMANDS, DISCONNECT };

const digest = "import hashlib,sys; print(hashlib.sha256(sys.stdin.buffer.read()).hexdigest())";
const saltPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function install(ctx, { account, onboarding, changed, openSignIn, live }) {
    if (!live || ctx.GetService("App").Platform !== "macos") return () => {};
    const contracts = ctx.GetService("Contracts");
    const stored = ctx.GetService("Store").Value("account", { workspaceId: "", shared: "" });
    let user = "";
    let current = "";
    let generation = 0;
    let matching = 0;
    let disposed = false;

    function publish(hint) {
        const attempt = generation;
        contracts.Provide("smore-openwork.x", {
            hint() {
                return !disposed && hint && generation === attempt && identity() === current ? hint : "";
            },
            openSignIn() {
                if (disposed || generation !== attempt) return;
                if (onboarding.Get()?.account !== "in") openSignIn();
                else if (!hint && current && current === identity()) void match(current, generation);
            },
        });
    }

    function identity() {
        const profile = onboarding.Get();
        const state = account.state();
        const saved = stored.Get();
        if (!user || profile?.account !== "in" || profile.userId !== user || state.phase !== "ready" ||
            !state.workspace?.id || state.workspace.id !== saved?.workspaceId || !saltPattern.test(saved.xSalt)) return "";
        return ["smore.x.camp.v1", saved.xSalt, saved.workspaceId, user].join("\0");
    }

    async function match(value, attempt) {
        if (matching === attempt) return;
        matching = attempt;
        try {
            const result = await ctx.GetService("Process").RunAsync({
                program: "/usr/bin/python3", cwd: "/", args: ["-I", "-S", "-B", "-c", digest], stdin: value, timeout: 5,
            });
            if (disposed || generation !== attempt || value !== identity()) return;
            const hash = result.stdout.trim();
            if (result.ok && /^[a-f0-9]{64}$/.test(hash)) publish(stored.Get().xSalt + "." + hash);
        } catch {} finally {
            if (matching === attempt) matching = 0;
        }
    }

    function refresh() {
        if (disposed) return;
        const profile = onboarding.Get();
        const saved = stored.Get();
        if (profile?.account !== "in" || user !== profile.userId) user = "";
        if (profile?.account !== "in") {
            if (saved?.xSalt) stored.Set({ ...saved, xSalt: "" });
        } else if (user && !saltPattern.test(saved?.xSalt)) {
            const xSalt = ctx.GetService("System").RandomId();
            if (saltPattern.test(xSalt)) stored.Set({ ...saved, xSalt });
        }
        const value = identity();
        if (value === current) return;
        current = value;
        generation++;
        publish("");
        if (value) void match(value, generation);
    }

    publish("");
    ctx.Disposing.Connect(() => { disposed = true; });
    changed.Connect(refresh);
    onboarding.Changed.Connect(refresh);
    stored.Changed.Connect(refresh);
    refresh();
    return id => {
        user = typeof id === "string" ? id : "";
        refresh();
    };
}

module.exports = { install };

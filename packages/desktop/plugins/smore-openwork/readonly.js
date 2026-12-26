// A forced screen (`--openwork-screen NAME`) is a picture. The released app carries these
// screens, so one can be asked for on a real profile, and it must leave that profile as it found
// it. `guard(ctx)` answers a context whose services cannot write or reach outside the window:
// stores live in memory and start from their defaults, and the keychain, child processes, the
// app's server, outside HTTP, files, the clipboard, the browser, notifications and saved choices
// all answer "nothing there" without being called. Every module is given the guarded context, so
// a module needs no checks of its own.
//
// What a module can rely on, on a forced screen:
//   Store          in memory, from each value's default; nothing is read from or saved to the profile
//   Process, Http, Secrets, WebSocket   refused: every call answers a failed result
//   Server         reads of how it is set up pass; RequestAsync, RpcAsync, PairAsync and Resource are refused
//   Workspace      reads pass (ReadFileAsync, ListDirAsync, OpenTree, OpenDocument, WatchPath ...); writes and pickers are refused
//   App            reads pass; WriteDataFileAsync, DeleteDataFileAsync and SetBadge are refused
//   Composer       SetModel, SetVariant and SetAgent do nothing (each records a choice); the rest pass
//   Sessions       SetOwner does nothing; the rest pass
//   System         OpenExternal, Reveal, OpenPath and CopyText do nothing; the rest pass
//   Notifications, Theme.SetScheme, Updater, Plugins   nothing is sent, saved, installed or updated
//   Browser        Available() is false, OpenAsync answers null, the tab reads pass and every other call is refused
//   Terminal       Available() is false and nothing opens
//   Windows, Servers, Power, Audio, Comments, Diagnostics   reads pass; nothing opens, connects, plays or is saved
// Everything else (Layout, Dialog, Tabs, Toast, Models, I18n, Images ...) is the app's own and passes:
// what it opens stays in the window. What the app keeps of its own on such a run (the open page, its
// tabs, the window's size) is not this file's: the app's forced-screen table holds that back.
//
// A service wrapped with `strict` refuses any call this file does not list, and says so once in the
// log, so a call a later contract adds is refused until it is listed here as a read.

const REFUSED = "A screen picture reaches nothing";

function memoryValue(ctx, initial) {
    const changed = ctx.CreateSignal();
    let value = initial;
    return {
        Get: () => value,
        Set(next) {
            value = next;
            changed.Fire(next);
        },
        Version: () => changed.Version(),
        Changed: changed,
    };
}

function memoryStore(ctx) {
    const values = {};
    const named = (kind, name, initial) => {
        const key = `${kind}:${name}`;
        if (!values[key]) values[key] = memoryValue(ctx, initial);
        return values[key];
    };
    return {
        Value: (name, initial) => named("value", name, initial),
        Memory: (name, initial) => named("memory", name, initial),
        SessionValue(name, initial) {
            const changed = ctx.CreateSignal();
            const bySession = {};
            return {
                Get: (sessionId) => (Object.prototype.hasOwnProperty.call(bySession, sessionId) ? bySession[sessionId] : initial),
                Set(sessionId, next) {
                    bySession[sessionId] = next;
                    changed.Fire(sessionId, next);
                },
                Version: () => changed.Version(),
                Changed: changed,
            };
        },
    };
}

function quietProcess(ctx) {
    return {
        RunAsync: async () => ({ ok: false, code: null, stdout: "", stderr: "", error: REFUSED, timedOut: false }),
        Spawn: () => ({
            Id: 0,
            Running: () => false,
            Write: () => false,
            WriteBytes: () => false,
            Kill() {},
            WaitAsync: async () => ({ code: null }),
            Output: ctx.CreateSignal(),
            OutputBytes: ctx.CreateSignal(),
            Exited: ctx.CreateSignal(),
        }),
    };
}

// A socket that never opens.
function quietSocket(ctx) {
    return {
        Connect: () => ({
            Send: () => false,
            Close() {},
            State: () => "closed",
            Opened: ctx.CreateSignal(),
            Message: ctx.CreateSignal(),
            Closed: ctx.CreateSignal(),
            Error: ctx.CreateSignal(),
        }),
    };
}

// The host's own service with some of its members swapped. `reads` are the functions that pass
// through as they are; everything that is not a function (a signal, a constant) passes too. A
// function neither list names belongs to a newer host than this file: it is refused and says so
// once in the log, so it gets sorted into a list here and never writes in the meantime.
function strict(name, real, reads, swaps) {
    const out = {};
    for (const key of Object.keys(real)) {
        const member = real[key];
        if (typeof member !== "function" || reads.includes(key)) {
            out[key] = member;
            continue;
        }
        let said = false;
        out[key] = () => {
            if (!said) console.error(`plugin error: a forced screen cannot call ${name}.${key}, list it in readonly.js`);
            said = true;
        };
    }
    return Object.assign(out, swaps);
}

// The host's own service with only the named members swapped: for a service whose calls stay in
// the window apart from those.
function loose(real, swaps) {
    return Object.assign({}, real, swaps);
}

// Reading how the server is set up is allowed; asking it for anything is not.
function quietServer(server) {
    const refused = async () => ({ ok: false, status: 0, json: null, text: "", error: REFUSED });
    return strict("Server", server, ["OnEvent", "EncodeUri", "Version", "IsLocal", "IsLive"], {
        RequestAsync: refused,
        RpcAsync: refused,
        PairAsync: async () => null,
        // A cached GET, read in a render: it answers at once, as a read nothing answered.
        Resource: () => ({ status: "error", error: REFUSED, generation: 0 }),
        Invalidate() {},
        CanWrite: () => false,
    });
}

function quietWorkspace(workspace) {
    const refused = async () => ({ ok: false, error: REFUSED });
    const reads = ["ReadFileAsync", "ReadBytesAsync", "ListDirAsync", "StatAsync", "SearchFilesAsync", "Relative", "OpenInApps", "OpenTree", "OpenDocument", "WatchPath"];
    return strict("Workspace", workspace, reads, {
        PickFileAsync: async () => null,
        PickDirectoryAsync: async () => null,
        WriteFileAsync: refused,
        CreateDirAsync: refused,
        DeleteFileAsync: refused,
        RenameFileAsync: refused,
        SaveDownloadAsync: refused,
        SaveFileAsAsync: async () => false,
        OpenIn() {},
        OpenFile() {},
    });
}

// The plugin's own data folder is part of the profile: it can be read, never written.
function quietApp(app) {
    const reads = ["Locale", "Arg", "LogsDir", "DownloadsDir", "ReducedMotion", "Announce", "CliCommand", "HostWindowCount", "PluginOptions",
        "PluginDataDir", "TempDir", "ReadDataFileAsync", "ReadDataBytesAsync", "ListDataDirAsync", "Route"];
    return strict("App", app, reads, {
        WriteDataFileAsync: async () => ({ ok: false, error: REFUSED }),
        DeleteDataFileAsync: async () => false,
        SetBadge() {},
    });
}

// The context for a window. `forced` is true on a forced screen; a live run gets `ctx` itself.
function guard(ctx, forced) {
    if (!forced) return ctx;
    const real = ctx.GetService;
    const swaps = {
        Store: () => memoryStore(ctx),
        Process: () => quietProcess(ctx),
        Server: () => quietServer(real("Server")),
        Workspace: () => quietWorkspace(real("Workspace")),
        App: () => quietApp(real("App")),
        Http: () => ({ FetchAsync: async () => ({ ok: false, status: 0, headers: {}, text: "", json: null, error: REFUSED }) }),
        WebSocket: () => quietSocket(ctx),
        Secrets: () => ({
            Available: () => false,
            GetAsync: async () => null,
            SetAsync: async () => false,
            DeleteAsync: async () => false,
        }),
        // Each of these records a choice the app keeps for later sessions.
        Composer: () => loose(real("Composer"), { SetModel() {}, SetVariant: () => false, SetAgent: () => false }),
        Sessions: () => loose(real("Sessions"), { SetOwner() {} }),
        // Nothing leaves the window: no browser, no file manager, no clipboard.
        System: () => loose(real("System"), { OpenExternal() {}, Reveal() {}, OpenPath: () => false, CopyText() {} }),
        Notifications: () => loose(real("Notifications"), { Notify() {} }),
        Theme: () => loose(real("Theme"), { SetScheme() {} }),
        Updater: () => loose(real("Updater"), { CheckAsync: async () => null, InstallAsync: async () => REFUSED }),
        Plugins: () => loose(real("Plugins"), { ListAsync: async () => [], CheckUpdatesAsync: async () => [], UpdateAsync: async () => false }),
        // Nothing starts beside the window either: no web page, shell, second window, server, sound or saved file.
        // The browser keeps history, sign-ins and extensions of its own, so only its reads are let through.
        Browser: () => strict("Browser", real("Browser"), ["Tabs", "Get", "List", "Active", "Selected", "Focused", "Engine", "NormalizeUrl"], {
            Available: () => false,
            OpenAsync: async () => null,
            Prepare() {},
        }),
        Terminal: () => loose(real("Terminal"), {
            Available: () => false,
            Create: () => null,
            New() {},
            Toggle() {},
            OpenAsync: async () => ({ placement: "" }),
        }),
        Windows: () => loose(real("Windows"), { Open() {}, Close() {}, SetTitle() {}, SetAlwaysOnTop() {}, Focus() {} }),
        Servers: () => loose(real("Servers"), { Connect() {} }),
        Power: () => ({ KeepAwake: () => ({ Release() {} }) }),
        Audio: () => loose(real("Audio"), {
            SpeakAsync: async () => false,
            PlayFileAsync: async () => false,
            PlayBytesAsync: async () => false,
            StartCaptureAsync: async () => null,
        }),
        Comments: () => loose(real("Comments"), { Add: () => null, Update: () => false, Remove: () => false }),
        Diagnostics: () => loose(real("Diagnostics"), {
            Set() {},
            HeapSnapshotAsync: async () => ({ error: REFUSED }),
            PerfExportAsync: async () => ({ error: REFUSED }),
        }),
    };
    const made = {};
    return Object.assign({}, ctx, {
        GetService(name) {
            if (!Object.prototype.hasOwnProperty.call(swaps, name)) return real(name);
            if (!made[name]) made[name] = swaps[name]();
            return made[name];
        },
    });
}

module.exports = { guard };

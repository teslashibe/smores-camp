// The Review tab (panel.tsx, SessionReviewV2): the file sidebar with the change source, the
// totals, a filter and the change tree; then the toolbar (with the sidebar shut, the source, the
// totals and the file's place among them), the file arrows, Open in, Show all lines / Hide
// unchanged lines and Unified / Split; and the preview of one file: the one picked, else the
// newest change. With no changes, Desktop's empty view.

const ui = require("@opencode/ui");
const kinds = require("./kinds");

const panel = {};

// Maximum inactive sessions retained in `env.docs` / `env.cache` (LRU eviction).
const MAX_CACHED_SESSIONS = 8;

function touchSessionOrder(env, sid) {
    let order = env.docOrder;
    if (order == null) {
        order = [];
        env.docOrder = order;
    }
    const idx = order.indexOf(sid);
    if (idx !== -1) {
        if (idx === order.length - 1) {
            return;
        }
        order.splice(idx, 1);
    }
    order.push(sid);
}

function evictSessions(env, keepSid) {
    const order = env.docOrder;
    if (order == null || order.length <= MAX_CACHED_SESSIONS) {
        return;
    }
    const routedId = env.routedId || null;
    for (let i = 0; i < order.length && order.length > MAX_CACHED_SESSIONS; ) {
        const oldSid = order[i];
        if (oldSid === keepSid || oldSid === routedId) {
            i++;
            continue;
        }
        order.splice(i, 1);
        const oldDoc = env.docs[oldSid];
        if (oldDoc != null) {
            oldDoc.Close();
            delete env.docs[oldSid];
        }
        if (env.cache != null) {
            delete env.cache[oldSid];
        }
    }
}

// Session `sid`'s changes, read from its source.
panel.doc = function (env, sid) {
    let doc = env.docs[sid];
    if (doc == null) {
        const stored = env.source.Get(sid);
        doc = env.Diff.Open({ sessionId: sid, source: stored.mode || "git" });
        env.docs[sid] = doc;
        touchSessionOrder(env, sid);
        evictSessions(env, sid);
        // The file picked last shows again while the changes still list it (`activeFile`).
        if (stored.file) {
            doc.Focus(stored.file);
        }
    } else {
        touchSessionOrder(env, sid);
    }
    return doc;
};

function cacheStore(env) {
    if (env.cache == null) {
        env.cache = {};
    }
    return env.cache;
}

// Single per-session cache deduplicating tree metadata (`kinds`, `marks`, `order` keyed on
// `doc.Tree().Version()` / `Dep::DiffTree`) and full `files` snapshots (keyed on `doc.Version()`
// / `Dep::Diff` only when `panel.cached` is asked for `files`).
panel.cached = function (env, sid) {
    const doc = panel.doc(env, sid);
    const v = doc.Version();
    const store = cacheStore(env);
    const cur = store[sid];
    if (cur != null && cur.filesVersion === v && cur.files != null) {
        return cur;
    }
    const files = doc.Files();
    const tv = doc.Tree().Version();
    if (cur != null && cur.treeVersion === tv) {
        cur.filesVersion = v;
        cur.files = files;
        return cur;
    }
    const k = kinds.of(files);
    const built = {
        treeVersion: tv,
        filesVersion: v,
        files,
        kinds: k,
        marks: kinds.marks(k),
        order: kinds.sorted(kinds.paths(files)),
    };
    store[sid] = built;
    return built;
};

// Memoizes `kinds`, `marks` and `order` per `doc.Tree().Version()` (`Dep::DiffTree`), so line-only
// edits inside an already-modified file never re-marshal `doc.Files()` or dirty `review.changes`.
panel.cachedTree = function (env, sid) {
    const doc = panel.doc(env, sid);
    const tv = doc.Tree().Version();
    const store = cacheStore(env);
    const cur = store[sid];
    if (cur != null && cur.treeVersion === tv) {
        return cur;
    }
    const files = doc.Files();
    const k = kinds.of(files);
    const built = {
        treeVersion: tv,
        filesVersion: null,
        files: null,
        kinds: k,
        marks: kinds.marks(k),
        order: kinds.sorted(kinds.paths(files)),
    };
    store[sid] = built;
    return built;
};

panel.cachedKinds = function (env, sid) {
    return panel.cachedTree(env, sid).kinds;
};

// Desktop's review style, kept, and the diffs drawn in it.
panel.setStyle = function (env, style) {
    env.style.Set({ diffStyle: style });
    env.Diff.SetMode(style);
};

// Compares `mode` in session `sid`, and remembers it.
panel.setSource = function (env, sid, mode) {
    const entry = { mode };
    const existing = env.source.Get(sid);
    if (existing && existing.file != null) {
        entry.file = existing.file;
    }
    env.source.Set(sid, entry);
    panel.doc(env, sid).SetSource(mode);
};

// Shows `path` in session `sid`'s preview, and remembers it (`focusFile`).
panel.focus = function (env, sid, path) {
    const entry = { file: path };
    const existing = env.source.Get(sid);
    if (existing && existing.mode != null) {
        entry.mode = existing.mode;
    }
    env.source.Set(sid, entry);
    panel.doc(env, sid).Focus(path);
};

function sourceLabel(env, mode) {
    if (mode === "git") {
        return env.I18n.T("ui.sessionReview.title.git");
    } else if (mode === "branch") {
        return env.I18n.T("ui.sessionReview.title.branch");
    }
    return env.I18n.T("ui.sessionReview.title.lastTurn");
}

// The source picker (`ReviewTitle`: select-v2 inline, 24 tall, 8 4 in, 4 round): the source in
// 13 / 16 at 530 in select-v2's text-text-base and its 16 pt chevron, which lists the sources
// this folder has; with one source, just its name (`ps-2 pe-1`).
panel.title = function (env, view, sid, key) {
    const doc = panel.doc(env, sid);
    const sources = doc.Sources();
    // No source to name yet (`ReviewTitle`, `parts.tsx`: nothing until `canReview` and an option):
    // the session isn't listed, so its saved source can't be read.
    if (sources.length === 0) {
        return ui.row({ key: `${key}-held`, h: 24 }, []);
    }
    const current = doc.Source();
    const label = ui.text(sourceLabel(env, current), {
        size: 13,
        weight: "medium",
        lineHeight: 16,
        tracking: -0.04,
        color: "text-chrome",
        fadeOut: true,
        shrink: true,
        minW: 0,
    });
    if (sources.length <= 1) {
        return ui.row({ key: `${key}-static`, h: 24, pl: 8, pr: 4, align: "center", shrink: true, minW: 0 }, [label]);
    }
    const chevron = ui.icon("select-chevron", { size: 16, color: "icon-weak", shrink: false });
    return ui.row(
        {
            key,
            role: "button",
            label: env.I18n.T("rune.review.scope"),
            h: 24,
            py: 4,
            pl: 8,
            pr: 4,
            gap: 4,
            align: "center",
            radius: 4,
            hover: "surface-hover",
            press: "surface-press",
            hoverTransition: "instant",
            shrink: true,
            minW: 0,
            menuTrigger: env.menuTrigger,
            onPress: async () => {
                const items = [];
                for (const mode of sources) {
                    items.push({ id: mode, title: sourceLabel(env, mode), checked: mode === current });
                }
                const picked = await env.Menu.OpenAsync({ anchorKey: key, items, minWidth: 164 });
                if (picked != null && picked !== current) {
                    panel.setSource(env, sid, picked);
                }
            },
        },
        [label, chevron]
    );
};

// `+N` and `−M` in 12 / 500 mono, `good` and `bad`, `gap` apart (`.oc-tree-h`, `.oc-diff-h`),
// left to right in every language; nothing without changes.
function counts(added, removed, gap) {
    const parts = [];
    function style(color) {
        return { size: 12, weight: "medium", mono: true, lineHeight: 16, color, noWrap: true, shrink: false };
    }
    if (added + removed > 0) {
        parts.push(ui.text(`+${added}`, style("status-success")));
        parts.push(ui.text(`\u2212${removed}`, style("status-danger")));
    }
    return ui.row({ key: "stats", dir: "ltr", gap, align: "center", shrink: false }, parts);
}

// A changed file's letter (`.mod`): M, A, D or R in 12 mono, the weak ink. The boards ask 600,
// which ships no file; Medium (500) is the nearest weight the app has.
const LETTERS = { modified: "M", added: "A", deleted: "D", renamed: "R" };
function letter(status) {
    return ui.text(LETTERS[status] || "M", { size: 12, weight: "medium", mono: true, lineHeight: 16, color: "text-muted", noWrap: true, shrink: false });
}

// Desktop's empty Review (`SessionReviewEmptyChangesV2`): the review icon, "No file changes yet"
// and "Project changes will appear here", 160 above the foot.
function emptyChanges(env) {
    return ui.col(
        { key: "review-empty", w: "full", grow: 1, align: "center", justify: "center", gap: 8, pad: 24, pb: 160 },
        [
            ui.icon("review", { size: 20, color: "icon-weak", mb: 8 }),
            ui.text(env.I18n.T("ui.sessionReviewV2.empty.changes.title"), {
                size: 13,
                weight: "medium",
                lineHeight: 16,
                tracking: -0.04,
                color: "text-strong",
                wrap: true,
                textAlign: "center",
            }),
            ui.text(env.I18n.T("ui.sessionReviewV2.empty.changes.description"), {
                size: 13,
                weight: "regular",
                lineHeight: 20,
                tracking: -0.04,
                color: "text-muted",
                maxW: 282,
                wrap: true,
                textAlign: "center",
            }),
        ]
    );
}

// Before the changes load (`ReviewPanelEmpty`'s loading).
function loading(env) {
    return ui.col({ key: "review-loading", w: "full", grow: 1, px: 24, py: 16 }, [
        ui.text(env.I18n.T("loadingChanges"), { size: 14, lineHeight: 20, color: "text-weak", wrap: true }),
    ]);
}

// Beyond Desktop, which says "No file changes yet" when the read fails: what failed, why, and
// Try again, where the empty view stands.
function failed(env, view, doc, why) {
    return ui.col(
        { key: "review-failed", w: "full", grow: 1, align: "center", justify: "center", gap: 8, pad: 24, pb: 160 },
        [
            ui.text(env.I18n.T("rune.review.readFailed"), {
                size: 13,
                weight: "medium",
                lineHeight: 16,
                tracking: -0.04,
                color: "text-strong",
                wrap: true,
                textAlign: "center",
            }),
            ui.text(why, {
                size: 13,
                weight: "regular",
                lineHeight: 20,
                tracking: -0.04,
                color: "text-muted",
                maxW: 360,
                wrap: true,
                textAlign: "center",
                mb: 4,
            }),
            ui.row(
                {
                    key: "review-retry",
                    h: 28,
                    px: 10,
                    radius: 6,
                    center: true,
                    role: "button",
                    label: env.I18n.T("common.retry"),
                    fill: "surface-2",
                    hover: "surface-hover",
                    press: "surface-press",
                    hoverTransition: "instant",
                    onPress: () => {
                        doc.Retry();
                    },
                },
                [ui.text(env.I18n.T("common.retry"), { size: 13, weight: "medium", lineHeight: 20, color: "text-strong" })]
            ),
        ]
    );
}

// A folder outside version control (`SessionReviewEmptyNoGitV2`).
function noGit(env) {
    return ui.col(
        { key: "review-no-git", w: "full", grow: 1, align: "center", justify: "center", gap: 16, pad: 24, pb: 160 },
        [
            ui.icon("file:.gitignore", { size: 20, color: "icon-weak" }),
            ui.text(env.I18n.T("ui.sessionReviewV2.empty.noGit.title"), {
                size: 13,
                weight: "medium",
                lineHeight: 16,
                tracking: -0.04,
                color: "text-strong",
                wrap: true,
                textAlign: "center",
            }),
            ui.text(env.I18n.T("ui.sessionReviewV2.empty.noGit.description"), {
                size: 13,
                weight: "regular",
                lineHeight: 20,
                tracking: -0.04,
                color: "text-muted",
                maxW: 360,
                wrap: true,
                textAlign: "center",
                mb: 4,
            }),
        ]
    );
}

// The changed files beside the diff (`.oc-tree`, 188 wide): "Changes" with the totals, the
// filter, the session's folder and the change tree (`ui.fileTree`; `tree_board.rs` draws its rows
// in the Camp look), the shown file on the third layer. With `stackedH` above 0 it sits above the
// diff instead, that tall, its rule under it.
function tree(env, view, sid, doc, cur, active, folder, stackedH) {
    const totals = doc.Totals();
    const status = doc.Status();
    const query = env.filter.Text();
    const look = `${env.I18n.Locale().id}:${String(view.dark)}`;
    // "Changes" names the working tree's changes. Another source (the narrow view's picker or the
    // agent's `open_diff` chose it) shows the picker in its place, so the pane says what it shows
    // and offers the way back.
    const named =
        doc.Source() !== "git" && doc.Sources().length > 1
            ? panel.title(env, view, sid, "review-scope")
            : ui.text(env.I18n.T("mobile.title.other"), { size: 13, weight: "medium", lineHeight: 20, color: "text-strong", truncate: true, shrink: true, minW: 0 });
    const head = ui.row({ key: "review-tree-head", w: "full", h: 28, gap: 6, align: "center", shrink: false }, [
        named,
        ui.spacer(),
        counts(totals.added, totals.removed, 6),
    ]);
    // `.oc-search`: 32 tall, `border-base` round 6 on the page, its glass 10 in and the words 8
    // past it. The field spans the whole box, so a press anywhere in it lands in the field; the
    // glass and an empty filter's "Filter files" draw under it, where the input's placeholder sits.
    const filter = view.Memo("review-filter-slot", `${env.filter.Version()}:${look}`, () => {
        const hint = env.I18n.T("ui.sessionReviewV2.filterFiles");
        const parts = [ui.icon("smore-openwork:kit-search", { size: 16, color: "icon-weak", pin: { left: 10, top: 7 } })];
        if (query === "") {
            parts.push(ui.text(hint, { key: "review-filter-hint", size: 13, lineHeight: 20, color: "text-faint", noWrap: true, pin: { left: 36, top: 5 }, role: "presentation" }));
        }
        // 36 on both sides: the field starts its words on the side their own language reads from,
        // so an Arabic query in an English window, or an English one in Arabic, ends at the glass.
        parts.push(ui.field({ key: "review-filter", editor: env.filter, variant: "bare", grow: 1, minW: 0, pl: 36, pr: 36, pt: 7, pb: 7, label: hint }));
        return ui.frame(
            { key: "review-filter-box", direction: "row", w: "full", h: 32, align: "center", radius: 6, fill: "bg-base", border: "border-base", borderWidth: 1, shrink: false },
            parts
        );
    });
    const list = view.Memo(
        "review-tree-slot",
        `${sid}:${status}:${totals.files}:${query}:${active || ""}:${query === "" ? cur.treeVersion : doc.Version()}:${folder}:${look}`,
        () => {
            function message(key, words) {
                return ui.row({ key, w: "full", h: 28, px: 8, align: "center", role: "status" }, [
                    ui.text(words, { size: 13, lineHeight: 20, color: "text-muted", truncate: true, shrink: true, minW: 0 }),
                ]);
            }
            if (totals.files === 0) {
                if (status === "loading") {
                    return message("review-tree-loading", env.I18n.T("loadingChanges"));
                }
                if (status === "error" || status === "offline") {
                    return message("review-tree-error", env.I18n.T("load.failed"));
                }
                return message("review-tree-empty", env.I18n.T("noChanges"));
            }
            const treeProps = {
                tree: doc.Tree(),
                filter: query,
                kinds: cur.marks,
                grow: 1,
                onSelect: (event) => {
                    if (event.path) {
                        panel.focus(env, sid, event.path);
                    }
                },
            };
            if (active != null) {
                treeProps.selectedPath = active;
            }
            // The session's folder over its files (`.oc-tree-row.dir`); a filter lists what matches alone.
            const rows = [];
            if (query === "") {
                rows.push(
                    ui.row({ key: "review-folder", w: "full", h: 28, px: 8, radius: 6, align: "center", shrink: false }, [
                        ui.text(folder, { size: 13, lineHeight: 20, color: "text-muted", truncate: true, shrink: true, minW: 0 }),
                    ])
                );
            }
            rows.push(ui.fileTree(treeProps));
            return ui.col({ key: "review-tree-list", w: "full", gap: 6, grow: 1, minH: 0 }, rows);
        }
    );
    const stacked = stackedH > 0;
    return ui.frame(
        {
            key: "review-tree",
            direction: "col",
            w: stacked ? "full" : 188,
            h: stacked ? stackedH : "full",
            pad: 12,
            gap: 6,
            shrink: false,
            borderSides: stacked ? [0, 0, 1, 0] : [0, 1, 0, 0],
            border: "border-weak",
        },
        [head, filter, list]
    );
}

// Narrower than this, the 188 tree and a readable diff don't fit side by side (a small window).
const STACK_BELOW = 460;

// The shown file's header (`.oc-diff-h`): 40 tall, 16 in, its letter, its path in 13 / 500 mono
// and its totals at the end, over a `border-weak` rule.
function diffHead(env, file) {
    return ui.frame(
        { key: "review-diff-head", direction: "row", w: "full", h: 40, px: 16, gap: 8, align: "center", shrink: false, borderSides: [0, 0, 1, 0], border: "border-weak" },
        [
            letter(file.status),
            ui.text(file.path, { size: 13, weight: "medium", mono: true, lineHeight: 20, color: "text-strong", dir: "ltr", truncate: true, shrink: true, minW: 0 }),
            ui.spacer(),
            counts(file.added, file.removed, 8),
        ]
    );
}

// The Review tab in the side region.
panel.wide = function (env, view, props) {
    const sid = props.sessionId;
    const doc = panel.doc(env, sid);
    const status = doc.Status();
    const cur = panel.cachedTree(env, sid);
    const order = cur.order;
    const files = panel.cached(env, sid).files || [];
    const picked = doc.Active();
    const active = picked != null && order.includes(picked) ? picked : order[0] || null;
    const directory = String(props.directory || "");
    const folder = directory.split(/[\\/]/).filter((part) => part !== "").pop() || directory;
    const main = [];
    if (status === "loading" && order.length === 0) {
        main.push(loading(env));
    } else if ((status === "error" || status === "offline") && order.length === 0) {
        main.push(failed(env, view, doc, doc.Error() || ""));
    } else if (status === "no-vcs") {
        main.push(noGit(env));
    } else if (active == null) {
        main.push(emptyChanges(env));
    } else {
        const file = files.find((f) => f.path === active) || { path: active, status: "modified", added: 0, removed: 0 };
        main.push(diffHead(env, file));
        main.push(
            ui.col({ key: "review-diff-body", w: "full", grow: 1, minH: 0 }, [
                ui.diffView({ diff: doc, mode: "unified", expand: env.expand.Get().expandMode === "expand", file: active, grow: 1 }),
            ])
        );
    }
    // In a narrow pane the tree goes above the diff, tall enough for the folder and three files;
    // its rows scroll past that. Each tree row is 28 with the 6 under it.
    const width = Number(props.width) || 0;
    const stacked = width > 0 && width < STACK_BELOW;
    const rows = Math.max(1, Math.min(order.length, 3));
    const stackedH = stacked ? 24 + 28 + 6 + 32 + 6 + 28 + 6 + rows * 34 : 0;
    const board = [
        tree(env, view, sid, doc, cur, active, folder, stackedH),
        ui.col(stacked ? { key: "review-main", w: "full", grow: 1, minW: 0, minH: 0 } : { key: "review-main", h: "full", grow: 1, minW: 0 }, main),
    ];
    return stacked ? ui.col({ key: "review-board", w: "full", h: "full" }, board) : ui.row({ key: "review-board", w: "full", h: "full" }, board);
};

// The narrow Changes view: every file in one list, its source picker at the header's start.
panel.mobile = function (env, view, props) {
    const sid = props.sessionId;
    const doc = panel.doc(env, sid);
    return ui.diffView(
        {
            diff: doc,
            mode: env.style.Get().diffStyle,
            expand: env.expand.Get().expandMode === "expand",
            list: true,
            grow: 1,
        },
        [panel.title(env, view, sid, "narrow-review-scope")]
    );
};

module.exports = panel;

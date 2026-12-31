// What the S’more account draws from stock `ui.*` nodes and the plugin's shared rows (`parts.js`):
// the Settings page (`DesktopAccount`, `DesktopAccountMember`) and the "Where to?" workspace list of
// sign-in (`DesktopSignInWorkspace`). The account's dialogs are `account_dialogs.js`'s, and the
// out-of-credits notice above the composer (`DesktopNoCredits`, `DesktopNoCreditsMember`) is
// `account_dock.js`'s.
//
// Nothing here reads a service or keeps state: each function takes `env` (`t` for the plugin's
// strings in `locales/`, `num` for a number as the app writes it), the values to show and the
// handlers to call.

const ui = require("@opencode/ui");
const parts = require("./parts");

function initial(value) {
    return Array.from(String(value || "?"))[0].toUpperCase();
}

function initials(name, email) {
    const words = String(name || "").trim().split(/\s+/).filter(Boolean);
    if (words.length >= 2) return initial(words[0]) + initial(words[words.length - 1]);
    if (words.length === 1) return Array.from(words[0]).slice(0, 2).join("").toUpperCase();
    return initial(email);
}

// "Admin, 4 people, free trial", "Member, 1 person", "Personal, only you".
function workspaceLine(env, workspace) {
    const own = workspace.personal && workspace.admin;
    const parts = [];
    if (own && workspace.people <= 1) {
        parts.push(env.t("workspace.personal"));
    } else {
        const role = env.t(own ? "workspace.personalRole" : workspace.admin ? "workspace.role.admin" : "workspace.role.member");
        if (workspace.people <= 0) parts.push(role);
        else parts.push(env.t(workspace.people === 1 ? "workspace.line.one" : "workspace.line.other", { role, n: env.num(workspace.people) }));
    }
    if (workspace.plan === "trial") parts.push(env.t("workspace.plan.trial"));
    if (workspace.plan === "paused") parts.push(env.t("workspace.plan.paused"));
    return parts.join(", ");
}

function workspaceRowName(env, workspace, first) {
    if (workspace.personal && workspace.admin && first) return env.t("workspace.own", { name: first });
    return String(workspace.name || "").trim() || env.t("workspace.role.member");
}

function foldWorkspace(text) {
    return String(text || "").normalize("NFD").replace(/\p{M}/gu, "").replace(/[‘’]/g, "'").toLocaleLowerCase("en");
}

function orderWorkspaces(env, list, savedId, first) {
    const named = list.map((w) => ({ w, name: workspaceRowName(env, w, first) }));
    const saved = savedId ? named.find(({ w }) => w.id === savedId) : undefined;
    const rest = named.filter((row) => row !== saved).sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
    return (saved ? [saved, ...rest] : rest).map(({ w }) => w);
}

function matchWorkspaces(env, list, text, first) {
    const wanted = foldWorkspace(String(text || "").trim());
    if (!wanted) return [...list];
    return list.filter((w) => foldWorkspace(workspaceRowName(env, w, first)).includes(wanted));
}

function workspaceTile(workspace) {
    return parts.letterTile(initial(workspace.name), true);
}

function outlineButton(key, text, onPress) {
    return ui.button({ key, text, variant: "outline", onPress });
}

// ── Settings › S’more account ────────────────────────────────────────────────────────────────

// `model` is { person: { name, email } | null, account, } where `account` is the account
// machine's state. `on` has the handlers.
function accountPage(env, model, on) {
    const t = env.t;
    const account = model.account;
    if (!model.person) {
        return ui.col({ w: "full", gap: 24 }, [
            parts.listCard("smore-account-out", [
                parts.listRow({
                    key: "smore-account-out-row",
                    leading: parts.flameTile(),
                    title: t("account.out.title"),
                    description: t("account.out.line"),
                    right: outlineButton("smore-account-signin", t("account.signIn"), on.signIn),
                }),
            ]),
        ]);
    }

    const sections = [
        parts.section(t("account.signedIn"), [
            parts.listCard("smore-account-person", [
                parts.listRow({
                    key: "smore-account-person-row",
                    leading: parts.letterTile(initials(model.person.name, model.person.email), false),
                    title: model.person.name || model.person.email,
                    description: model.person.name ? model.person.email : "",
                    right: outlineButton("smore-account-signout", t("account.signOut"), on.signOut),
                }),
            ]),
        ]),
    ];

    if (account.phase === "failed") {
        sections.push(
            parts.section(t("account.workspace"), [
                parts.listCard("smore-account-unreachable", [
                    parts.listRow({
                        key: "smore-account-unreachable-row",
                        title: t(account.reason === "restore_delayed" ? "account.restoreDelayed" : "account.unreachable"),
                        right: outlineButton("smore-account-retry", t("account.retry"), on.retry),
                    }),
                ]),
            ]),
        );
    } else if (account.phase === "choosing" && account.workspaces.length > 0) {
        sections.push(
            parts.section(t("account.workspace"), [
                parts.listCard("smore-account-choose", [
                    parts.listRow({
                        key: "smore-account-choose-row",
                        title: t("workspaces.title"),
                        description: t("workspaces.line"),
                        right: outlineButton("smore-account-switch", t("account.switch"), on.switchWorkspace),
                    }),
                ]),
            ]),
        );
    } else if (account.phase === "ready") {
        const workspace = account.workspace;
        sections.push(
            parts.section(t("account.workspace"), [
                parts.listCard("smore-account-workspace", [
                    parts.listRow({
                        key: "smore-account-workspace-row",
                        leading: workspaceTile(workspace),
                        title: workspace.name,
                        description: workspaceLine(env, workspace),
                        right:
                            account.workspaces.length > 1
                                ? outlineButton("smore-account-switch", t("account.switch"), on.switchWorkspace)
                                : null,
                    }),
                ]),
            ]),
        );
        const models = modelsSection(env, account, on);
        if (models) sections.push(models);
        sections.push(cloudSection(env, account, on));
    }

    return ui.col({ w: "full", gap: 24 }, sections);
}

function modelsSection(env, account, on) {
    const t = env.t;
    if (account.billing.phase === "failed") {
        return parts.section(t("account.models"), [
            parts.listCard("smore-account-models", [
                parts.listRow({
                    key: "smore-account-models-unreachable",
                    title: t("account.unreachable"),
                    right: outlineButton("smore-account-models-retry", t("account.retry"), on.refresh),
                }),
            ]),
        ]);
    }
    if (account.billing.phase !== "ready" || !account.billing.data.available) {
        return null;
    }
    const data = account.billing.data;
    const planName = data.plan ? data.plan.name : t("plan.none");
    const left = env.num(data.credits);
    const rows = data.admin
        ? [
            parts.listRow({
                key: "smore-account-plan",
                title: t("account.plan"),
                description: planName,
                right: data.canBuy ? outlineButton("smore-account-plan-change", t("account.plan.change"), on.changePlan) : null,
            }),
            parts.listRow({
                key: "smore-account-credits",
                title: t("account.credits"),
                description: t("account.credits.left", { n: left }),
                right: data.canBuy ? outlineButton("smore-account-credits-buy", t("account.credits.buy"), on.buyCredits) : null,
            }),
        ]
        : [
            parts.listRow({ key: "smore-account-plan", title: t("account.plan"), description: planName }),
            parts.listRow({
                key: "smore-account-credits",
                title: t("account.credits"),
                description: t("account.credits.left.member", { n: left }),
            }),
            data.limit != null
                ? parts.listRow({
                    key: "smore-account-limit",
                    title: t("account.limit"),
                    description: t("account.limit.line", { n: env.num(data.limit) }),
                })
                : null,
        ];
    return parts.section(t("account.models"), [parts.listCard("smore-account-models", rows)]);
}

// Cloud settings are changed in the cloud: each row only opens the web app.
function cloudSection(env, account, on) {
    const t = env.t;
    const admin = account.workspace.admin;
    const row = (id, handler) =>
        parts.listRow({
            key: `smore-account-cloud-${id}`,
            title: t(`account.cloud.${id}`),
            description: t(`account.cloud.${id}.line`),
            right: ui.button({
                key: `smore-account-cloud-${id}-open`,
                text: t("account.open"),
                icon: "arrow-up-right",
                variant: "outline",
                onPress: handler,
            }),
        });
    return parts.section(t("account.cloud"), [
        parts.listCard("smore-account-cloud", [
            admin ? row("people", on.openPeople) : null,
            admin ? row("billing", on.openBilling) : null,
            row("security", on.openSecurity),
        ]),
    ]);
}

// ── Workspaces ───────────────────────────────────────────────────────────────────────────────

// "Where to?", the last page of sign-in: one row for each workspace, and a press opens it.
function workspacePicker(env, workspaces, onPick) {
    return parts.listCard(
        "smore-where-to",
        workspaces.map((workspace) =>
            ui.row(
                {
                    key: `smore-where-${workspace.id}`,
                    role: "button",
                    label: workspace.name,
                    w: "full",
                    minH: 56,
                    px: 16,
                    py: 12,
                    gap: 12,
                    align: "center",
                    cursor: "pointer",
                    hover: "surface-hover",
                    onPress: onPick(workspace.id),
                },
                [
                    workspaceTile(workspace),
                    ui.col({ grow: 1, shrink: true, minW: 120, gap: 2 }, [
                        ui.text(workspace.name, parts.TITLE_STYLE),
                        ui.text(workspaceLine(env, workspace), parts.LINE_STYLE),
                    ]),
                    ui.icon("chevron-right", { size: 16, color: "icon-weak" }),
                ],
            ),
        ),
    );
}

module.exports = { initial, initials, accountPage, workspacePicker, workspaceLine, workspaceRowName, orderWorkspaces, matchWorkspaces };

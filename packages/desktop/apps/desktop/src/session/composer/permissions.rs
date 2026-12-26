//! The composer's permission mode: how far the assistant may go before it asks.
//!
//! Five modes, as the permissions menu lists them, saved with the app's settings as
//! `permissions.mode` (`Settings::permission_mode`): `ask`, `edits`, `auto`, `plan` or `full`.
//! The Auto-accept permissions setting stays in step: on for Full access, off for the rest.
//! [`stored_mode`] and [`store_mode`] are the only two places that read and write the word.

use opencode_i18n::t;
use rune::Icon;

use crate::App;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub(crate) enum PermissionMode {
    AskFirst,
    AcceptEdits,
    Auto,
    Plan,
    FullAccess,
}

/// What a mode shows: its name, the line that says what it does, and its icon.
pub(crate) struct ModeFace {
    pub label: &'static str,
    pub line: &'static str,
    pub icon: &'static Icon,
}

/// The shield every mode carries on the boards.
pub(crate) static SHIELD: Icon = Icon {
    name: "composer-shield",
    view: 24.0,
    body: r#"<path d="M12 3 5 6v5c0 4.5 2.9 8.3 7 10 4.1-1.7 7-5.5 7-10V6Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>"#,
};

pub(crate) fn mode_face(mode: PermissionMode) -> ModeFace {
    let (label, line) = match mode {
        PermissionMode::AskFirst => (t!("rune.camp.composer.permission.askFirst"), t!("rune.camp.composer.permission.askFirst.line")),
        PermissionMode::AcceptEdits => (t!("rune.camp.composer.permission.acceptEdits"), t!("rune.camp.composer.permission.acceptEdits.line")),
        PermissionMode::Auto => (t!("rune.camp.composer.permission.auto"), t!("rune.camp.composer.permission.auto.line")),
        PermissionMode::Plan => (t!("rune.camp.composer.permission.plan"), t!("rune.camp.composer.permission.plan.line")),
        PermissionMode::FullAccess => (t!("rune.camp.composer.permission.fullAccess"), t!("rune.camp.composer.permission.fullAccess.line")),
    };
    ModeFace { label, line, icon: &SHIELD }
}

/// The word `permissions.mode` saves for each mode.
pub(crate) fn word(mode: PermissionMode) -> &'static str {
    match mode {
        PermissionMode::AskFirst => "ask",
        PermissionMode::AcceptEdits => "edits",
        PermissionMode::Auto => "auto",
        PermissionMode::Plan => "plan",
        PermissionMode::FullAccess => "full",
    }
}

/// Whether this build can apply the mode's behavior. The other modes remain visible but
/// unavailable until their server-side policy is implemented.
pub(crate) fn supported(mode: PermissionMode) -> bool {
    matches!(mode, PermissionMode::AskFirst | PermissionMode::FullAccess)
}

/// The global default, independent of the open session's project override. Unsupported saved
/// modes fall back to Ask first so their labels never promise behavior this build cannot apply.
pub(crate) fn stored_mode(app: &App) -> PermissionMode {
    if app.settings.effective_auto_accept() { PermissionMode::FullAccess } else { PermissionMode::AskFirst }
}

/// Saves a supported default and its Auto-accept setting together. Unsupported callers also
/// fall back to Ask first; they cannot enable unrestricted runs under a misleading label.
pub(crate) fn store_mode(app: &mut App, mode: PermissionMode) {
    let mode = if supported(mode) { mode } else { PermissionMode::AskFirst };
    app.change_settings(|settings| {
        settings.permission_mode = Some(word(mode).to_owned());
        settings.auto_accept = mode == PermissionMode::FullAccess;
    });
}

/// The menu's Default badge and Preferences always refer to the global default.
pub(crate) fn default_mode(app: &App) -> PermissionMode {
    stored_mode(app)
}

/// The mode the closed chip shows and the menu ticks: what this session runs, or what the
/// session a draft starts will run. The app's rule decides, where an Auto-accept value the
/// [`folder`] has of its own wins over the default: Full access when that value is on, Ask first
/// when it is off. Without one, and without a folder, the default.
pub(crate) fn shown_mode(app: &App) -> PermissionMode {
    use crate::auto_accept::AutoAcceptHost as _;
    match folder(app).and_then(|(scope, project)| app.project_auto_accept(&scope, project)) {
        Some(true) => PermissionMode::FullAccess,
        Some(false) => PermissionMode::AskFirst,
        None => default_mode(app),
    }
}

/// The folder whose own Auto-accept value the chip follows, as the server's scope and the
/// project's id: the open session's, or the one an open draft starts its session in, on the
/// window's server. None anywhere else, and where the app knows no project for the folder.
pub(crate) fn folder(app: &App) -> Option<(std::borrow::Cow<'_, str>, &str)> {
    use crate::auto_accept::AutoAcceptHost as _;
    match &*app.route {
        crate::Route::Session { id, .. } => Some((app.session_scope(id), app.project_id_for_session(id)?)),
        crate::Route::Draft(_) => Some((app.active_scope(), app.draft_project()?.id.as_str())),
        _ => None,
    }
}

/// The rules a prompt from the composer gives its session on top of its agent's
/// (`Prompt::session_permissions`). While the chip shows Ask first the server asks before every
/// edit and every shell command, as the mode's line says: the agent's own rules let both run
/// unasked. The session a draft starts begins with them, and an open session gets the ones it
/// lacks before the prompt runs. Full access adds none and takes none away: the folder's
/// Auto-accept value answers what a session's rules raise.
pub(crate) fn session_rules(app: &App) -> Option<serde_json::Value> {
    let composing = matches!(&*app.route, crate::Route::Draft(_) | crate::Route::Session { .. });
    (composing && shown_mode(app) == PermissionMode::AskFirst).then(|| {
        serde_json::json!([
            { "action": "edit", "resource": "*", "effect": "ask" },
            { "action": "shell", "resource": "*", "effect": "ask" },
        ])
    })
}

/// Gives the open session the rules of the mode the chip shows now ([`session_rules`]) without
/// waiting for a prompt, so Ask first chosen during a run asks from the run's next step.
pub(crate) fn hold_in_session(app: &App) {
    let (crate::Route::Session { id, .. }, Some(rules), Some(server)) = (&*app.route, session_rules(app), app.live_server_cloned()) else {
        return;
    };
    let id = id.clone();
    // A failed write here is tried again by the session's next prompt, which reports it.
    let _ = opencode_kit::async_task::spawn_async("session-rules", async move {
        let _ = server.add_session_rules(&id, &rules).await;
    });
}

/// A press on the closed chip opens the permissions menu, or shuts it when it is open. The
/// chip's key is `permissions`; the menu hangs from it.
pub(crate) fn chip_pressed(app: &mut App, tx: &mut rune::Tx) {
    crate::shell::menus::permissions_menu::toggle(app, tx);
}

//! Scenes that show the composer's kinds and permission modes (`--scene composer-kind-leader`,
//! `--scene composer-mode-plan`, ...). Each mode scene also says in the log what it stored, what
//! it read back and what the saved setting holds.

use super::kind::{COMPOSER_SCENE, ComposerKind};
use crate::App;
use crate::session::composer::permissions::{PermissionMode, store_mode, stored_mode};

fn kind(s: &mut App, kind: ComposerKind, started: bool, name: &'static str) {
    crate::scenes::open_settled(s);
    s.kernel.slots.get_mut(&COMPOSER_SCENE).0 = Some((kind, started, name));
}

fn report(s: &App, did: &str) {
    let saved = s.settings.to_json()["permissions"].clone();
    eprintln!("composer mode: {did}, read {:?}, saved auto-accept {}, saved mode {}", stored_mode(s), saved["autoApprove"], saved["mode"]);
}

fn mode(s: &mut App, mode: PermissionMode) {
    crate::scenes::open_settled(s);
    store_mode(s, mode);
    report(s, &format!("stored {mode:?}"));
}

/// The saved Auto-accept permissions setting alone, switched as Settings switches it.
fn saved(s: &mut App, on: bool) {
    crate::scenes::open_settled(s);
    <App as crate::settings::SettingsHost>::set_auto_accept(s, on);
    report(s, &format!("auto-accept set {on}"));
}

rune_register::register!(crate::scenes::SCENE_LIST: crate::scenes::Scene = [
    ("composer-kind-leader", |s| kind(s, ComposerKind::Leader, true, "")),
    ("composer-kind-member-new", |s| kind(s, ComposerKind::Member, false, "Juniper")),
    ("composer-kind-member", |s| kind(s, ComposerKind::Member, true, "Scout")),
    ("composer-mode-ask-first", |s| mode(s, PermissionMode::AskFirst)),
    ("composer-mode-accept-edits", |s| mode(s, PermissionMode::AcceptEdits)),
    ("composer-mode-auto", |s| mode(s, PermissionMode::Auto)),
    ("composer-mode-plan", |s| mode(s, PermissionMode::Plan)),
    ("composer-mode-full-access", |s| mode(s, PermissionMode::FullAccess)),
    ("composer-mode-saved-on", |s| saved(s, true)),
    ("composer-mode-saved-off", |s| saved(s, false)),
]);

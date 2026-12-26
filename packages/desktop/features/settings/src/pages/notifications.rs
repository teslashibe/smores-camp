//! Settings › Notifications, as DesktopSettingsNotes draws it: Desktop notifications and Sounds,
//! each a switch for Work finished, Questions, Permissions and Errors.
//!
//! A sound switched off keeps the sound it played and plays it again when switched back on
//! (`Sounds::switch` in `prefs.rs`). The rows the page had that the board leaves out are on
//! Advanced (`more.rs`): Message previews, each event's choice of sound and Interface sounds.

use opencode_i18n::{key, t};
use opencode_ui::palette::Pal;
use opencode_ui::popup::PopupHost;
use rune::{El, col};

use super::{header, page};
use crate::host::SettingsHost;
use crate::preferences::{self, PreferenceKey, PreferencePage, PreferenceRow};
use crate::types::NotifyKind;
use crate::{change_settings, list};

const NOTIFICATIONS: opencode_i18n::Key = key!("settings.general.section.notifications");
const SOUNDS: opencode_i18n::Key = key!("rune.camp.setprefs.sounds");

fn set_notify(s: &mut dyn SettingsHost, kind: NotifyKind, on: bool) {
    let enabling = on && !s.settings().notify.get(kind);
    change_settings(s, |x| x.notify.set(kind, on));
    if enabling {
        s.request_notification_permission();
    }
}

/// Switches an event's sound and plays the sound it switched on, as Desktop previews a pick.
fn set_sound(s: &mut dyn SettingsHost, kind: NotifyKind, on: bool) {
    let mut playing = None;
    change_settings(s, |x| playing = x.sounds.switch(kind, on));
    if let Some(id) = playing {
        s.play_sound(&id);
    }
}

const fn notify_row(target: &'static str, control: &'static str, title: opencode_i18n::Key, description: opencode_i18n::Key, get: fn(&crate::Settings) -> bool, write: fn(&mut dyn SettingsHost, bool), keywords: &'static str) -> PreferenceRow {
    PreferenceRow::switch_host(PreferencePage::Notifications, PreferenceKey::new(target, control), title, description, get, write).section(NOTIFICATIONS).keywords(keywords).label_static()
}

const fn sound_row(target: &'static str, control: &'static str, title: opencode_i18n::Key, description: opencode_i18n::Key, get: fn(&crate::Settings) -> bool, write: fn(&mut dyn SettingsHost, bool), keywords: &'static str) -> PreferenceRow {
    PreferenceRow::switch_host(PreferencePage::Notifications, PreferenceKey::new(target, control), title, description, get, write).section(SOUNDS).keywords(keywords).label_static()
}

pub(crate) const NOTIFY_PREFERENCES: &[PreferenceRow] = &[
    notify_row("settings-notifications-agent", "notify-agent", key!("rune.camp.setprefs.workFinished"), key!("rune.camp.setprefs.notify.agent"), |s| s.notify.get(NotifyKind::Agent), |s, on| set_notify(s, NotifyKind::Agent, on), "desktop notifications agent work finished done"),
    notify_row("settings-notifications-questions", "notify-questions", key!("settings.general.notifications.questions.title"), key!("rune.camp.setprefs.notify.questions"), |s| s.notify.get(NotifyKind::Question), |s, on| set_notify(s, NotifyKind::Question, on), "desktop notifications questions mcp elicitation input"),
    notify_row("settings-notifications-permissions", "notify-permissions", key!("settings.general.notifications.permissions.title"), key!("rune.camp.setprefs.notify.permissions"), |s| s.notify.get(NotifyKind::Permission), |s, on| set_notify(s, NotifyKind::Permission, on), "desktop notifications permissions"),
    notify_row("settings-notifications-errors", "notify-errors", key!("settings.general.notifications.errors.title"), key!("rune.camp.setprefs.notify.errors"), |s| s.notify.get(NotifyKind::Error), |s, on| set_notify(s, NotifyKind::Error, on), "desktop notifications errors"),
];

pub(crate) const SOUND_PREFERENCES: &[PreferenceRow] = &[
    sound_row("settings-sounds-agent", "sounds-agent-switch", key!("rune.camp.setprefs.workFinished"), key!("rune.camp.setprefs.sound.agent"), |s| s.sounds.agent.is_some(), |s, on| set_sound(s, NotifyKind::Agent, on), "sound audio agent work finished done"),
    sound_row("settings-sounds-questions", "sounds-questions-switch", key!("settings.general.sounds.questions.title"), key!("rune.camp.setprefs.sound.questions"), |s| s.sounds.questions.is_some(), |s, on| set_sound(s, NotifyKind::Question, on), "sound audio questions mcp elicitation input"),
    sound_row("settings-sounds-permissions", "sounds-permissions-switch", key!("settings.general.sounds.permissions.title"), key!("rune.camp.setprefs.sound.permissions"), |s| s.sounds.permissions.is_some(), |s, on| set_sound(s, NotifyKind::Permission, on), "sound audio permissions"),
    sound_row("settings-sounds-errors", "sounds-errors-switch", key!("settings.general.sounds.errors.title"), key!("rune.camp.setprefs.sound.errors"), |s| s.sounds.errors.is_some(), |s, on| set_sound(s, NotifyKind::Error, on), "sound audio errors"),
];

pub fn view<H: SettingsHost + PopupHost + 'static>(s: &H, p: &Pal) -> El {
    let notify = preferences::render_rows(s, p, NOTIFY_PREFERENCES);
    let sounds = preferences::render_rows(s, p, SOUND_PREFERENCES);
    let body = col()
        .w_full()
        .gap(16.0)
        .child(super::section(p, "settings-notifications-section", Some(t!("settings.general.section.notifications")), list(p, "notifications-list", super::rows(s, p, 20.0, notify))))
        .child(super::section(p, "settings-sounds-section", Some(t!("rune.camp.setprefs.sounds")), list(p, "sounds-list", super::rows(s, p, 20.0, sounds))));
    page(p, "settings-notifications-page", header(p, t!("settings.tab.notifications"), t!("rune.camp.setprefs.notes.description")), body)
}

//! The terminal leader key, the first row of the Terminal group's card on Settings › Shortcuts.

use opencode_i18n::t;
use opencode_ui::focus::FocusExt;
use opencode_ui::keymap::sequence;
use opencode_ui::palette::Pal;
use rune::{Chord, El, KeyPlatform, Tx, row, text};

use super::conflicts::chord_matches;
use super::render::{KEYS, KEYS_BUTTON, SearchFilter, UNASSIGNED, kbd_chord, label};
use super::row::{modified_dot, reset_button_face};
use super::{Event, LEADER_KEY_ID, reset_one_shortcut, start_capture, unbind_shortcut};
use crate::host::SettingsHost;
use crate::pages;

#[inline(never)]
fn prepare_leader_section(
    s: &dyn SettingsHost,
    filter: SearchFilter<'_>,
) -> Option<(Option<Chord>, String)> {
    let title = t!("rune.settings.shortcuts.leader.title");
    let description = t!("rune.settings.shortcuts.leader.description");
    let unassigned = t!("settings.shortcuts.unassigned");
    let chord = s.settings().terminal_leader_key();
    let keys = chord.map(|c| label(&[c])).unwrap_or_default();
    let matched = match filter {
        SearchFilter::None => true,
        SearchFilter::Text(query, typed) => {
            opencode_search::model_search::score(query, &[title]).is_some()
                || opencode_search::model_search::score(query, &[description]).is_some()
                || opencode_search::model_search::score(query, &["leader terminal prefix"]).is_some()
                || (!keys.is_empty()
                    && opencode_search::model_search::score(query, &[&keys]).is_some())
                || (keys.is_empty()
                    && opencode_search::model_search::score(query, &[unassigned]).is_some())
                || typed.zip(chord).is_some_and(|(k, c)| chord_matches(k, c, KeyPlatform::current()))
        }
    };
    matched.then_some((chord, keys))
}

/// The row, keyed `setting-terminal-leader-key`, as search reveals it.
#[inline(never)]
fn leader_row_frame(s: &dyn SettingsHost, p: &Pal, controls_el: El) -> El {
    let row = crate::setting(p, "terminal-leader-key", t!("rune.settings.shortcuts.leader.title"), t!("rune.settings.shortcuts.leader.description"), controls_el);
    pages::revealable(s, p, "terminal-leader-key", 20.0, row)
}

#[inline(never)]
fn leader_button_face(p: &Pal, chord: Option<Chord>, recording: bool) -> El {
    let title = t!("rune.settings.shortcuts.leader.title");
    let (a11y_words, content, compact_pad) = if recording {
        let w = t!("settings.shortcuts.pressKeys").to_owned();
        (w.clone(), text(w).font(KEYS_BUTTON).color(p.text), false)
    } else if let Some(c) = chord {
        (sequence::sentence(&[c]), kbd_chord(p, &sequence::caps(&[c])), true)
    } else {
        let w = t!("settings.shortcuts.unassigned").to_owned();
        (w.clone(), text(w).font(UNASSIGNED).color(p.muted), false)
    };
    row()
        .key("shortcut-button-terminal-leader-key")
        .role("button")
        .label(format!("{title}: {a11y_words}"))
        .h(26.0)
        .px(if compact_pad { 4.0 } else { 9.0 })
        .center_y()
        .radius(6.0)
        .focus_default(p)
        .fill(if recording { p.pressed } else { rune::Color::TRANSPARENT })
        .hover(if recording { p.pressed } else { p.hover })
        .press(p.pressed)
        .child(content)
}

#[inline(never)]
fn leader_clear_face(p: &Pal) -> El {
    let title = t!("rune.settings.shortcuts.leader.title");
    row()
        .key("shortcut-clear-terminal-leader-key")
        .role("button")
        .label(t!("rune.settings.shortcuts.unbindFor", title = title))
        .h(24.0)
        .px(9.0)
        .center_y()
        .radius(4.0)
        .focus_default(p)
        .hover(p.danger_bg)
        .press(p.pressed)
        .child(text(t!("settings.shortcuts.unbind")).font(KEYS).color(p.danger))
}

/// The controls, the keys last, ending where the other rows' keys end.
#[inline(never)]
fn leader_controls_frame(dot: Option<El>, button: El, clear: Option<El>, reset: Option<El>) -> El {
    row().gap(4.0).center_y().shrink_by(0.0).mr(-4.0).children(dot.map(|d| d.mr(2.0))).children(clear).children(reset).child(button)
}

pub(super) fn leader_row<H: SettingsHost + 'static>(s: &H, p: &Pal, filter: SearchFilter<'_>) -> Option<El> {
    let (chord, _) = prepare_leader_section(s, filter)?;
    let recording = s.settings_pages().shortcuts.capture.recording() == Some(LEADER_KEY_ID);
    let show_dot = chord.is_some() && !recording;
    let button = leader_button_face(p, chord, recording).on_press(|s: &mut H, tx: &mut Tx| {
        start_capture(s, Event::Toggled(LEADER_KEY_ID.into()), tx);
    });
    let clear = (recording && chord.is_some()).then(|| {
        leader_clear_face(p)
            .on_press(|s: &mut H, tx: &mut Tx| unbind_shortcut(s, LEADER_KEY_ID, tx))
    });
    let reset = show_dot.then(|| {
        let title = t!("rune.settings.shortcuts.leader.title");
        reset_button_face(p, "shortcut-reset-terminal-leader-key".into(), title)
            .on_press(|s: &mut H, tx: &mut Tx| reset_one_shortcut(s, LEADER_KEY_ID, tx))
    });
    Some(leader_row_frame(s, p, leader_controls_frame(show_dot.then(|| modified_dot(p)), button, clear, reset)))
}

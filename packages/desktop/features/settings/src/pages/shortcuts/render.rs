//! Settings › Shortcuts as DesktopSettingsKeys draws it: the search and Reset to defaults on one
//! line, then each group's shortcuts in a card, a row a command with its keys at its end. The
//! terminal leader key is the first row of Terminal. A forced screen lists its board's sample.

use opencode_i18n::{key, t};
use opencode_ui::keymap::{Section, sequence};
use opencode_ui::palette::Pal;
use opencode_ui::virtual_key::with_prefixed_key;
use rune::{Chord, El, TextEdit, TextStyle, Tx, col, el, row, text};

use super::cache::{Entry, cached_entries, section_index};
use super::conflicts::sequence_starts_with;
use super::leader::leader_row;
use super::row::build_shortcut_row;
use super::{Capture, ConflictTarget, LEADER_KEY_ID, reset_button_pressed};
use crate::host::SettingsHost;
use crate::pages::{self, header, tab_no_results};

pub(super) const TITLE: TextStyle = TextStyle::new(13.0, 400.0).lh(16.0);
pub(super) const KEYS: TextStyle = TextStyle::new(13.0, 500.0).lh(16.0);
pub(super) const KEYS_BUTTON: TextStyle = KEYS.features("\"tnum\"");
pub(super) const UNASSIGNED: TextStyle = TITLE.features("\"tnum\"");
pub(super) const DESC: TextStyle = TextStyle::new(13.0, 400.0).lh(18.0);
/// `.kbd`'s key: 12 on 16 at 500, in the bundled Inter whatever the Interface font. A named family
/// keeps ⌘ ⇧ ⌥ ⌃ in that face; the sans stack would hand them to the system's symbol font.
const KBD: TextStyle = TextStyle::new(12.0, 500.0).lh(16.0).family(rune::Family::Named("Inter"));

/// What a forced screen lists, as its board draws it: a group, a command and its keys.
const BOARD: &[(opencode_i18n::Key, opencode_i18n::Key, &[&str])] = &[
    (key!("settings.shortcuts.group.general"), key!("command.settings.open"), &["⌘", ","]),
    (key!("settings.shortcuts.group.session"), key!("command.session.new"), &["⌘", "N"]),
    (key!("settings.shortcuts.group.navigation"), key!("command.session.search"), &["⌘", "K"]),
];

/// A shortcut as its row writes it (`formatKeybind`): "Ctrl+Shift+T", "Ctrl+K Ctrl+C", "".
pub(super) fn label(strokes: &[Chord]) -> String {
    sequence::label(strokes)
}

/// `.kbd`, a key as the boards draw it: 18 tall and at least 20 wide, its 4 pt corners on a
/// faint ink tint inside a 1 pt edge, the key 5 in from it in the muted ink.
fn kbd(p: &Pal, cap: &str) -> El {
    row().h(18.0).min_w(20.0).px(5.0).center().radius(4.0).fill(p.text.alpha(0.06)).border(1.0, p.border).child(text(cap.to_owned()).font(KBD).color(p.muted))
}

/// A shortcut's keys, 4 apart.
pub(super) fn kbd_chord<S: AsRef<str>>(p: &Pal, caps: &[S]) -> El {
    row().gap(4.0).center_y().children(caps.iter().map(|c| kbd(p, c.as_ref())))
}

/// What the search keeps: every shortcut, or those whose command or keys the typed words name,
/// with the shortcut the words spell when they name one by its keys ([`typed_chord`]).
#[derive(Clone, Copy, Hash)]
pub(super) enum SearchFilter<'a> {
    None,
    Text(&'a str, Option<Chord>),
}

/// setprefsfix: the shortcut a search spells by its keys' names ("cmd k", "ctrl+shift+t",
/// "⌥⌘F"), modifiers then one key, so typing finds it whichever way the platform writes it. Any
/// other words are only matched as words.
fn typed_chord(query: &str) -> Option<Chord> {
    let spaced: String = query.chars().flat_map(|c| if matches!(c, '⌘' | '⌃' | '⌥' | '⇧' | '+') { vec![' ', c, ' '] } else { vec![c] }).collect();
    let (mut spec, mut key) = (Vec::new(), None);
    for word in spaced.split_whitespace().map(str::to_lowercase) {
        let modifier = match word.as_str() {
            "+" => continue,
            "cmd" | "command" | "mod" | "⌘" => "mod",
            "ctrl" | "control" | "⌃" => "ctrl",
            "alt" | "option" | "opt" | "⌥" => "alt",
            "shift" | "⇧" => "shift",
            "super" | "win" | "meta" => "super",
            _ if key.is_none() => {
                key = Some(word.clone());
                continue;
            }
            _ => return None,
        };
        spec.push(modifier.to_owned());
    }
    if spec.is_empty() {
        return None;
    }
    spec.push(key?);
    spec.join("+").parse().ok()
}

#[derive(Hash)]
enum SectionCapture<'a> {
    None,
    Saved(&'a str),
    Recording(&'a str, &'a [Chord]),
    Conflict(&'a str, &'a [Chord], &'a [ConflictTarget]),
}

enum SectionRows<'a> {
    All(&'a [Entry]),
    Filtered(Vec<&'a Entry>),
}

impl SectionRows<'_> {
    fn iter(&self) -> Box<dyn Iterator<Item = &Entry> + '_> {
        match self {
            Self::All(s) => Box::new(s.iter()),
            Self::Filtered(v) => Box::new(v.iter().copied()),
        }
    }

    fn is_empty(&self) -> bool {
        self.iter().next().is_none()
    }

    fn contains_id(&self, id: &str) -> bool {
        self.iter().any(|e| e.id == id)
    }
}

/// A group: its name 8 above its card, as the page's sections are.
#[inline(never)]
fn section_frame(p: &Pal, title: &str, rows: Vec<El>) -> El {
    let ink = if p.look.is_some() { p.muted } else { p.text };
    let card = with_prefixed_key("settings-shortcuts-", title, |k| crate::list(p, k, rows));
    // Omit an outer `.key(...)`: `rune::memo` keys this section `settings-shortcuts-section-{title}`.
    col().w_full().gap(8.0).child(text(title.to_owned()).role("heading").level(2).font(opencode_ui::kit_look::UI_MEDIUM).color(ink)).child(card)
}

fn build_section_card<H: SettingsHost + 'static>(p: &Pal, title: &str, rows: &SectionRows<'_>, capture: &Capture, revealed_in_section: Option<(&str, bool)>, lead: Option<El>) -> El {
    let row_els = lead.into_iter().chain(rows.iter().map(|e| build_shortcut_row::<H>(p, capture, revealed_in_section, e))).collect();
    section_frame(p, title, row_els)
}

#[inline(never)]
fn filter_section_rows<'a>(slice: &'a [Entry], filter: SearchFilter<'_>) -> SectionRows<'a> {
    match filter {
        SearchFilter::None => SectionRows::All(slice),
        SearchFilter::Text(query, typed) => SectionRows::Filtered(
            slice
                .iter()
                .filter(|e| {
                    opencode_search::model_search::score(query, &[&e.title]).is_some()
                        || e.labels.iter().any(|keys| opencode_search::model_search::score(query, &[keys.as_ref()]).is_some())
                        || typed.is_some_and(|k| e.bindings.sequences().iter().any(|seq| sequence_starts_with(seq.chords(), &[k])))
                })
                .collect(),
        ),
    }
}

#[inline(never)]
fn section_memo_meta<'a>(rows: &SectionRows<'a>, capture: &'a Capture, reveal: Option<(&'a str, bool)>) -> (SectionCapture<'a>, Option<(&'a str, bool)>) {
    let capture_for_section = match capture {
        Capture::Idle => SectionCapture::None,
        Capture::Saved(id) if rows.contains_id(id) => SectionCapture::Saved(id.as_str()),
        Capture::Recording { id, prefix } if rows.contains_id(id) => SectionCapture::Recording(id.as_str(), prefix.as_slice()),
        Capture::Conflict { id, strokes, conflicts, .. } if rows.contains_id(id) => SectionCapture::Conflict(id.as_str(), strokes.as_slice(), conflicts.as_slice()),
        _ => SectionCapture::None,
    };
    let revealed_in_section = reveal.and_then(|(target, lit)| {
        let id = target.strip_prefix("shortcut-")?;
        rows.contains_id(id).then_some((id, lit))
    });
    (capture_for_section, revealed_in_section)
}

/// The search (`.oc-search`), as the rail's: the words an empty field shows are drawn as words of
/// their own under the input, so they are part of what the page reports it draws.
fn search_field<H: SettingsHost + 'static>(p: &Pal, edit: &TextEdit) -> El {
    const KEY: &str = "settings-shortcuts-search";
    let placeholder = t!("settings.shortcuts.search.placeholder");
    let field: fn(&mut pages::State) -> &mut TextEdit = |st| &mut st.shortcuts.filter;
    let clear = (!edit.text.is_empty()).then(|| pages::filter_clear_face(p, true).on_press(move |s: &mut H, tx: &mut Tx| pages::clear_filter_field(s, field, tx)));
    let input = opencode_ui::style::field(edit, pages::BODY)
        .key(format!("{KEY}-input"))
        .single_line()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .color(p.text)
        .caret(p.text, p.selection)
        .selection_style(p.field_selection)
        .label(placeholder.to_owned())
        .on_edit(move |s: &mut H| field(s.settings_pages_mut()))
        .on_input_change(|_: &mut H, tx: &mut Tx| tx.instant())
        .on_input_key(move |s: &mut H, ev, tx| pages::filter_field_escape(s, field, ev, tx))
        .on_focus_change(|s: &mut H, focused, tx| {
            if focused {
                super::cancel_on_input_focus(s, tx);
            }
        });
    let hint = (edit.text.is_empty() && !edit.is_composing())
        .then(|| text(placeholder.to_owned()).key(format!("{KEY}-hint")).font(pages::BODY).color(p.faint).pin(Some(0.0), Some(0.0), Some(0.0), Some(0.0)).truncate().a11y_hidden());
    let words = row().key(format!("{KEY}-words")).grow(1.0).shrink().min_w(0.0).center_y().children(hint).child(input);
    pages::filter_box(p, KEY, edit.focused, words, clear, None)
}

/// The search, then Reset to defaults 8 after it, as an outline button.
fn tools_row<H: SettingsHost + 'static>(p: &Pal, edit: &TextEdit) -> El {
    let reset = pages::platforms::outline_button::<H>(p, "settings-shortcuts-reset".to_owned(), t!("settings.shortcuts.reset.button"), |s: &mut H, tx: &mut Tx| {
        // A forced screen changes nothing.
        if !s.board_sample() {
            reset_button_pressed(s, tx);
        }
    });
    row().key("settings-shortcuts-tools").w_full().gap(8.0).center_y().child(el().grow(1.0).shrink().min_w(0.0).child(search_field::<H>(p, edit))).child(reset.h(32.0))
}

/// The board's sample groups, each with its one command.
fn board_cards(p: &Pal) -> Vec<El> {
    BOARD
        .iter()
        .map(|(group, command, caps)| {
            let (group, command) = (opencode_i18n::I18N.text(*group), opencode_i18n::I18N.text(*command));
            let row = with_prefixed_key("shortcut-board-", group, |k| crate::setting(p, k, command, "", kbd_chord(p, caps)));
            section_frame(p, group, vec![row])
        })
        .collect()
}

#[inline(never)]
fn finish_shortcuts_page(p: &Pal, tools: El, cards: Vec<El>, query: &str) -> El {
    let none = cards.is_empty() && !query.is_empty();
    let body = col().key("settings-shortcuts").w_full().gap(16.0).child(tools).children(cards).children(none.then(|| tab_no_results(p, "settings-shortcuts-empty", query)));
    pages::page(p, "settings-shortcuts-page", header(p, t!("settings.shortcuts.title"), t!("rune.camp.setprefs.keys.description")), body)
}

pub fn view<H: SettingsHost + 'static>(s: &H, p: &Pal) -> El {
    let st = &s.settings_pages().shortcuts;
    let tools = tools_row::<H>(p, &st.filter);
    if s.board_sample() {
        return finish_shortcuts_page(p, tools, board_cards(p), "");
    }
    let query = st.filter.text.trim().to_owned();
    let cached = cached_entries(s);
    let capture = &st.capture;
    let filter = if query.is_empty() { SearchFilter::None } else { SearchFilter::Text(query.as_str(), typed_chord(&query)) };
    let reveal = crate::search::reveal_stamp(s);
    let (pal, font_epoch, compact) = (pages::pal_key(p), rune::text::font_epoch(), crate::compact());
    let leader_state = (s.settings().terminal_leader_key().map(|c| label(&[c])), capture.recording() == Some(LEADER_KEY_ID), crate::search::reveal_of(s, "terminal-leader-key"));
    let mut cards = Vec::with_capacity(Section::ALL.len());
    for section in Section::ALL {
        let idx = section_index(section);
        let (start, end) = cached.sections[idx];
        let rows = filter_section_rows(&cached.entries[start..end], filter);
        let lead = if section == Section::Terminal { leader_row::<H>(s, p, filter) } else { None };
        if rows.is_empty() && lead.is_none() {
            continue;
        }
        let (capture_for_section, revealed_in_section) = section_memo_meta(&rows, capture, reveal);
        let title = section.title();
        let leader = (section == Section::Terminal).then_some(&leader_state);
        let version = (idx as u8, filter, capture_for_section, revealed_in_section, leader, cached.overrides_ver, cached.catalog_digest, pal, font_epoch, compact, cached.locale);
        cards.push(with_prefixed_key("settings-shortcuts-section-", title, |key| rune::memo(key, version, || build_section_card::<H>(p, title, &rows, capture, revealed_in_section, lead))));
    }
    finish_shortcuts_page(p, tools, cards, &query)
}

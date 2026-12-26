//! The words DesktopCommands gives the nine commands it draws. A command the board draws keeps
//! the board's title and line wherever the `/` list shows it, live too, and leads the list; one
//! the app doesn't offer right now isn't listed live. The forced screen lists exactly these nine
//! ([`ids`]), offered or not.

use opencode_i18n::{I18N, Key};

use super::Item;

/// One drawn command: the app command behind it, its title and its line.
struct Words {
    id: &'static str,
    title: Key,
    line: Key,
}

/// In the board's order.
const BOARD: [Words; 9] = [
    Words { id: "session.new", title: opencode_i18n::key!("command.session.new"), line: opencode_i18n::key!("rune.camp.lists.new.line") },
    Words { id: "session.undo", title: opencode_i18n::key!("command.session.undo"), line: opencode_i18n::key!("command.session.undo.description") },
    Words { id: "session.redo", title: opencode_i18n::key!("command.session.redo"), line: opencode_i18n::key!("command.session.redo.description") },
    Words { id: "session.compact", title: opencode_i18n::key!("command.session.compact"), line: opencode_i18n::key!("rune.camp.lists.compact.line") },
    Words { id: "session.fork", title: opencode_i18n::key!("command.session.fork"), line: opencode_i18n::key!("rune.camp.lists.fork.line") },
    Words { id: "session.export", title: opencode_i18n::key!("command.session.export"), line: opencode_i18n::key!("rune.camp.lists.export.line") },
    Words { id: "session.cd", title: opencode_i18n::key!("rune.camp.lists.cd.title"), line: opencode_i18n::key!("rune.camp.lists.cd.line") },
    Words { id: "file.open", title: opencode_i18n::key!("command.file.open"), line: opencode_i18n::key!("rune.camp.lists.open.line") },
    Words { id: "model", title: opencode_i18n::key!("command.model.choose"), line: opencode_i18n::key!("rune.camp.lists.model.line") },
];

/// Gives an app command the board draws the board's title and line, each where the current
/// language has it: a language that has yet to translate one keeps the command's own words.
pub(super) fn apply(item: &mut Item) {
    let Some(words) = BOARD.iter().find(|w| item.builtin == Some(w.id)) else { return };
    if let Some(title) = translated(words.title) {
        title.clone_into(&mut item.title);
    }
    if let Some(line) = translated(words.line) {
        line.clone_into(&mut item.description);
    }
}

/// Whether the board draws this row: those lead the list.
pub(super) fn drawn(item: &Item) -> bool {
    BOARD.iter().any(|w| item.builtin == Some(w.id))
}

/// The drawn commands' ids, in the board's order.
pub(super) fn ids() -> impl Iterator<Item = &'static str> {
    BOARD.iter().map(|w| w.id)
}

/// `key`'s text in the current language, unless the language is another than English and only
/// falls back to the English words.
fn translated(key: Key) -> Option<&'static str> {
    let text = I18N.text(key);
    let english = I18N.find_locale("en").map(|en| I18N.text_in(en, key));
    (english != Some(text) || opencode_i18n::locale().id() == "en").then_some(text)
}

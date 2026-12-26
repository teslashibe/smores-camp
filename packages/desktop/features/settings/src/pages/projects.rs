//! Settings › Folders as the board draws it (`DesktopSettingsProjects`): every folder the server
//! knows, in its own order (the sidebar's), one card of rows, each with the folder's initial on
//! its tile, its name over its path from the home folder (`~/…`), and Edit, which opens the
//! folder's own pages. A search comes in once there are more than seven.

use std::borrow::Cow;
use std::collections::HashSet;

use opencode_i18n::t;
use opencode_kit::model::Project;
use opencode_kit::path;
use opencode_search::case_fold::{contains_fold, lower_query};
use opencode_ui::kit_look::{UI, UI_MEDIUM};
use opencode_ui::palette::Pal;
use opencode_ui::popup::PopupHost;
use opencode_ui::virtual_key::with_prefixed_key;
use rune::{Color, El, TextEdit, TextStyle, Tx, col, el, row, text};

use super::{filter_field, header_with, page, tab_no_results};
use crate::host::SettingsHost;

/// `.oc-tile.l`'s initial: 12 on 16 at 600.
const TILE: TextStyle = TextStyle::new(12.0, 600.0).lh(16.0);
/// `--avatar-fill` and `--avatar-text`, the camp's pine and paper, as the sidebar's folder tiles
/// have them in every theme.
const PINE: u32 = 0x2c_3c31;
const PAPER: u32 = 0xf5_f4ee;

#[derive(Default)]
pub struct State {
    pub filter: TextEdit,
}

fn folder_name_str(dir: &str) -> &str {
    let base = path::basename(dir);
    if base.is_empty() { dir } else { base }
}

/// The final path segment of `dir`, or `dir` itself when empty.
pub fn folder_name(dir: &str) -> String {
    folder_name_str(dir).to_owned()
}

/// Borrowed counterpart to [`name`]: the project's name, else its folder's (`displayName`).
fn name_str(p: &Project) -> &str {
    if p.name.is_empty() { folder_name_str(&p.directory) } else { &p.name }
}

/// What a project goes by: its name, else its folder's (`displayName`).
pub fn name(p: &Project) -> String {
    name_str(p).to_owned()
}

/// `.oc-tile.l`: a 28 pt tile with 6 pt corners in pine, `name`'s initial on it in paper.
pub fn letter_tile(name: &str) -> El {
    let letter: String = name.trim().chars().next().map(|c| c.to_uppercase().collect()).unwrap_or_default();
    el().key("tile").size(28.0, 28.0).radius(6.0).fill(Color::srgb(PINE)).center().a11y_hidden().child(text(letter).font(TILE).color(Color::srgb(PAPER)))
}

// setextfix: the rows of Folders and Extensions break a long word anywhere and draw a folder left
// to right, so a long name or path stays inside its row in every language.
/// `.oc-row` with a tile, laid out as [`crate::rows::tiled`] lays it out: the tile, 12, the name
/// (a badge 8 after it) over the line, then what trails the row 12 apart.
pub fn tiled_row(key: &str, tile: El, name: El, badge: Option<El>, line: Option<El>, trailing: Vec<El>) -> El {
    let title = row().min_w(0.0).gap(8.0).center_y().child(name).children(badge);
    let copy = col().grow(1.0).shrink().min_w(0.0).child(title).children(line);
    let lead = row().grow(1.0).shrink().min_w(0.0).gap(12.0).center_y().child(tile).child(copy);
    let end = row().key("control").gap(12.0).center_y().justify_end().children(trailing);
    if crate::rows_wrap() {
        return with_prefixed_key("setting-", key, |k| col().key(k)).w_full().gap(8.0).py(12.0).child(lead.w_full()).child(end.w_full());
    }
    with_prefixed_key("setting-", key, |k| row().key(k)).w_full().min_h(56.0).gap(12.0).py(12.0).center_y().child(lead).child(end)
}

/// A row's name in the row title's face, broken inside a word only when the word alone is too
/// long, so it never runs under what trails the row.
pub fn row_name(p: &Pal, name: &str) -> El {
    text(name.to_owned()).key("title").font(UI_MEDIUM).color(p.text).wrap_anywhere().shrink().min_w(0.0)
}

/// A row's line in the muted face, broken as [`row_name`] is.
pub fn row_line(p: &Pal, words: &str) -> El {
    text(words.to_owned()).key("about").font(UI).color(p.muted).wrap_anywhere()
}

/// A folder as a row's line: drawn left to right in every language, at the line's start.
pub fn path_line(p: &Pal, folder: &str) -> El {
    row().w_full().min_w(0.0).child(row_line(p, folder).dir(rune::Direction::Ltr).shrink().min_w(0.0))
}

fn open_project_general(s: &mut dyn SettingsHost, dir: &str, tx: &mut Tx) {
    super::open_page(s, super::Page::Project(dir.to_owned(), super::project::Tab::General), tx);
}

/// Every folder the server knows, in its own order, one per directory.
fn folders(s: &dyn SettingsHost) -> Vec<&Project> {
    let mut seen = HashSet::new();
    s.projects().iter().filter(|x| seen.insert(path::same_directory_key(&x.directory))).collect()
}

/// Whether the page has its search: more than seven folders.
pub(crate) fn searchable(s: &dyn SettingsHost) -> bool {
    folders(s).len() > 7
}

pub fn view<H: SettingsHost + PopupHost + 'static>(s: &H, p: &Pal) -> El {
    let all = folders(s);
    let searchable = all.len() > 7;
    let query = if searchable { lower_query(s.settings_pages().projects.filter.text.trim()) } else { Cow::Borrowed("") };
    let shown: Vec<&Project> = all.iter().copied().filter(|x| query.is_empty() || contains_fold(name_str(x), &query) || contains_fold(&x.directory, &query)).collect();
    let mut head = col().w_full().gap(24.0).child(header_with(p, t!("settings.projects.title"), t!("settings.projects.description"), super::servers::switcher(s, p)));
    if searchable {
        head = head.child(filter_field::<H>(p, "settings-projects-search", t!("settings.projects.search.placeholder"), &s.settings_pages().projects.filter, |st| &mut st.projects.filter));
    }
    let body = if all.is_empty() {
        text(t!("settings.projects.empty.title")).key("settings-projects-empty").font(UI).color(p.muted).wrap()
    } else if shown.is_empty() {
        tab_no_results(p, "settings-projects-empty", &query)
    } else {
        crate::rows::list(p, "settings-project-list", shown.iter().map(|x| folder_row(s, p, x)).collect())
    };
    page(p, "settings-projects-page", head, body)
}

/// `.oc-row`: the folder's tile, its name over its path, and Edit, which reads aloud with the
/// folder's name.
fn folder_row<H: SettingsHost + 'static>(s: &H, p: &Pal, x: &Project) -> El {
    let label = name(x);
    let dir = x.directory.clone();
    let edit = super::platforms::outline_button::<H>(p, format!("settings-project-edit-{}", x.directory), t!("common.edit"), move |s: &mut H, tx: &mut Tx| open_project_general(s, &dir, tx))
        .label(t!("rune.camp.setext.folders.edit", name = label.as_str()));
    let target = format!("project-{}", x.directory);
    let shown = s.home_short(&s.active_server_key(), &x.directory);
    let row = tiled_row(&target, letter_tile(&label), row_name(p, &label), None, Some(path_line(p, &shown)), vec![edit]);
    super::revealable(s, p, &target, 16.0, row)
}

/// A row's field lost focus: the rename is dropped, as a click away drops Desktop's.
pub fn poll(s: &mut dyn SettingsHost) -> bool {
    let st = &s.settings_pages().project;
    if st.renaming.is_none() || st.rename.focused {
        return false;
    }
    s.settings_pages_mut().project.renaming = None;
    true
}

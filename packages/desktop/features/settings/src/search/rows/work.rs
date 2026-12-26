//! The settings search's own rows on Extensions, Folders and Worktrees. Extensions' tabs and the
//! server's folders are in the index already (`search::build_index`), the folders by their names.

use opencode_i18n::key;

use crate::pages::Page;

pub(in crate::search) const ROWS: &[crate::search::Row] = &[(
    Page::Worktrees,
    "worktrees-start",
    key!("settings.workspaces.default.title"),
    None,
    Some(key!("settings.workspaces.default.description")),
    "worktree new session start local folder copy last used default environment",
)];

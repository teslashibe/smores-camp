//! How a session row nests under its parent: the indent step and where a row's content starts.
//! The design joins a parent to its helpers with no guide lines.

use super::design::Design;

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Nesting {
    Compact,
    Iconless,
    Named,
}

/// Rows that lead with the project's tile nest under it; the project's tile below the title
/// (`Design::Project`) starts its own rail, and rows without a tile nest by a shorter step.
pub(super) fn nesting_of(design: Design, under_project: bool) -> Nesting {
    match design {
        _ if under_project => Nesting::Iconless,
        d if d.tile() => Nesting::Compact,
        Design::Project => Nesting::Named,
        _ => Nesting::Iconless,
    }
}

fn indent_step(nesting: Nesting) -> f32 {
    match nesting {
        Nesting::Compact | Nesting::Named => 22.0,
        Nesting::Iconless => 16.0,
    }
}

fn indent_at(nesting: Nesting, depth: usize) -> f32 {
    if depth == 0 {
        return 0.0;
    }
    let step = indent_step(nesting);
    match nesting {
        Nesting::Iconless | Nesting::Named => depth as f32 * step,
        Nesting::Compact => (depth - 1) as f32 * step,
    }
}

/// Logical-start padding for a row at `depth`: keeps subagent content clear of its parent's
/// guide line (including Compact subagents, which omit the root's 16 pt avatar + 8 pt gap).
pub(super) fn row_start(nesting: Nesting, depth: usize) -> f32 {
    if depth == 0 {
        return 8.0;
    }
    // `.oc-srow.child`: a helper starts 22 in, under its parent's tile.
    indent_at(nesting, depth) + if nesting == Nesting::Compact { crate::view::sidebar::camp::CHILD_PAD } else { 8.0 }
}

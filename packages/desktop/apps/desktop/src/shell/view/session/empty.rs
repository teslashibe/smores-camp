//! What a session with no messages shows above its composer.
//!
//! A plugin that fills slot `session.empty` draws the whole body: its node sits centred, 24 under
//! the pane's top, and the session header is not drawn. When no plugin returns a node, the camp
//! leader's and a team member's page show their own empty state under the header; a plain
//! session stays blank. A narrow window hides the header and draws the same body from the top.

use opencode_i18n::t;

use super::super::header::owner;
use super::super::*;
use crate::plugin_host::services::session::owners::{self, OwnerKind};

/// `.oc-new b`: 13/500.
const TITLE: TextStyle = TextStyle::new(13.0, 500.0).lh(20.0);
/// `.oc-new span`: 13/400.
const LINE: TextStyle = TextStyle::new(13.0, 400.0).lh(20.0);
/// The plugin's node starts this far under the pane's inner top (25 under its border).
const SLOT_TOP: f32 = 24.0;
/// `.oc-thread` padding 8 and `.oc-new` margin 120 under the header.
const NATIVE_TOP: f32 = 128.0;

pub(super) struct Empty {
    pub(super) el: El,
    /// A plugin drew the body, so the session header stays away.
    pub(super) fills: bool,
}

/// The body of session `shown` while it has no message and nothing waits to be sent, or `None`.
/// `under_header` is false in a narrow window, whose session header is hidden: the body then
/// starts at the pane's top.
pub(super) fn overlay(s: &App, p: &Pal, shown: Option<&str>, under_header: bool) -> Option<Empty> {
    let shown = shown?;
    if !rune::Tracked::untracked(&s.transcripts).get(shown).is_some_and(|t| t.messages.is_empty()) {
        return None;
    }
    if rune::Tracked::untracked(&s.inboxes).get(shown).is_some_and(|inbox| !inbox.items.is_empty()) {
        return None;
    }
    let info = s.session_untracked(shown)?;
    let page = owner::page(s, info);
    // The pane's inner area above the composer, as it was last laid out.
    let size = rune::memo::layout_with("timeline-stack", |r| [r[2], r[3]]).unwrap_or([0.0, 0.0]);
    let kind = owners::kind_of(s, shown).map(|(kind, _)| kind.name());
    let nodes = crate::plugin_host::ui::slots::session_empty::nodes(s, p, shown, kind, size);
    if !nodes.is_empty() {
        let el = col().key("session-empty-slot").pin(Some(0.0), Some(0.0), Some(0.0), Some(0.0)).paint_order(1).pt(SLOT_TOP).items_center().children(nodes);
        return Some(Empty { el, fills: true });
    }
    let page = page?;
    let leader = page.kind == OwnerKind::Leader;
    let title = page.owner.empty_title.clone().unwrap_or_else(|| t!("rune.camp.pagekind.emptyTitle").to_owned());
    let line = match (leader, page.owner.empty_title.is_some()) {
        (true, _) => Some(t!("rune.camp.pagekind.leaderEmptyLine")),
        (false, true) => Some(t!("rune.camp.pagekind.memberEmptyLine")),
        (false, false) => None,
    };
    let inputs = (
        (p.theme, p.generation, p.dark),
        opencode_i18n::locale().id(),
        rune::text::font_epoch(),
        owners::version(s),
        (title.clone(), page.name.clone()),
        (leader, under_header),
    );
    let el = opencode_ui::virtual_key::with_prefixed_key("session-empty-", shown, |key| {
        rune::region_with(key, inputs, || {
            col()
                .key("session-empty")
                .pin(Some(0.0), Some(if under_header { session_view::style::HEADER_H } else { 0.0 }), Some(0.0), None)
                .paint_order(1)
                .pt(NATIVE_TOP)
                .px(24.0)
                .items_center()
                .child(owner::face(p, &page, 56.0).mb(14.0))
                .child(text(title.clone()).key("empty-title").font(TITLE).color(p.muted).max_w(448.0).wrap().align(rune::Align::Center).dir(rune::Direction::Auto))
                .children(line.map(|line| text(line).key("empty-line").font(LINE).color(p.muted).mt(6.0).max_w(448.0).wrap().align(rune::Align::Center).dir(rune::Direction::Auto)))
        })
    });
    Some(Empty { el, fills: false })
}

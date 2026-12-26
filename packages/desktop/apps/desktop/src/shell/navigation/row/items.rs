//! What a session row draws from its session: what it says at its end and the server's name.

use std::borrow::Cow;

use opencode_i18n::{plural, t};
use rune::TextStyle;

use super::super::view_model::{NavServer, SessionRow, Status};
use crate::App;

pub(super) const SUB_META: TextStyle = TextStyle::new(11.0, 400.0).lh(16.0);

/// What a single-line row says before its mark: a helper's state, how many of a session's
/// helpers run, or otherwise its age, which a working session leaves to its ring.
pub(super) fn end_label(sr: &SessionRow, age: Option<super::AgeBucket>) -> Option<String> {
    if sr.depth > 0 {
        return match sr.status {
            Status::Working => None,
            Status::Question => Some(t!("sidebar.inbox.status.input").to_owned()),
            Status::Approval => Some(t!("sidebar.inbox.status.approval").to_owned()),
            Status::Failed => Some(t!("sidebar.inbox.status.failed").to_owned()),
            Status::Unread | Status::Idle => Some(t!("sidebar.inbox.status.done").to_owned()),
        };
    }
    if sr.session.running_children > 0 {
        return Some(plural!("navigation.running", sr.session.running_children));
    }
    age.filter(|_| sr.status != Status::Working).map(super::AgeBucket::format)
}

/// Resolves a session's server display label from the collected `NavServer` list, falling back to
/// `servers::registry::label_of` (which yields display name or stripped address;
/// `packages/app/src/shell/navigation/row.tsx:463`).
pub(super) fn server_name<'a>(s: &App, servers: &'a [NavServer], key: &opencode_kit::servers::ServerKey) -> Cow<'a, str> {
    servers
        .iter()
        .find(|srv| srv.key == *key && !srv.name.is_empty())
        .map_or_else(
            || Cow::Owned(crate::servers::registry::label_of(s, key)),
            |srv| Cow::Borrowed(srv.name.as_str()),
        )
}

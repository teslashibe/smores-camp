//! `session.empty`: the body of a session with no messages, in place of the app's own empty state.
//! While a render returns a node the session view draws it above the composer and draws no
//! session header (`shell/view/session/empty.rs`); when none does, the header and the app's
//! empty state show.

use opencode_plugin_spec::SlotName;
use rune::El;
use rune_psychoscript::Data;

use super::{hash_f64_bits, hash_of, opt_str, render_ordered, some_slots};
use crate::App;
use crate::palette::Pal;
use crate::plugin_host::services::map;

/// What plugins draw for `session` while it has no messages, in slot order; empty when no plugin
/// fills the slot or every render returned `null`. `kind` is `"leader"`, `"member"` or `None` for
/// a plain session; `size` is the pane's inner area above the composer, in points.
pub(crate) fn nodes(app: &App, p: &Pal, session: &str, kind: Option<&str>, size: [f32; 2]) -> Vec<El> {
    let Some(found) = some_slots(app, SlotName::SessionEmpty.as_str()) else { return Vec::new() };
    let (w, h) = (f64::from(size[0].max(0.0)), f64::from(size[1].max(0.0)));
    let ph = hash_of(&(session, kind, hash_f64_bits(w), hash_f64_bits(h)));
    render_ordered(app, p, found, |id| format!("slot:session.empty:{id}:{session}"), ph, || {
        map([
            ("sessionId", Data::String(session.to_owned())),
            ("kind", opt_str(kind)),
            ("width", Data::Number(w)),
            ("height", Data::Number(h)),
        ])
    })
}

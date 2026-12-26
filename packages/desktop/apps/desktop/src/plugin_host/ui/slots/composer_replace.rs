//! The shell slot `composer.replace`: a plugin's node drawn in the composer's place on a session
//! or New session page. While a render returns a node the host draws it there and draws no
//! composer; when every render returns nothing the composer is back.

use opencode_plugin_spec::SlotName;
use rune::El;
use rune_psychoscript::Data;

use super::{hash_of, norm_opt_str, opt_str, render_ordered, slot_surfaces_version, some_slots};
use crate::App;
use crate::palette::Pal;
use crate::plugin_host::services::map;

const SURFACE: &str = "slot:composer.replace:";

fn surface(id: &str) -> String {
    format!("{SURFACE}{id}")
}

/// A slot's surface key for the tick's lookups, written on the stack: [`shown`] runs every tick
/// once a plugin has the slot, and builds no string there.
fn with_surface<R>(id: &str, f: impl FnOnce(&str) -> R) -> R {
    let mut buf = [0u8; 96];
    let len = SURFACE.len() + id.len();
    if len <= buf.len() {
        buf[..SURFACE.len()].copy_from_slice(SURFACE.as_bytes());
        buf[SURFACE.len()..len].copy_from_slice(id.as_bytes());
        if let Ok(key) = std::str::from_utf8(&buf[..len]) {
            return f(key);
        }
    }
    f(&surface(id))
}

/// The node that takes the composer's place for the open session or draft: the first one a
/// plugin's `composer.replace` render returns, by slot order. `None` with no such slot, and
/// while every render returns nothing.
pub(crate) fn node(app: &App, p: &Pal, draft: bool) -> Option<El> {
    let found = some_slots(app, SlotName::ComposerReplace.as_str())?;
    let (server, dir) = super::active_context(app);
    let (srv, dir_ref, sid) = (norm_opt_str(Some(server)), norm_opt_str(dir.as_deref()), norm_opt_str(app.active_session_id()));
    let ph = hash_of(&(srv, dir_ref, sid, draft));
    render_ordered(app, p, found, surface, ph, || {
        map([("server", opt_str(srv)), ("directory", opt_str(dir_ref)), ("sessionId", opt_str(sid)), ("draft", Data::Bool(draft))])
    })
    .into_iter()
    .next()
}

/// The slot's memo version for the regions that draw the composer: `0` with no such slot.
pub(crate) fn version(app: &App) -> u64 {
    slot_surfaces_version(app, SlotName::ComposerReplace)
}

/// Whether the last build drew a plugin's node in the composer's place, read from what each
/// render last answered without running one. `false` before the first build.
pub(crate) fn shown(app: &App) -> bool {
    let plugins = rune::Tracked::untracked(&app.plugins);
    plugins.running().any(|(_, p)| {
        let contribs = p.half.contribs.borrow();
        contribs.slots.iter().filter(|s| s.spec.at == SlotName::ComposerReplace).any(|s| {
            with_surface(&super::slot_id(&p.half.id, s.key, &s.spec.id), |key| {
                p.half.reads.borrow().contains_key(key) && !p.half.empty.borrow().contains(key) && !p.half.failed.borrow().contains(key)
            })
        })
    })
}

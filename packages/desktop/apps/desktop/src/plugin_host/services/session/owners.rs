//! Per-window session ownership annotations (`Sessions.SetOwner`), stored in
//! `opencode_kernel::StateSlots` (zero `struct App` fields), indexed by `session_id` for O(1)
//! lookups and deterministic `plugin_id`-ordered badge selection.

use std::collections::BTreeMap;

use opencode_kernel::Slot;
use opencode_plugin_spec::SessionOwnerSpec;
use rustc_hash::FxHashMap;

use crate::App;

/// Whose page a session is (`SessionOwnerSpec.kind`). A session with no kind is a plain session.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum OwnerKind {
    /// The camp leader's page.
    Leader,
    /// A team member's page.
    Member,
}

impl OwnerKind {
    /// `"leader"` or `"member"`, as `SessionOwnerSpec.kind` and the `session.empty` slot spell it.
    pub fn parse(name: &str) -> Option<Self> {
        match name {
            "leader" => Some(Self::Leader),
            "member" => Some(Self::Member),
            _ => None,
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Self::Leader => "leader",
            Self::Member => "member",
        }
    }
}

/// The owner id the app itself marks sessions with (a forced screen's stage): no plugin has it,
/// so no plugin's reload or unload reaps what the app set.
pub const HOST: &str = "app";

#[derive(Clone, Debug, Default, PartialEq, Eq, Hash)]
pub struct SessionOwner {
    pub vm: Option<u64>,
    pub hide_from_list: bool,
    pub icon: Option<String>,
    pub badge: Option<String>,
    /// Whose page the session is. The fields after it are read only when it is set.
    pub kind: Option<OwnerKind>,
    /// The name in the page's header.
    pub name: Option<String>,
    /// The line at the end of the page's header.
    pub note: Option<String>,
    /// The first line of the page's empty state.
    pub empty_title: Option<String>,
    /// The folder a new session started from this page opens in.
    pub folder: Option<String>,
    /// Kept from the VM a reload replaced, until the new VM marks the session again
    /// ([`reap_plugin`]). A mark still carried once the new VM has started is dropped.
    pub carried: bool,
}

#[derive(Default)]
pub struct SessionOwners {
    /// Monotonic revision bumped on every effective ownership change (tracked by nav cache stamps).
    pub version: u64,
    /// `session_id -> (plugin_id -> SessionOwner)` so lookups are O(1) and badge order is deterministic.
    pub by_session: FxHashMap<String, BTreeMap<String, SessionOwner>>,
}

impl SessionOwners {
    fn bump(&mut self) {
        self.version = self.version.wrapping_add(1).max(1);
    }

    /// Approximate CPU-heap bytes retained by `by_session`.
    pub fn estimated_bytes(&self) -> usize {
        let mut total = self.by_session.capacity().saturating_mul(
            std::mem::size_of::<String>() + std::mem::size_of::<BTreeMap<String, SessionOwner>>() + 1,
        );
        for (sid, owners) in &self.by_session {
            total = total.saturating_add(sid.capacity());
            for (pid, o) in owners {
                total = total
                    .saturating_add(pid.capacity())
                    .saturating_add(std::mem::size_of::<(String, SessionOwner)>())
                    .saturating_add(o.icon.as_ref().map_or(0, String::capacity))
                    .saturating_add(o.badge.as_ref().map_or(0, String::capacity))
                    .saturating_add(o.name.as_ref().map_or(0, String::capacity))
                    .saturating_add(o.note.as_ref().map_or(0, String::capacity))
                    .saturating_add(o.empty_title.as_ref().map_or(0, String::capacity))
                    .saturating_add(o.folder.as_ref().map_or(0, String::capacity));
            }
        }
        total
    }
}

/// Kernel slot storing plugin session ownership metadata (`Sessions.SetOwner`).
pub static SESSION_OWNERS: Slot<SessionOwners> = Slot::new();

/// Current monotonic revision of `SESSION_OWNERS` (0 when never written).
#[inline]
pub fn version(app: &App) -> u64 {
    app.kernel.slots.try_untracked(&SESSION_OWNERS).map_or(0, |s| s.version)
}

/// [`version`] as a tracked read, for a view that redraws when a session's owner changes.
#[inline]
pub fn watch(app: &App) -> u64 {
    app.kernel.slots.try_get(&SESSION_OWNERS).map_or(0, |s| s.version)
}

pub fn set_owner(app: &mut App, plugin: &str, vm: Option<u64>, session_id: String, spec: Option<SessionOwnerSpec>) {
    // Reject queued updates emitted by a replaced or un-adopted VM generation.
    if let Some(expected_vm) = vm {
        let current = rune::Tracked::untracked(&app.plugins)
            .list
            .iter()
            .any(|p| p.manifest.id == plugin && p.half.adopted_vm.get() == Some(expected_vm));
        if !current {
            return;
        }
    }
    if spec.is_none()
        && app.kernel.slots.try_untracked(&SESSION_OWNERS).is_none_or(|slot| {
            slot.by_session.get(&session_id).is_none_or(|owners| !owners.contains_key(plugin))
        })
    {
        return;
    }
    let slot = app.kernel.slots.get_mut(&SESSION_OWNERS);
    let changed = match spec {
        None => {
            if let Some(owners) = slot.by_session.get_mut(&session_id) {
                let removed = owners.remove(plugin).is_some();
                if owners.is_empty() {
                    slot.by_session.remove(&session_id);
                }
                removed
            } else {
                false
            }
        }
        Some(s) => {
            let next = SessionOwner {
                vm,
                hide_from_list: s.hide_from_list == Some(true),
                icon: s.icon.filter(|v| !v.is_empty()),
                badge: s.badge.filter(|v| !v.is_empty()),
                kind: s.kind.as_deref().and_then(OwnerKind::parse),
                // A name of spaces is no name: the header and the composer then use the defaults.
                name: s.name.map(|v| v.trim().to_owned()).filter(|v| !v.is_empty()),
                note: s.note.filter(|v| !v.is_empty()),
                empty_title: s.empty_title.filter(|v| !v.is_empty()),
                folder: s.folder.filter(|v| !v.is_empty()),
                carried: false,
            };
            let owners = slot.by_session.entry(session_id).or_default();
            if owners.get(plugin) == Some(&next) {
                false
            } else {
                owners.insert(plugin.to_owned(), next);
                true
            }
        }
    };
    if changed {
        slot.bump();
        crate::plugin_host::bump();
    }
}

pub fn reap_plugin(app: &mut App, plugin: &str, keep_vm: Option<u64>) {
    let Some(slot) = app.kernel.slots.try_get_mut(&SESSION_OWNERS) else { return };
    let (mut changed, mut carried) = (false, false);
    slot.by_session.retain(|_, owners| {
        if let Some(cur) = owners.get_mut(plugin)
            && !(keep_vm.is_some() && cur.vm == keep_vm)
        {
            if keep_vm.is_some() && cur.kind.is_some() {
                // A reload: the page stays the leader's or the member's while the new VM starts,
                // which marks it again or clears it. Only an unload (`keep_vm` is `None`) drops it.
                cur.vm = keep_vm;
                cur.carried = true;
                carried = true;
            } else {
                owners.remove(plugin);
                changed = true;
            }
        }
        !owners.is_empty()
    });
    if changed {
        slot.bump();
        crate::plugin_host::bump();
    }
    if carried {
        // The new VM's start has queued its marks already (`set_owner` goes through `later`), so
        // this runs after them: what it did not mark again is no longer its page.
        let plugin = plugin.to_owned();
        app.later(Box::new(move |s: &mut App, tx: &mut rune::Tx| drop_carried(s, &plugin, keep_vm, tx)));
    }
}

/// Drops `plugin`'s marks that a reload to `vm` carried over and the new VM did not set again.
fn drop_carried(app: &mut App, plugin: &str, vm: Option<u64>, tx: &mut rune::Tx) {
    let Some(slot) = app.kernel.slots.try_get_mut(&SESSION_OWNERS) else { return };
    let mut changed = false;
    slot.by_session.retain(|_, owners| {
        if owners.get(plugin).is_some_and(|cur| cur.carried && cur.vm == vm) {
            owners.remove(plugin);
            changed = true;
        }
        !owners.is_empty()
    });
    if changed {
        slot.bump();
        crate::plugin_host::bump();
        tx.instant();
    }
}

/// Returns true when any plugin owner marked `session_id` with `hideFromList: true`.
#[inline]
pub fn is_hidden(app: &App, session_id: &str) -> bool {
    let Some(slot) = app.kernel.slots.try_untracked(&SESSION_OWNERS) else { return false };
    slot.by_session
        .get(session_id)
        .is_some_and(|owners| owners.values().any(|o| o.hide_from_list))
}

/// Returns the deterministic badge label (lowest lexicographic `plugin_id`) for `session_id`.
#[inline]
pub fn badge_of<'a>(app: &'a App, session_id: &str) -> Option<&'a str> {
    let slot = app.kernel.slots.try_untracked(&SESSION_OWNERS)?;
    slot.by_session
        .get(session_id)?
        .values()
        .find_map(|o| o.badge.as_deref())
}

/// Whose page `session_id` is, with the name its owner gave it (`SessionOwnerSpec.name`, such as
/// a team member's): `None` is a plain session. With several owners the lowest `plugin_id` that
/// names a kind wins, as for the badge. This is the one way to know it.
#[inline]
pub fn kind_of<'a>(app: &'a App, session_id: &str) -> Option<(OwnerKind, Option<&'a str>)> {
    page_of(app, session_id).and_then(|(_, owner)| Some((owner.kind?, owner.name.as_deref())))
}

/// The owner that says whose page `session_id` is, with its plugin id (which names its icons):
/// the face, the name, the role badge, the header's note and the empty state's first line.
pub fn page_of<'a>(app: &'a App, session_id: &str) -> Option<(&'a str, &'a SessionOwner)> {
    let slot = app.kernel.slots.try_untracked(&SESSION_OWNERS)?;
    slot.by_session
        .get(session_id)?
        .iter()
        .find(|(_, o)| o.kind.is_some())
        .map(|(plugin, o)| (plugin.as_str(), o))
}

/// Where New session starts from the page of `session_id`: `None` on a plain session, which
/// starts beside itself. On the camp leader's or a team member's page it is the folder its owner
/// named (the person's work folder), else the first other folder the app knows: Home's, the last
/// used, then the listed ones. So a new session never lands in a team member's own folder while
/// the person has another.
pub fn new_session_folder(app: &App, session_id: &str) -> Option<String> {
    let (_, owner) = page_of(app, session_id)?;
    if owner.folder.is_some() {
        return owner.folder.clone();
    }
    let own = app.session(session_id).map(|s| s.directory.to_string());
    let known = [app.home_selected(), app.last_used_project()].into_iter().flatten().chain(app.projects.iter());
    known.map(|project| project.directory.as_str()).find(|dir| Some(*dir) != own.as_deref()).map(str::to_owned)
}

/// Approximate retained bytes for memory breakdown.
pub fn estimated_bytes(app: &App) -> usize {
    app.kernel
        .slots
        .try_untracked(&SESSION_OWNERS)
        .map_or(0, SessionOwners::estimated_bytes)
}
#![forbid(unsafe_code)]

use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use opencode_plugin_runtime::capabilities::{self, CapabilitySet};
use opencode_plugin_runtime::sources::{Found, Origin, Tier};
use opencode_plugin_spec::BookGrantAction::{Connect, Pause, Purge, Resume, Retry, Revoke, Status};
use opencode_plugin_spec::{
    BookAttestation, BookCreate, BookGrant, BookOpen, BookPreview, BookReceipts, BookRecover,
    BookRecovery, BookReply, BookRequest, BookResolution, BookReview, BookScope, BookSelection,
    BookSource, BookStatus, BookWork, Half, Manifest, Platform, Record, ServiceName,
};
use serde::de::DeserializeOwned;
use serde_json::Value;

pub const PLUGIN: &str = "smore-openwork";
pub type Checked<T> = Result<T, BookStatus>;

pub fn failure(status: BookStatus) -> BookReply {
    BookReply {
        status,
        ..BookReply::default()
    }
}

#[derive(Clone, PartialEq, Eq, Hash)]
pub struct Profile {
    pub channel: String,
    pub root: PathBuf,
    pub legacy: PathBuf,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub struct Owner {
    pub instance: u64,
    pub vm: u64,
}

pub struct Caller<'a> {
    pub owner: Owner,
    pub platform: Platform,
    pub half: Half,
    pub tier: Tier,
    pub manifest: &'a Manifest,
    pub origin: &'a Origin,
    pub server: Option<&'a str>,
    pub adopted: Option<u64>,
    pub trusted: bool,
    pub tool: bool,
}

#[derive(Clone, PartialEq, Eq)]
pub struct Principal {
    owner: Owner,
    profile: Profile,
}

impl Caller<'_> {
    pub fn authorize(self, builtin: &Found, profile: Profile) -> Checked<Principal> {
        let service = ServiceName::LocalBooks;
        let cap = service.required_capability().ok_or(BookStatus::Denied)?;
        let declared = CapabilitySet::declared(self.manifest);
        let immutable = matches!(
            (self.origin, &builtin.origin),
            (
                Origin::Embedded { files, psbc, .. },
                Origin::Embedded { files: trusted_files, psbc: trusted_code, .. }
            ) if !psbc.is_empty() && !files.is_empty() && std::ptr::eq(*files, *trusted_files)
                && std::ptr::eq(*psbc, *trusted_code)
        );
        if !matches!(self.platform, Platform::Macos | Platform::Windows)
            || service.check_half(self.half).is_err()
            || !service.requires_builtin_tier()
            || !capabilities::is_privileged_tier(self.tier)
            || !declared.contains(cap)
            || self.tier != Tier::Bundled
            || builtin.tier != Tier::Bundled
            || builtin.error.is_some()
            || builtin.server.is_some()
            || self.manifest != &builtin.manifest
            || self.server.is_some()
            || self.manifest.id != PLUGIN
            || self.manifest.entry != "init.js"
            || !immutable
            || !self.trusted
            || self.tool
            || self.owner.instance == 0
            || self.owner.vm == 0
            || self.adopted != Some(self.owner.vm)
            || !profile.root.is_absolute()
            || !profile.legacy.is_absolute()
            || profile.channel.is_empty()
        {
            return Err(BookStatus::Denied);
        }
        Ok(Principal {
            owner: self.owner,
            profile,
        })
    }
}

pub fn opaque(value: &str) -> bool {
    value.len() == 32
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

pub fn selector() -> Checked<String> {
    let mut bytes = [0; 16];
    getrandom::fill(&mut bytes).map_err(|_| BookStatus::Unavailable)?;
    Ok(format!("{:032x}", u128::from_be_bytes(bytes)))
}

fn version(n: i64) -> bool {
    (1..=9_007_199_254_740_991).contains(&n)
}

fn decode<T: Record + DeserializeOwned>(input: &Value) -> Checked<T> {
    let fields = input.as_object().ok_or(BookStatus::Denied)?;
    for (key, value) in fields {
        let key = key.as_str();
        let reference = matches!(
            key,
            "operationId"
                | "scope"
                | "business"
                | "ticket"
                | "destination"
                | "selection"
                | "account"
                | "grant"
                | "work"
                | "attempt"
                | "child"
        );
        if !T::FIELDS.contains(&key)
            || value.is_null()
            || reference && !value.as_str().is_some_and(opaque)
        {
            return Err(BookStatus::Denied);
        }
    }
    T::deserialize(input).map_err(|_| BookStatus::Denied)
}

pub enum Action {
    ListBusinesses,
    CreateBusiness(BookCreate),
    Open(BookOpen),
    RecoverLegacy(BookRecover),
    Capabilities,
    Grant(BookGrant),
    ImportPreview(BookPreview),
    ImportCommit(BookSelection),
    Receipts(BookReceipts),
    Review(BookReview),
    Resolve(BookResolution),
    Evidence(BookWork),
    Export(BookSelection),
    Disconnect(BookSelection),
    Delete,
}

pub struct Request {
    pub action: Action,
    pub operation_id: String,
    scope: Option<(String, i64)>,
}

impl Request {
    pub fn decode(method: &str, input: &Value) -> Checked<Self> {
        use Action::*;
        let action = match method {
            "ListBusinessesAsync" => {
                decode::<BookRequest>(input)?;
                ListBusinesses
            }
            "CreateBusinessAsync" => CreateBusiness(decode(input)?),
            "OpenAsync" => Open(decode(input)?),
            "RecoverLegacyAsync" => RecoverLegacy(decode(input)?),
            "CapabilitiesAsync" => {
                decode::<BookScope>(input)?;
                Capabilities
            }
            "GrantAsync" => Grant(decode(input)?),
            "ImportPreviewAsync" => ImportPreview(decode(input)?),
            "ImportCommitAsync" => ImportCommit(decode(input)?),
            "ReceiptsAsync" => Receipts(decode(input)?),
            "ReviewAsync" => Review(decode(input)?),
            "ResolveAsync" => Resolve(decode(input)?),
            "EvidenceAsync" => Evidence(decode(input)?),
            "ExportAsync" => Export(decode(input)?),
            "DisconnectAsync" => Disconnect(decode(input)?),
            "DeleteAsync" => {
                decode::<BookScope>(input)?;
                Delete
            }
            _ => return Err(BookStatus::Denied),
        };
        let id = input["operationId"].as_str().ok_or(BookStatus::Denied)?;
        let scope = match &action {
            ListBusinesses | CreateBusiness(_) | Open(_) | RecoverLegacy(_) => None,
            _ => {
                let key = input["scope"].as_str().ok_or(BookStatus::Denied)?;
                let rev = input["revision"]
                    .as_i64()
                    .filter(|n| version(*n))
                    .ok_or(BookStatus::Denied)?;
                Some((key.to_owned(), rev))
            }
        };
        let valid = match &action {
            CreateBusiness(r) => {
                !r.name.trim().is_empty()
                    && r.name.len() <= 240
                    && !r.name.chars().any(char::is_control)
            }
            RecoverLegacy(r) => {
                (r.action == BookRecovery::Inventory) == r.ticket.is_none()
                    && (r.action == BookRecovery::Import) == r.destination.is_some()
            }
            Grant(r) => match r.action {
                Pause | Resume => r.source.is_none() && r.grant.is_none(),
                Connect => {
                    r.grant.is_none()
                        && !matches!(
                            r.source,
                            None | Some(BookSource::Manual | BookSource::Folder)
                        )
                }
                _ => r.source.is_none() && r.grant.is_some(),
            },
            ImportPreview(r) => {
                let p = r.period.as_bytes();
                p.len() == 7
                    && p[..4].iter().all(u8::is_ascii_digit)
                    && p[4] == b'-'
                    && matches!(&p[5..], [b'0', b'1'..=b'9'] | [b'1', b'0'..=b'2'])
                    && !matches!(
                        r.source,
                        BookSource::Folder | BookSource::Gmail | BookSource::Drive
                    )
                    && (r.source != BookSource::Manual || r.grant.is_none())
                    && r.columns.as_deref().is_none_or(|cols| {
                        r.source == BookSource::Manual
                            && cols.len() == 4
                            && cols
                                .iter()
                                .enumerate()
                                .all(|(i, n)| (0..256).contains(n) && !cols[..i].contains(n))
                    })
            }
            Receipts(r) => match r.action.as_str() {
                "choose" => r.grant.is_none(),
                "scan" | "release" => r.grant.is_some(),
                _ => false,
            },
            Review(r) => {
                version(r.evidence_version)
                    && r.check.as_deref().is_none_or(|k| {
                        matches!(
                            k,
                            "first" | "source" | "daily" | "weekly" | "monthly" | "manual"
                        )
                    })
            }
            Evidence(r) => version(r.evidence_version),
            Resolve(r) => {
                version(r.evidence_version)
                    && matches!(r.decision.as_str(), "accept" | "reject" | "skip")
            }
            _ => true,
        };
        valid
            .then(|| Self {
                action,
                operation_id: id.to_owned(),
                scope,
            })
            .ok_or(BookStatus::Denied)
    }
}

#[derive(Clone, PartialEq, Eq, Hash)]
pub struct Business {
    pub profile: Profile,
    pub selector: String,
}

#[derive(Clone, PartialEq, Eq)]
pub struct Selection {
    pub business: Business,
    pub scope: String,
    pub revision: i64,
}

#[derive(Clone, PartialEq, Eq)]
pub enum Access {
    Active,
    Paused,
    Revoking(String),
    PausedRevoking(String),
}

#[derive(Default)]
enum Phase {
    #[default]
    Cold,
    Quarantined(String),
    Pending(String),
    Ready,
    Open(Selection, Access),
}

#[derive(Default)]
struct State {
    principal: Option<Principal>,
    phase: Phase,
    flight: Option<String>,
    seen: HashSet<u128>,
    choices: HashSet<String>,
    routes: Vec<BookSource>,
}

impl State {
    fn reset(&mut self) {
        self.principal = None;
        self.flight = None;
        self.phase = Phase::Cold;
        self.choices.clear();
        self.routes.clear();
    }

    fn offer(&mut self, list: &[opencode_plugin_spec::BookBusiness]) -> Checked<()> {
        if list.len() > 4096 || list.iter().any(|row| !opaque(&row.business)) {
            return Err(BookStatus::Denied);
        }
        let keys: HashSet<_> = list.iter().map(|row| row.business.clone()).collect();
        if keys.len() != list.len() {
            return Err(BookStatus::Denied);
        }
        self.choices = keys;
        Ok(())
    }
}

#[derive(Clone)]
pub struct Boundary {
    state: Arc<Mutex<State>>,
    leased: fn() -> bool,
}

pub struct Permit {
    gate: Boundary,
    caller: Principal,
    pub request: Request,
    selected: Option<Selection>,
}

impl Boundary {
    pub fn new(leased: fn() -> bool) -> Self {
        Self {
            state: Arc::default(),
            leased,
        }
    }

    pub fn reap(&self, instance: u64, keep_vm: Option<u64>) {
        let guard = self.state.lock();
        if let Ok(mut state) = guard
            && state
                .principal
                .as_ref()
                .is_some_and(|p| p.owner.instance == instance && Some(p.owner.vm) != keep_vm)
        {
            state.reset();
        }
    }

    pub fn begin(&self, caller: Principal, request: Request) -> Checked<Permit> {
        use Action::*;
        let mut state = self.state.lock().map_err(|_| BookStatus::Unavailable)?;
        if !(self.leased)() {
            state.reset();
            return Err(BookStatus::Unavailable);
        }
        let id = u128::from_str_radix(&request.operation_id, 16).map_err(|_| BookStatus::Denied)?;
        if state.seen.contains(&id) {
            return Err(BookStatus::Stale);
        }
        if state.seen.len() >= 65_536 {
            return Err(BookStatus::Unavailable);
        }
        let inventory =
            matches!(&request.action, RecoverLegacy(r) if r.action == BookRecovery::Inventory);
        if state.principal.as_ref() != Some(&caller) && !inventory {
            return Err(BookStatus::Denied);
        }
        let interrupt = matches!(&request.action, Grant(g) if matches!(g.action, Pause | Revoke));
        let stopping = matches!(&state.phase, Phase::Open(_, access) if *access != Access::Active);
        if state.flight.is_some()
            && (stopping || !inventory && !interrupt && !matches!(request.action, Open(_)))
        {
            return Err(BookStatus::Incomplete);
        }
        let state = &mut *state;
        let selected = match (&mut state.phase, &request.action) {
            (_, RecoverLegacy(_)) if inventory => {
                state.reset();
                state.principal = Some(caller.clone());
                None
            }
            (Phase::Quarantined(ticket), RecoverLegacy(r)) => {
                if r.ticket.as_ref() != Some(ticket)
                    || r.action == BookRecovery::Resume
                    || r.destination
                        .as_ref()
                        .is_some_and(|id| !state.choices.contains(id))
                {
                    return Err(BookStatus::Stale);
                }
                None
            }
            (Phase::Pending(ticket), RecoverLegacy(r))
                if r.action == BookRecovery::Resume && r.ticket.as_ref() == Some(ticket) =>
            {
                None
            }
            (Phase::Cold | Phase::Quarantined(_) | Phase::Pending(_), _) => {
                return Err(BookStatus::Incomplete);
            }
            (_, RecoverLegacy(_)) => return Err(BookStatus::Stale),
            (_, ListBusinesses | CreateBusiness(_)) => None,
            (_, Open(open)) => {
                if !state.choices.contains(&open.business) {
                    return Err(BookStatus::Denied);
                }
                state.routes.clear();
                state.phase = Phase::Ready;
                None
            }
            (Phase::Open(active, access), action) => {
                if !request
                    .scope
                    .as_ref()
                    .is_some_and(|(key, rev)| *key == active.scope && *rev == active.revision)
                {
                    return Err(BookStatus::Stale);
                }
                match (action, &*access) {
                    (Grant(g), Access::Revoking(id) | Access::PausedRevoking(id))
                        if matches!(g.action, Retry | Purge | Status)
                            && g.grant.as_ref() == Some(id) => {}
                    (Delete, _) => {}
                    (_, Access::Revoking(_) | Access::PausedRevoking(_)) => {
                        return Err(BookStatus::Denied);
                    }
                    (Grant(g), _) if g.action == Status => {}
                    (Grant(g), Access::Paused) if g.action == Resume => {}
                    (Grant(g), _) if g.action == Revoke => {
                        let grant = g.grant.clone().ok_or(BookStatus::Denied)?;
                        *access = if *access == Access::Paused {
                            Access::PausedRevoking(grant)
                        } else {
                            Access::Revoking(grant)
                        };
                    }
                    (_, Access::Paused) => return Err(BookStatus::Cancelled),
                    (Grant(g), _) if g.action == Connect => {
                        if !g.source.is_some_and(|s| state.routes.contains(&s)) {
                            return Err(BookStatus::Unavailable);
                        }
                        state.routes.clear();
                    }
                    (Grant(g), _) if matches!(g.action, Resume | Retry | Purge) => {
                        return Err(BookStatus::Denied);
                    }
                    (Grant(g), _) if g.action == Pause => *access = Access::Paused,
                    (Capabilities, _) => state.routes.clear(),
                    _ => {}
                }
                Some(active.clone())
            }
            (Phase::Ready, _) => return Err(BookStatus::Stale),
        };
        state.seen.insert(id);
        state.flight = Some(request.operation_id.clone());
        Ok(Permit {
            gate: self.clone(),
            caller,
            request,
            selected,
        })
    }
}

pub struct SavedEvidence {
    pub selected: Selection,
    pub result: BookAttestation,
    pub count: i64,
}

pub enum Output {
    Inventory {
        ticket: Option<String>,
        pending: bool,
        choices: Vec<opencode_plugin_spec::BookBusiness>,
    },
    Businesses(Vec<opencode_plugin_spec::BookBusiness>),
    Created(String),
    Opened {
        business: Business,
        revision: i64,
        access: Access,
    },
    Scoped(BookReply),
    Review(SavedEvidence, Vec<opencode_plugin_spec::BookEntry>),
    Evidence(SavedEvidence),
    Deleted(Selection),
}

impl Permit {
    pub fn profile(&self) -> &Profile {
        &self.caller.profile
    }

    pub fn selection(&self) -> Checked<&Selection> {
        self.selected.as_ref().ok_or(BookStatus::Denied)
    }

    fn current(&self, state: &State) -> Checked<()> {
        if state.principal.as_ref() != Some(&self.caller)
            || state.flight.as_ref() != Some(&self.request.operation_id)
        {
            return Err(BookStatus::Stale);
        }
        if let Some(selected) = &self.selected
            && !matches!(&state.phase, Phase::Open(active, _) if active == selected)
        {
            return Err(BookStatus::Stale);
        }
        Ok(())
    }

    pub fn checked<T>(&self, action: impl FnOnce() -> Checked<T>) -> Checked<T> {
        let state = self
            .gate
            .state
            .lock()
            .map_err(|_| BookStatus::Unavailable)?;
        self.current(&state)?;
        if !(self.gate.leased)() {
            return Err(BookStatus::Unavailable);
        }
        action()
    }

    pub fn dispatch(&self) -> Checked<Output> {
        self.checked(|| Ok(()))?;
        match &self.request.action {
            Action::Grant(_) => super::vault::grant(self),
            Action::ImportPreview(_) | Action::ImportCommit(_) => super::providers::dispatch(self),
            Action::Receipts(_) => super::receipts::dispatch(self),
            Action::Export(_) | Action::Disconnect(_) | Action::Delete => {
                super::transfer::dispatch(self)
            }
            _ => super::store::dispatch(self),
        }
    }

    pub fn finish(self, live: Checked<Principal>, output: Checked<Output>) -> BookReply {
        let Ok(mut state) = self.gate.state.lock() else {
            return failure(BookStatus::Unavailable);
        };
        if let Err(status) = self.current(&state) {
            return failure(status);
        }
        state.flight = None;
        if live.as_ref() != Ok(&self.caller) || !(self.gate.leased)() {
            state.reset();
            return failure(live.err().unwrap_or(BookStatus::Stale));
        }
        output
            .and_then(|out| self.publish(&mut state, out))
            .unwrap_or_else(failure)
    }

    fn publish(&self, state: &mut State, output: Output) -> Checked<BookReply> {
        use Action::*;
        let mut reply = BookReply {
            status: BookStatus::Ok,
            ..BookReply::default()
        };
        match (&self.request.action, output) {
            (
                RecoverLegacy(_),
                Output::Inventory {
                    ticket,
                    pending,
                    choices,
                },
            ) => {
                if let Some(key) = ticket {
                    if !opaque(&key) {
                        return Err(BookStatus::Denied);
                    }
                    reply.ticket = Some(key.clone());
                    reply.recovery = Some(if pending { "pending" } else { "quarantined" }.into());
                    if pending {
                        state.choices.clear();
                        state.phase = Phase::Pending(key);
                        reply.status = BookStatus::Incomplete;
                    } else {
                        state.offer(&choices)?;
                        state.phase = Phase::Quarantined(key);
                        reply.businesses = Some(choices);
                    }
                } else if pending {
                    return Err(BookStatus::Incomplete);
                } else {
                    state.choices.clear();
                    state.phase = Phase::Ready;
                    reply.recovery = Some("clean".into());
                }
            }
            (ListBusinesses, Output::Businesses(list)) => {
                state.offer(&list)?;
                reply.businesses = Some(list);
            }
            (CreateBusiness(_), Output::Created(key))
                if opaque(&key) && state.choices.len() < 4096 =>
            {
                state.choices.insert(key.clone());
                reply.business = Some(key);
            }
            (
                Open(open),
                Output::Opened {
                    business,
                    revision,
                    access,
                },
            ) => {
                if business.profile != *self.profile()
                    || business.selector != open.business
                    || !version(revision)
                {
                    return Err(BookStatus::Denied);
                }
                let scope = selector()?;
                reply.business = Some(business.selector.clone());
                reply.scope = Some(scope.clone());
                reply.revision = Some(revision);
                reply.grant_state = Some(
                    match &access {
                        Access::Active => "active",
                        Access::Paused => "paused",
                        Access::Revoking(id) | Access::PausedRevoking(id) if opaque(id) => {
                            reply.selection = Some(id.clone());
                            "revoking"
                        }
                        _ => return Err(BookStatus::Denied),
                    }
                    .into(),
                );
                state.phase = Phase::Open(
                    Selection {
                        business,
                        scope,
                        revision,
                    },
                    access,
                );
            }
            (Review(job), Output::Review(saved, entries)) => {
                self.verify(
                    (&job.work, &job.attempt, &job.child, job.evidence_version),
                    &saved,
                )?;
                if job.check.is_some() {
                    reply.count = Some(saved.count);
                } else {
                    reply.entries = Some(entries);
                }
            }
            (Evidence(job), Output::Evidence(saved)) => {
                self.verify(
                    (&job.work, &job.attempt, &job.child, job.evidence_version),
                    &saved,
                )?;
                reply.attestation = Some(saved.result);
            }
            (Delete, Output::Deleted(removed)) if &removed == self.selection()? => {
                state.choices.remove(&removed.business.selector);
                state.routes.clear();
                state.phase = Phase::Ready;
                reply.scope = Some(removed.scope);
                reply.revision = Some(removed.revision);
                return Ok(reply);
            }
            (
                Capabilities | Grant(_) | ImportPreview(_) | ImportCommit(_) | Receipts(_)
                | Resolve(_) | Export(_) | Disconnect(_),
                Output::Scoped(mut result),
            ) => {
                let Phase::Open(active, access) = &mut state.phase else {
                    return Err(BookStatus::Stale);
                };
                let mutation = match &self.request.action {
                    Grant(g) => g.action != Status,
                    Receipts(r) => r.action != "scan",
                    ImportCommit(_) | Resolve(_) | Disconnect(_) => true,
                    _ => false,
                };
                let expected = active.revision + i64::from(mutation);
                if result.status != BookStatus::Ok
                    || result.revision != Some(expected)
                    || !version(expected)
                    || result.attestation.is_some()
                    || result.business.is_some()
                    || result.businesses.is_some()
                    || result.ticket.is_some()
                    || result.recovery.is_some()
                    || result.selection.as_ref().is_some_and(|s| !opaque(s))
                    || result.entries.is_some() && !matches!(self.request.action, ImportPreview(_))
                    || (result.features.is_some() || result.direct.is_some())
                        && !matches!(self.request.action, Capabilities)
                    || result.grant_state.is_some() && !matches!(self.request.action, Grant(_))
                    || result.scope.as_ref() != Some(&active.scope)
                {
                    return Err(BookStatus::Stale);
                }
                if mutation {
                    state.routes.clear();
                } else if matches!(self.request.action, Capabilities) {
                    if !result
                        .features
                        .as_ref()
                        .is_some_and(|fs| fs.iter().any(|f| f == "Grant"))
                    {
                        result.direct = None;
                    }
                    state.routes = result.direct.clone().unwrap_or_default();
                }
                if let Grant(g) = &self.request.action {
                    match (g.action, result.grant_state.as_deref()) {
                        (Resume, Some("active")) => *access = Access::Active,
                        (Revoke | Retry | Purge, Some("revoked")) => {
                            if matches!(access, Access::PausedRevoking(_)) {
                                *access = Access::Paused;
                                result.grant_state = Some("paused".into());
                            } else {
                                *access = Access::Active;
                            }
                        }
                        (Pause, Some("paused")) => *access = Access::Paused,
                        (Connect, Some("active")) if result.selection.is_some() => {}
                        (Status, Some("active" | "paused" | "revoking" | "revoked")) => {}
                        _ => return Err(BookStatus::Stale),
                    }
                }
                active.revision = expected;
                reply = result;
            }
            _ => return Err(BookStatus::Denied),
        }
        if let Phase::Open(active, _) = &state.phase
            && self.selected.is_some()
        {
            reply.scope = Some(active.scope.clone());
            reply.revision = Some(active.revision);
        }
        Ok(reply)
    }

    fn verify(&self, job: (&str, &str, &str, i64), saved: &SavedEvidence) -> Checked<()> {
        let result = &saved.result;
        if self.selection()? != &saved.selected
            || !(0..=9_007_199_254_740_991).contains(&saved.count)
            || job
                != (
                    &result.work,
                    &result.attempt,
                    &result.child,
                    result.evidence_version,
                )
            || !matches!(result.outcome.as_str(), "verified" | "needs-you")
        {
            return Err(BookStatus::Stale);
        }
        Ok(())
    }
}

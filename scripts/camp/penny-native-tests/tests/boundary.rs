use std::collections::{HashMap, HashSet};
use std::sync::{
    LazyLock,
    atomic::{AtomicBool, Ordering},
};

use opencode_plugin_runtime::bindings::EncodeData;
use opencode_plugin_runtime::sources::{self, Found, Origin, Tier};
use opencode_plugin_spec::{
    BookAttestation, BookBusiness, BookEntry, BookReply, BookSource, BookStatus, Half, Platform,
    ServiceName,
};
use penny_native_tests::contract::{
    Access, Boundary, Business, Caller, Checked, Output, Owner, Permit, Principal, Profile,
    Request, SavedEvidence, Selection, opaque, selector,
};
use penny_native_tests::store::{GrantStore, Grants, SealedGrant, VaultScope};
use serde_json::{Value, json};

const MANIFEST: &str =
    include_str!("../../../../packages/desktop/plugins/smore-openwork/plugin.toml");
static CASES: LazyLock<Value> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../fixtures/penny-local/contract.json")).unwrap()
});
static BUILTIN: LazyLock<Found> = LazyLock::new(|| {
    let manifest = serde_json::to_string(&sources::parse(MANIFEST).unwrap()).unwrap();
    let files = Box::leak(Box::new([(sources::MANIFEST_JSON, &*manifest.leak())]));
    sources::read_embedded(files, &[("init.js", b"fixture")], b"").unwrap()
});

fn caller() -> Caller<'static> {
    Caller {
        owner: Owner { instance: 1, vm: 2 },
        platform: Platform::Macos,
        half: Half::Window,
        tier: BUILTIN.tier,
        manifest: &BUILTIN.manifest,
        origin: &BUILTIN.origin,
        server: None,
        adopted: Some(2),
        trusted: true,
        tool: false,
    }
}

fn profile(name: &str) -> Profile {
    Profile {
        channel: "verification".into(),
        root: std::env::temp_dir().join(name),
        legacy: std::env::temp_dir().join(name).join("legacy"),
    }
}

fn user(name: &str) -> Principal {
    caller().authorize(&BUILTIN, profile(name)).unwrap()
}

fn id(key: &str) -> String {
    CASES[key].as_str().unwrap().to_owned()
}

fn request(method: &str, mut fields: Value) -> Request {
    fields["operationId"] = json!(selector().unwrap());
    Request::decode(&format!("{method}Async"), &fields).unwrap()
}

fn scoped(active: &Selection, method: &str, mut fields: Value) -> Request {
    fields["scope"] = json!(active.scope);
    fields["revision"] = json!(active.revision);
    request(method, fields)
}

fn scoped_output(reply: BookReply) -> Output {
    Output::Scoped(Box::new(reply))
}

fn run(gate: &Boundary, principal: &Principal, req: Request, out: Output) -> BookReply {
    gate.begin(principal.clone(), req)
        .unwrap()
        .finish(Ok(principal.clone()), Ok(out))
}

fn inventory() -> Request {
    request("RecoverLegacy", json!({"action":"inventory"}))
}

fn choices() -> Vec<BookBusiness> {
    ["business", "other"]
        .iter()
        .map(|key| BookBusiness {
            business: id(key),
            name: "Same synthetic name".into(),
        })
        .collect()
}

fn ready(gate: &Boundary, principal: &Principal) {
    let clean = Output::Inventory { ticket: None, pending: false, choices: vec![] };
    assert_eq!(run(gate, principal, inventory(), clean).recovery.as_deref(), Some("clean"));
    let list = run(gate, principal, request("ListBusinesses", json!({})), Output::Businesses(choices()));
    assert_eq!(list.businesses.unwrap(), choices());
}

fn open(gate: &Boundary, principal: &Principal, key: &str) -> Selection {
    let req = request("Open", json!({"business":id(key)}));
    let permit = gate.begin(principal.clone(), req).unwrap();
    let business = Business {
        profile: permit.profile().clone(),
        selector: id(key),
    };
    let out = Output::Opened {
        business: business.clone(),
        revision: 1,
        access: Access::Active,
    };
    let reply = permit.finish(Ok(principal.clone()), Ok(out));
    assert_eq!(reply.status, BookStatus::Ok);
    let scope = reply.scope.unwrap();
    assert!(opaque(&scope));
    Selection {
        business,
        scope,
        revision: reply.revision.unwrap(),
    }
}

fn active() -> (Boundary, Principal, Selection) {
    let gate = Boundary::new(|| true);
    let p = user("fresh");
    ready(&gate, &p);
    let scope = open(&gate, &p, "business");
    (gate, p, scope)
}

fn success(sel: &Selection, delta: i64) -> BookReply {
    BookReply {
        status: BookStatus::Ok,
        scope: Some(sel.scope.clone()),
        revision: Some(sel.revision + delta),
        ..BookReply::default()
    }
}

fn case(group: &str, method: &str) -> &'static Value {
    CASES[group].as_array().unwrap().iter().find(|r| r["method"] == method).unwrap()
}

fn input(group: &str, method: &str) -> Value {
    case(group, method)["input"].clone()
}

fn result(sel: &Selection, group: &str, method: &str) -> BookReply {
    let mut reply: BookReply = serde_json::from_value(case(group, method)["reply"].clone()).unwrap();
    reply.scope = Some(sel.scope.clone());
    reply
}

fn preview(gate: &Boundary, p: &Principal, sel: &Selection, group: &str) {
    for method in ["Capabilities", "ImportPreview"] {
        let req = scoped(sel, method, input(group, method));
        let reply = result(sel, group, method);
        assert_eq!(run(gate, p, req, scoped_output(reply.clone())), reply);
    }
}

fn evidence(sel: &Selection) -> SavedEvidence {
    let mut result = CASES["work"].clone();
    result["outcome"] = json!("verified");
    SavedEvidence {
        selected: sel.clone(),
        result: serde_json::from_value(result).unwrap(),
        count: 1,
    }
}

fn assert_status<T>(result: Checked<T>, status: BookStatus) {
    assert_eq!(result.err(), Some(status));
}

#[test]
fn host_uses_real_manifest_capabilities_tier_and_embedded_origin() {
    assert_eq!(BUILTIN.manifest.contract, CASES["contract"]);
    assert!(BUILTIN.error.is_none());
    let root = profile("synthetic");
    for platform in [Platform::Macos, Platform::Windows] {
        assert!(Caller { platform, ..caller() }.authorize(&BUILTIN, root.clone()).is_ok());
    }
    let mut other = BUILTIN.manifest.clone();
    other.id = "other".into();
    let mut missing = BUILTIN.clone();
    missing.manifest.capabilities.clear();
    assert_status(
        Caller {
            manifest: &missing.manifest,
            ..caller()
        }
        .authorize(&missing, root.clone()),
        BookStatus::Denied,
    );
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("plugin.toml"), MANIFEST).unwrap();
    std::fs::write(dir.path().join("init.js"), "module.exports = {}").unwrap();
    let disk = sources::read(Tier::Bundled, dir.path()).unwrap();
    assert_eq!(disk.manifest, BUILTIN.manifest);
    let substituted = Origin::Embedded {
        files: &[("plugin.manifest.json", "{}")],
        psbc: &[("init.js", b"foreign")],
        catalogs: b"",
    };
    for invalid in [
        Caller { manifest: &other, ..caller() },
        Caller { origin: &disk.origin, ..caller() },
        Caller { origin: &substituted, ..caller() },
        Caller { half: Half::App, ..caller() },
        Caller { platform: Platform::Web, ..caller() },
        Caller { platform: Platform::Linux, ..caller() },
        Caller { tool: true, ..caller() },
        Caller { trusted: false, ..caller() },
        Caller { server: Some("local"), ..caller() },
        Caller { adopted: None, ..caller() },
        Caller { adopted: Some(3), ..caller() },
        Caller { owner: Owner { instance: 0, vm: 2 }, ..caller() },
    ] {
        assert_status(
            invalid.authorize(&BUILTIN, root.clone()),
            BookStatus::Denied,
        );
    }
    for tier in [Tier::Dev, Tier::Override, Tier::User, Tier::Package] {
        assert_status(
            Caller { tier, ..caller() }.authorize(&BUILTIN, root.clone()),
            BookStatus::Denied,
        );
    }
}

#[test]
fn all_frozen_calls_decode_through_the_generated_records() {
    let mut methods = HashSet::new();
    for group in ["flow", "named", "recovery"] {
        for case in CASES[group].as_array().unwrap() {
            let method = format!("{}Async", case["method"].as_str().unwrap());
            let mut input = case["input"].clone();
            input["operationId"] = json!(selector().unwrap());
            if let Some(ticket) = case.get("ticket") {
                input["ticket"] = ticket.clone();
            }
            if let Some(rev) = case.get("revision") {
                input["revision"] = rev.clone();
                input["scope"] = CASES["scope"].clone();
            }
            Request::decode(&method, &input).unwrap();
            let reply: BookReply = serde_json::from_value(case["reply"].clone()).unwrap();
            assert_eq!(reply.encode_data().to_json(), case["reply"]);
            for field in [
                "header", "caller", "profile", "sql", "path", "shell", "token", "verified",
                "outcome", "rpcId", "complete",
            ] {
                input[field] = json!("smore-openwork");
                assert_status(Request::decode(&method, &input), BookStatus::Denied);
                input.as_object_mut().unwrap().remove(field);
            }
            methods.insert(method);
        }
    }
    assert_eq!(methods.len(), ServiceName::LocalBooks.members().len());
    assert!(
        ServiceName::LocalBooks
            .members()
            .iter()
            .all(|m| methods.contains(*m))
    );
}

#[test]
fn malformed_selectors_and_versions_fail_before_dispatch() {
    for (method, mut fields) in [
        ("Open", json!({"business":"../fixture"})),
        ("Delete", json!({"scope":id("scope"),"revision":9007199254740992_i64})),
        ("Delete", json!({"scope":id("scope"),"revision":0})),
        ("Delete", json!({"scope":id("scope"),"revision":"1"})),
        ("CreateBusiness", json!({"name":"\n"})),
        ("RecoverLegacy", json!({"action":"import","ticket":id("source")})),
        ("RecoverLegacy", json!({"action":"remove","ticket":id("source"),"destination":id("other")})),
        ("Grant", json!({"scope":id("scope"),"revision":1,"action":"connect","source":"manual"})),
        ("Receipts", json!({"scope":id("scope"),"revision":1,"action":"scan"})),
        ("ImportPreview", json!({"scope":id("scope"),"revision":1,"source":"manual","period":"2026-13"})),
        (
            "ImportPreview",
            json!({"scope":id("scope"),"revision":1,"source":"manual","period":"2026-03","columns":[1,1,2,3]}),
        ),
        (
            "Evidence",
            json!({"scope":id("scope"),"revision":1,"work":id("other"),"attempt":id("source"),"child":"other","evidenceVersion":1}),
        ),
        ("Run", json!({})),
    ] {
        fields["operationId"] = json!(selector().unwrap());
        assert_status(
            Request::decode(&format!("{method}Async"), &fields),
            BookStatus::Denied,
        );
    }
    for value in [json!(""), json!("f".repeat(31)), json!("F".repeat(32)), json!(null)] {
        assert_status(Request::decode("ListBusinessesAsync", &json!({"operationId":value})), BookStatus::Denied);
    }
    for field in ["owner", "reference", "child", "work", "attempt", "evidenceVersion"] {
        let mut job = CASES["work"].clone();
        job["scope"] = CASES["scope"].clone();
        job["revision"] = json!(1);
        job["operationId"] = json!(selector().unwrap());
        job[field] = json!("foreign");
        assert_status(Request::decode("EvidenceAsync", &job), BookStatus::Denied);
        job.as_object_mut().unwrap().remove(field);
        assert_status(Request::decode("EvidenceAsync", &job), BookStatus::Denied);
    }
}

#[test]
fn failed_setup_never_clears_inventory_or_releases_a_late_result() {
    use BookStatus::{Cancelled, Denied, Incomplete, Locked, Stale, Unavailable};
    let (gate, p) = (Boundary::new(|| true), user("setup"));
    for status in [Unavailable, Locked, Denied, Cancelled, Incomplete] {
        let old = gate.begin(p.clone(), inventory()).unwrap();
        let current = gate.begin(p.clone(), inventory()).unwrap();
        assert_status(old.dispatch(), Stale);
        let reply = current.finish(Ok(p.clone()), Err(status));
        assert_eq!(reply.encode_data().to_json(), json!({"status":status}));
        let list = request("ListBusinesses", json!({}));
        assert_status(gate.begin(p.clone(), list), Incomplete);
    }
}

#[test]
fn recovery_requires_inventory_destination_ticket_and_durable_completion() {
    let (gate, p) = (Boundary::new(|| true), user("legacy"));
    let list = || request("ListBusinesses", json!({}));
    assert_status(gate.begin(p.clone(), list()), BookStatus::Denied);
    let ticket = id("scope");
    let quarantine = Output::Inventory { ticket: Some(ticket.clone()), pending: false, choices: choices() };
    let result = run(&gate, &p, inventory(), quarantine);
    assert_eq!(result.recovery.as_deref(), Some("quarantined"));
    assert_status(gate.begin(p.clone(), list()), BookStatus::Incomplete);
    let import = |destination: String| {
        request(
            "RecoverLegacy",
            json!({"action":"import","ticket":ticket,"destination":destination}),
        )
    };
    assert_status(gate.begin(p.clone(), import(id("source"))), BookStatus::Stale);
    let cancelled = gate.begin(p.clone(), import(id("business"))).unwrap();
    let reply = cancelled.finish(Ok(p.clone()), Err(BookStatus::Cancelled));
    assert_eq!(reply.status, BookStatus::Cancelled);
    assert_status(gate.begin(p.clone(), list()), BookStatus::Incomplete);
    let pending = Output::Inventory { ticket: Some(id("source")), pending: true, choices: choices() };
    let reply = run(&gate, &p, import(id("business")), pending);
    assert_eq!(reply.status, BookStatus::Incomplete);
    assert!(reply.businesses.is_none());
    let reopen = || request("Open", json!({"business":id("business")}));
    assert_status(gate.begin(p.clone(), import(id("other"))), BookStatus::Incomplete);
    assert_status(gate.begin(p.clone(), reopen()), BookStatus::Incomplete);
    let resume = request("RecoverLegacy", json!({"action":"resume","ticket":id("source")}));
    let clean = Output::Inventory { ticket: None, pending: false, choices: vec![] };
    assert_eq!(run(&gate, &p, resume, clean).status, BookStatus::Ok);
    assert_status(gate.begin(p.clone(), reopen()), BookStatus::Denied);
    let key = id("business");
    let created = run(
        &gate,
        &p,
        request("CreateBusiness", json!({"name":"Synthetic"})),
        Output::Created(key.clone()),
    );
    assert_eq!(created.business.unwrap(), key);
    open(&gate, &p, "business");
}

#[test]
fn host_owns_selection_and_cancels_the_old_business_before_read_commit_and_return() {
    let (gate, p, first) = active();
    let mut store = HashMap::new();
    let source = id("source");
    let commit = |sel| scoped(sel, "ImportCommit", input("flow", "ImportCommit"));
    let write = |permit: &Permit, data: &mut HashMap<_, _>| {
        permit.checked(|| {
            let current = permit.selection()?;
            data.insert(
                (current.business.clone(), source.clone()),
                current.scope.clone(),
            );
            Ok(())
        })
    };
    preview(&gate, &p, &first, "flow");
    let stale = gate.begin(p.clone(), commit(&first)).unwrap();
    write(&stale, &mut store).unwrap();
    assert_status(
        gate.begin(user("elsewhere"), commit(&first)),
        BookStatus::Denied,
    );
    let next = open(&gate, &p, "other");
    assert_status(stale.dispatch(), BookStatus::Stale);
    assert_status(write(&stale, &mut store), BookStatus::Stale);
    assert_eq!(
        stale
            .finish(Ok(p.clone()), Ok(scoped_output(success(&first, 1))))
            .status,
        BookStatus::Stale
    );
    assert_status(gate.begin(p.clone(), commit(&first)), BookStatus::Stale);
    preview(&gate, &p, &next, "flow");
    let second = gate.begin(p.clone(), commit(&next)).unwrap();
    write(&second, &mut store).unwrap();
    let foreign = user("elsewhere");
    ready(&gate, &foreign);
    let third = open(&gate, &foreign, "other");
    assert_status(write(&second, &mut store), BookStatus::Stale);
    assert_status(
        gate.begin(foreign.clone(), commit(&next)),
        BookStatus::Stale,
    );
    preview(&gate, &foreign, &third, "flow");
    let current = gate.begin(foreign.clone(), commit(&third)).unwrap();
    write(&current, &mut store).unwrap();
    assert_eq!(store.len(), 3);
    for sel in [&first, &next, &third] {
        assert_eq!(store[&(sel.business.clone(), source.clone())], sel.scope);
    }
    let changed = current.finish(Ok(p), Ok(scoped_output(success(&third, 1))));
    assert_eq!(changed.encode_data().to_json(), json!({"status":"stale"}));
    assert_status(gate.begin(foreign, commit(&third)), BookStatus::Denied);
}

#[test]
fn import_decode_rejects_untrusted_nested_fields_and_ambiguous_mappings() {
    let decode = |name: &str, mut fields: Value| {
        fields["scope"] = CASES["scope"].clone();
        fields["revision"] = json!(1);
        fields["operationId"] = json!(selector().unwrap());
        Request::decode(name, &fields)
    };
    let manual = input("flow", "ImportPreview");
    for (field, bad) in [
        ("amount", "When"), ("calendar", "auto"), ("radix", "auto"), ("sign", "expenseLines"),
        ("date", ""), ("path", "foreign"), ("credit", "Credit"),
    ] {
        let mut fields = manual.clone();
        fields["mapping"][field] = json!(bad);
        assert_status(decode("ImportPreviewAsync", fields), BookStatus::Denied);
    }
    let mut named = input("named", "ImportPreview");
    named["mapping"] = manual["mapping"].clone();
    assert_status(decode("ImportPreviewAsync", named), BookStatus::Denied);
    let mut fields = input("flow", "ImportCommit");
    let pick = fields["picks"][0].clone();
    for picks in [json!([]), json!({}), json!([pick, pick]), json!([{"rowRef":id("other"),"decision":"skip"}]),
        json!([{"rowRef":id("source"),"decision":"add","path":"foreign"}])] {
        fields["picks"] = picks;
        assert_status(decode("ImportCommitAsync", fields.clone()), BookStatus::Denied);
    }
}

#[test]
fn host_binds_every_pick_to_one_current_unblocked_preview() {
    let (gate, p, sel) = active();
    let start = |fields| gate.begin(p.clone(), scoped(&sel, "ImportCommit", fields));
    let read = |group| scoped(&sel, "ImportPreview", input(group, "ImportPreview"));
    assert_status(gate.begin(p.clone(), read("flow")), BookStatus::Unavailable);
    preview(&gate, &p, &sel, "flow");
    assert_status(gate.begin(p.clone(), read("named")), BookStatus::Unavailable);
    let manual = input("flow", "ImportCommit");
    assert_status(start(manual.clone()), BookStatus::Stale);
    preview(&gate, &p, &sel, "named");
    let mut direct = input("named", "ImportPreview");
    direct.as_object_mut().unwrap().remove("fileGrant");
    direct["grant"] = CASES["source"].clone();
    let by_grant = scoped(&sel, "ImportPreview", direct);
    assert_status(gate.begin(p.clone(), by_grant), BookStatus::Unavailable);
    let mut blocked = result(&sel, "flow", "ImportPreview");
    blocked.blocked = Some(true);
    assert_eq!(run(&gate, &p, read("flow"), scoped_output(blocked)).blocked, Some(true));
    assert_status(start(manual.clone()), BookStatus::Stale);
    preview(&gate, &p, &sel, "named");
    assert_status(start(manual), BookStatus::Stale);
    let commit = input("named", "ImportCommit");
    for i in 0_usize..3 {
        let mut wrong = commit.clone();
        wrong["picks"][i]["decision"] = json!("add");
        assert_status(start(wrong), BookStatus::Denied);
    }
    let mut wrong = commit.clone();
    wrong["picks"][0]["rowRef"] = CASES["source"].clone();
    assert_status(start(wrong), BookStatus::Denied);
    start(commit.clone()).unwrap().finish(Ok(p.clone()), Err(BookStatus::Cancelled));
    assert_status(start(commit.clone()), BookStatus::Stale);
    preview(&gate, &p, &sel, "named");
    let ok = scoped_output(result(&sel, "named", "ImportCommit"));
    assert_eq!(start(commit).unwrap().finish(Ok(p.clone()), Ok(ok)).revision, Some(2));
}

#[test]
fn operation_replay_conflict_revision_and_disposal_are_checked() {
    let (gate, p, mut sel) = active();
    preview(&gate, &p, &sel, "flow");
    let mut fields = input("flow", "ImportCommit");
    fields["operationId"] = json!(selector().unwrap());
    fields["scope"] = json!(sel.scope);
    fields["revision"] = json!(sel.revision);
    let same = || Request::decode("ImportCommitAsync", &fields).unwrap();
    let first = gate.begin(p.clone(), same()).unwrap();
    assert_status(gate.begin(p.clone(), same()), BookStatus::Stale);
    let read = |s: &Selection| scoped(s, "Capabilities", json!({}));
    assert_status(gate.begin(p.clone(), read(&sel)), BookStatus::Incomplete);
    let reply = first.finish(Ok(p.clone()), Ok(scoped_output(result(&sel, "flow", "ImportCommit"))));
    assert_eq!(reply.revision, Some(2));
    assert_status(gate.begin(p.clone(), same()), BookStatus::Stale);
    assert_status(gate.begin(p.clone(), read(&sel)), BookStatus::Stale);
    sel.revision = 2;
    let wrong = run(&gate, &p, read(&sel), scoped_output(success(&sel, 1)));
    assert_eq!(wrong.status, BookStatus::Stale);
    let current = gate.begin(p.clone(), read(&sel)).unwrap();
    gate.reap(1, Some(2));
    current.checked(|| Ok(())).unwrap();
    gate.reap(1, None);
    assert_status(current.checked(|| Ok(())), BookStatus::Stale);
    let late = current.finish(Ok(p), Ok(scoped_output(success(&sel, 0))));
    assert_eq!(late.status, BookStatus::Stale);
}

#[test]
fn losing_the_profile_lease_blocks_worker_access_and_delivery() {
    static HELD: AtomicBool = AtomicBool::new(true);
    let gate = Boundary::new(|| HELD.load(Ordering::Acquire));
    let p = user("lease");
    ready(&gate, &p);
    let sel = open(&gate, &p, "business");
    let read = scoped(&sel, "Review", CASES["work"].clone());
    let active = gate.begin(p.clone(), read).unwrap();
    HELD.store(false, Ordering::Release);
    assert_status(active.checked::<()>(|| panic!()), BookStatus::Unavailable);
    let out = Output::Review(evidence(&sel), vec![BookEntry::default()]);
    let result = active.finish(Ok(p.clone()), Ok(out));
    assert_eq!(result.encode_data().to_json(), json!({"status":"stale"}));
    assert_status(gate.begin(p, inventory()), BookStatus::Unavailable);
}

#[test]
fn losing_the_review_callback_allows_fresh_work_but_never_replay() {
    let (gate, p, sel) = active();
    let read = || scoped(&sel, "Review", CASES["work"].clone());
    let permit = gate.begin(p.clone(), read()).unwrap();
    let mut replay = CASES["work"].clone();
    replay["operationId"] = json!(permit.request.operation_id);
    replay["scope"] = json!(sel.scope);
    replay["revision"] = json!(sel.revision);
    let output = permit.dispatch();
    let deliver = || permit.finish(Ok(p.clone()), output);
    assert_status(gate.begin(p.clone(), read()), BookStatus::Incomplete);
    drop(deliver);
    let same = Request::decode("ReviewAsync", &replay).unwrap();
    assert_status(gate.begin(p.clone(), same), BookStatus::Stale);
    assert_status(gate.begin(user("elsewhere"), read()), BookStatus::Denied);
    let next = gate.begin(p.clone(), read()).unwrap();
    let output = next.dispatch();
    let reply = next.finish(Ok(p), output);
    assert_eq!(reply.encode_data().to_json(), json!({"status":"unavailable"}));
}

fn stops() -> [(Value, BookStatus); 2] {
    [
        (json!({"action":"pause"}), BookStatus::Cancelled),
        (json!({"action":"revoke","grant":id("source")}), BookStatus::Denied),
    ]
}

#[test]
fn dropped_stops_keep_reads_blocked_and_release_inventory() {
    for (fields, blocked) in stops() {
        let (gate, p, sel) = active();
        let stop = gate.begin(p.clone(), scoped(&sel, "Grant", fields)).unwrap();
        assert_status(gate.begin(p.clone(), inventory()), BookStatus::Incomplete);
        drop(stop);
        let read = scoped(&sel, "Review", CASES["work"].clone());
        assert_status(gate.begin(p.clone(), read), blocked);
        let fresh = gate.begin(p.clone(), inventory()).unwrap();
        assert_status(fresh.dispatch(), BookStatus::Unavailable);
        drop(fresh);
        assert_status(gate.begin(p, request("ListBusinesses", json!({}))), BookStatus::Incomplete);
    }
}

#[test]
fn dropping_an_older_permit_inside_a_checked_stop_keeps_the_stop_exclusive() {
    for (fields, blocked) in stops() {
        let (gate, p, sel) = active();
        let read = || scoped(&sel, "Review", CASES["work"].clone());
        let mut old = gate.begin(p.clone(), read()).unwrap();
        let stop = gate.begin(p.clone(), scoped(&sel, "Grant", fields)).unwrap();
        old.request.operation_id = stop.request.operation_id.clone();
        assert_status(old.dispatch(), BookStatus::Stale);
        stop.checked(|| {
            drop(old);
            Ok(())
        }).unwrap();
        assert_status(gate.begin(p.clone(), inventory()), BookStatus::Incomplete);
        stop.checked(|| Ok(())).unwrap();
        drop(stop);
        assert_status(gate.begin(p, read()), blocked);
    }
}

#[test]
fn a_worker_unwinding_during_the_lease_check_releases_its_review() {
    static INTERRUPT: AtomicBool = AtomicBool::new(false);
    let gate = Boundary::new(|| {
        assert!(!INTERRUPT.swap(false, Ordering::AcqRel));
        true
    });
    let p = user("worker");
    ready(&gate, &p);
    let sel = open(&gate, &p, "business");
    let read = || scoped(&sel, "Review", CASES["work"].clone());
    let permit = gate.begin(p.clone(), read()).unwrap();
    INTERRUPT.store(true, Ordering::Release);
    assert!(std::panic::catch_unwind(move || permit.dispatch()).is_err());
    let fresh = gate.begin(p, read()).unwrap();
    assert_status(fresh.dispatch(), BookStatus::Unavailable);
}

#[test]
fn unwinding_checked_work_invalidates_its_result_without_poisoning_the_boundary() {
    for (fields, blocked) in stops() {
        let (gate, p, sel) = active();
        let stop = gate.begin(p.clone(), scoped(&sel, "Grant", fields)).unwrap();
        let panic = std::panic::catch_unwind(|| stop.checked::<()>(|| panic!()));
        assert!(panic.is_err());
        assert_status(stop.checked(|| Ok(())), BookStatus::Stale);
        let status = scoped(&sel, "Grant", json!({"action":"status","grant":id("source")}));
        let next = gate.begin(p.clone(), status).unwrap();
        let late = stop.finish(Ok(p.clone()), Err(BookStatus::Unavailable));
        assert_eq!(late.encode_data().to_json(), json!({"status":"stale"}));
        next.checked(|| Ok(())).unwrap();
        drop(next);
        let read = scoped(&sel, "Review", CASES["work"].clone());
        assert_status(gate.begin(p, read), blocked);
    }
}

#[test]
fn lost_resume_and_revoke_replies_preserve_pause_and_pending_grant() {
    let (gate, p, mut sel) = active();
    let grant = |fields| scoped(&sel, "Grant", fields);
    let read = || scoped(&sel, "Review", CASES["work"].clone());
    for action in ["pause", "resume"] {
        drop(gate.begin(p.clone(), grant(json!({"action":action}))).unwrap());
        assert_status(gate.begin(p.clone(), read()), BookStatus::Cancelled);
    }
    let mut resume = gate.begin(p.clone(), grant(json!({"action":"resume"}))).unwrap();
    resume.request.operation_id = selector().unwrap();
    assert_status(resume.checked(|| Ok(())), BookStatus::Stale);
    let mut active = success(&sel, 1);
    active.grant_state = Some("active".into());
    let late = resume.finish(Ok(p.clone()), Ok(scoped_output(active)));
    assert_eq!(late.encode_data().to_json(), json!({"status":"stale"}));
    assert_status(gate.begin(p.clone(), read()), BookStatus::Cancelled);
    let revoke = grant(json!({"action":"revoke","grant":id("source")}));
    drop(gate.begin(p.clone(), revoke).unwrap());
    for action in ["status", "retry", "purge"] {
        let wrong = grant(json!({"action":action,"grant":id("other")}));
        assert_status(gate.begin(p.clone(), wrong), BookStatus::Denied);
        let pending = grant(json!({"action":action,"grant":id("source")}));
        drop(gate.begin(p.clone(), pending).unwrap());
        assert_status(gate.begin(p.clone(), read()), BookStatus::Denied);
    }
    let retry = grant(json!({"action":"retry","grant":id("source")}));
    let mut reply = success(&sel, 1);
    reply.grant_state = Some("revoked".into());
    let completed = run(&gate, &p, retry, scoped_output(reply));
    assert_eq!(completed.grant_state.as_deref(), Some("paused"));
    sel.revision = completed.revision.unwrap();
    let review = scoped(&sel, "Review", CASES["work"].clone());
    assert_status(gate.begin(p, review), BookStatus::Cancelled);
}

#[test]
fn a_lost_commit_neither_restores_the_preview_nor_advances_evidence() {
    let (gate, p, sel) = active();
    preview(&gate, &p, &sel, "flow");
    let commit = || scoped(&sel, "ImportCommit", input("flow", "ImportCommit"));
    drop(gate.begin(p.clone(), commit()).unwrap());
    assert_status(gate.begin(p.clone(), commit()), BookStatus::Stale);
    let mut saved = evidence(&sel);
    saved.selected.revision += 1;
    let resolve = scoped(&sel, "Resolve", input("flow", "Resolve"));
    let decision = gate.begin(p.clone(), resolve).unwrap();
    assert_status(decision.checked(|| decision.verify(&saved)), BookStatus::Stale);
    drop(decision);
    let req = scoped(&sel, "Evidence", CASES["work"].clone());
    let reply = run(&gate, &p, req, Output::Evidence(saved));
    assert_eq!(reply.encode_data().to_json(), json!({"status":"stale"}));
}

#[test]
fn a_stop_blocks_late_commits_and_rejects_out_of_sequence_revisions() {
    for (fields, blocked) in stops() {
        for committed_first in [false, true] {
            let (gate, p, sel) = active();
            preview(&gate, &p, &sel, "flow");
            let req = scoped(&sel, "ImportCommit", input("flow", "ImportCommit"));
            let old = gate.begin(p.clone(), req).unwrap();
            let mut revision = sel.revision;
            let mut write = || {
                revision += 1;
                Ok(())
            };
            if committed_first {
                old.checked(&mut write).unwrap();
            }
            let req = scoped(&sel, "Grant", fields.clone());
            let stop = gate.begin(p.clone(), req).unwrap();
            assert_status(old.checked(write), BookStatus::Stale);
            assert_eq!(revision, sel.revision + i64::from(committed_first));
            let output = scoped_output(result(&sel, "flow", "ImportCommit"));
            let late = old.finish(Ok(p.clone()), Ok(output));
            assert_eq!(late.encode_data().to_json(), json!({"status":"stale"}));
            assert_status(gate.begin(p.clone(), inventory()), BookStatus::Incomplete);
            let mut wrong = success(&sel, if committed_first { 2 } else { 0 });
            let state = if fields["action"] == "pause" { "paused" } else { "revoked" };
            wrong.grant_state = Some(state.into());
            let reply = stop.finish(Ok(p.clone()), Ok(scoped_output(wrong)));
            assert_eq!(reply.encode_data().to_json(), json!({"status":"stale"}));
            let read = scoped(&sel, "Review", CASES["work"].clone());
            assert_status(gate.begin(p, read), blocked);
        }
    }
}

#[test]
fn pause_or_revoke_interrupts_reads_even_if_cleanup_fails() {
    for (action, blocked) in [
        ("pause", BookStatus::Cancelled),
        ("revoke", BookStatus::Denied),
    ] {
        let (gate, p, sel) = active();
        let read = || scoped(&sel, "Review", CASES["work"].clone());
        let old = gate.begin(p.clone(), read()).unwrap();
        let mut fields = json!({"action":action});
        if action == "revoke" {
            fields["grant"] = CASES["source"].clone();
        }
        let stop = gate
            .begin(p.clone(), scoped(&sel, "Grant", fields))
            .unwrap();
        assert_status(gate.begin(p.clone(), inventory()), BookStatus::Incomplete);
        assert_status(old.checked(|| Ok(())), BookStatus::Stale);
        stop.finish(Ok(p.clone()), Err(BookStatus::Incomplete));
        assert_status(gate.begin(p.clone(), read()), blocked);
        if action == "revoke" {
            for retry in ["retry", "purge", "status"] {
                let wrong = scoped(&sel, "Grant", json!({"action":retry,"grant":id("other")}));
                assert_status(gate.begin(p.clone(), wrong), BookStatus::Denied);
            }
            let retry = scoped(
                &sel,
                "Grant",
                json!({"action":"retry","grant":id("source")}),
            );
            let mut ok = success(&sel, 1);
            ok.grant_state = Some("revoked".into());
            assert_eq!(run(&gate, &p, retry, scoped_output(ok)).revision, Some(2));
            assert_status(gate.begin(p.clone(), read()), BookStatus::Stale);
        }
        let review = Output::Review(evidence(&sel), vec![BookEntry::default()]);
        let late = old.finish(Ok(p), Ok(review));
        assert_eq!(late.status, BookStatus::Stale);
        assert!(late.entries.is_none());
    }
}

#[test]
fn revocation_never_resumes_a_paused_business() {
    let (gate, p, mut sel) = active();
    for (fields, status) in [
        (json!({"action":"pause"}), "paused"),
        (json!({"action":"revoke","grant":id("source")}), "revoked"),
    ] {
        let req = scoped(&sel, "Grant", fields);
        let mut reply = success(&sel, 1);
        reply.grant_state = Some(status.into());
        let completed = run(&gate, &p, req, scoped_output(reply));
        assert_eq!(completed.grant_state.as_deref(), Some("paused"));
        sel.revision = completed.revision.unwrap();
        let read = scoped(&sel, "Review", CASES["work"].clone());
        assert_status(gate.begin(p.clone(), read), BookStatus::Cancelled);
    }
}

#[test]
fn direct_authorization_requires_a_current_offer_for_the_exact_provider() {
    let (gate, p, mut sel) = active();
    let mut available = success(&sel, 0);
    available.features = Some(vec!["Grant".into()]);
    available.direct = Some(vec![BookSource::Brex]);
    let capabilities = || scoped(&sel, "Capabilities", json!({}));
    let offer = || run(&gate, &p, capabilities(), scoped_output(available.clone())).status;
    assert_eq!(offer(), BookStatus::Ok);
    let connect = |s: &Selection, source: &str| {
        scoped(s, "Grant", json!({"action":"connect","source":source}))
    };
    assert_status(
        gate.begin(p.clone(), connect(&sel, "ramp")),
        BookStatus::Unavailable,
    );
    let refresh = gate.begin(p.clone(), capabilities()).unwrap();
    refresh.finish(Ok(p.clone()), Err(BookStatus::Unavailable));
    assert_status(
        gate.begin(p.clone(), connect(&sel, "brex")),
        BookStatus::Unavailable,
    );
    assert_eq!(offer(), BookStatus::Ok);
    let consent = gate.begin(p.clone(), connect(&sel, "brex")).unwrap();
    consent.finish(Ok(p.clone()), Err(BookStatus::Cancelled));
    assert_status(
        gate.begin(p.clone(), connect(&sel, "brex")),
        BookStatus::Unavailable,
    );
    assert_eq!(offer(), BookStatus::Ok);
    let mut reply = success(&sel, 1);
    reply.grant_state = Some("active".into());
    reply.selection = Some(id("source"));
    let granted = run(&gate, &p, connect(&sel, "brex"), scoped_output(reply));
    assert_eq!(granted.selection, Some(id("source")));
    sel.revision = granted.revision.unwrap();
    assert_status(
        gate.begin(p, connect(&sel, "brex")),
        BookStatus::Unavailable,
    );
}

#[test]
fn failed_open_and_mismatched_deletion_never_transfer_authority() {
    let (gate, p, first) = active();
    let open_second = request("Open", json!({"business":id("other")}));
    let foreign = Output::Opened {
        business: Business {
            profile: profile("another"),
            selector: id("other"),
        },
        revision: 1,
        access: Access::Active,
    };
    assert_eq!(
        run(&gate, &p, open_second, foreign).status,
        BookStatus::Denied
    );
    let remove = |s: &Selection| scoped(s, "Delete", json!({}));
    assert_status(gate.begin(p.clone(), remove(&first)), BookStatus::Stale);
    let second = open(&gate, &p, "other");
    assert_eq!(
        run(&gate, &p, remove(&second), Output::Deleted(first)).status,
        BookStatus::Denied
    );
    let deleted = run(&gate, &p, remove(&second), Output::Deleted(second.clone()));
    assert_eq!(deleted.scope.as_ref(), Some(&second.scope));
    assert_status(gate.begin(p.clone(), remove(&second)), BookStatus::Stale);
    assert_status(
        gate.begin(p.clone(), request("Open", json!({"business":id("other")}))),
        BookStatus::Denied,
    );
    open(&gate, &p, "business");
}

#[test]
fn review_and_attestation_release_only_the_persisted_exact_job() {
    let (gate, p, sel) = active();
    for kind in ["first", "source", "daily", "weekly", "monthly", "manual"] {
        let mut job = CASES["work"].clone();
        job["check"] = json!(kind);
        let check = scoped(&sel, "Review", job);
        let out = Output::Review(evidence(&sel), vec![BookEntry::default()]);
        let reply = run(&gate, &p, check, out);
        assert_eq!(reply.count, Some(1));
        assert!(reply.entries.is_none() && reply.attestation.is_none());
    }
    for method in ["Evidence", "Review"] {
        let call = || scoped(&sel, method, CASES["work"].clone());
        let publish = |saved| {
            let out = if method == "Evidence" {
                Output::Evidence(saved)
            } else {
                let review = CASES["flow"].as_array().unwrap().iter()
                    .find(|r| r["method"] == "Review" && r["input"]["check"].is_null()).unwrap();
                Output::Review(saved, serde_json::from_value(review["reply"]["entries"].clone()).unwrap())
            };
            run(&gate, &p, call(), out)
        };
        for field in [
            "work", "attempt", "child", "version", "scope", "revision", "profile", "business",
            "outcome", "owner", "reference",
        ] {
            let mut proof = evidence(&sel);
            match field {
                "work" => proof.result.work = id("source"),
                "attempt" => proof.result.attempt = id("source"),
                "child" => proof.result.child = id("source"),
                "owner" => proof.result.owner = id("source"),
                "reference" => proof.result.reference = id("source"),
                "version" => proof.result.evidence_version += 1,
                "scope" => proof.selected.scope = id("source"),
                "revision" => proof.selected.revision += 1,
                "profile" => proof.selected.business.profile = profile("foreign"),
                "business" => proof.selected.business.selector = id("other"),
                _ => proof.result.outcome = "done".into(),
            }
            let reply = publish(proof);
            assert_eq!(reply.encode_data().to_json(), json!({"status":"stale"}));
        }
        let ok = publish(evidence(&sel));
        assert_eq!(ok.status, BookStatus::Ok);
        assert_eq!(ok.attestation.is_some(), method == "Evidence");
        assert_eq!(ok.entries.is_some(), method == "Review");
    }
    let mut forged = success(&sel, 0);
    forged.attestation = Some(BookAttestation::default());
    let denied = run(
        &gate,
        &p,
        scoped(&sel, "Capabilities", json!({})),
        scoped_output(forged),
    );
    assert_eq!(denied.status, BookStatus::Stale);
    let resolve = scoped(&sel, "Resolve", input("flow", "Resolve"));
    let permit = gate.begin(p.clone(), resolve).unwrap();
    let mut saved = evidence(&sel);
    permit.verify(&saved).unwrap();
    saved.result.owner = id("other");
    assert_status(permit.verify(&saved), BookStatus::Stale);
    let fake = permit.finish(Ok(p), Ok(Output::Evidence(saved)));
    assert_eq!(fake.encode_data().to_json(), json!({"status":"denied"}));
}

#[test]
fn absent_backends_never_report_success_or_offer_direct_access() {
    let (gate, p, sel) = active();
    let direct = scoped(&sel, "Grant", json!({"action":"connect","source":"brex"}));
    assert_status(gate.begin(p.clone(), direct), BookStatus::Unavailable);
    for (method, fields) in [
        ("Capabilities", json!({})),
        ("Grant", json!({"action":"status","grant":id("source")})),
        ("Evidence", CASES["work"].clone()),
        ("Receipts", json!({"action":"choose"})),
        ("Export", json!({"selection":id("source")})),
        ("Disconnect", json!({"selection":id("source")})),
        ("Delete", json!({})),
    ] {
        let permit = gate.begin(p.clone(), scoped(&sel, method, fields)).unwrap();
        let result = permit.dispatch();
        let reply = permit.finish(Ok(p.clone()), result);
        assert_eq!(reply.encode_data().to_json(), json!({"status":"unavailable"}));
    }
    preview(&gate, &p, &sel, "flow");
    let req = scoped(&sel, "ImportPreview", input("flow", "ImportPreview"));
    let permit = gate.begin(p.clone(), req).unwrap();
    assert_status(permit.dispatch(), BookStatus::Unavailable);
    let scope = VaultScope {
        business: sel.business,
        provider: BookSource::Brex,
        grant: id("source"),
    };
    let blob = |version| SealedGrant {
        scope: scope.clone(),
        version,
        nonce: [0; 12],
        ciphertext: vec![0; 3000],
    };
    assert_status(Grants.put(blob(1)), BookStatus::Unavailable);
    assert_status(Grants.read(&scope, 1), BookStatus::Unavailable);
    assert_status(Grants.rotate(&scope, 1, blob(2)), BookStatus::Unavailable);
    assert_status(Grants.purge(&scope, 1), BookStatus::Unavailable);
}

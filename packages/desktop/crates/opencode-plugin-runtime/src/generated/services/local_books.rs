//! Typed host bindings for the `LocalBooks` service.
//! Generated from crates/opencode-plugin-spec/contract.json by `cargo run -p opencode-plugin-spec -- --write`. Do not edit.

#![forbid(unsafe_code)]
#![allow(dead_code, unused_imports, clippy::too_many_arguments)]

use std::collections::BTreeMap;
use std::rc::Rc;

use opencode_plugin_spec as spec;
use rune_psychoscript::bridge::{HostCtx, Key, Val};
use rune_psychoscript::{Data, JsResult};

use crate::bindings::{
    Bytes, EncodeVal, Encoded, HostHandle, RecordWithRaw, TypedCompleter, arg_enum, arg_opt_enum,
    arg_opt_record, arg_opt_record_with_raw, arg_opt_str_vec, arg_opt_val, arg_record_vec,
    arg_record_with_raw, arg_rest_vals, check_method_half, check_service_half,
};
use crate::generated::records;
use crate::js::{
    arg_bool, arg_bytes, arg_decode, arg_f64, arg_i64, arg_opt_bool, arg_opt_bytes,
    arg_opt_f64, arg_opt_i64, arg_opt_str, arg_opt_u64, arg_str, arg_str_vec, arg_u64,
    arg_val, async_method, method,
};

pub const SERVICE: &str = "LocalBooks";
pub const HALVES: &[spec::Half] = &[spec::Half::Window];
pub const SIGNALS: &[&str] = &[];
pub const KEY_LIST_BUSINESSES_ASYNC: Key = Key::new("ListBusinessesAsync");
pub const KEY_CREATE_BUSINESS_ASYNC: Key = Key::new("CreateBusinessAsync");
pub const KEY_OPEN_ASYNC: Key = Key::new("OpenAsync");
pub const KEY_RECOVER_LEGACY_ASYNC: Key = Key::new("RecoverLegacyAsync");
pub const KEY_CAPABILITIES_ASYNC: Key = Key::new("CapabilitiesAsync");
pub const KEY_GRANT_ASYNC: Key = Key::new("GrantAsync");
pub const KEY_IMPORT_PREVIEW_ASYNC: Key = Key::new("ImportPreviewAsync");
pub const KEY_IMPORT_COMMIT_ASYNC: Key = Key::new("ImportCommitAsync");
pub const KEY_RECEIPTS_ASYNC: Key = Key::new("ReceiptsAsync");
pub const KEY_REVIEW_ASYNC: Key = Key::new("ReviewAsync");
pub const KEY_RESOLVE_ASYNC: Key = Key::new("ResolveAsync");
pub const KEY_EVIDENCE_ASYNC: Key = Key::new("EvidenceAsync");
pub const KEY_EXPORT_ASYNC: Key = Key::new("ExportAsync");
pub const KEY_DISCONNECT_ASYNC: Key = Key::new("DisconnectAsync");
pub const KEY_DELETE_ASYNC: Key = Key::new("DeleteAsync");

/// Typed host implementation trait for `LocalBooks`.
pub trait Service: 'static {
    /// List local choices before opening books.
    fn list_businesses_async(&self, ctx: &mut HostCtx<'_>, request: spec::BookRequest, done: TypedCompleter<spec::BookReply>) -> JsResult<()>;
    /// Create local books and return their selector.
    fn create_business_async(&self, ctx: &mut HostCtx<'_>, request: spec::BookCreate, done: TypedCompleter<spec::BookReply>) -> JsResult<()>;
    /// Open a listed or newly created business, invalidating the old scope.
    fn open_async(&self, ctx: &mut HostCtx<'_>, request: spec::BookOpen, done: TypedCompleter<spec::BookReply>) -> JsResult<()>;
    /// Inventory first. Import or remove a quarantined selection, or resume an interrupted confirmed retirement.
    fn recover_legacy_async(&self, ctx: &mut HostCtx<'_>, request: spec::BookRecover, done: TypedCompleter<spec::BookReply>) -> JsResult<()>;
    /// List usable features and verified direct routes at this revision. Offline import needs no direct route.
    fn capabilities_async(&self, ctx: &mut HostCtx<'_>, request: spec::BookScope, done: TypedCompleter<spec::BookReply>) -> JsResult<()>;
    /// Inspect or change native access. Only status is read-only. Connect requires a current offer and separate informed consent.
    fn grant_async(&self, ctx: &mut HostCtx<'_>, request: spec::BookGrant, done: TypedCompleter<spec::BookReply>) -> JsResult<()>;
    /// Preview a bounded selection locally.
    fn import_preview_async(&self, ctx: &mut HostCtx<'_>, request: spec::BookPreview, done: TypedCompleter<spec::BookReply>) -> JsResult<()>;
    /// Commit the exact reviewed picks once, advancing the revision.
    fn import_commit_async(&self, ctx: &mut HostCtx<'_>, request: spec::BookCommit, done: TypedCompleter<spec::BookReply>) -> JsResult<()>;
    /// Choose or release a grant to advance the revision. Scan reads local evidence.
    fn receipts_async(&self, ctx: &mut HostCtx<'_>, request: spec::BookReceipts, done: TypedCompleter<spec::BookReply>) -> JsResult<()>;
    /// Run a read-only local check for admitted work or read its saved review in the protected view.
    fn review_async(&self, ctx: &mut HostCtx<'_>, request: spec::BookReview, done: TypedCompleter<spec::BookReply>) -> JsResult<()>;
    /// Record a local review decision and advance the revision.
    fn resolve_async(&self, ctx: &mut HostCtx<'_>, request: spec::BookResolution, done: TypedCompleter<spec::BookReply>) -> JsResult<()>;
    /// Read the persisted result for this exact scope, work, attempt, child, owner, reference and evidence version.
    fn evidence_async(&self, ctx: &mut HostCtx<'_>, request: spec::BookWork, done: TypedCompleter<spec::BookReply>) -> JsResult<()>;
    /// Ask for a destination for reviewed entries.
    fn export_async(&self, ctx: &mut HostCtx<'_>, request: spec::BookSelection, done: TypedCompleter<spec::BookReply>) -> JsResult<()>;
    /// Stop using a source, advance the revision and keep the books.
    fn disconnect_async(&self, ctx: &mut HostCtx<'_>, request: spec::BookSelection, done: TypedCompleter<spec::BookReply>) -> JsResult<()>;
    /// Request separate native confirmation for this business and revision. Success retires the scope.
    fn delete_async(&self, ctx: &mut HostCtx<'_>, request: spec::BookScope, done: TypedCompleter<spec::BookReply>) -> JsResult<()>;
}

/// Registers all `LocalBooks` methods on `obj` using static keys after checking `half`.
pub fn register<S: Service>(ctx: &mut HostCtx<'_>, obj: Val, half: spec::Half, svc: Rc<S>) -> JsResult<()> {
    check_service_half(SERVICE, HALVES, half)?;
    let svc_0 = Rc::clone(&svc);
    async_method(ctx, obj, KEY_LIST_BUSINESSES_ASYNC.as_str(), move |ctx, args, done| {
        let p0 = arg_decode::<spec::BookRequest>(ctx, args, 0, "BookRequest")?;
        svc_0.list_businesses_async(ctx, p0, TypedCompleter::new(done))
    })?;
    let svc_1 = Rc::clone(&svc);
    async_method(ctx, obj, KEY_CREATE_BUSINESS_ASYNC.as_str(), move |ctx, args, done| {
        let p0 = arg_decode::<spec::BookCreate>(ctx, args, 0, "BookCreate")?;
        svc_1.create_business_async(ctx, p0, TypedCompleter::new(done))
    })?;
    let svc_2 = Rc::clone(&svc);
    async_method(ctx, obj, KEY_OPEN_ASYNC.as_str(), move |ctx, args, done| {
        let p0 = arg_decode::<spec::BookOpen>(ctx, args, 0, "BookOpen")?;
        svc_2.open_async(ctx, p0, TypedCompleter::new(done))
    })?;
    let svc_3 = Rc::clone(&svc);
    async_method(ctx, obj, KEY_RECOVER_LEGACY_ASYNC.as_str(), move |ctx, args, done| {
        let p0 = arg_decode::<spec::BookRecover>(ctx, args, 0, "BookRecover")?;
        svc_3.recover_legacy_async(ctx, p0, TypedCompleter::new(done))
    })?;
    let svc_4 = Rc::clone(&svc);
    async_method(ctx, obj, KEY_CAPABILITIES_ASYNC.as_str(), move |ctx, args, done| {
        let p0 = arg_decode::<spec::BookScope>(ctx, args, 0, "BookScope")?;
        svc_4.capabilities_async(ctx, p0, TypedCompleter::new(done))
    })?;
    let svc_5 = Rc::clone(&svc);
    async_method(ctx, obj, KEY_GRANT_ASYNC.as_str(), move |ctx, args, done| {
        let p0 = arg_decode::<spec::BookGrant>(ctx, args, 0, "BookGrant")?;
        svc_5.grant_async(ctx, p0, TypedCompleter::new(done))
    })?;
    let svc_6 = Rc::clone(&svc);
    async_method(ctx, obj, KEY_IMPORT_PREVIEW_ASYNC.as_str(), move |ctx, args, done| {
        let p0 = arg_decode::<spec::BookPreview>(ctx, args, 0, "BookPreview")?;
        svc_6.import_preview_async(ctx, p0, TypedCompleter::new(done))
    })?;
    let svc_7 = Rc::clone(&svc);
    async_method(ctx, obj, KEY_IMPORT_COMMIT_ASYNC.as_str(), move |ctx, args, done| {
        let p0 = arg_decode::<spec::BookCommit>(ctx, args, 0, "BookCommit")?;
        svc_7.import_commit_async(ctx, p0, TypedCompleter::new(done))
    })?;
    let svc_8 = Rc::clone(&svc);
    async_method(ctx, obj, KEY_RECEIPTS_ASYNC.as_str(), move |ctx, args, done| {
        let p0 = arg_decode::<spec::BookReceipts>(ctx, args, 0, "BookReceipts")?;
        svc_8.receipts_async(ctx, p0, TypedCompleter::new(done))
    })?;
    let svc_9 = Rc::clone(&svc);
    async_method(ctx, obj, KEY_REVIEW_ASYNC.as_str(), move |ctx, args, done| {
        let p0 = arg_decode::<spec::BookReview>(ctx, args, 0, "BookReview")?;
        svc_9.review_async(ctx, p0, TypedCompleter::new(done))
    })?;
    let svc_10 = Rc::clone(&svc);
    async_method(ctx, obj, KEY_RESOLVE_ASYNC.as_str(), move |ctx, args, done| {
        let p0 = arg_decode::<spec::BookResolution>(ctx, args, 0, "BookResolution")?;
        svc_10.resolve_async(ctx, p0, TypedCompleter::new(done))
    })?;
    let svc_11 = Rc::clone(&svc);
    async_method(ctx, obj, KEY_EVIDENCE_ASYNC.as_str(), move |ctx, args, done| {
        let p0 = arg_decode::<spec::BookWork>(ctx, args, 0, "BookWork")?;
        svc_11.evidence_async(ctx, p0, TypedCompleter::new(done))
    })?;
    let svc_12 = Rc::clone(&svc);
    async_method(ctx, obj, KEY_EXPORT_ASYNC.as_str(), move |ctx, args, done| {
        let p0 = arg_decode::<spec::BookSelection>(ctx, args, 0, "BookSelection")?;
        svc_12.export_async(ctx, p0, TypedCompleter::new(done))
    })?;
    let svc_13 = Rc::clone(&svc);
    async_method(ctx, obj, KEY_DISCONNECT_ASYNC.as_str(), move |ctx, args, done| {
        let p0 = arg_decode::<spec::BookSelection>(ctx, args, 0, "BookSelection")?;
        svc_13.disconnect_async(ctx, p0, TypedCompleter::new(done))
    })?;
    async_method(ctx, obj, KEY_DELETE_ASYNC.as_str(), move |ctx, args, done| {
        let p0 = arg_decode::<spec::BookScope>(ctx, args, 0, "BookScope")?;
        svc.delete_async(ctx, p0, TypedCompleter::new(done))
    })?;
    Ok(())
}

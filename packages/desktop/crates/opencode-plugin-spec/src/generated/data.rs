//! Data the host and plugins pass each other (part 1).
//! Generated from crates/opencode-plugin-spec/contract.json by `cargo run -p opencode-plugin-spec -- --write`. Do not edit.

#![allow(unused_imports)]

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::*;
use crate::{ColorSpec, impl_record};

/// A request in the host-selected desktop profile. Replaying an admitted operation returns stale. Conflicting work returns incomplete. Retry only after checking the result, with a new operation ID.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookRequest {
    /// Fresh random 128-bit identifier, 32 lowercase hexadecimal digits. Never reuse across operations.
    pub operation_id: String,
}
impl_record!(BookRequest, ["operationId"], [], []);

/// Start separate local books.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookCreate {
    /// Fresh random 128-bit identifier, 32 lowercase hexadecimal digits. Never reuse across operations.
    pub operation_id: String,
    /// Local display label only. Names never select a business.
    pub name: String,
}
impl_record!(BookCreate, ["operationId", "name"], [], []);

/// Choose a business from this profile's list.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookOpen {
    /// Fresh random 128-bit identifier, 32 lowercase hexadecimal digits. Never reuse across operations.
    pub operation_id: String,
    /// Opaque native selector.
    pub business: String,
}
impl_record!(BookOpen, ["operationId", "business"], [], []);

/// Only recovery can run while earlier local data is quarantined.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookRecover {
    /// Fresh random 128-bit identifier, 32 lowercase hexadecimal digits. Never reuse across operations.
    pub operation_id: String,
    /// Inventory first. Retirement requires confirmation in native UI.
    pub action: BookRecovery,
    /// Host inventory reference required after inventory.
    pub ticket: Option<String>,
    /// Explicit business selector required only for import.
    pub destination: Option<String>,
}
impl_record!(BookRecover, ["operationId", "action", "ticket", "destination"], [], []);

/// The active host selection. Requests fail before access and at completion if this changes.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookScope {
    /// Fresh random 128-bit identifier, 32 lowercase hexadecimal digits. Never reuse across operations.
    pub operation_id: String,
    /// Opaque handle returned by Open. Carries no authority.
    pub scope: String,
    /// Expected current revision, a positive safe integer. Each successful mutation advances it by one.
    pub revision: i64,
}
impl_record!(BookScope, ["operationId", "scope", "revision"], [], []);

/// Inspect or change a native grant. No credentials enter the plugin.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookGrant {
    /// Fresh random 128-bit identifier, 32 lowercase hexadecimal digits. Never reuse across operations.
    pub operation_id: String,
    /// Opaque handle returned by Open. Carries no authority.
    pub scope: String,
    /// Expected current revision, a positive safe integer. Each successful mutation advances it by one.
    pub revision: i64,
    /// Pause and resume apply to the active business.
    pub action: BookGrantAction,
    /// Requested source for direct authorization.
    pub source: Option<BookSource>,
    /// Opaque reference to an existing grant.
    pub grant: Option<String>,
}
impl_record!(BookGrant, ["operationId", "scope", "revision", "action", "source", "grant"], [], []);

/// Explicit manual CSV headers and conventions. Use one amount column or a debit and credit pair.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookMapping {
    /// Date header.
    pub date: String,
    /// Merchant or description header.
    pub merchant: String,
    /// Currency header.
    pub currency: String,
    /// Account header for matching the selection.
    pub account: Option<String>,
    /// Company header for matching the selection.
    pub company: Option<String>,
    /// Source record identifier header.
    pub id: Option<String>,
    /// Explicit date convention.
    pub calendar: String,
    /// Explicit decimal separator.
    pub radix: String,
    /// Explicit charge convention.
    pub sign: String,
    /// One signed amount header.
    pub amount: Option<String>,
    /// Debit header for expense lines.
    pub debit: Option<String>,
    /// Credit header for expense lines.
    pub credit: Option<String>,
}
impl_record!(BookMapping, ["date", "merchant", "currency", "account", "company", "id", "calendar", "radix", "sign", "amount", "debit", "credit"], [], []);

/// Preview a checked file or an eligible direct source. The host resolves the business and confirms any missing account selection.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookPreview {
    /// Fresh random 128-bit identifier, 32 lowercase hexadecimal digits. Never reuse across operations.
    pub operation_id: String,
    /// Opaque handle returned by Open. Carries no authority.
    pub scope: String,
    /// Expected current revision, a positive safe integer. Each successful mutation advances it by one.
    pub revision: i64,
    /// Statement format, independent of direct access.
    pub source: BookSource,
    /// Selected month as YYYY-MM.
    pub period: String,
    /// Opaque company selector, supplied with account and role.
    pub company: Option<String>,
    /// Opaque local account selector.
    pub account: Option<String>,
    /// Selected account role.
    pub role: Option<String>,
    /// Optional opaque cardholder selector for a card account.
    pub cardholder: Option<String>,
    /// Opaque native file grant. Omit both grants to open the native picker.
    pub file_grant: Option<String>,
    /// Existing authorized direct grant. Omit for offline import.
    pub grant: Option<String>,
    /// Required only for manual files. Named sources use their reviewed profile.
    pub mapping: Option<BookMapping>,
}
impl_record!(BookPreview, ["operationId", "scope", "revision", "source", "period", "company", "account", "role", "cardholder", "fileGrant", "grant", "mapping"], [], []);

/// One explicit decision from the active statement preview.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookPick {
    /// Opaque row reference within this preview.
    pub row_ref: String,
    /// Add new rows. Review duplicate candidates, corrections and settlements before selecting them.
    pub decision: String,
}
impl_record!(BookPick, ["rowRef", "decision"], [], []);

/// Consume one native preview at its exact revision. The host validates every pick again before saving.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookCommit {
    /// Fresh random 128-bit identifier, 32 lowercase hexadecimal digits. Never reuse across operations.
    pub operation_id: String,
    /// Opaque handle returned by Open. Carries no authority.
    pub scope: String,
    /// Expected current revision, a positive safe integer. Each successful mutation advances it by one.
    pub revision: i64,
    /// Opaque reference to this preview.
    pub selection: String,
    /// Unique row decisions. Rejected, superseded and replayed rows cannot be selected.
    #[serde(deserialize_with = "crate::lenient::seq")]
    pub picks: Vec<BookPick>,
}
impl_record!(BookCommit, ["operationId", "scope", "revision", "selection", "picks"], [], []);

/// A host-owned selection at the expected revision.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookSelection {
    /// Fresh random 128-bit identifier, 32 lowercase hexadecimal digits. Never reuse across operations.
    pub operation_id: String,
    /// Opaque handle returned by Open. Carries no authority.
    pub scope: String,
    /// Expected current revision, a positive safe integer. Each successful mutation advances it by one.
    pub revision: i64,
    /// Opaque reviewed selection or source reference specific to the operation.
    pub selection: String,
}
impl_record!(BookSelection, ["operationId", "scope", "revision", "selection"], [], []);

/// Native receipt access.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookReceipts {
    /// Fresh random 128-bit identifier, 32 lowercase hexadecimal digits. Never reuse across operations.
    pub operation_id: String,
    /// Opaque handle returned by Open. Carries no authority.
    pub scope: String,
    /// Expected current revision, a positive safe integer. Each successful mutation advances it by one.
    pub revision: i64,
    /// Choose a directory, read through its grant or release it.
    pub action: String,
    /// Existing receipt grant for scan or release.
    pub grant: Option<String>,
}
impl_record!(BookReceipts, ["operationId", "scope", "revision", "action", "grant"], [], []);

/// The exact admitted local job. The host checks these references against the saved result.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookWork {
    /// Fresh random 128-bit identifier, 32 lowercase hexadecimal digits. Never reuse across operations.
    pub operation_id: String,
    /// Opaque handle returned by Open. Carries no authority.
    pub scope: String,
    /// Expected current revision, a positive safe integer. Each successful mutation advances it by one.
    pub revision: i64,
    /// Opaque work reference.
    pub work: String,
    /// Opaque attempt reference.
    pub attempt: String,
    /// Opaque reference to the admitted child.
    pub child: String,
    /// Opaque reference to the admitted owner.
    pub owner: String,
    /// Opaque result reference bound to this admission.
    pub reference: String,
    /// Expected version of the protected evidence.
    pub evidence_version: i64,
}
impl_record!(BookWork, ["operationId", "scope", "revision", "work", "attempt", "child", "owner", "reference", "evidenceVersion"], [], []);

/// Open saved local evidence or request a read-only check for the admitted child. Only the host determines the result.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookReview {
    /// Fresh random 128-bit identifier, 32 lowercase hexadecimal digits. Never reuse across operations.
    pub operation_id: String,
    /// Opaque handle returned by Open. Carries no authority.
    pub scope: String,
    /// Expected current revision, a positive safe integer. Each successful mutation advances it by one.
    pub revision: i64,
    /// Opaque work reference.
    pub work: String,
    /// Opaque attempt reference.
    pub attempt: String,
    /// Opaque reference to the admitted child.
    pub child: String,
    /// Opaque reference to the admitted owner.
    pub owner: String,
    /// Opaque result reference bound to this admission.
    pub reference: String,
    /// Expected version of the protected evidence.
    pub evidence_version: i64,
    /// Omit to open the protected review. A check saves evidence for this job and returns only a count, leaving the books revision unchanged.
    pub check: Option<String>,
}
impl_record!(BookReview, ["operationId", "scope", "revision", "work", "attempt", "child", "owner", "reference", "evidenceVersion", "check"], [], []);

/// Apply one local review decision.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookResolution {
    /// Fresh random 128-bit identifier, 32 lowercase hexadecimal digits. Never reuse across operations.
    pub operation_id: String,
    /// Opaque handle returned by Open. Carries no authority.
    pub scope: String,
    /// Expected current revision, a positive safe integer. Each successful mutation advances it by one.
    pub revision: i64,
    /// Opaque work reference.
    pub work: String,
    /// Opaque attempt reference.
    pub attempt: String,
    /// Opaque reference to the admitted child.
    pub child: String,
    /// Opaque reference to the admitted owner.
    pub owner: String,
    /// Opaque result reference bound to this admission.
    pub reference: String,
    /// Expected version of the protected evidence.
    pub evidence_version: i64,
    /// Opaque decision reference.
    pub selection: String,
    /// Local decision only.
    pub decision: String,
}
impl_record!(BookResolution, ["operationId", "scope", "revision", "work", "attempt", "child", "owner", "reference", "evidenceVersion", "selection", "decision"], [], []);

/// A business in the active profile.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookBusiness {
    /// Opaque selector.
    pub business: String,
    /// Private display label for this local view only.
    pub name: String,
}
impl_record!(BookBusiness, ["business", "name"], [], []);

/// Verified by the host against the persisted result in the returned scope and revision.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookAttestation {
    /// Saved work reference.
    pub work: String,
    /// Saved attempt reference.
    pub attempt: String,
    /// Saved child reference.
    pub child: String,
    /// Saved owner reference.
    pub owner: String,
    /// Saved result reference.
    pub reference: String,
    /// Saved version.
    pub evidence_version: i64,
    /// A verified check can still have incomplete source coverage.
    pub outcome: String,
}
impl_record!(BookAttestation, ["work", "attempt", "child", "owner", "reference", "evidenceVersion", "outcome"], [], []);

/// Private local view data. Reviews and actionable preview rows have selectors. Rejections carry only row, state and reason.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookEntry {
    /// Opaque row reference, used as rowRef in a pick.
    pub selection: Option<String>,
    /// Local accounting date.
    pub date: Option<String>,
    /// Untrusted plain text.
    pub description: Option<String>,
    /// Signed minor units.
    pub amount_minor: Option<i64>,
    /// Currency code.
    pub currency: Option<String>,
    /// Positive source row number for previews.
    pub row: Option<i64>,
    /// Host classification for previews.
    pub state: Option<String>,
    /// Short local rejection code.
    pub reason: Option<String>,
    /// Local transaction kind.
    pub kind: Option<String>,
    /// Posting status.
    pub status: Option<String>,
}
impl_record!(BookEntry, ["selection", "date", "description", "amountMinor", "currency", "row", "state", "reason", "kind", "status"], [], []);

/// LocalBooks. Failures contain only status and, for interrupted cleanup, recovery metadata.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookReply {
    /// Closed outcome code.
    pub status: BookStatus,
    /// Private choices for list and recovery.
    #[serde(default, deserialize_with = "crate::lenient::opt_seq")]
    pub businesses: Option<Vec<BookBusiness>>,
    /// Selected or created business.
    pub business: Option<String>,
    /// Host selection, replaced on each open.
    pub scope: Option<String>,
    /// Current committed version.
    pub revision: Option<i64>,
    /// Recovery gate, also returned on interruption.
    pub recovery: Option<String>,
    /// Opaque recovery reference.
    pub ticket: Option<String>,
    /// Implemented operations only. Missing features are unavailable.
    #[serde(default, deserialize_with = "crate::lenient::opt_seq")]
    pub features: Option<Vec<String>>,
    /// Available file formats, including manual when supported. File coverage is always partial.
    #[serde(default, deserialize_with = "crate::lenient::opt_seq")]
    pub imports: Option<Vec<BookSource>>,
    /// Only currently verified eligible direct routes.
    #[serde(default, deserialize_with = "crate::lenient::opt_seq")]
    pub direct: Option<Vec<BookSource>>,
    /// Pending revocation prevents reads and refresh.
    pub grant_state: Option<String>,
    /// Opaque reference for the next scoped action.
    pub selection: Option<String>,
    /// Safe item count. At commit this is the number added plus the number updated.
    pub count: Option<i64>,
    /// Rejected item count.
    pub rejected: Option<i64>,
    /// Rows updated at commit.
    pub updated: Option<i64>,
    /// Rows skipped as replays.
    pub replayed: Option<i64>,
    /// Verified sign convention for the preview.
    pub sign: Option<String>,
    /// A blocked preview cannot be committed.
    pub blocked: Option<bool>,
    /// Private preview or review rows only.
    #[serde(default, deserialize_with = "crate::lenient::opt_seq")]
    pub entries: Option<Vec<BookEntry>>,
    /// Host-verified Evidence result only.
    pub attestation: Option<BookAttestation>,
}
impl_record!(BookReply, ["status", "businesses", "business", "scope", "revision", "recovery", "ticket", "features", "imports", "direct", "grantState", "selection", "count", "rejected", "updated", "replayed", "sign", "blocked", "entries", "attestation"], [], []);

/// Offsets from the parent's edges for an out-of-flow node. Give one or two per axis.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiPin {
    /// From the left edge.
    pub left: Option<f64>,
    /// From the top edge.
    pub top: Option<f64>,
    /// From the right edge.
    pub right: Option<f64>,
    /// From the bottom edge.
    pub bottom: Option<f64>,
}
impl_record!(UiPin, ["left", "top", "right", "bottom"], [], []);

/// One item of `ui.segmented`.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiSegmentedItem {
    /// What `onChange` receives.
    pub id: String,
    /// Its optional icon.
    pub icon: Option<String>,
    /// Its label, accessible name, and tooltip.
    pub label: String,
    /// Its element's key. Defaults to `id`.
    pub key: Option<String>,
}
impl_record!(UiSegmentedItem, ["id", "icon", "label", "key"], [], []);

/// One option of `ui.select`.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiSelectOption {
    /// What `onChange` receives in `event.value`.
    pub value: String,
    /// The option's visible text.
    pub label: String,
}
impl_record!(UiSelectOption, ["value", "label"], [], []);

/// The room the window keeps for its own buttons at the two ends of its top edge, in points. A whole-window page keeps its own top-left and top-right controls clear of them.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowInsets {
    /// From the window's left edge to the end of its buttons there: the macOS traffic lights, or caption buttons mirrored to the left. 0 without any, in full screen, and where the system draws the window's frame.
    pub left: f64,
    /// From the window's right edge to the start of its buttons there: the Windows caption buttons, or a Linux frame's. 0 without any, in full screen, and where the system draws the window's frame.
    pub right: f64,
}
impl_record!(WindowInsets, ["left", "right"], [], []);

/// The panels' shared file sidebar.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PanelSidebarInfo {
    /// It shows.
    pub opened: bool,
    /// Its width in points.
    pub width: f64,
    /// The edge of the panel it sits on. With `end`, the toggle is at the panel's top end corner: leave it room at the end of a header or toolbar under it, not at the start.
    pub side: PanelSidebarSide,
}
impl_record!(PanelSidebarInfo, ["opened", "width", "side"], [], []);

/// The interface language.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocaleInfo {
    /// The app's id for it, such as `"de"` or `"zht"`: the name of its catalog file, `locales/<id>.json`.
    pub id: String,
    /// Its BCP 47 tag, such as `"de-DE"` or `"zh-Hant"`.
    pub tag: String,
    /// Its name in itself, such as `"Deutsch"`.
    pub name: String,
    /// Which way it reads.
    pub direction: TextDirection,
}
impl_record!(LocaleInfo, ["id", "tag", "name", "direction"], [], []);

/// How `I18n.Number` writes a number.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NumberFormat {
    /// Defaults to `decimal`.
    pub style: Option<NumberStyle>,
    /// Defaults to `standard`.
    pub notation: Option<NumberNotation>,
    /// An ISO 4217 code for `currency`. Defaults to `"USD"`.
    pub currency: Option<String>,
    /// The most fraction digits. Defaults to 3 for `decimal`, 2 for `currency`, 0 for `percent` and `compact`.
    pub max_fraction: Option<i64>,
    /// For `currency`, formats with the interface language's localized currency pattern (such as `1.234,50 $` or `1,84 USD`) instead of prefixing the narrow currency symbol. Defaults to false.
    pub locale_pattern: Option<bool>,
}
impl_record!(NumberFormat, ["style", "notation", "currency", "maxFraction", "localePattern"], [], []);

/// A session's token counts at its last step.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionUsage {
    /// Input tokens.
    pub input: i64,
    /// Output tokens.
    pub output: i64,
    /// Reasoning tokens.
    pub reasoning: i64,
    /// Tokens read from the cache.
    pub cache_read: i64,
    /// Tokens written to the cache.
    pub cache_write: i64,
}
impl_record!(SessionUsage, ["input", "output", "reasoning", "cacheRead", "cacheWrite"], [], []);

/// A session as the app holds it.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    /// The session id.
    pub id: String,
    /// The key of the server that owns it: a `ServerInfo.key`, `local` for the app's own server.
    pub server_id: String,
    /// Its workspace folder.
    pub directory: String,
    /// Its title.
    pub title: String,
    /// The parent session of a subagent's session.
    pub parent_id: Option<String>,
    /// The project it belongs to. `null | undefined` for a folder outside any project.
    pub project_id: Option<String>,
    /// The agent it runs with, such as `build`.
    pub agent: Option<String>,
    /// The model variant it runs with, such as `high`. `null | undefined` for the model's default.
    pub variant: Option<String>,
    /// A turn is running.
    pub busy: bool,
    /// Changes whenever anything here does: put it in a memo's version.
    pub version: i64,
    /// Changes when its newest messages or its inbox's waiting input do, not as older ones are read or the reader scrolls: the version for a read of its newest messages.
    pub messages_version: i64,
    /// What it cost in USD, its subagents' sessions included.
    pub cost: f64,
    /// Token counts at the last step with tokens.
    pub usage: Option<SessionUsage>,
    /// The provider of the step `usage` came from.
    pub usage_provider_id: Option<String>,
    /// The model of the step `usage` came from.
    pub usage_model_id: Option<String>,
    /// The id of the message `usage` came from: the last step with tokens after the last finished compaction and before a staged revert.
    pub usage_message_id: Option<String>,
    /// The oldest message Desktop's timeline would hold: its first read on opening the session, a page of 20 per approach of the top since, and every message after. `usage` and the Context tab's counts come from these messages, as Desktop's do. Empty while that is not known yet; `null | undefined` before this window opened the session (every message counts).
    pub window_start: Option<String>,
    /// When the message `usage` came from was created, in milliseconds since the Unix epoch.
    pub usage_created: Option<f64>,
    /// The provider of the model the session runs with.
    pub provider_id: Option<String>,
    /// The model the session runs with.
    pub model_id: Option<String>,
    /// When it was created, in milliseconds since the Unix epoch.
    pub created: Option<f64>,
    /// When it last changed, in milliseconds since the Unix epoch.
    pub updated: Option<f64>,
    /// How many messages the app holds for it. `null | undefined` before it has read them.
    pub messages: Option<i64>,
    /// The HTTP status code of the session's last assistant message failure, when it failed with one (such as 402 or 429).
    pub last_error_status: Option<i64>,
    /// Detailed session state distinguishing `waiting-permission`, `waiting-question`, `busy`, `error`, and `idle`.
    pub status: Option<SessionStatus>,
}
impl_record!(Session, ["id", "serverId", "directory", "title", "parentId", "projectId", "agent", "variant", "busy", "version", "messagesVersion", "cost", "usage", "usageProviderId", "usageModelId", "usageMessageId", "windowStart", "usageCreated", "providerId", "modelId", "created", "updated", "messages", "lastErrorStatus", "status"], [], []);

/// A model as the server's catalog names it.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelInfo {
    /// The provider's name. `null | undefined` when the catalog does not list the provider.
    pub provider_name: Option<String>,
    /// The model's name. `null | undefined` when the catalog does not list it.
    pub model_name: Option<String>,
    /// Its context window in tokens.
    pub context_limit: Option<i64>,
    /// Its output limit in tokens.
    pub output_limit: Option<i64>,
    /// Any of its token prices is above zero.
    pub paid: Option<bool>,
}
impl_record!(ModelInfo, ["providerName", "modelName", "contextLimit", "outputLimit", "paid"], [], []);

/// An entry in the host's model catalog (`Models.List`).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelEntry {
    /// The provider id.
    pub provider_id: String,
    /// The model id.
    pub model_id: String,
    /// Its display name.
    pub name: String,
    /// The provider's display name.
    pub provider_name: Option<String>,
    /// The provider's integration id, when connected through an integration.
    pub integration: Option<String>,
    /// Whether the model is marked free.
    pub free: bool,
    /// Whether any of its token prices is above zero.
    pub paid: bool,
}
impl_record!(ModelEntry, ["providerId", "modelId", "name", "providerName", "integration", "free", "paid"], [], []);

/// A short inline annotation a plugin attaches to a model row in the model picker (`Models.SetBadges`).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelBadge {
    /// The provider id.
    pub provider_id: String,
    /// The model id.
    pub model_id: String,
    /// Short text shown beside the model name and in its effort flyout.
    pub label: String,
    /// Emphasizes the annotation in danger ink (for example, a reached limit or blocked model).
    pub critical: Option<bool>,
    /// Remaining budget in US dollars when the annotation represents a spending cap; used by the composer model trigger when low.
    pub left: Option<f64>,
}
impl_record!(ModelBadge, ["providerId", "modelId", "label", "critical", "left"], [], []);

/// One OpenCode Go allowance window (`rolling`, `weekly`, or `monthly`).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GoUsageWindow {
    /// Percentage of the window used (0..100).
    pub percent: f64,
    /// Whether requests are currently rate-limited by this window.
    pub limited: bool,
    /// Unix timestamp in milliseconds when the window resets.
    pub resets_at: i64,
}
impl_record!(GoUsageWindow, ["percent", "limited", "resetsAt"], [], []);

/// OpenCode Go allowance windows published to the model picker header (`Models.SetGoUsage`).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GoUsage {
    /// The 5-hour rolling window.
    pub rolling: GoUsageWindow,
    /// The weekly window.
    pub weekly: GoUsageWindow,
    /// The monthly window.
    pub monthly: GoUsageWindow,
}
impl_record!(GoUsage, ["rolling", "weekly", "monthly"], [], []);

/// The model selected in the composer.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComposerModel {
    /// The provider id.
    pub provider_id: String,
    /// The model id.
    pub model_id: String,
    /// Its display name.
    pub name: String,
    /// The selected model variant, such as `high`, or `null | undefined` for the model's default.
    pub variant: Option<String>,
}
impl_record!(ComposerModel, ["providerId", "modelId", "name", "variant"], [], []);

/// A cached server read.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Resource {
    /// Its state.
    pub status: ResourceStatus,
    /// The answer as JSON, when it is JSON and the read didn't ask for `items`.
    pub json: Option<Value>,
    /// For a read that asked for them, the items its answer lists (`{ "data": [...] }` or `[...]`), split off the UI thread; `json` is the rest of the answer then.
    #[serde(default, deserialize_with = "crate::lenient::opt_seq")]
    pub items: Option<Vec<ResourceItem>>,
    /// The answer as text.
    pub text: Option<String>,
    /// Why it failed.
    pub error: Option<String>,
    /// Changes with every new answer: put it in a memo's version.
    pub generation: i64,
}
impl_record!(Resource, ["status", "json", "items", "text", "error", "generation"], [], []);

/// One item a read's answer lists.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResourceItem {
    /// Its `id`.
    pub id: String,
    /// Its `type`.
    pub kind: String,
    /// Its `time.created`.
    pub created: Option<f64>,
    /// Its JSON.
    pub text: String,
}
impl_record!(ResourceItem, ["id", "kind", "created", "text"], [], []);

/// A server's answer.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerResponse {
    /// A 2xx status.
    pub ok: bool,
    /// The HTTP status. 0 when nothing answered.
    pub status: i64,
    /// The body as JSON, when it is JSON.
    pub json: Option<Value>,
    /// The body as text.
    pub text: String,
    /// Why it failed.
    pub error: Option<String>,
}
impl_record!(ServerResponse, ["ok", "status", "json", "text", "error"], [], []);

/// One event from the server's event stream.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerEvent {
    /// The event type, such as `"session.updated"`.
    pub r#type: String,
    /// The event's payload.
    pub data: Value,
    /// The key of the server that sent it: a `ServerInfo.key`, `local` for the app's own server.
    pub server_id: String,
    /// Alias for `serverId`, populated on multi-server `Server.OnEvent` subscriptions.
    pub server: Option<String>,
    /// The workspace folder it concerns.
    pub directory: Option<String>,
}
impl_record!(ServerEvent, ["type", "data", "serverId", "server", "directory"], [], []);

/// Options for `App.*Data*Async` confined plugin storage calls.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DataFileOptions {
    /// When true, scope to `App.TempDir()` instead of `App.PluginDataDir()`.
    pub temp: Option<bool>,
    /// When true (default for writes), create missing parent folders inside the plugin's directory.
    pub create_dirs: Option<bool>,
}
impl_record!(DataFileOptions, ["temp", "createDirs"], [], []);

/// Geometry and scale of one connected OS display.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayInfo {
    /// Human-readable monitor name, when reported by the OS.
    pub name: Option<String>,
    /// Display origin X coordinate.
    pub x: f64,
    /// Display origin Y coordinate.
    pub y: f64,
    /// Display width.
    pub width: f64,
    /// Display height.
    pub height: f64,
    /// Usable work-area origin X (excluding taskbar/dock/menu bar).
    pub work_x: f64,
    /// Usable work-area origin Y.
    pub work_y: f64,
    /// Usable work-area width.
    pub work_width: f64,
    /// Usable work-area height.
    pub work_height: f64,
    /// DPI scale factor (physical pixels per logical point).
    pub scale: f64,
    /// True for the primary OS display.
    pub primary: bool,
}
impl_record!(DisplayInfo, ["name", "x", "y", "width", "height", "workX", "workY", "workWidth", "workHeight", "scale", "primary"], [], []);

/// Position and content size of the owning parent window.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowBounds {
    /// Outer frame X coordinate.
    pub x: f64,
    /// Outer frame Y coordinate.
    pub y: f64,
    /// Content width.
    pub width: f64,
    /// Content height.
    pub height: f64,
    /// DPI scale factor.
    pub scale: f64,
}
impl_record!(WindowBounds, ["x", "y", "width", "height", "scale"], [], []);

/// A server the app lists.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerInfo {
    /// Its key: `local` for the app's own server, `<plugin>:<id>` for a contributed server, or the address of a server added by address.
    pub key: String,
    /// Its display name.
    pub name: String,
    /// Its badge, such as `"SSH"`.
    pub label: Option<String>,
    /// Where it stands.
    pub state: ServerState,
    /// It runs on this machine.
    pub is_local: bool,
    /// This window works with it now: the server of the session or draft it shows, or of its Home.
    pub current: bool,
    /// The version it reported.
    pub version: Option<String>,
}
impl_record!(ServerInfo, ["key", "name", "label", "state", "isLocal", "current", "version"], [], []);

/// A server's latest health check.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerHealth {
    /// It answered.
    pub healthy: bool,
    /// The version it reported.
    pub version: Option<String>,
    /// This app does not support that version.
    pub incompatible: Option<bool>,
    /// A check is in flight.
    pub checking: Option<bool>,
}
impl_record!(ServerHealth, ["healthy", "version", "incompatible", "checking"], [], []);

/// How to reach a ready server.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerEndpoint {
    /// The base URL.
    pub url: String,
    /// The HTTP basic password. The user name is always `opencode`.
    pub password: Option<String>,
}
impl_record!(ServerEndpoint, ["url", "password"], [], []);

/// One server a server source lists. Its key is `<plugin>:<id>`.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerEntry {
    /// The entry's id within the source.
    pub id: String,
    /// The display name.
    pub name: String,
    /// A short badge after the name, such as `"WSL"`.
    pub label: Option<String>,
    /// Where it stands.
    pub state: ServerState,
    /// False keeps it out of the app's server list. Settings still shows it. Defaults to true.
    pub listed: Option<bool>,
    /// The plugin keeps it reachable, as an SSH tunnel does: while the app checks a new endpoint, it shows a connecting spinner, not an unknown dot. Defaults to false.
    pub managed: Option<bool>,
    /// Its endpoint, once `ready`.
    pub http: Option<ServerEndpoint>,
}
impl_record!(ServerEntry, ["id", "name", "label", "state", "listed", "managed", "http"], [], []);

/// HTTP basic credentials.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BasicAuth {
    /// The user name.
    pub user: String,
    /// The password.
    pub password: String,
}
impl_record!(BasicAuth, ["user", "password"], [], []);

/// An HTTP request.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpRequest {
    /// The URL.
    pub url: String,
    /// Defaults to GET.
    pub method: Option<HttpMethod>,
    /// Request headers.
    pub headers: Option<BTreeMap<String, String>>,
    /// A text body.
    pub body: Option<String>,
    /// A JSON body, instead of `body`. Sets the content type.
    pub json: Option<Value>,
    /// Sends `Authorization: Basic`.
    pub basic_auth: Option<BasicAuth>,
    /// Seconds before it gives up. Defaults to 30.
    pub timeout: Option<f64>,
    /// How to decode the response body: `"text"` (default) or `"bytes"` (returns `bytes` `Uint8Array`, up to 64 MiB).
    pub response_type: Option<HttpResponseType>,
}
impl_record!(HttpRequest, ["url", "method", "headers", "body", "json", "basicAuth", "timeout", "responseType"], [], ["bytes"]);

/// An HTTP answer.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpResponse {
    /// A 2xx status.
    pub ok: bool,
    /// The HTTP status. 0 when nothing answered.
    pub status: i64,
    /// Response headers, with lowercase names.
    pub headers: BTreeMap<String, String>,
    /// The body as text.
    pub text: String,
    /// The body as JSON, when it is JSON.
    pub json: Option<Value>,
    /// Why it failed.
    pub error: Option<String>,
}
impl_record!(HttpResponse, ["ok", "status", "headers", "text", "json", "error"], [], ["bytes"]);

/// A process to start.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessSpec {
    /// The program, as a path or a name on PATH.
    pub program: String,
    /// Its arguments, passed as they are, without a shell.
    #[serde(default, deserialize_with = "crate::lenient::opt_seq")]
    pub args: Option<Vec<String>>,
    /// Variables to add to the app's environment.
    pub env: Option<BTreeMap<String, String>>,
    /// Its working folder.
    pub cwd: Option<String>,
    /// Written to its stdin first. Stdin then closes unless `keepStdin` is set.
    pub stdin: Option<String>,
    /// Keeps stdin open for `Write`.
    pub keep_stdin: Option<bool>,
    /// Seconds before the host kills it.
    pub timeout: Option<f64>,
    /// How it encodes its output. Defaults to UTF-8, or UTF-16LE when its first output reads as that.
    pub encoding: Option<TextEncoding>,
    /// Sends stderr to a file rather than a pipe, read back as one `stderr` chunk as it exits: for programs that never exit after writing to a stderr pipe, as Windows' OpenSSH does after a failure.
    pub stderr_file: Option<bool>,
    /// When true, the child process is detached and is not killed when the plugin disposes or the app quits.
    pub detached: Option<bool>,
}
impl_record!(ProcessSpec, ["program", "args", "env", "cwd", "stdin", "keepStdin", "timeout", "encoding", "stderrFile", "detached"], [], []);

/// How a process ended.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessExit {
    /// Its exit code, when it has one.
    pub code: Option<i64>,
    /// Why it could not start.
    pub error: Option<String>,
    /// Its timeout killed it.
    pub timed_out: bool,
    /// `Kill`, or the plugin going away, ended it.
    pub killed: bool,
}
impl_record!(ProcessExit, ["code", "error", "timedOut", "killed"], [], []);

/// A finished process and all its output.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessOutput {
    /// It ran and exited with 0.
    pub ok: bool,
    /// Its exit code.
    pub code: Option<i64>,
    /// Everything it wrote to stdout.
    pub stdout: String,
    /// Everything it wrote to stderr.
    pub stderr: String,
    /// Why it could not start.
    pub error: Option<String>,
    /// Its timeout killed it.
    pub timed_out: bool,
}
impl_record!(ProcessOutput, ["ok", "code", "stdout", "stderr", "error", "timedOut"], [], ["stdoutBytes", "stderrBytes"]);

/// A button on a toast.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToastAction {
    /// The button's label.
    pub label: String,
    /// Shows this path in the system's file manager.
    pub reveal_path: Option<String>,
    /// Opens this URL in the system's browser.
    pub open_url: Option<String>,
    /// Its look: `primary` (the default) or `secondary`.
    pub variant: Option<ToastActionVariant>,
}
impl_record!(ToastAction, ["label", "revealPath", "openUrl", "variant"], ["run"], []);

/// What a toast shows.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToastSpec {
    /// The headline.
    pub title: String,
    /// More detail under the title.
    pub description: Option<String>,
    /// The tone. Defaults to `default`.
    pub variant: Option<ToastVariant>,
    /// An icon before the title.
    pub icon: Option<String>,
    /// Seconds before it closes. Ignored when `persistent`. Defaults to 5.
    pub duration: Option<f64>,
    /// Stays until the user or `Dismiss` closes it.
    pub persistent: Option<bool>,
    /// Buttons, in order.
    #[serde(default, deserialize_with = "crate::lenient::opt_seq")]
    pub actions: Option<Vec<ToastAction>>,
}
impl_record!(ToastSpec, ["title", "description", "variant", "icon", "duration", "persistent", "actions"], [], []);

/// Where to open one of this plugin's popovers.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PopoverOpenSpec {
    /// The popover's id, from `ctx.AddPopover`.
    pub id: String,
    /// The `key` of the element it opens beside (optional when `x` and `y` are given).
    pub anchor_key: Option<String>,
    /// Viewport X coordinate in points when anchoring without `anchorKey`.
    pub x: Option<f64>,
    /// Viewport Y coordinate in points when anchoring without `anchorKey`.
    pub y: Option<f64>,
    /// Cross-axis shift in points along the anchor edge.
    pub offset: Option<f64>,
    /// The `key` of the button that opens it, which takes focus back when it closes (Kobalte's `onCloseAutoFocus`), however it was opened. Defaults to what had focus when it opened.
    pub trigger_key: Option<String>,
    /// The anchor's side. Defaults to below.
    pub side: Option<Side>,
    /// Alignment along that side. Defaults to start.
    pub align: Option<Align>,
    /// Points between the anchor and the popover.
    pub gap: Option<f64>,
    /// Passed to the popover's render as `props.data`.
    pub data: Option<BTreeMap<String, Value>>,
    /// How it appears.
    pub transition: Option<Transition>,
    /// The tree key of an element of the app itself to open beside, such as `composer`, in place of `anchorKey`.
    pub native_key: Option<String>,
    /// `"tip"` opens it as a tip: the host draws the dark frame and the pointer that touches the target, and the popover's render draws only the inside. A tip takes no focus, stays open through presses and typing elsewhere, follows its target and closes when the target leaves the screen. Each plugin shows one tip at a time, beside its ordinary popover. `anchorKey` may then name a keyed element of this plugin in any slot. `align: "center"` points at the middle of the target.
    pub surface: Option<String>,
}
impl_record!(PopoverOpenSpec, ["id", "anchorKey", "x", "y", "offset", "triggerKey", "side", "align", "gap", "data", "transition", "nativeKey", "surface"], [], []);

/// One entry of a menu.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MenuEntry {
    /// Defaults to `item`.
    pub kind: Option<MenuEntryKind>,
    /// An item's id, returned when the user picks it.
    pub id: Option<String>,
    /// An item's label, or a group's title.
    pub title: Option<String>,
    /// An item's icon.
    pub icon: Option<String>,
    /// Muted text at an item's end.
    pub detail: Option<String>,
    /// A published command id whose shortcut the item shows.
    pub keybind: Option<String>,
    /// A literal shortcut the item shows, such as `"mod+plus"`, when no command has it.
    pub keys: Option<String>,
    /// Shortcut label or chord displayed as keycap chips (takes precedence over `keys`).
    pub shortcut: Option<String>,
    /// False shows the item disabled. Defaults to true.
    pub enabled: Option<bool>,
    /// A destructive item.
    pub danger: Option<bool>,
    /// Shows a check mark.
    pub checked: Option<bool>,
    /// Nested submenu entries opened beside this row.
    #[serde(default, deserialize_with = "crate::lenient::opt_seq")]
    pub children: Option<Vec<MenuEntry>>,
}
impl_record!(MenuEntry, ["kind", "id", "title", "icon", "detail", "keybind", "keys", "shortcut", "enabled", "danger", "checked", "children"], [], []);

/// A menu to open beside an element or at window coordinates.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MenuOpenSpec {
    /// The `key` of the element it opens beside (optional when `x` and `y` are provided).
    pub anchor_key: Option<String>,
    /// Window X coordinate in logical points when opening at a point.
    pub x: Option<f64>,
    /// Window Y coordinate in logical points when opening at a point.
    pub y: Option<f64>,
    /// Its entries.
    #[serde(deserialize_with = "crate::lenient::seq")]
    pub items: Vec<MenuEntry>,
    /// Its accessible name.
    pub label: Option<String>,
    /// The anchor's side. Defaults to below.
    pub side: Option<Side>,
    /// Alignment along that side. Defaults to start.
    pub align: Option<Align>,
    /// Its minimum width in points.
    pub min_width: Option<f64>,
    /// Its width in points.
    pub width: Option<f64>,
}
impl_record!(MenuOpenSpec, ["anchorKey", "x", "y", "items", "label", "side", "align", "minWidth", "width"], [], []);

/// A new session's draft, opened with `Layout.OpenDraft`.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DraftSpec {
    /// The server it runs on: a `ServerInfo.key`. Defaults to the server this window works with.
    pub server_key: Option<String>,
    /// Its workspace folder on that server.
    pub directory: String,
    /// Text typed into its composer.
    pub prompt: Option<String>,
}
impl_record!(DraftSpec, ["serverKey", "directory", "prompt"], [], []);

/// How to open a panel tab.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenPanelOptions {
    /// The session. Defaults to the routed session.
    pub session_id: Option<String>,
    /// The tab of an instance panel.
    pub instance: Option<String>,
    /// Opens the tab without selecting it or switching the narrow-screen view.
    pub background: Option<bool>,
    /// How the side region opens.
    pub transition: Option<Transition>,
    /// How to place or activate the panel tab (`open`, `preview`, `append`, or `select`).
    pub mode: Option<OpenPanelMode>,
    /// Optional physical pane preference when opening a closed panel tab (`side`, `split`, or `bottom`).
    pub pane: Option<ResolvedPanelPane>,
}
impl_record!(OpenPanelOptions, ["sessionId", "instance", "background", "transition", "mode", "pane"], [], []);

/// A local link the app routes to a link handler.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Link {
    /// The target: a path, a URL or a `file://` link.
    pub href: String,
    /// The plugin that produced the linked item.
    pub origin: Option<String>,
    /// The path is a known workspace file, not a guess from text.
    pub exact: Option<bool>,
    /// Must not switch the narrow-screen view.
    pub background: Option<bool>,
    /// The workspace-relative folder the link was written in.
    pub base: Option<String>,
    /// The session the link belongs to.
    pub session_id: Option<String>,
}
impl_record!(Link, ["href", "origin", "exact", "background", "base", "sessionId"], [], []);

/// A system notification. It follows the user's notification settings.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationSpec {
    /// Optional deduplication key. Reusing an id deduplicates repeats and cross-window alerts.
    pub id: Option<String>,
    /// The title.
    pub title: String,
    /// The text under it.
    pub body: Option<String>,
    /// Clicking it opens this session.
    pub session_id: Option<String>,
    /// Optional server key paired with `sessionId` when clicking the notification.
    pub server: Option<String>,
    /// Follows the user's Agent (`default`) or Errors (`error`) notification preference.
    pub variant: Option<NotificationVariant>,
    /// Plays the user's notification sound.
    pub sound: Option<bool>,
}
impl_record!(NotificationSpec, ["id", "title", "body", "sessionId", "server", "variant", "sound"], ["onClick"], []);

/// The window's theme.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThemeInfo {
    /// The theme's key.
    pub id: String,
    /// Its display name.
    pub name: String,
    /// The color scheme in use.
    pub scheme: ColorScheme,
}
impl_record!(ThemeInfo, ["id", "name", "scheme"], [], []);

/// Where a file was saved.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveResult {
    /// Its path.
    pub path: Option<String>,
    /// Why it could not be saved.
    pub error: Option<String>,
}
impl_record!(SaveResult, ["path", "error"], [], []);

/// A file's text.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadResult {
    /// Its text, as UTF-8.
    pub text: Option<String>,
    /// Why it could not be read.
    pub error: Option<String>,
}
impl_record!(ReadResult, ["text", "error"], [], []);

/// An app that can open a path, such as an editor or a file manager.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenInApp {
    /// Its id, for `Workspace.OpenIn`.
    pub id: String,
    /// Its display name.
    pub name: String,
}
impl_record!(OpenInApp, ["id", "name"], [], ["icon"]);

/// A diff's size.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffTotals {
    /// Changed files.
    pub files: i64,
    /// Added lines.
    pub added: i64,
    /// Removed lines.
    pub removed: i64,
}
impl_record!(DiffTotals, ["files", "added", "removed"], [], []);

/// One changed file.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffFile {
    /// Its path.
    pub path: String,
    /// `added`, `modified`, `deleted` or `renamed`.
    pub status: String,
    /// Added lines.
    pub added: i64,
    /// Removed lines.
    pub removed: i64,
}
impl_record!(DiffFile, ["path", "status", "added", "removed"], [], []);

/// Which changes to open.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffOpenSpec {
    /// The session.
    pub session_id: String,
    /// What to compare.
    pub source: DiffSource,
    /// A `turn` source's user message.
    pub message_id: Option<String>,
}
impl_record!(DiffOpenSpec, ["sessionId", "source", "messageId"], [], []);

/// A terminal session to start on the server.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalSpec {
    /// The workspace folder.
    pub directory: String,
    /// The shell's working folder. Defaults to `directory`.
    pub cwd: Option<String>,
    /// Its initial title.
    pub title: Option<String>,
    /// A program to run instead of the user's shell.
    pub command: Option<String>,
    /// Its arguments.
    #[serde(default, deserialize_with = "crate::lenient::opt_seq")]
    pub args: Option<Vec<String>>,
}
impl_record!(TerminalSpec, ["directory", "cwd", "title", "command", "args"], [], []);

/// One terminal of a session, as its tab lists it.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalInfo {
    /// The server's id for it.
    pub id: String,
    /// Its title, as the shell or a rename set it. Empty before the server names it.
    pub title: String,
    /// Its place among the session's terminals, from 1: what a default title says.
    pub number: i64,
    /// Listed only to hold a restored tab until the server lists the session's terminals.
    pub hidden: bool,
}
impl_record!(TerminalInfo, ["id", "title", "number", "hidden"], [], []);

/// How `Workspace.OpenFile` opens a file.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenFileOptions {
    /// Opens it in the preview tab, which the next preview replaces, instead of a kept one.
    pub preview: Option<bool>,
    /// The first line to select and scroll into view, from 1.
    pub start_line: Option<i64>,
    /// The last line to select. Defaults to `startLine`.
    pub end_line: Option<i64>,
}
impl_record!(OpenFileOptions, ["preview", "startLine", "endLine"], [], []);

/// The terminal tab `Terminal.OpenAsync` showed.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalOpened {
    /// The terminal's id; `null | undefined` when the session has none and can't start one.
    pub id: Option<String>,
    /// Where a session's first terminal opens (Settings > Terminal): `side` or `bottom`.
    pub placement: String,
}
impl_record!(TerminalOpened, ["id", "placement"], [], []);

/// A page to open.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserOpenSpec {
    /// The URL, or a local `:port`. Defaults to `about:blank`.
    pub url: String,
    /// The session whose side region gets the page's tab. Defaults to the routed session.
    pub session_id: Option<String>,
    /// Opens the tab without moving the keyboard: focus stays where it is.
    pub background: Option<bool>,
    /// The side-region pane (`side`, `split`, or `bottom`) to open the page's tab in.
    pub pane: Option<String>,
}
impl_record!(BrowserOpenSpec, ["url", "sessionId", "background", "pane"], [], []);

/// Where to show a page's tab.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserShowOptions {
    /// The session whose side region shows it. Defaults to the routed session.
    pub session_id: Option<String>,
    /// Selects the tab without moving the keyboard.
    pub background: Option<bool>,
}
impl_record!(BrowserShowOptions, ["sessionId", "background"], [], []);

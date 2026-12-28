//! Static property keys, field decoders, and directional encoders for bound contract records (part 1).
//! Generated from crates/opencode-plugin-spec/contract.json by `cargo run -p opencode-plugin-spec -- --write`. Do not edit.

#![forbid(unsafe_code)]
#![allow(dead_code, unused_imports)]

use std::collections::BTreeMap;

use opencode_plugin_spec as spec;
use rune_psychoscript::bridge::{HostCtx, Key, Val};
use rune_psychoscript::{Data, JsError, JsResult};

use crate::bindings::{EncodeData, EncodeVal};
use crate::js::record;

/// Static property keys for `AudioInputDevice` (zero dynamic key interning).
pub mod audio_input_device {
    use rune_psychoscript::bridge::Key;
    pub const KEY_ID: Key = Key::new("id");
    pub const KEY_NAME: Key = Key::new("name");
    pub const KEY_IS_DEFAULT: Key = Key::new("isDefault");
}

impl EncodeData for spec::AudioInputDevice {
    fn encode_data(self) -> Data {
        let mut out = BTreeMap::new();
        out.insert(audio_input_device::KEY_ID.as_str().to_owned(), self.id.encode_data());
        out.insert(audio_input_device::KEY_NAME.as_str().to_owned(), self.name.encode_data());
        out.insert(audio_input_device::KEY_IS_DEFAULT.as_str().to_owned(), self.is_default.encode_data());
        Data::Map(out)
    }
}

/// Static property keys for `AudioPlayOptions` (zero dynamic key interning).
pub mod audio_play_options {
    use opencode_plugin_spec as spec;
    use rune_psychoscript::bridge::{HostCtx, Key, Val};
    use rune_psychoscript::{JsError, JsResult};
    pub const KEY_VOLUME: Key = Key::new("volume");

    /// Reads `AudioPlayOptions` directly from a JS object using static keys.
    #[allow(clippy::field_reassign_with_default)]
    pub fn decode_fields(ctx: &HostCtx<'_>, obj: Val) -> JsResult<spec::AudioPlayOptions> {
        if !ctx.is_object(obj) {
            return Err(JsError::runtime("AudioPlayOptions: expected object"));
        }
        let mut out = spec::AudioPlayOptions::default();
        out.volume = ctx.obj_get_f64(obj, KEY_VOLUME);
        Ok(out)
    }
}

/// Static property keys for `AudioSpeakOptions` (zero dynamic key interning).
pub mod audio_speak_options {
    use opencode_plugin_spec as spec;
    use rune_psychoscript::bridge::{HostCtx, Key, Val};
    use rune_psychoscript::{JsError, JsResult};
    pub const KEY_VOICE: Key = Key::new("voice");
    pub const KEY_RATE: Key = Key::new("rate");

    /// Reads `AudioSpeakOptions` directly from a JS object using static keys.
    #[allow(clippy::field_reassign_with_default)]
    pub fn decode_fields(ctx: &HostCtx<'_>, obj: Val) -> JsResult<spec::AudioSpeakOptions> {
        if !ctx.is_object(obj) {
            return Err(JsError::runtime("AudioSpeakOptions: expected object"));
        }
        let mut out = spec::AudioSpeakOptions::default();
        out.voice = ctx.obj_get(obj, KEY_VOICE).and_then(|v| ctx.as_str(v));
        out.rate = ctx.obj_get_f64(obj, KEY_RATE);
        Ok(out)
    }
}

/// Static property keys for `AudioVoice` (zero dynamic key interning).
pub mod audio_voice {
    use rune_psychoscript::bridge::Key;
    pub const KEY_ID: Key = Key::new("id");
    pub const KEY_NAME: Key = Key::new("name");
    pub const KEY_LOCALE: Key = Key::new("locale");
}

impl EncodeData for spec::AudioVoice {
    fn encode_data(self) -> Data {
        let mut out = BTreeMap::new();
        out.insert(audio_voice::KEY_ID.as_str().to_owned(), self.id.encode_data());
        out.insert(audio_voice::KEY_NAME.as_str().to_owned(), self.name.encode_data());
        out.insert(audio_voice::KEY_LOCALE.as_str().to_owned(), self.locale.encode_data());
        Data::Map(out)
    }
}

/// Static property keys for `BasicAuth` (zero dynamic key interning).
pub mod basic_auth {
    use rune_psychoscript::bridge::Key;
    pub const KEY_USER: Key = Key::new("user");
    pub const KEY_PASSWORD: Key = Key::new("password");
}

/// Static property keys for `BookAttestation` (zero dynamic key interning).
#[cfg(not(target_arch = "wasm32"))]
pub mod book_attestation {
    use rune_psychoscript::bridge::Key;
    pub const KEY_WORK: Key = Key::new("work");
    pub const KEY_ATTEMPT: Key = Key::new("attempt");
    pub const KEY_CHILD: Key = Key::new("child");
    pub const KEY_OWNER: Key = Key::new("owner");
    pub const KEY_REFERENCE: Key = Key::new("reference");
    pub const KEY_EVIDENCE_VERSION: Key = Key::new("evidenceVersion");
    pub const KEY_OUTCOME: Key = Key::new("outcome");
}

#[cfg(not(target_arch = "wasm32"))]
impl EncodeData for spec::BookAttestation {
    fn encode_data(self) -> Data {
        let mut out = BTreeMap::new();
        out.insert(book_attestation::KEY_WORK.as_str().to_owned(), self.work.encode_data());
        out.insert(book_attestation::KEY_ATTEMPT.as_str().to_owned(), self.attempt.encode_data());
        out.insert(book_attestation::KEY_CHILD.as_str().to_owned(), self.child.encode_data());
        out.insert(book_attestation::KEY_OWNER.as_str().to_owned(), self.owner.encode_data());
        out.insert(book_attestation::KEY_REFERENCE.as_str().to_owned(), self.reference.encode_data());
        out.insert(book_attestation::KEY_EVIDENCE_VERSION.as_str().to_owned(), self.evidence_version.encode_data());
        out.insert(book_attestation::KEY_OUTCOME.as_str().to_owned(), self.outcome.encode_data());
        Data::Map(out)
    }
}

/// Static property keys for `BookBusiness` (zero dynamic key interning).
#[cfg(not(target_arch = "wasm32"))]
pub mod book_business {
    use rune_psychoscript::bridge::Key;
    pub const KEY_BUSINESS: Key = Key::new("business");
    pub const KEY_NAME: Key = Key::new("name");
}

#[cfg(not(target_arch = "wasm32"))]
impl EncodeData for spec::BookBusiness {
    fn encode_data(self) -> Data {
        let mut out = BTreeMap::new();
        out.insert(book_business::KEY_BUSINESS.as_str().to_owned(), self.business.encode_data());
        out.insert(book_business::KEY_NAME.as_str().to_owned(), self.name.encode_data());
        Data::Map(out)
    }
}

/// Static property keys for `BookEntry` (zero dynamic key interning).
#[cfg(not(target_arch = "wasm32"))]
pub mod book_entry {
    use rune_psychoscript::bridge::Key;
    pub const KEY_SELECTION: Key = Key::new("selection");
    pub const KEY_DATE: Key = Key::new("date");
    pub const KEY_DESCRIPTION: Key = Key::new("description");
    pub const KEY_AMOUNT_MINOR: Key = Key::new("amountMinor");
    pub const KEY_CURRENCY: Key = Key::new("currency");
    pub const KEY_ROW: Key = Key::new("row");
    pub const KEY_STATE: Key = Key::new("state");
    pub const KEY_REASON: Key = Key::new("reason");
    pub const KEY_KIND: Key = Key::new("kind");
    pub const KEY_STATUS: Key = Key::new("status");
}

#[cfg(not(target_arch = "wasm32"))]
impl EncodeData for spec::BookEntry {
    fn encode_data(self) -> Data {
        let mut out = BTreeMap::new();
        if let Some(v) = self.selection { out.insert(book_entry::KEY_SELECTION.as_str().to_owned(), v.encode_data()); }
        if let Some(v) = self.date { out.insert(book_entry::KEY_DATE.as_str().to_owned(), v.encode_data()); }
        if let Some(v) = self.description { out.insert(book_entry::KEY_DESCRIPTION.as_str().to_owned(), v.encode_data()); }
        if let Some(v) = self.amount_minor { out.insert(book_entry::KEY_AMOUNT_MINOR.as_str().to_owned(), v.encode_data()); }
        if let Some(v) = self.currency { out.insert(book_entry::KEY_CURRENCY.as_str().to_owned(), v.encode_data()); }
        if let Some(v) = self.row { out.insert(book_entry::KEY_ROW.as_str().to_owned(), v.encode_data()); }
        if let Some(v) = self.state { out.insert(book_entry::KEY_STATE.as_str().to_owned(), v.encode_data()); }
        if let Some(v) = self.reason { out.insert(book_entry::KEY_REASON.as_str().to_owned(), v.encode_data()); }
        if let Some(v) = self.kind { out.insert(book_entry::KEY_KIND.as_str().to_owned(), v.encode_data()); }
        if let Some(v) = self.status { out.insert(book_entry::KEY_STATUS.as_str().to_owned(), v.encode_data()); }
        Data::Map(out)
    }
}

/// Static property keys for `BookReply` (zero dynamic key interning).
#[cfg(not(target_arch = "wasm32"))]
pub mod book_reply {
    use rune_psychoscript::bridge::Key;
    pub const KEY_STATUS: Key = Key::new("status");
    pub const KEY_BUSINESSES: Key = Key::new("businesses");
    pub const KEY_BUSINESS: Key = Key::new("business");
    pub const KEY_SCOPE: Key = Key::new("scope");
    pub const KEY_REVISION: Key = Key::new("revision");
    pub const KEY_RECOVERY: Key = Key::new("recovery");
    pub const KEY_TICKET: Key = Key::new("ticket");
    pub const KEY_FEATURES: Key = Key::new("features");
    pub const KEY_IMPORTS: Key = Key::new("imports");
    pub const KEY_DIRECT: Key = Key::new("direct");
    pub const KEY_GRANT_STATE: Key = Key::new("grantState");
    pub const KEY_SELECTION: Key = Key::new("selection");
    pub const KEY_COUNT: Key = Key::new("count");
    pub const KEY_REJECTED: Key = Key::new("rejected");
    pub const KEY_UPDATED: Key = Key::new("updated");
    pub const KEY_REPLAYED: Key = Key::new("replayed");
    pub const KEY_SIGN: Key = Key::new("sign");
    pub const KEY_BLOCKED: Key = Key::new("blocked");
    pub const KEY_ENTRIES: Key = Key::new("entries");
    pub const KEY_ATTESTATION: Key = Key::new("attestation");
}

#[cfg(not(target_arch = "wasm32"))]
impl EncodeData for spec::BookReply {
    fn encode_data(self) -> Data {
        let mut out = BTreeMap::new();
        out.insert(book_reply::KEY_STATUS.as_str().to_owned(), self.status.encode_data());
        if let Some(v) = self.businesses { out.insert(book_reply::KEY_BUSINESSES.as_str().to_owned(), v.encode_data()); }
        if let Some(v) = self.business { out.insert(book_reply::KEY_BUSINESS.as_str().to_owned(), v.encode_data()); }
        if let Some(v) = self.scope { out.insert(book_reply::KEY_SCOPE.as_str().to_owned(), v.encode_data()); }
        if let Some(v) = self.revision { out.insert(book_reply::KEY_REVISION.as_str().to_owned(), v.encode_data()); }
        if let Some(v) = self.recovery { out.insert(book_reply::KEY_RECOVERY.as_str().to_owned(), v.encode_data()); }
        if let Some(v) = self.ticket { out.insert(book_reply::KEY_TICKET.as_str().to_owned(), v.encode_data()); }
        if let Some(v) = self.features { out.insert(book_reply::KEY_FEATURES.as_str().to_owned(), v.encode_data()); }
        if let Some(v) = self.imports { out.insert(book_reply::KEY_IMPORTS.as_str().to_owned(), v.encode_data()); }
        if let Some(v) = self.direct { out.insert(book_reply::KEY_DIRECT.as_str().to_owned(), v.encode_data()); }
        if let Some(v) = self.grant_state { out.insert(book_reply::KEY_GRANT_STATE.as_str().to_owned(), v.encode_data()); }
        if let Some(v) = self.selection { out.insert(book_reply::KEY_SELECTION.as_str().to_owned(), v.encode_data()); }
        if let Some(v) = self.count { out.insert(book_reply::KEY_COUNT.as_str().to_owned(), v.encode_data()); }
        if let Some(v) = self.rejected { out.insert(book_reply::KEY_REJECTED.as_str().to_owned(), v.encode_data()); }
        if let Some(v) = self.updated { out.insert(book_reply::KEY_UPDATED.as_str().to_owned(), v.encode_data()); }
        if let Some(v) = self.replayed { out.insert(book_reply::KEY_REPLAYED.as_str().to_owned(), v.encode_data()); }
        if let Some(v) = self.sign { out.insert(book_reply::KEY_SIGN.as_str().to_owned(), v.encode_data()); }
        if let Some(v) = self.blocked { out.insert(book_reply::KEY_BLOCKED.as_str().to_owned(), v.encode_data()); }
        if let Some(v) = self.entries { out.insert(book_reply::KEY_ENTRIES.as_str().to_owned(), v.encode_data()); }
        if let Some(v) = self.attestation { out.insert(book_reply::KEY_ATTESTATION.as_str().to_owned(), v.encode_data()); }
        Data::Map(out)
    }
}

/// Static property keys for `BrowserTabInfo` (zero dynamic key interning).
#[cfg(not(target_arch = "wasm32"))]
pub mod browser_tab_info {
    use rune_psychoscript::bridge::Key;
    pub const KEY_ID: Key = Key::new("id");
    pub const KEY_URL: Key = Key::new("url");
    pub const KEY_TITLE: Key = Key::new("title");
    pub const KEY_OPEN: Key = Key::new("open");
}

#[cfg(not(target_arch = "wasm32"))]
impl EncodeVal for spec::BrowserTabInfo {
    fn encode_val(self, ctx: &mut HostCtx<'_>) -> Val {
        let v_id = self.id.encode_val(ctx);
        let v_url = self.url.encode_val(ctx);
        let v_title = self.title.encode_val(ctx);
        let v_open = self.open.encode_val(ctx);
        record(ctx, 4, |out| {
            out.key_val(browser_tab_info::KEY_ID, v_id);
            out.key_val(browser_tab_info::KEY_URL, v_url);
            out.key_val(browser_tab_info::KEY_TITLE, v_title);
            out.key_val(browser_tab_info::KEY_OPEN, v_open);
        })
    }
}

/// Static property keys for `CliCommand` (zero dynamic key interning).
pub mod cli_command {
    use rune_psychoscript::bridge::Key;
    pub const KEY_PROGRAM: Key = Key::new("program");
    pub const KEY_ARGS: Key = Key::new("args");
}

impl EncodeVal for spec::CliCommand {
    fn encode_val(self, ctx: &mut HostCtx<'_>) -> Val {
        let v_program = self.program.encode_val(ctx);
        let v_args = self.args.encode_val(ctx);
        record(ctx, 2, |out| {
            out.key_val(cli_command::KEY_PROGRAM, v_program);
            out.key_val(cli_command::KEY_ARGS, v_args);
        })
    }
}

/// Static property keys for `ComposerModel` (zero dynamic key interning).
pub mod composer_model {
    use rune_psychoscript::bridge::Key;
    pub const KEY_PROVIDER_ID: Key = Key::new("providerId");
    pub const KEY_MODEL_ID: Key = Key::new("modelId");
    pub const KEY_NAME: Key = Key::new("name");
    pub const KEY_VARIANT: Key = Key::new("variant");
}

impl EncodeVal for spec::ComposerModel {
    fn encode_val(self, ctx: &mut HostCtx<'_>) -> Val {
        let v_provider_id = self.provider_id.encode_val(ctx);
        let v_model_id = self.model_id.encode_val(ctx);
        let v_name = self.name.encode_val(ctx);
        let v_variant = self.variant.map(|v| v.encode_val(ctx));
        record(ctx, 4, |out| {
            out.key_val(composer_model::KEY_PROVIDER_ID, v_provider_id);
            out.key_val(composer_model::KEY_MODEL_ID, v_model_id);
            out.key_val(composer_model::KEY_NAME, v_name);
            if let Some(v) = v_variant { out.key_val(composer_model::KEY_VARIANT, v); }
        })
    }
}

/// Static property keys for `ConsoleEvalResult` (zero dynamic key interning).
pub mod console_eval_result {
    use rune_psychoscript::bridge::Key;
    pub const KEY_OK: Key = Key::new("ok");
    pub const KEY_VALUE: Key = Key::new("value");
    pub const KEY_ERROR: Key = Key::new("error");
}

impl EncodeVal for spec::ConsoleEvalResult {
    fn encode_val(self, ctx: &mut HostCtx<'_>) -> Val {
        let v_ok = self.ok.encode_val(ctx);
        let v_value = self.value.map(|v| v.encode_val(ctx));
        let v_error = self.error.map(|v| v.encode_val(ctx));
        record(ctx, 3, |out| {
            out.key_val(console_eval_result::KEY_OK, v_ok);
            if let Some(v) = v_value { out.key_val(console_eval_result::KEY_VALUE, v); }
            if let Some(v) = v_error { out.key_val(console_eval_result::KEY_ERROR, v); }
        })
    }
}

/// Static property keys for `ConsoleLine` (zero dynamic key interning).
pub mod console_line {
    use rune_psychoscript::bridge::Key;
    pub const KEY_PLUGIN: Key = Key::new("plugin");
    pub const KEY_LEVEL: Key = Key::new("level");
    pub const KEY_MESSAGE: Key = Key::new("message");
    pub const KEY_FILE: Key = Key::new("file");
    pub const KEY_LINE: Key = Key::new("line");
    pub const KEY_HREF: Key = Key::new("href");
    pub const KEY_COUNT: Key = Key::new("count");
}

impl EncodeVal for spec::ConsoleLine {
    fn encode_val(self, ctx: &mut HostCtx<'_>) -> Val {
        let v_plugin = self.plugin.encode_val(ctx);
        let v_level = self.level.encode_val(ctx);
        let v_message = self.message.encode_val(ctx);
        let v_file = self.file.map(|v| v.encode_val(ctx));
        let v_line = self.line.map(|v| v.encode_val(ctx));
        let v_href = self.href.map(|v| v.encode_val(ctx));
        let v_count = self.count.encode_val(ctx);
        record(ctx, 7, |out| {
            out.key_val(console_line::KEY_PLUGIN, v_plugin);
            out.key_val(console_line::KEY_LEVEL, v_level);
            out.key_val(console_line::KEY_MESSAGE, v_message);
            if let Some(v) = v_file { out.key_val(console_line::KEY_FILE, v); }
            if let Some(v) = v_line { out.key_val(console_line::KEY_LINE, v); }
            if let Some(v) = v_href { out.key_val(console_line::KEY_HREF, v); }
            out.key_val(console_line::KEY_COUNT, v_count);
        })
    }
}

/// Static property keys for `CreateDirOptions` (zero dynamic key interning).
pub mod create_dir_options {
    use opencode_plugin_spec as spec;
    use rune_psychoscript::bridge::{HostCtx, Key, Val};
    use rune_psychoscript::{JsError, JsResult};
    pub const KEY_RECURSIVE: Key = Key::new("recursive");

    /// Reads `CreateDirOptions` directly from a JS object using static keys.
    #[allow(clippy::field_reassign_with_default)]
    pub fn decode_fields(ctx: &HostCtx<'_>, obj: Val) -> JsResult<spec::CreateDirOptions> {
        if !ctx.is_object(obj) {
            return Err(JsError::runtime("CreateDirOptions: expected object"));
        }
        let mut out = spec::CreateDirOptions::default();
        out.recursive = ctx.obj_get(obj, KEY_RECURSIVE).and_then(Val::as_bool);
        Ok(out)
    }
}

/// Static property keys for `DeleteFileOptions` (zero dynamic key interning).
pub mod delete_file_options {
    use opencode_plugin_spec as spec;
    use rune_psychoscript::bridge::{HostCtx, Key, Val};
    use rune_psychoscript::{JsError, JsResult};
    pub const KEY_RECURSIVE: Key = Key::new("recursive");

    /// Reads `DeleteFileOptions` directly from a JS object using static keys.
    #[allow(clippy::field_reassign_with_default)]
    pub fn decode_fields(ctx: &HostCtx<'_>, obj: Val) -> JsResult<spec::DeleteFileOptions> {
        if !ctx.is_object(obj) {
            return Err(JsError::runtime("DeleteFileOptions: expected object"));
        }
        let mut out = spec::DeleteFileOptions::default();
        out.recursive = ctx.obj_get(obj, KEY_RECURSIVE).and_then(Val::as_bool);
        Ok(out)
    }
}

/// Static property keys for `DiffFile` (zero dynamic key interning).
pub mod diff_file {
    use rune_psychoscript::bridge::Key;
    pub const KEY_PATH: Key = Key::new("path");
    pub const KEY_STATUS: Key = Key::new("status");
    pub const KEY_ADDED: Key = Key::new("added");
    pub const KEY_REMOVED: Key = Key::new("removed");
}

impl EncodeVal for spec::DiffFile {
    fn encode_val(self, ctx: &mut HostCtx<'_>) -> Val {
        let v_path = self.path.encode_val(ctx);
        let v_status = self.status.encode_val(ctx);
        let v_added = self.added.encode_val(ctx);
        let v_removed = self.removed.encode_val(ctx);
        record(ctx, 4, |out| {
            out.key_val(diff_file::KEY_PATH, v_path);
            out.key_val(diff_file::KEY_STATUS, v_status);
            out.key_val(diff_file::KEY_ADDED, v_added);
            out.key_val(diff_file::KEY_REMOVED, v_removed);
        })
    }
}

/// Static property keys for `DiffSummary` (zero dynamic key interning).
pub mod diff_summary {
    use rune_psychoscript::bridge::Key;
    pub const KEY_SESSION_ID: Key = Key::new("sessionId");
    pub const KEY_STATUS: Key = Key::new("status");
    pub const KEY_SOURCE: Key = Key::new("source");
    pub const KEY_FILES: Key = Key::new("files");
    pub const KEY_ADDED: Key = Key::new("added");
    pub const KEY_REMOVED: Key = Key::new("removed");
    pub const KEY_DIRTY: Key = Key::new("dirty");
}

impl EncodeVal for spec::DiffSummary {
    fn encode_val(self, ctx: &mut HostCtx<'_>) -> Val {
        let v_session_id = self.session_id.map(|v| v.encode_val(ctx));
        let v_status = self.status.encode_val(ctx);
        let v_source = self.source.encode_val(ctx);
        let v_files = self.files.encode_val(ctx);
        let v_added = self.added.encode_val(ctx);
        let v_removed = self.removed.encode_val(ctx);
        let v_dirty = self.dirty.encode_val(ctx);
        record(ctx, 7, |out| {
            if let Some(v) = v_session_id { out.key_val(diff_summary::KEY_SESSION_ID, v); }
            out.key_val(diff_summary::KEY_STATUS, v_status);
            out.key_val(diff_summary::KEY_SOURCE, v_source);
            out.key_val(diff_summary::KEY_FILES, v_files);
            out.key_val(diff_summary::KEY_ADDED, v_added);
            out.key_val(diff_summary::KEY_REMOVED, v_removed);
            out.key_val(diff_summary::KEY_DIRTY, v_dirty);
        })
    }
}

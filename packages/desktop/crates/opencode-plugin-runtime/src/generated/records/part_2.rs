//! Static property keys, field decoders, and directional encoders for bound contract records (part 2).
//! Generated from crates/opencode-plugin-spec/contract.json by `cargo run -p opencode-plugin-spec -- --write`. Do not edit.

#![forbid(unsafe_code)]
#![allow(dead_code, unused_imports)]

use std::collections::BTreeMap;

use opencode_plugin_spec as spec;
use rune_psychoscript::bridge::{HostCtx, Key, Val};
use rune_psychoscript::{Data, JsError, JsResult};

use crate::bindings::{EncodeData, EncodeVal};
use crate::js::record;

/// Static property keys for `DirEntry` (zero dynamic key interning).
pub mod dir_entry {
    use rune_psychoscript::bridge::Key;
    pub const KEY_NAME: Key = Key::new("name");
    pub const KEY_PATH: Key = Key::new("path");
    pub const KEY_IS_DIR: Key = Key::new("isDir");
    pub const KEY_SIZE: Key = Key::new("size");
    pub const KEY_MODIFIED: Key = Key::new("modified");
}

impl EncodeData for spec::DirEntry {
    fn encode_data(self) -> Data {
        let mut out = BTreeMap::new();
        out.insert(dir_entry::KEY_NAME.as_str().to_owned(), self.name.encode_data());
        out.insert(dir_entry::KEY_PATH.as_str().to_owned(), self.path.encode_data());
        out.insert(dir_entry::KEY_IS_DIR.as_str().to_owned(), self.is_dir.encode_data());
        out.insert(dir_entry::KEY_SIZE.as_str().to_owned(), self.size.encode_data());
        out.insert(dir_entry::KEY_MODIFIED.as_str().to_owned(), self.modified.encode_data());
        Data::Map(out)
    }
}

/// Static property keys for `DisplayInfo` (zero dynamic key interning).
#[cfg(not(target_arch = "wasm32"))]
pub mod display_info {
    use rune_psychoscript::bridge::Key;
    pub const KEY_NAME: Key = Key::new("name");
    pub const KEY_X: Key = Key::new("x");
    pub const KEY_Y: Key = Key::new("y");
    pub const KEY_WIDTH: Key = Key::new("width");
    pub const KEY_HEIGHT: Key = Key::new("height");
    pub const KEY_WORK_X: Key = Key::new("workX");
    pub const KEY_WORK_Y: Key = Key::new("workY");
    pub const KEY_WORK_WIDTH: Key = Key::new("workWidth");
    pub const KEY_WORK_HEIGHT: Key = Key::new("workHeight");
    pub const KEY_SCALE: Key = Key::new("scale");
    pub const KEY_PRIMARY: Key = Key::new("primary");
}

#[cfg(not(target_arch = "wasm32"))]
impl EncodeVal for spec::DisplayInfo {
    fn encode_val(self, ctx: &mut HostCtx<'_>) -> Val {
        let v_name = self.name.map(|v| v.encode_val(ctx));
        let v_x = self.x.encode_val(ctx);
        let v_y = self.y.encode_val(ctx);
        let v_width = self.width.encode_val(ctx);
        let v_height = self.height.encode_val(ctx);
        let v_work_x = self.work_x.encode_val(ctx);
        let v_work_y = self.work_y.encode_val(ctx);
        let v_work_width = self.work_width.encode_val(ctx);
        let v_work_height = self.work_height.encode_val(ctx);
        let v_scale = self.scale.encode_val(ctx);
        let v_primary = self.primary.encode_val(ctx);
        record(ctx, 11, |out| {
            if let Some(v) = v_name { out.key_val(display_info::KEY_NAME, v); }
            out.key_val(display_info::KEY_X, v_x);
            out.key_val(display_info::KEY_Y, v_y);
            out.key_val(display_info::KEY_WIDTH, v_width);
            out.key_val(display_info::KEY_HEIGHT, v_height);
            out.key_val(display_info::KEY_WORK_X, v_work_x);
            out.key_val(display_info::KEY_WORK_Y, v_work_y);
            out.key_val(display_info::KEY_WORK_WIDTH, v_work_width);
            out.key_val(display_info::KEY_WORK_HEIGHT, v_work_height);
            out.key_val(display_info::KEY_SCALE, v_scale);
            out.key_val(display_info::KEY_PRIMARY, v_primary);
        })
    }
}

/// Static property keys for `DraftComment` (zero dynamic key interning).
pub mod draft_comment {
    use rune_psychoscript::bridge::Key;
    pub const KEY_ID: Key = Key::new("id");
    pub const KEY_FILE: Key = Key::new("file");
    pub const KEY_START_LINE: Key = Key::new("startLine");
    pub const KEY_STOP_LINE: Key = Key::new("stopLine");
    pub const KEY_COMMENT: Key = Key::new("comment");
    pub const KEY_SIDE: Key = Key::new("side");
}

impl EncodeVal for spec::DraftComment {
    fn encode_val(self, ctx: &mut HostCtx<'_>) -> Val {
        let v_id = self.id.encode_val(ctx);
        let v_file = self.file.encode_val(ctx);
        let v_start_line = self.start_line.encode_val(ctx);
        let v_stop_line = self.stop_line.encode_val(ctx);
        let v_comment = self.comment.encode_val(ctx);
        let v_side = self.side.map(|v| v.encode_val(ctx));
        record(ctx, 6, |out| {
            out.key_val(draft_comment::KEY_ID, v_id);
            out.key_val(draft_comment::KEY_FILE, v_file);
            out.key_val(draft_comment::KEY_START_LINE, v_start_line);
            out.key_val(draft_comment::KEY_STOP_LINE, v_stop_line);
            out.key_val(draft_comment::KEY_COMMENT, v_comment);
            if let Some(v) = v_side { out.key_val(draft_comment::KEY_SIDE, v); }
        })
    }
}

/// Static property keys for `EditorSelection` (zero dynamic key interning).
pub mod editor_selection {
    use rune_psychoscript::bridge::Key;
    pub const KEY_START: Key = Key::new("start");
    pub const KEY_STOP: Key = Key::new("stop");
}

impl EncodeVal for spec::EditorSelection {
    fn encode_val(self, ctx: &mut HostCtx<'_>) -> Val {
        let v_start = self.start.encode_val(ctx);
        let v_stop = self.stop.encode_val(ctx);
        record(ctx, 2, |out| {
            out.key_val(editor_selection::KEY_START, v_start);
            out.key_val(editor_selection::KEY_STOP, v_stop);
        })
    }
}

/// Static property keys for `EmbedState` (zero dynamic key interning).
#[cfg(not(target_arch = "wasm32"))]
pub mod embed_state {
    use rune_psychoscript::bridge::Key;
    pub const KEY_STATUS: Key = Key::new("status");
    pub const KEY_URL: Key = Key::new("url");
    pub const KEY_TITLE: Key = Key::new("title");
    pub const KEY_LOADING: Key = Key::new("loading");
    pub const KEY_CAN_GO_BACK: Key = Key::new("canGoBack");
    pub const KEY_CAN_GO_FORWARD: Key = Key::new("canGoForward");
    pub const KEY_ERROR: Key = Key::new("error");
}

#[cfg(not(target_arch = "wasm32"))]
impl EncodeVal for spec::EmbedState {
    fn encode_val(self, ctx: &mut HostCtx<'_>) -> Val {
        let v_status = self.status.encode_val(ctx);
        let v_url = self.url.encode_val(ctx);
        let v_title = self.title.encode_val(ctx);
        let v_loading = self.loading.encode_val(ctx);
        let v_can_go_back = self.can_go_back.encode_val(ctx);
        let v_can_go_forward = self.can_go_forward.encode_val(ctx);
        let v_error = self.error.map(|v| v.encode_val(ctx));
        record(ctx, 7, |out| {
            out.key_val(embed_state::KEY_STATUS, v_status);
            out.key_val(embed_state::KEY_URL, v_url);
            out.key_val(embed_state::KEY_TITLE, v_title);
            out.key_val(embed_state::KEY_LOADING, v_loading);
            out.key_val(embed_state::KEY_CAN_GO_BACK, v_can_go_back);
            out.key_val(embed_state::KEY_CAN_GO_FORWARD, v_can_go_forward);
            if let Some(v) = v_error { out.key_val(embed_state::KEY_ERROR, v); }
        })
    }
}

/// Static property keys for `HttpRequest` (zero dynamic key interning).
pub mod http_request {
    use rune_psychoscript::bridge::Key;
    pub const KEY_URL: Key = Key::new("url");
    pub const KEY_METHOD: Key = Key::new("method");
    pub const KEY_HEADERS: Key = Key::new("headers");
    pub const KEY_BODY: Key = Key::new("body");
    pub const KEY_JSON: Key = Key::new("json");
    pub const KEY_BASIC_AUTH: Key = Key::new("basicAuth");
    pub const KEY_TIMEOUT: Key = Key::new("timeout");
    pub const KEY_BYTES: Key = Key::new("bytes");
    pub const KEY_RESPONSE_TYPE: Key = Key::new("responseType");
}

/// Static property keys for `HttpResponse` (zero dynamic key interning).
pub mod http_response {
    use rune_psychoscript::bridge::Key;
    pub const KEY_OK: Key = Key::new("ok");
    pub const KEY_STATUS: Key = Key::new("status");
    pub const KEY_HEADERS: Key = Key::new("headers");
    pub const KEY_TEXT: Key = Key::new("text");
    pub const KEY_JSON: Key = Key::new("json");
    pub const KEY_ERROR: Key = Key::new("error");
    pub const KEY_BYTES: Key = Key::new("bytes");
}

impl EncodeData for spec::HttpResponse {
    fn encode_data(self) -> Data {
        let mut out = BTreeMap::new();
        out.insert(http_response::KEY_OK.as_str().to_owned(), self.ok.encode_data());
        out.insert(http_response::KEY_STATUS.as_str().to_owned(), self.status.encode_data());
        out.insert(http_response::KEY_HEADERS.as_str().to_owned(), self.headers.encode_data());
        out.insert(http_response::KEY_TEXT.as_str().to_owned(), self.text.encode_data());
        if let Some(v) = self.json { out.insert(http_response::KEY_JSON.as_str().to_owned(), v.encode_data()); }
        if let Some(v) = self.error { out.insert(http_response::KEY_ERROR.as_str().to_owned(), v.encode_data()); }
        Data::Map(out)
    }
}

/// Static property keys for `ImageLoadOptions` (zero dynamic key interning).
pub mod image_load_options {
    use opencode_plugin_spec as spec;
    use rune_psychoscript::bridge::{HostCtx, Key, Val};
    use rune_psychoscript::{JsError, JsResult};
    pub const KEY_MAX_SIZE: Key = Key::new("maxSize");

    /// Reads `ImageLoadOptions` directly from a JS object using static keys.
    #[allow(clippy::field_reassign_with_default)]
    pub fn decode_fields(ctx: &HostCtx<'_>, obj: Val) -> JsResult<spec::ImageLoadOptions> {
        if !ctx.is_object(obj) {
            return Err(JsError::runtime("ImageLoadOptions: expected object"));
        }
        let mut out = spec::ImageLoadOptions::default();
        out.max_size = ctx.obj_get_f64(obj, KEY_MAX_SIZE).filter(|n| n.is_finite()).map(|n| n as i64);
        Ok(out)
    }
}

/// Static property keys for `ImageState` (zero dynamic key interning).
pub mod image_state {
    use rune_psychoscript::bridge::Key;
    pub const KEY_STATUS: Key = Key::new("status");
    pub const KEY_WIDTH: Key = Key::new("width");
    pub const KEY_HEIGHT: Key = Key::new("height");
    pub const KEY_ERROR: Key = Key::new("error");
}

impl EncodeVal for spec::ImageState {
    fn encode_val(self, ctx: &mut HostCtx<'_>) -> Val {
        let v_status = self.status.encode_val(ctx);
        let v_width = self.width.map(|v| v.encode_val(ctx));
        let v_height = self.height.map(|v| v.encode_val(ctx));
        let v_error = self.error.map(|v| v.encode_val(ctx));
        record(ctx, 4, |out| {
            out.key_val(image_state::KEY_STATUS, v_status);
            if let Some(v) = v_width { out.key_val(image_state::KEY_WIDTH, v); }
            if let Some(v) = v_height { out.key_val(image_state::KEY_HEIGHT, v); }
            if let Some(v) = v_error { out.key_val(image_state::KEY_ERROR, v); }
        })
    }
}

/// Static property keys for `LocaleInfo` (zero dynamic key interning).
pub mod locale_info {
    use rune_psychoscript::bridge::Key;
    pub const KEY_ID: Key = Key::new("id");
    pub const KEY_TAG: Key = Key::new("tag");
    pub const KEY_NAME: Key = Key::new("name");
    pub const KEY_DIRECTION: Key = Key::new("direction");
}

impl EncodeVal for spec::LocaleInfo {
    fn encode_val(self, ctx: &mut HostCtx<'_>) -> Val {
        let v_id = self.id.encode_val(ctx);
        let v_tag = self.tag.encode_val(ctx);
        let v_name = self.name.encode_val(ctx);
        let v_direction = self.direction.encode_val(ctx);
        record(ctx, 4, |out| {
            out.key_val(locale_info::KEY_ID, v_id);
            out.key_val(locale_info::KEY_TAG, v_tag);
            out.key_val(locale_info::KEY_NAME, v_name);
            out.key_val(locale_info::KEY_DIRECTION, v_direction);
        })
    }
}

/// Static property keys for `ModelEntry` (zero dynamic key interning).
pub mod model_entry {
    use rune_psychoscript::bridge::Key;
    pub const KEY_PROVIDER_ID: Key = Key::new("providerId");
    pub const KEY_MODEL_ID: Key = Key::new("modelId");
    pub const KEY_NAME: Key = Key::new("name");
    pub const KEY_PROVIDER_NAME: Key = Key::new("providerName");
    pub const KEY_INTEGRATION: Key = Key::new("integration");
    pub const KEY_FREE: Key = Key::new("free");
    pub const KEY_PAID: Key = Key::new("paid");
}

impl EncodeVal for spec::ModelEntry {
    fn encode_val(self, ctx: &mut HostCtx<'_>) -> Val {
        let v_provider_id = self.provider_id.encode_val(ctx);
        let v_model_id = self.model_id.encode_val(ctx);
        let v_name = self.name.encode_val(ctx);
        let v_provider_name = self.provider_name.map(|v| v.encode_val(ctx));
        let v_integration = self.integration.map(|v| v.encode_val(ctx));
        let v_free = self.free.encode_val(ctx);
        let v_paid = self.paid.encode_val(ctx);
        record(ctx, 7, |out| {
            out.key_val(model_entry::KEY_PROVIDER_ID, v_provider_id);
            out.key_val(model_entry::KEY_MODEL_ID, v_model_id);
            out.key_val(model_entry::KEY_NAME, v_name);
            if let Some(v) = v_provider_name { out.key_val(model_entry::KEY_PROVIDER_NAME, v); }
            if let Some(v) = v_integration { out.key_val(model_entry::KEY_INTEGRATION, v); }
            out.key_val(model_entry::KEY_FREE, v_free);
            out.key_val(model_entry::KEY_PAID, v_paid);
        })
    }
}

/// Static property keys for `ModelInfo` (zero dynamic key interning).
pub mod model_info {
    use rune_psychoscript::bridge::Key;
    pub const KEY_PROVIDER_NAME: Key = Key::new("providerName");
    pub const KEY_MODEL_NAME: Key = Key::new("modelName");
    pub const KEY_CONTEXT_LIMIT: Key = Key::new("contextLimit");
    pub const KEY_OUTPUT_LIMIT: Key = Key::new("outputLimit");
    pub const KEY_PAID: Key = Key::new("paid");
}

impl EncodeVal for spec::ModelInfo {
    fn encode_val(self, ctx: &mut HostCtx<'_>) -> Val {
        let v_provider_name = self.provider_name.map(|v| v.encode_val(ctx));
        let v_model_name = self.model_name.map(|v| v.encode_val(ctx));
        let v_context_limit = self.context_limit.map(|v| v.encode_val(ctx));
        let v_output_limit = self.output_limit.map(|v| v.encode_val(ctx));
        let v_paid = self.paid.map(|v| v.encode_val(ctx));
        record(ctx, 5, |out| {
            if let Some(v) = v_provider_name { out.key_val(model_info::KEY_PROVIDER_NAME, v); }
            if let Some(v) = v_model_name { out.key_val(model_info::KEY_MODEL_NAME, v); }
            if let Some(v) = v_context_limit { out.key_val(model_info::KEY_CONTEXT_LIMIT, v); }
            if let Some(v) = v_output_limit { out.key_val(model_info::KEY_OUTPUT_LIMIT, v); }
            if let Some(v) = v_paid { out.key_val(model_info::KEY_PAID, v); }
        })
    }
}

/// Static property keys for `NotificationSpec` (zero dynamic key interning).
pub mod notification_spec {
    use rune_psychoscript::bridge::Key;
    pub const KEY_ID: Key = Key::new("id");
    pub const KEY_TITLE: Key = Key::new("title");
    pub const KEY_BODY: Key = Key::new("body");
    pub const KEY_SESSION_ID: Key = Key::new("sessionId");
    pub const KEY_SERVER: Key = Key::new("server");
    pub const KEY_VARIANT: Key = Key::new("variant");
    pub const KEY_SOUND: Key = Key::new("sound");
    pub const KEY_ON_CLICK: Key = Key::new("onClick");
}

/// Static property keys for `NumberFormat` (zero dynamic key interning).
pub mod number_format {
    use opencode_plugin_spec as spec;
    use rune_psychoscript::bridge::{HostCtx, Key, Val};
    use rune_psychoscript::{JsError, JsResult};
    pub const KEY_STYLE: Key = Key::new("style");
    pub const KEY_NOTATION: Key = Key::new("notation");
    pub const KEY_CURRENCY: Key = Key::new("currency");
    pub const KEY_MAX_FRACTION: Key = Key::new("maxFraction");
    pub const KEY_LOCALE_PATTERN: Key = Key::new("localePattern");

    /// Reads `NumberFormat` directly from a JS object using static keys.
    #[allow(clippy::field_reassign_with_default)]
    pub fn decode_fields(ctx: &HostCtx<'_>, obj: Val) -> JsResult<spec::NumberFormat> {
        if !ctx.is_object(obj) {
            return Err(JsError::runtime("NumberFormat: expected object"));
        }
        let mut out = spec::NumberFormat::default();
        if let Some(raw) = ctx.obj_get(obj, KEY_STYLE).and_then(|v| ctx.as_str(v)) {
            out.style = Some(spec::NumberStyle::parse(&raw).ok_or_else(|| JsError::runtime(format!("NumberFormat: unknown style {raw:?}")))?);
        }
        if let Some(raw) = ctx.obj_get(obj, KEY_NOTATION).and_then(|v| ctx.as_str(v)) {
            out.notation = Some(spec::NumberNotation::parse(&raw).ok_or_else(|| JsError::runtime(format!("NumberFormat: unknown notation {raw:?}")))?);
        }
        out.currency = ctx.obj_get(obj, KEY_CURRENCY).and_then(|v| ctx.as_str(v));
        out.max_fraction = ctx.obj_get_f64(obj, KEY_MAX_FRACTION).filter(|n| n.is_finite()).map(|n| n as i64);
        out.locale_pattern = ctx.obj_get(obj, KEY_LOCALE_PATTERN).and_then(Val::as_bool);
        Ok(out)
    }
}

/// Static property keys for `OfficeDocument` (zero dynamic key interning).
#[cfg(not(target_arch = "wasm32"))]
pub mod office_document {
    use rune_psychoscript::bridge::Key;
    pub const KEY_ID: Key = Key::new("id");
    pub const KEY_KIND: Key = Key::new("kind");
    pub const KEY_PAGES: Key = Key::new("pages");
    pub const KEY_SHEETS: Key = Key::new("sheets");
}

#[cfg(not(target_arch = "wasm32"))]
impl EncodeData for spec::OfficeDocument {
    fn encode_data(self) -> Data {
        let mut out = BTreeMap::new();
        out.insert(office_document::KEY_ID.as_str().to_owned(), self.id.encode_data());
        out.insert(office_document::KEY_KIND.as_str().to_owned(), self.kind.encode_data());
        out.insert(office_document::KEY_PAGES.as_str().to_owned(), self.pages.encode_data());
        out.insert(office_document::KEY_SHEETS.as_str().to_owned(), self.sheets.encode_data());
        Data::Map(out)
    }
}

/// Static property keys for `OfficeFile` (zero dynamic key interning).
#[cfg(not(target_arch = "wasm32"))]
pub mod office_file {
    use rune_psychoscript::bridge::Key;
    pub const KEY_SIZE: Key = Key::new("size");
    pub const KEY_SIGNATURE: Key = Key::new("signature");
    pub const KEY_DOCUMENT: Key = Key::new("document");
    pub const KEY_ERROR: Key = Key::new("error");
}

#[cfg(not(target_arch = "wasm32"))]
impl EncodeData for spec::OfficeFile {
    fn encode_data(self) -> Data {
        let mut out = BTreeMap::new();
        out.insert(office_file::KEY_SIZE.as_str().to_owned(), self.size.encode_data());
        out.insert(office_file::KEY_SIGNATURE.as_str().to_owned(), self.signature.encode_data());
        if let Some(v) = self.document { out.insert(office_file::KEY_DOCUMENT.as_str().to_owned(), v.encode_data()); }
        if let Some(v) = self.error { out.insert(office_file::KEY_ERROR.as_str().to_owned(), v.encode_data()); }
        Data::Map(out)
    }
}

/// Static property keys for `OpenInApp` (zero dynamic key interning).
pub mod open_in_app {
    use rune_psychoscript::bridge::Key;
    pub const KEY_ID: Key = Key::new("id");
    pub const KEY_NAME: Key = Key::new("name");
    pub const KEY_ICON: Key = Key::new("icon");
}

impl EncodeVal for spec::OpenInApp {
    fn encode_val(self, ctx: &mut HostCtx<'_>) -> Val {
        let v_id = self.id.encode_val(ctx);
        let v_name = self.name.encode_val(ctx);
        record(ctx, 2, |out| {
            out.key_val(open_in_app::KEY_ID, v_id);
            out.key_val(open_in_app::KEY_NAME, v_name);
        })
    }
}

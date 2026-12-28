//! Static property keys, field decoders, and directional encoders for bound contract records (part 3).
//! Generated from crates/opencode-plugin-spec/contract.json by `cargo run -p opencode-plugin-spec -- --write`. Do not edit.

#![forbid(unsafe_code)]
#![allow(dead_code, unused_imports)]

use std::collections::BTreeMap;

use opencode_plugin_spec as spec;
use rune_psychoscript::bridge::{HostCtx, Key, Val};
use rune_psychoscript::{Data, JsError, JsResult};

use crate::bindings::{EncodeData, EncodeVal};
use crate::js::record;

/// Static property keys for `PairingCode` (zero dynamic key interning).
pub mod pairing_code {
    use rune_psychoscript::bridge::Key;
    pub const KEY_CODE: Key = Key::new("code");
    pub const KEY_EXPIRES_IN: Key = Key::new("expiresIn");
}

impl EncodeData for spec::PairingCode {
    fn encode_data(self) -> Data {
        let mut out = BTreeMap::new();
        out.insert(pairing_code::KEY_CODE.as_str().to_owned(), self.code.encode_data());
        out.insert(pairing_code::KEY_EXPIRES_IN.as_str().to_owned(), self.expires_in.encode_data());
        Data::Map(out)
    }
}

/// Static property keys for `PanelSidebarInfo` (zero dynamic key interning).
pub mod panel_sidebar_info {
    use rune_psychoscript::bridge::Key;
    pub const KEY_OPENED: Key = Key::new("opened");
    pub const KEY_WIDTH: Key = Key::new("width");
    pub const KEY_SIDE: Key = Key::new("side");
}

impl EncodeVal for spec::PanelSidebarInfo {
    fn encode_val(self, ctx: &mut HostCtx<'_>) -> Val {
        let v_opened = self.opened.encode_val(ctx);
        let v_width = self.width.encode_val(ctx);
        let v_side = self.side.encode_val(ctx);
        record(ctx, 3, |out| {
            out.key_val(panel_sidebar_info::KEY_OPENED, v_opened);
            out.key_val(panel_sidebar_info::KEY_WIDTH, v_width);
            out.key_val(panel_sidebar_info::KEY_SIDE, v_side);
        })
    }
}

/// Static property keys for `PluginMetrics` (zero dynamic key interning).
pub mod plugin_metrics {
    use rune_psychoscript::bridge::Key;
    pub const KEY_MEMORY_KB: Key = Key::new("memoryKb");
    pub const KEY_RENDER_US: Key = Key::new("renderUs");
    pub const KEY_MEMO_HIT_RATE: Key = Key::new("memoHitRate");
}

impl EncodeVal for spec::PluginMetrics {
    fn encode_val(self, ctx: &mut HostCtx<'_>) -> Val {
        let v_memory_kb = self.memory_kb.encode_val(ctx);
        let v_render_us = self.render_us.encode_val(ctx);
        let v_memo_hit_rate = self.memo_hit_rate.encode_val(ctx);
        record(ctx, 3, |out| {
            out.key_val(plugin_metrics::KEY_MEMORY_KB, v_memory_kb);
            out.key_val(plugin_metrics::KEY_RENDER_US, v_render_us);
            out.key_val(plugin_metrics::KEY_MEMO_HIT_RATE, v_memo_hit_rate);
        })
    }
}

/// Static property keys for `ProcessOutput` (zero dynamic key interning).
#[cfg(not(target_arch = "wasm32"))]
pub mod process_output {
    use rune_psychoscript::bridge::Key;
    pub const KEY_OK: Key = Key::new("ok");
    pub const KEY_CODE: Key = Key::new("code");
    pub const KEY_STDOUT: Key = Key::new("stdout");
    pub const KEY_STDERR: Key = Key::new("stderr");
    pub const KEY_ERROR: Key = Key::new("error");
    pub const KEY_TIMED_OUT: Key = Key::new("timedOut");
    pub const KEY_STDOUT_BYTES: Key = Key::new("stdoutBytes");
    pub const KEY_STDERR_BYTES: Key = Key::new("stderrBytes");
}

#[cfg(not(target_arch = "wasm32"))]
impl EncodeData for spec::ProcessOutput {
    fn encode_data(self) -> Data {
        let mut out = BTreeMap::new();
        out.insert(process_output::KEY_OK.as_str().to_owned(), self.ok.encode_data());
        if let Some(v) = self.code { out.insert(process_output::KEY_CODE.as_str().to_owned(), v.encode_data()); }
        out.insert(process_output::KEY_STDOUT.as_str().to_owned(), self.stdout.encode_data());
        out.insert(process_output::KEY_STDERR.as_str().to_owned(), self.stderr.encode_data());
        if let Some(v) = self.error { out.insert(process_output::KEY_ERROR.as_str().to_owned(), v.encode_data()); }
        out.insert(process_output::KEY_TIMED_OUT.as_str().to_owned(), self.timed_out.encode_data());
        Data::Map(out)
    }
}

/// Static property keys for `QrCode` (zero dynamic key interning).
pub mod qr_code {
    use rune_psychoscript::bridge::Key;
    pub const KEY_SIZE: Key = Key::new("size");
    pub const KEY_MODULES: Key = Key::new("modules");
    pub const KEY_ICON: Key = Key::new("icon");
}

impl EncodeVal for spec::QrCode {
    fn encode_val(self, ctx: &mut HostCtx<'_>) -> Val {
        let v_size = self.size.encode_val(ctx);
        let v_modules = self.modules.encode_val(ctx);
        let v_icon = self.icon.encode_val(ctx);
        record(ctx, 3, |out| {
            out.key_val(qr_code::KEY_SIZE, v_size);
            out.key_val(qr_code::KEY_MODULES, v_modules);
            out.key_val(qr_code::KEY_ICON, v_icon);
        })
    }
}

/// Static property keys for `ReadResult` (zero dynamic key interning).
pub mod read_result {
    use rune_psychoscript::bridge::Key;
    pub const KEY_TEXT: Key = Key::new("text");
    pub const KEY_ERROR: Key = Key::new("error");
}

impl EncodeData for spec::ReadResult {
    fn encode_data(self) -> Data {
        let mut out = BTreeMap::new();
        if let Some(v) = self.text { out.insert(read_result::KEY_TEXT.as_str().to_owned(), v.encode_data()); }
        if let Some(v) = self.error { out.insert(read_result::KEY_ERROR.as_str().to_owned(), v.encode_data()); }
        Data::Map(out)
    }
}

/// Static property keys for `RenameFileOptions` (zero dynamic key interning).
pub mod rename_file_options {
    use opencode_plugin_spec as spec;
    use rune_psychoscript::bridge::{HostCtx, Key, Val};
    use rune_psychoscript::{JsError, JsResult};
    pub const KEY_OVERWRITE: Key = Key::new("overwrite");

    /// Reads `RenameFileOptions` directly from a JS object using static keys.
    #[allow(clippy::field_reassign_with_default)]
    pub fn decode_fields(ctx: &HostCtx<'_>, obj: Val) -> JsResult<spec::RenameFileOptions> {
        if !ctx.is_object(obj) {
            return Err(JsError::runtime("RenameFileOptions: expected object"));
        }
        let mut out = spec::RenameFileOptions::default();
        out.overwrite = ctx.obj_get(obj, KEY_OVERWRITE).and_then(Val::as_bool);
        Ok(out)
    }
}

/// Static property keys for `RouteInfo` (zero dynamic key interning).
pub mod route_info {
    use rune_psychoscript::bridge::Key;
    pub const KEY_KIND: Key = Key::new("kind");
    pub const KEY_SERVER: Key = Key::new("server");
    pub const KEY_SESSION_ID: Key = Key::new("sessionId");
    pub const KEY_DIRECTORY: Key = Key::new("directory");
    pub const KEY_SETTINGS_PAGE: Key = Key::new("settingsPage");
    pub const KEY_PAGE: Key = Key::new("page");
    pub const KEY_PAGE_PLUGIN: Key = Key::new("pagePlugin");
    pub const KEY_PAGE_PARAM: Key = Key::new("pageParam");
}

impl EncodeVal for spec::RouteInfo {
    fn encode_val(self, ctx: &mut HostCtx<'_>) -> Val {
        let v_kind = self.kind.encode_val(ctx);
        let v_server = self.server.map(|v| v.encode_val(ctx));
        let v_session_id = self.session_id.map(|v| v.encode_val(ctx));
        let v_directory = self.directory.map(|v| v.encode_val(ctx));
        let v_settings_page = self.settings_page.map(|v| v.encode_val(ctx));
        let v_page = self.page.map(|v| v.encode_val(ctx));
        let v_page_plugin = self.page_plugin.map(|v| v.encode_val(ctx));
        let v_page_param = self.page_param.map(|v| v.encode_val(ctx));
        record(ctx, 8, |out| {
            out.key_val(route_info::KEY_KIND, v_kind);
            if let Some(v) = v_server { out.key_val(route_info::KEY_SERVER, v); }
            if let Some(v) = v_session_id { out.key_val(route_info::KEY_SESSION_ID, v); }
            if let Some(v) = v_directory { out.key_val(route_info::KEY_DIRECTORY, v); }
            if let Some(v) = v_settings_page { out.key_val(route_info::KEY_SETTINGS_PAGE, v); }
            if let Some(v) = v_page { out.key_val(route_info::KEY_PAGE, v); }
            if let Some(v) = v_page_plugin { out.key_val(route_info::KEY_PAGE_PLUGIN, v); }
            if let Some(v) = v_page_param { out.key_val(route_info::KEY_PAGE_PARAM, v); }
        })
    }
}

/// Static property keys for `SaveResult` (zero dynamic key interning).
pub mod save_result {
    use rune_psychoscript::bridge::Key;
    pub const KEY_PATH: Key = Key::new("path");
    pub const KEY_ERROR: Key = Key::new("error");
}

impl EncodeData for spec::SaveResult {
    fn encode_data(self) -> Data {
        let mut out = BTreeMap::new();
        if let Some(v) = self.path { out.insert(save_result::KEY_PATH.as_str().to_owned(), v.encode_data()); }
        if let Some(v) = self.error { out.insert(save_result::KEY_ERROR.as_str().to_owned(), v.encode_data()); }
        Data::Map(out)
    }
}

/// Static property keys for `ServerEndpointInfo` (zero dynamic key interning).
pub mod server_endpoint_info {
    use rune_psychoscript::bridge::Key;
    pub const KEY_KEY: Key = Key::new("key");
    pub const KEY_URL: Key = Key::new("url");
    pub const KEY_SAME_MACHINE: Key = Key::new("sameMachine");
}

impl EncodeVal for spec::ServerEndpointInfo {
    fn encode_val(self, ctx: &mut HostCtx<'_>) -> Val {
        let v_key = self.key.encode_val(ctx);
        let v_url = self.url.encode_val(ctx);
        let v_same_machine = self.same_machine.encode_val(ctx);
        record(ctx, 3, |out| {
            out.key_val(server_endpoint_info::KEY_KEY, v_key);
            out.key_val(server_endpoint_info::KEY_URL, v_url);
            out.key_val(server_endpoint_info::KEY_SAME_MACHINE, v_same_machine);
        })
    }
}

/// Static property keys for `ServerHealth` (zero dynamic key interning).
pub mod server_health {
    use rune_psychoscript::bridge::Key;
    pub const KEY_HEALTHY: Key = Key::new("healthy");
    pub const KEY_VERSION: Key = Key::new("version");
    pub const KEY_INCOMPATIBLE: Key = Key::new("incompatible");
    pub const KEY_CHECKING: Key = Key::new("checking");
}

impl EncodeVal for spec::ServerHealth {
    fn encode_val(self, ctx: &mut HostCtx<'_>) -> Val {
        let v_healthy = self.healthy.encode_val(ctx);
        let v_version = self.version.map(|v| v.encode_val(ctx));
        let v_incompatible = self.incompatible.map(|v| v.encode_val(ctx));
        let v_checking = self.checking.map(|v| v.encode_val(ctx));
        record(ctx, 4, |out| {
            out.key_val(server_health::KEY_HEALTHY, v_healthy);
            if let Some(v) = v_version { out.key_val(server_health::KEY_VERSION, v); }
            if let Some(v) = v_incompatible { out.key_val(server_health::KEY_INCOMPATIBLE, v); }
            if let Some(v) = v_checking { out.key_val(server_health::KEY_CHECKING, v); }
        })
    }
}

/// Static property keys for `ServerInfo` (zero dynamic key interning).
pub mod server_info {
    use rune_psychoscript::bridge::Key;
    pub const KEY_KEY: Key = Key::new("key");
    pub const KEY_NAME: Key = Key::new("name");
    pub const KEY_LABEL: Key = Key::new("label");
    pub const KEY_STATE: Key = Key::new("state");
    pub const KEY_IS_LOCAL: Key = Key::new("isLocal");
    pub const KEY_CURRENT: Key = Key::new("current");
    pub const KEY_VERSION: Key = Key::new("version");
}

impl EncodeVal for spec::ServerInfo {
    fn encode_val(self, ctx: &mut HostCtx<'_>) -> Val {
        let v_key = self.key.encode_val(ctx);
        let v_name = self.name.encode_val(ctx);
        let v_label = self.label.map(|v| v.encode_val(ctx));
        let v_state = self.state.encode_val(ctx);
        let v_is_local = self.is_local.encode_val(ctx);
        let v_current = self.current.encode_val(ctx);
        let v_version = self.version.map(|v| v.encode_val(ctx));
        record(ctx, 7, |out| {
            out.key_val(server_info::KEY_KEY, v_key);
            out.key_val(server_info::KEY_NAME, v_name);
            if let Some(v) = v_label { out.key_val(server_info::KEY_LABEL, v); }
            out.key_val(server_info::KEY_STATE, v_state);
            out.key_val(server_info::KEY_IS_LOCAL, v_is_local);
            out.key_val(server_info::KEY_CURRENT, v_current);
            if let Some(v) = v_version { out.key_val(server_info::KEY_VERSION, v); }
        })
    }
}

/// Static property keys for `ServerPluginFeatures` (zero dynamic key interning).
pub mod server_plugin_features {
    use rune_psychoscript::bridge::Key;
    pub const KEY_SERVER: Key = Key::new("server");
    pub const KEY_TUI: Key = Key::new("tui");
    pub const KEY_RPC: Key = Key::new("rpc");
    pub const KEY_GUI: Key = Key::new("gui");
}

impl EncodeData for spec::ServerPluginFeatures {
    fn encode_data(self) -> Data {
        let mut out = BTreeMap::new();
        out.insert(server_plugin_features::KEY_SERVER.as_str().to_owned(), self.server.encode_data());
        out.insert(server_plugin_features::KEY_TUI.as_str().to_owned(), self.tui.encode_data());
        out.insert(server_plugin_features::KEY_RPC.as_str().to_owned(), self.rpc.encode_data());
        out.insert(server_plugin_features::KEY_GUI.as_str().to_owned(), self.gui.encode_data());
        Data::Map(out)
    }
}

/// Static property keys for `ServerPluginInfo` (zero dynamic key interning).
pub mod server_plugin_info {
    use rune_psychoscript::bridge::Key;
    pub const KEY_ID: Key = Key::new("id");
    pub const KEY_LABEL: Key = Key::new("label");
    pub const KEY_SOURCE: Key = Key::new("source");
    pub const KEY_TARGET: Key = Key::new("target");
    pub const KEY_VERSION: Key = Key::new("version");
    pub const KEY_OUTDATED: Key = Key::new("outdated");
    pub const KEY_UPDATING: Key = Key::new("updating");
    pub const KEY_STATE: Key = Key::new("state");
    pub const KEY_ERROR: Key = Key::new("error");
    pub const KEY_FEATURES: Key = Key::new("features");
}

impl EncodeData for spec::ServerPluginInfo {
    fn encode_data(self) -> Data {
        let mut out = BTreeMap::new();
        out.insert(server_plugin_info::KEY_ID.as_str().to_owned(), self.id.encode_data());
        out.insert(server_plugin_info::KEY_LABEL.as_str().to_owned(), self.label.encode_data());
        out.insert(server_plugin_info::KEY_SOURCE.as_str().to_owned(), self.source.encode_data());
        if let Some(v) = self.target { out.insert(server_plugin_info::KEY_TARGET.as_str().to_owned(), v.encode_data()); }
        if let Some(v) = self.version { out.insert(server_plugin_info::KEY_VERSION.as_str().to_owned(), v.encode_data()); }
        out.insert(server_plugin_info::KEY_OUTDATED.as_str().to_owned(), self.outdated.encode_data());
        if let Some(v) = self.updating { out.insert(server_plugin_info::KEY_UPDATING.as_str().to_owned(), v.encode_data()); }
        out.insert(server_plugin_info::KEY_STATE.as_str().to_owned(), self.state.encode_data());
        if let Some(v) = self.error { out.insert(server_plugin_info::KEY_ERROR.as_str().to_owned(), v.encode_data()); }
        out.insert(server_plugin_info::KEY_FEATURES.as_str().to_owned(), self.features.encode_data());
        Data::Map(out)
    }
}

/// Static property keys for `ServerResponse` (zero dynamic key interning).
pub mod server_response {
    use rune_psychoscript::bridge::Key;
    pub const KEY_OK: Key = Key::new("ok");
    pub const KEY_STATUS: Key = Key::new("status");
    pub const KEY_JSON: Key = Key::new("json");
    pub const KEY_TEXT: Key = Key::new("text");
    pub const KEY_ERROR: Key = Key::new("error");
}

impl EncodeData for spec::ServerResponse {
    fn encode_data(self) -> Data {
        let mut out = BTreeMap::new();
        out.insert(server_response::KEY_OK.as_str().to_owned(), self.ok.encode_data());
        out.insert(server_response::KEY_STATUS.as_str().to_owned(), self.status.encode_data());
        if let Some(v) = self.json { out.insert(server_response::KEY_JSON.as_str().to_owned(), v.encode_data()); }
        out.insert(server_response::KEY_TEXT.as_str().to_owned(), self.text.encode_data());
        if let Some(v) = self.error { out.insert(server_response::KEY_ERROR.as_str().to_owned(), v.encode_data()); }
        Data::Map(out)
    }
}

/// Static property keys for `Session` (zero dynamic key interning).
pub mod session {
    use rune_psychoscript::bridge::Key;
    pub const KEY_ID: Key = Key::new("id");
    pub const KEY_SERVER_ID: Key = Key::new("serverId");
    pub const KEY_DIRECTORY: Key = Key::new("directory");
    pub const KEY_TITLE: Key = Key::new("title");
    pub const KEY_PARENT_ID: Key = Key::new("parentId");
    pub const KEY_PROJECT_ID: Key = Key::new("projectId");
    pub const KEY_AGENT: Key = Key::new("agent");
    pub const KEY_VARIANT: Key = Key::new("variant");
    pub const KEY_BUSY: Key = Key::new("busy");
    pub const KEY_VERSION: Key = Key::new("version");
    pub const KEY_MESSAGES_VERSION: Key = Key::new("messagesVersion");
    pub const KEY_COST: Key = Key::new("cost");
    pub const KEY_USAGE: Key = Key::new("usage");
    pub const KEY_USAGE_PROVIDER_ID: Key = Key::new("usageProviderId");
    pub const KEY_USAGE_MODEL_ID: Key = Key::new("usageModelId");
    pub const KEY_USAGE_MESSAGE_ID: Key = Key::new("usageMessageId");
    pub const KEY_WINDOW_START: Key = Key::new("windowStart");
    pub const KEY_USAGE_CREATED: Key = Key::new("usageCreated");
    pub const KEY_PROVIDER_ID: Key = Key::new("providerId");
    pub const KEY_MODEL_ID: Key = Key::new("modelId");
    pub const KEY_CREATED: Key = Key::new("created");
    pub const KEY_UPDATED: Key = Key::new("updated");
    pub const KEY_MESSAGES: Key = Key::new("messages");
    pub const KEY_LAST_ERROR_STATUS: Key = Key::new("lastErrorStatus");
    pub const KEY_STATUS: Key = Key::new("status");
}

impl EncodeVal for spec::Session {
    fn encode_val(self, ctx: &mut HostCtx<'_>) -> Val {
        let v_id = self.id.encode_val(ctx);
        let v_server_id = self.server_id.encode_val(ctx);
        let v_directory = self.directory.encode_val(ctx);
        let v_title = self.title.encode_val(ctx);
        let v_parent_id = self.parent_id.map(|v| v.encode_val(ctx));
        let v_project_id = self.project_id.map(|v| v.encode_val(ctx));
        let v_agent = self.agent.map(|v| v.encode_val(ctx));
        let v_variant = self.variant.map(|v| v.encode_val(ctx));
        let v_busy = self.busy.encode_val(ctx);
        let v_version = self.version.encode_val(ctx);
        let v_messages_version = self.messages_version.encode_val(ctx);
        let v_cost = self.cost.encode_val(ctx);
        let v_usage = self.usage.map(|v| v.encode_val(ctx));
        let v_usage_provider_id = self.usage_provider_id.map(|v| v.encode_val(ctx));
        let v_usage_model_id = self.usage_model_id.map(|v| v.encode_val(ctx));
        let v_usage_message_id = self.usage_message_id.map(|v| v.encode_val(ctx));
        let v_window_start = self.window_start.map(|v| v.encode_val(ctx));
        let v_usage_created = self.usage_created.map(|v| v.encode_val(ctx));
        let v_provider_id = self.provider_id.map(|v| v.encode_val(ctx));
        let v_model_id = self.model_id.map(|v| v.encode_val(ctx));
        let v_created = self.created.map(|v| v.encode_val(ctx));
        let v_updated = self.updated.map(|v| v.encode_val(ctx));
        let v_messages = self.messages.map(|v| v.encode_val(ctx));
        let v_last_error_status = self.last_error_status.map(|v| v.encode_val(ctx));
        let v_status = self.status.map(|v| v.encode_val(ctx));
        record(ctx, 25, |out| {
            out.key_val(session::KEY_ID, v_id);
            out.key_val(session::KEY_SERVER_ID, v_server_id);
            out.key_val(session::KEY_DIRECTORY, v_directory);
            out.key_val(session::KEY_TITLE, v_title);
            if let Some(v) = v_parent_id { out.key_val(session::KEY_PARENT_ID, v); }
            if let Some(v) = v_project_id { out.key_val(session::KEY_PROJECT_ID, v); }
            if let Some(v) = v_agent { out.key_val(session::KEY_AGENT, v); }
            if let Some(v) = v_variant { out.key_val(session::KEY_VARIANT, v); }
            out.key_val(session::KEY_BUSY, v_busy);
            out.key_val(session::KEY_VERSION, v_version);
            out.key_val(session::KEY_MESSAGES_VERSION, v_messages_version);
            out.key_val(session::KEY_COST, v_cost);
            if let Some(v) = v_usage { out.key_val(session::KEY_USAGE, v); }
            if let Some(v) = v_usage_provider_id { out.key_val(session::KEY_USAGE_PROVIDER_ID, v); }
            if let Some(v) = v_usage_model_id { out.key_val(session::KEY_USAGE_MODEL_ID, v); }
            if let Some(v) = v_usage_message_id { out.key_val(session::KEY_USAGE_MESSAGE_ID, v); }
            if let Some(v) = v_window_start { out.key_val(session::KEY_WINDOW_START, v); }
            if let Some(v) = v_usage_created { out.key_val(session::KEY_USAGE_CREATED, v); }
            if let Some(v) = v_provider_id { out.key_val(session::KEY_PROVIDER_ID, v); }
            if let Some(v) = v_model_id { out.key_val(session::KEY_MODEL_ID, v); }
            if let Some(v) = v_created { out.key_val(session::KEY_CREATED, v); }
            if let Some(v) = v_updated { out.key_val(session::KEY_UPDATED, v); }
            if let Some(v) = v_messages { out.key_val(session::KEY_MESSAGES, v); }
            if let Some(v) = v_last_error_status { out.key_val(session::KEY_LAST_ERROR_STATUS, v); }
            if let Some(v) = v_status { out.key_val(session::KEY_STATUS, v); }
        })
    }
}

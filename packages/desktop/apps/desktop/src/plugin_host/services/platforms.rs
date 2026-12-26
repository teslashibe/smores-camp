//! `Layout.SetPlatforms` (contract 1.24): the platforms a plugin lists on Settings, Platforms.
//! A plugin's list replaces its last one, an empty list included, and `nil` withdraws it. While
//! no plugin lists any, the page shows the server's own providers.

use std::rc::Rc;

use opencode_plugin_runtime::bindings::services as svc_bindings;

use super::{HostCtx, JsError, JsResult, Key, Val, arg_val, method, with_app};
use crate::App;
use crate::settings::PlatformRow;

/// The most rows one plugin lists; the rest are dropped.
const MAX_ROWS: usize = 64;
/// The most a row's words hold; longer ones are cut at a character and end with an ellipsis.
const MAX_TEXT: usize = 240;

/// Each plugin's rows, in the order the plugins first listed any.
pub(crate) static PLATFORMS: opencode_kernel::Slot<PlatformsSlot> = opencode_kernel::Slot::new();

#[derive(Default)]
pub(crate) struct PlatformsSlot {
    lists: Vec<(String, Vec<Row>)>,
    /// A forced screen's sample rows and the plugin whose icons they use. Kept apart from the
    /// plugins' own lists, and shown in their place, so neither writes over the other.
    sample: Option<(String, Vec<Row>)>,
}

/// A row as the plugin gave it: its mark by name, its commands by id.
struct Row {
    id: String,
    name: String,
    line: String,
    mark: Option<String>,
    connected: bool,
    group: Option<String>,
    connect: Option<String>,
    disconnect: Option<String>,
}

/// Whether any plugin lists platforms (or a forced screen shows its sample).
pub(crate) fn listed(app: &App) -> bool {
    let slot = app.kernel.slots.get(&PLATFORMS);
    slot.sample.is_some() || !slot.lists.is_empty()
}

/// The icon a row's mark names. A name neither the plugin nor the app knows resolves to the
/// panel fallback, a folder, which says nothing about a platform: that row keeps the flame.
fn mark(plugin: &str, name: &str) -> Option<rune::IconSource> {
    let found = crate::plugin_host::icons::resolve(plugin, name);
    let fallback = crate::plugin_host::icons::panel_icon("");
    match &found {
        rune::IconSource::Static(icon) if std::ptr::eq(*icon, fallback) && name != "folder" => None,
        _ => Some(found),
    }
}

/// Every listed row, the plugins' lists one after another. None while no plugin lists any.
pub(crate) fn rows(app: &App) -> Option<Vec<PlatformRow>> {
    let slot = app.kernel.slots.get(&PLATFORMS);
    if slot.sample.is_none() && slot.lists.is_empty() {
        return None;
    }
    let lists = slot.sample.as_ref().map_or(&slot.lists[..], std::slice::from_ref);
    Some(
        lists
            .iter()
            .flat_map(|(plugin, rows)| {
                rows.iter().map(move |r| PlatformRow {
                    id: r.id.clone(),
                    name: r.name.clone(),
                    line: r.line.clone(),
                    mark: r.mark.as_deref().and_then(|name| mark(plugin, name)),
                    connected: r.connected,
                    group: r.group.clone(),
                    connect: r.connect.as_deref().map(|c| command_id(plugin, c)),
                    disconnect: r.disconnect.as_deref().map(|c| command_id(plugin, c)),
                })
            })
            .collect(),
    )
}

/// A command by its whole id, or one of the plugin's own by the name it registered it under.
fn command_id(plugin: &str, command: &str) -> String {
    if command.strip_prefix(plugin).is_some_and(|rest| rest.starts_with('.')) {
        return command.to_owned();
    }
    format!("{plugin}.{command}")
}

/// Drops `plugin`'s list when the plugin stops.
pub(crate) fn clear_plugin(app: &mut App, plugin: &str) {
    if app.kernel.slots.untracked(&PLATFORMS).lists.iter().any(|(id, _)| id == plugin) {
        app.kernel.slots.get_mut(&PLATFORMS).lists.retain(|(id, _)| id != plugin);
    }
}

/// A forced screen's sample rows, drawn with `plugin`'s icons: in memory only.
pub(crate) fn set_sample(app: &mut App, plugin: &str, rows: &serde_json::Value) {
    let words = |row: &serde_json::Value, key: &str| row[key].as_str().filter(|text| !text.is_empty()).map(str::to_owned);
    let rows = rows
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|row| {
            let id = words(row, "id")?;
            Some(Row {
                name: words(row, "name").unwrap_or_else(|| id.clone()),
                id,
                line: words(row, "line").unwrap_or_default(),
                mark: words(row, "mark"),
                connected: row["connected"].as_bool().unwrap_or(false),
                group: words(row, "group"),
                connect: words(row, "connect"),
                disconnect: words(row, "disconnect"),
            })
        })
        .collect();
    app.kernel.slots.get_mut(&PLATFORMS).sample = Some((plugin.to_owned(), rows));
}

/// Binds `Layout.SetPlatforms` on `obj` for `plugin`'s window half.
pub(super) fn register(ctx: &mut HostCtx<'_>, obj: Val, plugin: Rc<str>) {
    method(ctx, obj, svc_bindings::layout::KEY_SET_PLATFORMS.as_str(), move |ctx, args| {
        let list = arg_val(args, 0);
        let rows = if list.is_nullish() { None } else { Some(decode(ctx, list)?) };
        let plugin = plugin.to_string();
        with_app("Layout.SetPlatforms", |app| {
            app.later(Box::new(move |s: &mut App, tx: &mut rune::Tx| {
                tx.instant();
                let lists = &mut s.kernel.slots.get_mut(&PLATFORMS).lists;
                let at = lists.iter().position(|(id, _)| *id == plugin);
                let next = match (at, &rows) {
                    (Some(at), Some(rows)) => follow(&lists[at].1, rows, tx.focused()),
                    _ => None,
                };
                if let Some(key) = next {
                    let ring = tx.focus_visible();
                    tx.focus(key, ring);
                }
                match (at, rows) {
                    (Some(at), Some(rows)) => lists[at].1 = rows,
                    (Some(at), None) => drop(lists.remove(at)),
                    (None, Some(rows)) => lists.push((plugin, rows)),
                    (None, None) => {}
                }
            }));
            Ok(Val::UNDEFINED)
        })
    });
}

/// The button that takes the keyboard when a row changes sides and so swaps its button: the
/// row's new one, when its old one had the keyboard or when the dialog that confirmed its
/// Disconnect is closing. Otherwise the keyboard stays where the person put it.
fn follow(old: &[Row], new: &[Row], focused: Option<&str>) -> Option<String> {
    use crate::settings::pages::platforms::button_key;
    let focused = focused?;
    new.iter()
        .filter(|r| old.iter().any(|o| o.id == r.id && o.connected != r.connected))
        .find(|r| focused == button_key(!r.connected, &r.id) || (!r.connected && focused == crate::settings::PROVIDER_REMOVAL_CONFIRM_KEY))
        .map(|r| button_key(r.connected, &r.id))
}

fn decode(ctx: &HostCtx<'_>, list: Val) -> JsResult<Vec<Row>> {
    const ID: Key = Key::new("id");
    const NAME: Key = Key::new("name");
    const LINE: Key = Key::new("line");
    const MARK: Key = Key::new("mark");
    const CONNECTED: Key = Key::new("connected");
    const GROUP: Key = Key::new("group");
    const CONNECT: Key = Key::new("connect");
    const DISCONNECT: Key = Key::new("disconnect");
    let len = ctx.array_len(list).ok_or_else(|| JsError::type_error("Layout.SetPlatforms expects a list of rows, or nil"))?;
    // An id or a command is cut as it is; words a person reads end a cut with an ellipsis.
    let cut = |item: Val, key: Key, shown: bool| {
        let text = ctx.obj_get(item, key).and_then(|v| ctx.as_str(v)).filter(|text| !text.is_empty())?;
        let Some((at, _)) = text.char_indices().nth(MAX_TEXT) else { return Some(text.to_owned()) };
        Some(if shown { format!("{}\u{2026}", text[..at].trim_end()) } else { text[..at].to_owned() })
    };
    let words = |item: Val, key: Key| cut(item, key, false);
    let shown = |item: Val, key: Key| cut(item, key, true);
    let mut rows: Vec<Row> = Vec::new();
    for i in 0..len.min(MAX_ROWS) {
        let item = ctx.array_get(list, i).unwrap_or(Val::UNDEFINED);
        if !ctx.is_object(item) {
            continue;
        }
        let id = words(item, ID).ok_or_else(|| JsError::type_error("Layout.SetPlatforms: a row has no id"))?;
        if rows.iter().any(|r| r.id == id) {
            continue;
        }
        rows.push(Row {
            name: shown(item, NAME).unwrap_or_else(|| id.clone()),
            id,
            line: shown(item, LINE).unwrap_or_default(),
            mark: words(item, MARK),
            connected: ctx.obj_get(item, CONNECTED).and_then(Val::as_bool).unwrap_or(false),
            group: shown(item, GROUP),
            connect: words(item, CONNECT),
            disconnect: words(item, DISCONNECT),
        });
    }
    Ok(rows)
}

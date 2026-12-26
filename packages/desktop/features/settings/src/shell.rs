//! The Settings screen (`settings/shell.tsx`, `navigation.tsx`, `settings.css`): the rail of
//! pages beside the open page, as the settings boards draw them. From 800 pt the rail is 280 wide
//! at the pane's start (`.oc-set-nav`: 40 above and before its 216 pt rows, 24 after) and the page
//! takes the rest up to 860 (`.oc-set-page`: 32 before its column, 64 after, so 764 at most);
//! below that the rail gives way to a bar with Back and the page menu. The whole screen scrolls,
//! the rail holding at its top, so the wheel anywhere moves the page.

use std::cell::OnceCell;

use opencode_i18n::t;
use opencode_ui::focus::FocusExt;
use opencode_ui::popup::{self, Item, Menu, MenuButton as _, PopupHost};
use rune::{Color, Drag, El, Phase, PointerButton, Tx, col, el, icon, row, text};
use rune_theme_opencode::icons as ic;
use opencode_ui::palette::Pal;

use crate::host::{PluginPageMeta, PluginSearchItem, ServerEntry, SettingsHost};
use crate::pages::sidebar_nav::{RailRow, rail};
use crate::pages::{self, Page};
use crate::search;

/// `.oc-nav`: 13 on 20 at 400, and at 500 on the open page's row.
const TAB: rune::TextStyle = opencode_ui::kit_look::UI;
const TAB_ON: rune::TextStyle = opencode_ui::kit_look::UI_MEDIUM;
const BACK: rune::TextStyle = opencode_ui::kit_look::UI;
/// `.oc-set-nav`: the rail's width, the room above and before its rows, after them and below.
const RAIL_W: f32 = 280.0;
const RAIL_PAD: (f32, f32, f32, f32) = (40.0, 24.0, 24.0, 40.0);
/// `.oc-nav`, `.oc-search`: a rail row's height, 2 between rows, 12 between groups and parts.
const ROW_H: f32 = 32.0;
const ROW_GAP: f32 = 2.0;
const GROUP_GAP: f32 = 12.0;
/// A page row's hover lands immediately with no hover fade.
const NAV_FADE: rune::Anim = opencode_ui::style::INSTANT;

/// Lazy per-frame host snapshots shared across `view`, region input stamps, and search so a
/// single frame allocates each `SettingsHost` listing at most once.
#[derive(Default)]
struct FrameData {
    servers: OnceCell<Vec<ServerEntry>>,
    plugin_pages: OnceCell<Vec<PluginPageMeta>>,
    plugin_search: OnceCell<Vec<PluginSearchItem>>,
}

impl FrameData {
    fn servers(&self, s: &dyn SettingsHost) -> &[ServerEntry] {
        self.servers.get_or_init(|| s.servers_inventory())
    }

    fn plugin_pages(&self, s: &dyn SettingsHost) -> &[PluginPageMeta] {
        self.plugin_pages.get_or_init(|| s.plugin_pages())
    }

    fn plugin_search(&self, s: &dyn SettingsHost) -> &[PluginSearchItem] {
        self.plugin_search.get_or_init(|| s.plugin_search_entries())
    }

    fn multiple_servers(&self, s: &dyn SettingsHost) -> bool {
        // `pages::servers::inventory::list` only appends a single fallback when empty.
        self.servers(s).len() > 1
    }

    fn rail(&self, s: &dyn SettingsHost) -> Vec<Vec<RailRow>> {
        rail(self.plugin_pages(s), self.multiple_servers(s))
    }

    fn search_snapshot(&self) -> search::Snapshot<'_> {
        search::Snapshot {
            servers: self.servers.get().map(Vec::as_slice),
            plugin_pages: self.plugin_pages.get().map(Vec::as_slice),
            plugin_search: self.plugin_search.get().map(Vec::as_slice),
        }
    }
}

/// Every page Settings has, as settings search lists them: client preferences, server pages,
/// plugin pages and about. The rail shows the boards' own rows ([`rail`]).
pub fn groups(s: &dyn SettingsHost) -> Vec<Vec<Page>> {
    let plugin_pages = s.plugin_pages();
    groups_with(s, &plugin_pages)
}

/// Like [`groups`], reusing a pre-fetched `plugin_pages` slice.
pub(crate) fn groups_with(s: &dyn SettingsHost, plugin_pages: &[PluginPageMeta]) -> Vec<Vec<Page>> {
    // setprefsfix: Advanced, which the rail leaves out, so search finds it by name.
    let client = vec![Page::General, Page::Appearance, Page::Notifications, Page::Shortcuts, Page::More];
    let mut server = vec![Page::Providers, Page::Models];
    if is_builtin_page_visible(s, &Page::Roles) {
        server.push(Page::Roles);
    }
    if is_builtin_page_visible(s, &Page::Secrets) {
        server.push(Page::Secrets);
    }
    server.extend([Page::Extensions, Page::Projects, Page::Worktrees, Page::Servers]);
    let mut plugins = Vec::new();
    let mut last = Vec::new();
    for p in plugin_pages {
        if p.in_about_group {
            last.push(Page::Plugin(p.id.clone()));
        } else if p.in_server_group {
            server.push(Page::Plugin(p.id.clone()));
        } else {
            plugins.push(Page::Plugin(p.id.clone()));
        }
    }
    last.extend([Page::Experimental, Page::About]);
    [client, server, plugins, last].into_iter().filter(|group| !group.is_empty()).collect()
}

/// Whether a built-in Settings page is included in [`groups_with`].
fn is_builtin_page_visible(s: &dyn SettingsHost, page: &Page) -> bool {
    match page {
        Page::General
        | Page::Appearance
        | Page::Notifications
        | Page::Shortcuts
        | Page::More
        | Page::Providers
        | Page::Models
        | Page::Extensions
        | Page::Projects
        | Page::Worktrees
        | Page::Servers
        | Page::Experimental
        | Page::About => true,
        Page::Roles => s.settings().model_roles(),
        Page::Secrets => s.env_secrets_flag(&s.settings_pages().server.key) == Some(true),
        Page::Plugin(..) | Page::Project(..) => false,
    }
}

fn page_in_rail(s: &dyn SettingsHost, page: &Page, frame: &FrameData) -> bool {
    frame.rail(s).iter().flatten().any(|row| row.shows(page))
}

/// A page's name in the rail.
pub fn label(s: &dyn SettingsHost, page: &Page) -> String {
    match page {
        Page::Plugin(id) => s.plugin_pages().into_iter().find(|p| p.id == *id).map_or_else(|| id.clone(), |p| p.title),
        Page::Servers if pages::servers::count(s) > 1 => t!("settings.tab.servers").to_owned(),
        other => other.tab_label().to_owned(),
    }
}

fn label_with(s: &dyn SettingsHost, page: &Page, frame: &FrameData) -> String {
    match page {
        Page::Plugin(id) => frame.plugin_pages(s).iter().find(|p| p.id == *id).map_or_else(|| id.clone(), |p| p.title.clone()),
        Page::Servers if frame.multiple_servers(s) => t!("settings.tab.servers").to_owned(),
        other => other.tab_label().to_owned(),
    }
}

fn glyph_with(s: &dyn SettingsHost, page: &Page, frame: &FrameData) -> rune::IconSource {
    match page {
        Page::Plugin(id) => frame.plugin_pages(s).iter().find(|p| p.id == *id).map_or_else(|| (&ic::EXTENSIONS).into(), |p| p.icon.clone()),
        other => other.icon().into(),
    }
}

/// The screen at `width` points: the rail and the page, or the narrow layout.
pub fn view<H: SettingsHost + PopupHost + 'static>(s: &H, p: &Pal, (width, height): (f32, f32)) -> El {
    // `.settings-panel` (`padding-inline: 4px`) is the rows' container.
    let narrow = width > 0.0 && width < 800.0;
    crate::note_panel_width(if narrow { width - 8.0 } else { 0.0 }, s.narrow_sm());
    let frame = FrameData::default();
    let resolved = pages::resolved_page(s);
    let content = content_region(s, p, &resolved, &frame);
    // The whole screen scrolls with no bar, as Desktop hides it.
    let screen = |inner: El| {
        opencode_ui::scroller::scroller("settings").hidden(
            col()
                .role("region")
                .label_static(t!("command.category.settings"))
                .focusable(true)
                .tab_index(-1)
                .no_focus_ring()
                .scroll_margin(16.0)
                .w_full()
                .grow(1.0)
                .shrink()
                .min_h(0.0),
            inner,
        )
    };

    if narrow {
        // `--settings-mobile-inner-inset`: 8 in a narrow window, else 16 (`settings.css:33`).
        let inset = if s.narrow() { 8.0 } else { 16.0 };
        let bar = narrow_bar(s, p, inset, &frame);
        let field = col().key("settings-search-list").w_full().child(search::field(s, p, true));
        let field = if search::active(s) && !s.settings_pages().find.collapsed_narrow {
            let snap = frame.search_snapshot();
            field.child(search::results_with(s, p, &snap).max_h((height - 96.0).max(120.0)))
        } else {
            field
        };
        return col()
            .key("settings-page")
            .w_full()
            .grow(1.0)
            .shrink()
            .min_h(0.0)
            .on_key_preview(|s: &mut H, ev, tx| pages::shortcuts::preview_key(s, ev, tx))
            .child(bar)
            .child(col().key("settings-sidebar").w_full().px(inset).py(8.0).child(field))
            // The page sits at the wide layout's path (`#0/#0/settings-content`), so a control keeps
            // keyboard focus while a layout switch or zoom moves the screen across 800.
            .child(screen(row().w_full().px(inset).child(row().w_full().child(col().key("settings-content").w_full().min_w(0.0).child(content)))));
    }
    let (pad_top, pad_end, pad_bottom, pad_start) = RAIL_PAD;
    let nav_w = RAIL_W - pad_start - pad_end;
    let nav_inputs = nav_region_inputs(s, p, nav_w, height, &frame);
    let rail = col()
        .key("settings-sidebar")
        .w(RAIL_W)
        .pt(pad_top)
        .pb(pad_bottom)
        .pl(pad_start)
        .pr(pad_end)
        .sticky_top(0.0)
        .child(rune::region_with("settings-nav", nav_inputs, || {
            nav(s, p, nav_w, height, &frame)
        }));
    let mut page = col()
        .key("settings-content")
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        // `.oc-set-page`: 860 at most with 32 before its column and 64 after.
        .max_w(860.0)
        .pl(32.0)
        .pr(64.0);
    if tabpanel_visible(s) {
        let has_tab = matches!(resolved, Page::Project(..))
            || page_in_rail(s, &resolved, &frame);
        if has_tab {
            page = page
                .role("tabpanel")
                .labelled_by(format!("settings-nav-{}", resolved.id()));
        }
    }
    let page = page.child(content);
    col()
        .key("settings-page")
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .on_key_preview(|s: &mut H, ev, tx| pages::shortcuts::preview_key(s, ev, tx))
        .child(screen(row().w_full().items_start().child(rail).child(page)))
}

/// Isolates non-plugin Settings pages inside `rune::region_with("settings-content-body", ...)`
/// so background plugin ticks (such as `plugin:updater` advancing `settings_surfaces_version`)
/// reuse the built page without rebuilding heavy native pages like Models or Shortcuts.
fn content_region<H: SettingsHost + PopupHost + 'static>(s: &H, p: &Pal, page: &Page, frame: &FrameData) -> El {
    if pages::page_uses_plugin_surfaces(page) {
        return col().key("settings-content-body").w_full().child(pages::view(s, p));
    }
    let inputs = content_region_inputs(s, p, page, frame);
    // Omit inner `.key(...)`: `rune::region_with` keys the returned wrapper with `"settings-content-body"`.
    rune::region_with("settings-content-body", inputs, || col().w_full().child(pages::view(s, p)))
}

/// Untracked inputs for `"settings-content-body"`: palette/readability, wrap/compact layout,
/// locale, scale, pointer mode, per-server inventory/availability, keymap overrides, plugin
/// command catalog epoch, font epoch, theme registry generation, worktree sandboxes, minute
/// timestamps, scroller gutters, and About metadata.
fn content_region_inputs(s: &dyn SettingsHost, p: &Pal, page: &Page, frame: &FrameData) -> u64 {
    use std::hash::{DefaultHasher, Hash, Hasher};

    use opencode_servers::settings::Availability;

    let mut h = DefaultHasher::new();
    (
        pages::pal_key(p),
        (crate::rows_wrap(), crate::compact()),
        opencode_i18n::locale().id(),
        opencode_ui::scroller::device_scale().to_bits(),
        (opencode_ui::style::touch_controls(), opencode_ui::style::hover_none(), opencode_ui::style::settled_software()),
        page,
    )
        .hash(&mut h);
    if page.per_server() {
        (s.local_server_disabled(), s.local_server_forced_disabled(), s.can_toggle_local_server()).hash(&mut h);
        let servers = frame.servers(s);
        servers.len().hash(&mut h);
        for srv in servers {
            let avail = match &srv.availability {
                Availability::Ready { health, .. } => (0u8, None, health.as_ref()),
                Availability::Starting => (1u8, None, None),
                Availability::Unauthorized { .. } => (2u8, None, None),
                Availability::Unreachable { reason, .. } => (3u8, Some(*reason), None),
            };
            (&srv.key, &srv.name, srv.connection.as_ref().map(|c| c.is_local_builtin()), avail).hash(&mut h);
        }
    }
    match page {
        Page::Providers => s.now_minute_ms().hash(&mut h),
        Page::Worktrees => (opencode_kit::model::project_sandboxes_version(), s.now_minute_ms()).hash(&mut h),
        Page::Project(_, tab) => {
            opencode_kit::model::project_sandboxes_version().hash(&mut h);
            match tab {
                pages::project::Tab::General => rune::text::font_epoch().hash(&mut h),
                pages::project::Tab::Worktrees => s.now_minute_ms().hash(&mut h),
                pages::project::Tab::Extensions => {}
            }
        }
        Page::Appearance => (
            opencode_ui::themes::generation(),
            opencode_ui::scroller::gutter("settings-theme-picker-scroll") > 0.0,
            s.active_renderer(),
            s.is_settled_software(),
        )
            .hash(&mut h),
        Page::Shortcuts => (
            opencode_ui::keymap::overrides::version(),
            s.commands_catalog_version(),
            rune::text::font_epoch(),
        )
            .hash(&mut h),
        Page::Experimental => opencode_ui::keymap::overrides::version().hash(&mut h),
        Page::About => {
            let info = s.about_info();
            (
                &info.version,
                info.other_contributors,
                opencode_ui::scroller::gutter("settings-about-notices") > 0.0,
            )
                .hash(&mut h);
        }
        _ => {}
    }
    h.finish()
}

/// Narrow untracked + structural inputs for `"settings-nav"` so plugin body ticks (such as
/// `plugin:updater` advancing `updater::revision_untracked` or its own surface version) reuse the
/// built navigation rail without rebuilding it.
fn nav_region_inputs(s: &dyn SettingsHost, p: &Pal, width: f32, height: f32, frame: &FrameData) -> u64 {
    use std::hash::{DefaultHasher, Hash, Hasher};

    let mut h = DefaultHasher::new();
    let pages = s.settings_pages();
    (
        (p.theme, p.generation, p.dark, p.forced, p.readable, opencode_ui::readability::stamp()),
        (width.to_bits(), height.to_bits()),
        opencode_i18n::locale().id(),
        opencode_ui::scroller::device_scale().to_bits(),
        (opencode_ui::style::touch_controls(), opencode_ui::style::hover_none()),
        (
            opencode_ui::scroller::gutter("settings-nav-groups") > 0.0,
            opencode_ui::scroller::gutter("settings-results-scroll") > 0.0,
        ),
        s.is_settings_window(),
        &pages.page,
        s.settings().model_roles(),
        s.env_secrets_flag(&pages.server.key),
        frame.multiple_servers(s),
    )
        .hash(&mut h);
    let plugin_tabs = frame.plugin_pages(s);
    plugin_tabs.len().hash(&mut h);
    for meta in plugin_tabs {
        (&meta.id, &meta.title, meta.in_about_group, meta.in_server_group, &meta.replaces).hash(&mut h);
        match &meta.icon {
            rune::IconSource::Static(ic) => (0u8, ic.name).hash(&mut h),
            rune::IconSource::Dynamic(ic) => (1u8, ic.view().to_bits(), ic.body()).hash(&mut h),
        }
    }
    let searching = search::active(s);
    searching.hash(&mut h);
    if searching {
        (
            &pages.find.query.text,
            pages.find.query.focused,
            pages.find.highlighted.as_deref(),
            pages.find.selected.as_deref(),
            opencode_ui::keymap::overrides::version(),
            s.commands_catalog_version(),
            s.settings().terminal_leader_key.as_deref(),
            // The names the server lists can answer after the last key: results redraw then.
            search::lists::stamp(s),
        )
            .hash(&mut h);
        for item in frame.plugin_search(s) {
            (&item.owner, &item.page, &item.id, &item.title, &item.description, &item.keywords).hash(&mut h);
        }
        for srv in frame.servers(s) {
            (&srv.key, &srv.name, srv.availability.can_index()).hash(&mut h);
        }
        for proj in s.projects() {
            (&proj.id, &proj.name, &proj.directory).hash(&mut h);
        }
    }
    h.finish()
}

/// `.oc-set-nav`: Back to app, the search field, then the page groups, 12 apart. A project's
/// pages have Back to projects and their tabs, without the search.
fn nav<H: SettingsHost + PopupHost + 'static>(s: &H, p: &Pal, width: f32, height: f32, frame: &FrameData) -> El {
    let is_project = matches!(s.settings_pages().page, Page::Project(..));
    let show_back = is_project || !s.is_settings_window();
    let header = show_back.then(|| back_button::<H>(p, is_project).w_full());
    let open = pages::resolved_page(s);
    if let Page::Project(dir, _) = &s.settings_pages().page {
        let dir = dir.clone();
        let tabs = pages::project::Tab::ALL
            .iter()
            .fold(col().key("settings-nav-group-0").role("tablist").focus_group().w_full().gap(ROW_GAP), |c, tab| {
                let page = Page::Project(dir.clone(), *tab);
                let row = RailRow { label: label_with(s, &page, frame), page, stands_for: None };
                c.child(nav_item::<H>(s, p, &row, &open))
            });
        return col()
            .key("settings-nav")
            .w(width)
            .gap(GROUP_GAP)
            .children(header)
            .child(col().key("settings-nav-groups").w_full().child(tabs));
    }
    let has_header = header.is_some();
    let nav = col().key("settings-nav").w(width).gap(GROUP_GAP).children(header);
    let header_h = if has_header { ROW_H + GROUP_GAP } else { 0.0 };
    let room = |gap: f32| if height > 0.0 { (height - RAIL_PAD.0 - RAIL_PAD.2 - header_h - ROW_H - gap).max(120.0) } else { 480.0 };
    let field = col().key("settings-search-list").w_full().child(search::field(s, p, false));
    if search::active(s) {
        let snap = frame.search_snapshot();
        return nav.child(field.child(search::results_with(s, p, &snap).max_h(room(0.0))));
    }
    let nav = nav.child(field);
    let room = room(GROUP_GAP);
    let groups = frame.rail(s);
    let content_h: f32 = groups.iter().map(|g| g.len() as f32 * ROW_H + g.len().saturating_sub(1) as f32 * ROW_GAP).sum::<f32>()
        + groups.len().saturating_sub(1) as f32 * GROUP_GAP;
    let gutter = if content_h > room + 0.5 { 8.0 } else { 0.0 };
    let mut list = col().key("settings-nav-list").role("tablist").focus_group().w_full().pr(gutter).gap(GROUP_GAP);
    for (g, group) in groups.into_iter().enumerate() {
        let items = group.iter().fold(col().key(format!("settings-nav-group-{g}")).w_full().gap(ROW_GAP), |c, row| c.child(nav_item::<H>(s, p, row, &open)));
        list = list.child(items);
    }
    let groups = opencode_ui::scroller::scroller("settings-nav-groups")
        .build::<H>(p, col().w_full().shrink().min_h(0.0).scroll_fade(rune::ScrollFade::feather(24.0)).scroll_margin(24.0), list);
    nav.child(col().key("settings-nav-room").w_full().max_h(room).child(groups))
}

fn press_nav_item(host: &mut dyn SettingsHost, to: &Page, tx: &mut Tx) {
    if &host.settings_pages().page != to || search::active(host) {
        pages::open_page(host, to.clone(), tx);
    } else {
        tx.live_only();
    }
}

fn drag_nav_item(host: &mut dyn SettingsHost, to: &Page, d: &Drag, tx: &mut Tx) {
    let mouse = tx.button() == PointerButton::Primary && !opencode_ui::style::touch_controls();
    if d.phase == Phase::Down && mouse && (&host.settings_pages().page != to || search::active(host)) {
        pages::open_page(host, to.clone(), tx);
    } else {
        tx.live_only();
    }
}

/// Whether the wide `settings-content` container is mounted with `role("tabpanel")`: suppressed
/// while search is active (including when widening a project page past 800 px with an active query).
fn tabpanel_visible(s: &dyn SettingsHost) -> bool {
    !search::active(s)
}

/// `.oc-nav`: a page's row, 32 tall with its name 8 in and no icon; the open page's row sits on
/// `layer-03` with its name at 500.
fn nav_item<H: SettingsHost + 'static>(s: &H, p: &Pal, item: &RailRow, open: &Page) -> El {
    let on = item.shows(open);
    let controls_panel = on && tabpanel_visible(s);
    let label = item.label.clone();
    let to = item.page.clone();
    let pressed = item.page.clone();
    row()
        .key(format!("settings-nav-{}", item.page.id()))
        .role("tab")
        .label(label.clone())
        .focusable(true)
        .focus_selected(on)
        .controls(if controls_panel {
            "settings-content"
        } else {
            ""
        })
        .w_full()
        .h(ROW_H)
        .px(8.0)
        .center_y()
        .radius(6.0)
        .focus_inset(p)
        .fill(if on { p.layer3 } else { Color::TRANSPARENT })
        // `.oc-nav:hover`: the hover wash, at once.
        .hover(if on { p.layer3 } else { p.hover })
        .hover_motion(NAV_FADE, NAV_FADE)
        .on_press(move |s: &mut H, tx: &mut Tx| press_nav_item(s, &to, tx))
        .on_drag(move |s: &mut H, d: &mut Drag, tx: &mut Tx| drag_nav_item(s, &pressed, d, tx))
        .child(text(label).font(if on { TAB_ON } else { TAB }).color(p.text).truncate())
}

fn press_back(host: &mut dyn SettingsHost, project: bool, tx: &mut Tx) {
    tx.instant();
    if project {
        pages::open_page(host, Page::Projects, tx);
    } else {
        crate::back_to_app(host, tx);
    }
}

/// `.oc-nav` with the arrow: "Back to app" ("Back to projects" on a project's pages), a rail row
/// wide in the rail and as wide as its words on the narrow bar.
fn back_button<H: SettingsHost + 'static>(p: &Pal, project: bool) -> El {
    let words = if project { t!("settings.backToProjects") } else { t!("settings.backToApp") };
    row()
        .key("settings-back")
        .role("button")
        .label(words)
        .help(words)
        .help_keys([t!("common.key.esc")])
        .h(ROW_H)
        .px(8.0)
        .gap(10.0)
        .center_y()
        .radius(6.0)
        .focus_default(p)
        .hover(p.hover)
        .on_press(move |s: &mut H, tx: &mut Tx| press_back(s, project, tx))
        .child(icon(&ic::ARROW_LEFT, 16.0).mirror_in_rtl().color(p.icon_muted))
        .child(text(words).font(BACK).color(p.text))
}

fn build_narrow_menu(s: &dyn SettingsHost) -> Menu {
    let frame = FrameData::default();
    let groups = frame.rail(s);
    let open = pages::resolved_page(s);
    let rows = groups.iter().map(|g| g.len() + 1).sum::<usize>() as f32;
    let mut menu = Menu::new(t!("command.category.settings")).align(rune::Align::End).gap(8.0).rows_before_scroll(rows);
    for (g, group) in groups.iter().enumerate() {
        if g > 0 {
            menu = menu.separator();
        }
        menu = menu.items(group.iter().map(|row| Item::new(row.page.id(), row.label.clone()).icon(glyph_with(s, &row.page, &frame)).checked(row.shows(&open))));
    }
    menu
}

fn pick_narrow_page(host: &mut dyn SettingsHost, picked: Option<&str>, tx: &mut Tx) {
    if let Some(id) = picked {
        pages::open_page(host, Page::parse(id), tx);
    }
}

/// `.settings-mobile-nav`: Back on the bar's start, the open page's menu at its end.
fn narrow_bar<H: SettingsHost + PopupHost + 'static>(s: &H, p: &Pal, inset: f32, frame: &FrameData) -> El {
    let is_project = matches!(s.settings_pages().page, Page::Project(..));
    let show_back = is_project || !s.is_settings_window();
    let open = pages::resolved_page(s);
    let current = frame.rail(s).into_iter().flatten().find(|row| row.shows(&open)).map_or_else(|| label_with(s, &s.settings_pages().page, frame), |row| row.label);
    let trigger = row()
        .key("settings-mobile-menu")
        .role("button")
        .label(current.clone())
        .h(28.0)
        .px(11.0)
        .gap(6.0)
        .center_y()
        .radius(6.0)
        .fill(p.bg_base)
        .box_shadow(Pal::ring_out(p.ring))
        .focus_default(p)
        .hover(p.hover)
        .press(p.pressed)
        .menu_button("settings-mobile-menu", |s: &mut H, tx: &mut Tx| {
            let menu = build_narrow_menu(s);
            popup::open(s, menu, "settings-mobile-menu", tx, |s: &mut H, picked, tx| pick_narrow_page(s, picked, tx));
        })
        .child(text(current).font(TAB).color(p.text))
        .child(icon(&ic::CHEVRON_DOWN, 16.0).color(p.icon_muted));
    let actions = row()
        .key("settings-mobile-actions")
        .center_y()
        .gap(8.0)
        .child(trigger);
    row()
        .key("settings-mobile-nav")
        .w_full()
        .px(inset)
        .py(8.0)
        .center_y()
        .justify_between()
        .fill(p.bg_base)
        .border_sides([0.0, 0.0, 0.5, 0.0], p.border_muted)
        .border_layout()
        .child(if show_back { back_button::<H>(p, is_project).self_start() } else { el() })
        .child(actions)
}

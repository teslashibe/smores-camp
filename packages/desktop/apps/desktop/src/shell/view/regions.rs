use super::*;

pub(super) fn sidebar_region(s: &App, p: &Pal) -> El {
    let perf_spans = crate::shell::perf::active_span_handle(s);
    crate::shell::perf::spans::record_opt(
        perf_spans.as_ref(),
        crate::shell::perf::spans::VIEW_SIDEBAR,
        Some("view.sidebar"),
        || {
            let inputs = sidebar::region_inputs(s, p);
            rune::region_with("sidebar", inputs, || sidebar(s, p))
        },
    )
}

pub(super) fn pin_to_main(
    s: &App,
    node: El,
    live_resize: bool,
    measured_w: f32,
    sidebar_w: f32,
    top: Option<f32>,
    bottom: f32,
) -> El {
    if sidebar::docked_flight(s) && measured_w > 0.0 {
        let lv = s.kernel.slots.untracked(&sidebar::SIDEBAR_LIVE);
        if sidebar::dock_arming(s) {
            let from = if *s.sidebar_open { 0.0 } else { sidebar_w };
            lv.bottom_dock_w.snap((measured_w - from).max(0.0));
        } else {
            lv.bottom_dock_w.set((measured_w - s.sidebar_shown_w()).max(0.0));
        }
        node.pin(None, top, Some(0.0), Some(bottom)).live_width(lv.bottom_dock_w.smooth(sidebar::SIDEBAR_SPRING))
    } else if live_resize {
        let dock_w = (measured_w - sidebar_w).max(0.0);
        let lv = s.kernel.slots.untracked(&sidebar::SIDEBAR_LIVE);
        lv.bottom_dock_w.snap(dock_w);
        node.pin(None, top, Some(0.0), Some(bottom)).w(dock_w).live_width(&lv.bottom_dock_w)
    } else {
        node.pin(Some(s.sidebar_shown_w()), top, Some(0.0), Some(bottom))
    }
}

pub(super) fn shell_region_stamp(p: &Pal) -> impl std::hash::Hash {
    (
        (p.theme, p.generation, p.dark, p.readable, opencode_ui::readability::stamp()),
        opencode_i18n::locale().id(),
        chrome(),
        (
            session_view::scroller::device_scale().to_bits(),
            session_view::style::hover_none(),
            session_view::style::touch_controls(),
        ),
        crate::keymap::overrides::version(),
        (
            crate::servers::version(),
            crate::servers::runtime::version(),
            crate::servers::health::version(),
            crate::servers::runtime::sidecar_stamp(),
        ),
    )
}

pub(super) fn project_servers_stamp() -> impl std::hash::Hash {
    (crate::plugin_host::server_sources::version(), opencode_kit::model::project_sandboxes_version())
}

pub(super) fn main_region(
    s: &App,
    p: &Pal,
    cx: &mut Cx<App>,
    home_needs_panel: bool,
    panel_sz: (f32, f32),
    settings_sz: (f32, f32),
) -> El {
    if s.settings_open() {
        return settings_region(s, p, settings_sz);
    }
    if let Some(page) = crate::plugin_host::ui::pages::shown(s) {
        let box_sz = cx.layout_size("panel-body").unwrap_or([0.0, 0.0]);
        return plugin_page_region(s, p, page, box_sz);
    }
    match &*s.route {
        Route::Home if home_needs_panel => home_region(
            s,
            p,
            [panel_sz.0, panel_sz.1],
            cx.layout_with("window-main", |r| home::quantize_window([r[2], r[3]]))
                .or_else(|| cx.layout_with("zoom", |r| home::quantize_window([r[2], r[3]])))
                .unwrap_or([0.0, 0.0]),
        ),
        Route::Home if super::composer::landing_page(s) => draft_region(s, p, panel_sz),
        Route::Home => home::connection(s, p),
        Route::Automations => automations_region(s, p, [panel_sz.0, panel_sz.1]),
        Route::Session { id, .. } => session_page(s, p, id),
        Route::Draft(_) => draft_region(s, p, panel_sz),
    }
}

fn plugin_page_region(s: &App, p: &Pal, page: &crate::plugin_host::ui::pages::PageRef, box_sz: [f32; 2]) -> El {
    let inputs = (
        shell_region_stamp(p),
        page,
        [box_sz[0].to_bits(), box_sz[1].to_bits()],
        crate::plugin_host::ui::slots::slot_surfaces_version(s, opencode_plugin_spec::SlotName::MainPage),
    );
    rune::region_with(crate::plugin_host::ui::pages::REGION, inputs, || crate::plugin_host::ui::pages::view(s, p, page, box_sz))
}

fn home_region(s: &App, p: &Pal, panel_sz: [f32; 2], win_sz: [f32; 2]) -> El {
    let inputs = (
        home::shared_stamp(s, p),
        [panel_sz[0].to_bits(), panel_sz[1].to_bits(), win_sz[0].to_bits(), win_sz[1].to_bits()],
        s.effective_zoom().to_bits(),
        session_view::scroller::gutter("home") > 0.0,
    );
    rune::region_with("home-region", inputs, || {
        col().key("home-region").grow(1.0).w_full().min_h(0.0).child(home(s, p, panel_sz, win_sz))
    })
}

fn draft_region(s: &App, p: &Pal, panel_sz: (f32, f32)) -> El {
    let inputs = (
        draft::composer_stamp(s, p),
        [panel_sz.0.to_bits(), panel_sz.1.to_bits()],
        crate::plugin_host::ui::slots::slot_surfaces_version(s, opencode_plugin_spec::SlotName::NewSessionComposerAfter),
    );
    let page = rune::region_with("draft", inputs, || draft_page(s, p, panel_sz));
    if *s.diag.debug {
        col()
            .key("draft-debug-wrap")
            .paint_order(-1)
            .transition(rune::Transition::none())
            .grow(1.0)
            .w_full()
            .min_h(0.0)
            .child(page)
            .child(status_bar(s, p, None))
    } else {
        page
    }
}

fn automations_region(s: &App, p: &Pal, panel_sz: [f32; 2]) -> El {
    let inputs = (
        shell_region_stamp(p),
        [panel_sz[0].to_bits(), panel_sz[1].to_bits()],
        session_view::scroller::gutter("auto-failure-output") > 0.0,
        crate::automations::page_stamp(s),
    );
    rune::region_with("automations-panel", inputs, || crate::automations::page(s, p, panel_sz))
}

pub(super) fn settings_region(s: &App, p: &Pal, settings_sz: (f32, f32)) -> El {
    let narrow = settings_sz.0 > 0.0 && settings_sz.0 < 800.0;
    crate::settings::note_panel_width(if narrow { settings_sz.0 - 8.0 } else { 0.0 }, s.layout.narrow.sm());
    let pages = s.kernel.slots.untracked(&crate::settings::SETTINGS_PAGES);
    let active_page = &pages.page;
    let secrets_falls_back_to_general = *active_page == crate::settings::pages::Page::Secrets
        && crate::session::meta::flags::server_flag_state(s, &pages.server.key, "env_secrets") == Some(false);
    let updater_rev = (matches!(
        active_page,
        crate::settings::pages::Page::General | crate::settings::pages::Page::About | crate::settings::pages::Page::More
    ) || secrets_falls_back_to_general)
        .then(|| (crate::updater::revision_untracked(s), crate::updater::progress_revision_untracked(s)));
    let about_others = matches!(active_page, crate::settings::pages::Page::About)
        .then(crate::settings::about_others);
    let shortcuts_ver = matches!(active_page, crate::settings::pages::Page::Shortcuts)
        .then(crate::plugin_host::contrib::epoch);
    let active_renderer = matches!(active_page, crate::settings::pages::Page::Appearance | crate::settings::pages::Page::More)
        .then(|| s.active_renderer());
    let inputs = (
        shell_region_stamp(p),
        [settings_sz.0.to_bits(), settings_sz.1.to_bits()],
        crate::speech::listening(s),
        (updater_rev, about_others, shortcuts_ver, active_renderer, project_servers_stamp()),
        crate::plugin_host::ui::view::settings_surfaces_version(s),
        s.kernel.slots.version(&crate::settings::SETTINGS_SPLIT),
        [
            "settings",
            "settings-nav-groups",
            "settings-about-notices",
            "settings-theme-picker-scroll",
            "settings-results-scroll",
        ]
        .map(|k| opencode_ui::scroller::gutter(k) > 0.0),
    );
    rune::region_with("settings-page", inputs, || crate::settings::render_page_lazy(s, p, settings_sz))
}
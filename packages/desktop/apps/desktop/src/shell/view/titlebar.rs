//! The titlebar row (`titlebar.tsx`, `Desktop.dc.html` `.oc-bar`): a 44pt header across the
//! window's top in every layout. Top tabs put the app menu (off macOS), the sidebar toggle,
//! Search sessions, Automations, Settings, the tab strip and `+` in it; side tabs and the inbox
//! the app menu, the sidebar toggle and, while the sidebar is closed, New session. The plugins'
//! titlebar items end it. Its gaps, the bands above and below the controls and the stretch after
//! `+` move the window, double-click to maximize it and, on Windows, right-click for the window menu.

use rune_kit::shell::{TabOrientation, TabOverflow, WindowTitlebar};

pub(super) mod band;

use super::*;
use crate::layout_state::TabLayout;
use opencode_i18n::t;

/// The tab strip's key, whose width at the last layout the tabs share.
const STRIP: &str = "tab-strip";

/// Floor step (pt) for overflowing strip widths so most 1 pt resize ticks relayout without rebuilding.
const STRIP_BUCKET_PT: f32 = 8.0;

/// Matched-flight ids for the controls that move between the titlebar and the sidebar.
pub(crate) const NAV_HOME: &str = "shell-nav-home";
pub(crate) const NAV_SEARCH: &str = "shell-nav-search";
pub(crate) const NAV_NEW: &str = "shell-nav-new";
pub(crate) const NAV_AUTOMATIONS: &str = "shell-nav-automations";

/// Memoized narrow titlebar tabs trigger while the tabs drawer is closed, keyed on active tab
/// identity/title/status/avatar, Home state, visible tab count, palette, readability, scale, touch, and locale.
/// The trigger clips across (`clip_x`): a light theme's project avatar bakes its shadow into a tile
/// 2 pt wider than its 16 pt box on each side (`project-icon`'s `tile`), so the shadow stays inside
/// the button that draws it instead of counting as overflow. Nothing moves and nothing is cut.
fn narrow_tabs_trigger(s: &App, p: &Pal) -> El {
    use crate::narrow::NarrowHost as _;
    use std::hash::{DefaultHasher, Hash, Hasher};

    if s.narrow_state().tabs.is_open() {
        return crate::narrow::tabs::trigger(s, p).clip_x();
    }
    let _ = &*s.appearance_state.icons;
    let current = s.current_tab();
    let home = current.is_none() && s.home_shown();
    let page = if current.is_none() { crate::plugin_host::ui::pages::title(s) } else { None };
    let count = s.tab_count();
    let mut h = DefaultHasher::new();
    (
        (p.theme, p.generation, p.dark, p.forced, p.readable, opencode_ui::readability::stamp()),
        opencode_i18n::locale().id(),
        opencode_ui::scroller::device_scale().to_bits(),
        opencode_ui::style::touch_controls(),
        (
            rune::Tracked::id(&s.appearance_state.icons),
            rune::Tracked::version(&s.appearance_state.icons),
        ),
        count,
        current.as_deref(),
        home,
        page,
    )
        .hash(&mut h);
    if let Some(t) = current.as_deref().and_then(|uid| s.tab(uid)) {
        let face = super::tab_strip::face(s, t);
        let status = if t.is_draft() { s.tab_status(&t.id) } else { s.tab_status_of(t) };
        (
            t.is_draft(),
            face.title.as_str(),
            status,
            face.dir,
            face.project.map(|pr| {
                (
                    pr.id.as_str(),
                    pr.name.as_str(),
                    pr.directory.as_str(),
                    pr.icon.url.as_str(),
                    pr.icon.override_url.as_str(),
                    pr.icon.color.as_str(),
                )
            }),
        )
            .hash(&mut h);
    }
    rune::memo("narrow-tabs-trigger", h.finish(), || crate::narrow::tabs::trigger(s, p).clip_x())
}

/// The row: every layout and platform keeps one.
pub(super) fn titlebar(s: &App, p: &Pal, cx: &mut Cx<App>) -> Option<El> {
    let chrome = chrome();
    if chrome.row_h == 0.0 {
        return None;
    }
    let insets = window_insets(cx);
    let top = chrome.layout == TabLayout::Horizontal;
    let rtl = ui_direction() == rune::Direction::Rtl;
    let mut bar = WindowTitlebar::from_insets(insets)
        .key("titlebar")
        .height(chrome.row_h)
        .top_padding(chrome.row_pad)
        .leading_padding(leading_pad(if rtl { insets.trailing } else { insets.leading }))
        .trailing_padding(ROW_PAD)
        .gap(ROW_GAP)
        // The window's ground shows through (`zoom`'s `bg_deep`): the row draws no box of its own.
        .fill(rune::Color::TRANSPARENT)
        // Right to left the row runs from the window's right edge, and the window's own buttons
        // keep the sides the system gives them (`titlebar.tsx:192`).
        .direction(ui_direction());
    // Desktop's app menu is Windows' and Linux's (`windows-menu.tsx`); a browser has none.
    if app_menu_in_row() {
        bar = bar.leading(crate::app_menu::button(s, p).motion(GLIDE));
    }
    // A narrow window's row holds one trigger for the tabs' drawer (`titlebar.tsx:755`), and the
    // titlebar items' row after it.
    if chrome.narrow {
        let items = crate::plugin_host::titlebar_items(s, p);
        let trigger = narrow_tabs_trigger(s, p);
        let mut built = bar.trailing_padding(if items.is_some() { ROW_PAD } else { ROW_PAD + 6.0 }).tabs(trigger);
        if let Some(items) = items {
            built = built.trailing(items);
        }
        // Along the foot, its controls sit in the row's top 36, 8 clear of the window's edge.
        if chrome.bottom {
            let row = built
                .key("titlebar-foot")
                .height(chrome.row_h - 8.0)
                .top_padding(0.0)
                .build(&crate::palette::kit(p))
                .window_drag_thresholded();
            return Some(col().key("titlebar").w_full().h(chrome.row_h).child(row));
        }
        return Some(built.build(&crate::palette::kit(p)).window_drag_thresholded());
    }
    let settings_open = s.settings_open();
    if settings_open || !top {
        // Stationary titlebar toggle swaps immediately (`packages/app/src/shell/titlebar/titlebar.tsx:810`).
        // Settings keeps its glyph in the row as the open sidebar's (`Desktop.dc.html` settings
        // boards), as a picture: there is no layout to switch there (`App::can_switch_layout`).
        let open = *s.sidebar_open || settings_open;
        let toggle = if settings_open {
            toggle_mark(p)
        } else if open {
            // When the sidebar is open, `toggle_button` draws no unread badge and never depends on
            // the routed session; memoizing it pauses tracked reads so `toggle_button`'s
            // `current_tab()` never poisons `"titlebar"` with `&*s.route` on Side Tabs / Inbox switches.
            let toggle_ver = (
                (p.theme, p.generation, p.dark, p.forced, p.readable, opencode_ui::readability::stamp()),
                opencode_i18n::locale().id(),
                crate::keymap::overrides::version(),
            );
            rune::memo("sidebar-toggle", toggle_ver, || toggle_button(s, p, true, false))
        } else {
            toggle_button(s, p, false, false)
        };
        let mut built = bar.leading(toggle);
        // A closed sidebar leaves New session in the row (`.oc-tabs`).
        if !open {
            built = built.leading(row_new_button(p));
        }
        if let Some(items) = crate::plugin_host::titlebar_items(s, p) {
            built = built.trailing(items);
        }
        return Some(built.build(&crate::palette::kit(p)).window_drag_thresholded());
    }
    let route = rune::Tracked::untracked(&s.route);
    let home_open = (*route == Route::Home && *s.gestures.home_open) || crate::plugin_host::ui::pages::home_page_shown(s);
    let auto_open = *route == Route::Automations;
    let nav_ver = (
        (p.theme, p.generation, p.dark, p.forced, p.readable, opencode_ui::readability::stamp()),
        opencode_i18n::locale().id(),
        crate::keymap::overrides::version(),
        home_open,
        auto_open,
    );
    let nav = rune::memo("titlebar-nav", nav_ver, || {
        row()
            .gap(ROW_GAP)
            .center_y()
            .no_window_drag()
            .child(home_button(p, home_open))
            .child(search_button(p))
            .child(automations_button(p, auto_open))
            .child(nav_button(p, "tabs-settings", t!("sidebar.settings"), &ic::SETTINGS_GEAR, false)
                .help(t!("sidebar.settings"))
                .on_press(|s: &mut App, tx: &mut Tx| s.toggle_settings(tx)))
            .child(nav_button(p, "tabs-help", t!("sidebar.help"), &ic::HELP, false)
                .help(t!("sidebar.help"))
                .on_press(|_: &mut App, tx: &mut Tx| { crate::open_in::open_external(tx, "https://opencode.ai/docs/"); }))
    });
    let pinned_bar = super::sidebar::pinned_area::horizontal(s, p);
    let (visible_indices, sections) = crate::shell::navigation::tabs::horizontal_strip_indices(s);
    // Floor-quantize overflowing strip widths to 8 pt steps so the budget never exceeds the
    // real width (or crowds `+` / trailing controls) and most resize ticks stay relayout-only;
    // reject negative widths, and keep width 0 as `Some(0.0)` so tabs shrink instead of jumping to full width.
    // A divider takes its point and one more gap of the row.
    let fits = full_strip_w(visible_indices.len()) + sections.breaks.len() as f32 * 7.0;
    let viewport = cx.layout_with(STRIP, move |r| {
        let w = r[2];
        (w.is_finite() && w >= 0.0 && w < fits).then(|| if w >= STRIP_BUCKET_PT { (w / STRIP_BUCKET_PT).floor() * STRIP_BUCKET_PT } else { 0.0 })
    }).flatten();
    let strip = super::tab_strip::tab_strip_filtered(s, p, STRIP, TabOrientation::Horizontal, viewport, Some(new_button(p)), &visible_indices, sections);
    let bar = bar.leading(toggle_button(s, p, false, false)).leading(nav);
    let mut bar = match pinned_bar {
        Some(pins) => bar.leading(pins.no_window_drag()),
        None => bar,
    };
    if let Some(items) = crate::plugin_host::titlebar_items(s, p) {
        bar = bar.trailing(items);
    }
    Some(bar.tabs(strip).build(&crate::palette::kit(p)).window_drag_thresholded())
}

/// Points before the row's first control, past what the window keeps for its own buttons at the
/// row's start (`start`): the traffic lights' gap on macOS, else the row's own padding (also in
/// full screen, where the lights are gone).
fn leading_pad(start: f32) -> f32 {
    if cfg!(target_os = "macos") && start > 0.0 { LIGHTS_GAP } else { ROW_PAD }
}

/// The sidebar toggle's glyph where the toggle has nothing to switch (Settings): the row's
/// second button as the design draws it, with no hover, press, focus, tooltip or name. A press
/// there falls through to the row, which moves the window.
fn toggle_mark(p: &Pal) -> El {
    el().key("sidebar-toggle")
        .size(ROW_BUTTON, ROW_BUTTON)
        .center()
        .inert()
        .a11y_hidden()
        .child(icon(&ROW_SIDEBAR, 16.0).color(p.icon_muted).mirror_in_rtl())
}

/// New session in the row while the sidebar is closed (`.oc-tabs` `.oc-ib`): the row's third
/// icon button, and on a right-click the Recently closed menu.
fn row_new_button(p: &Pal) -> El {
    row()
        .key("row-new")
        .role("button")
        .label_static(t!("command.session.new"))
        .size(ROW_BUTTON, ROW_BUTTON)
        .radius(6.0)
        .focus_inset(p)
        .center()
        .hover(p.hover)
        .press(p.pressed)
        .help(t!("command.session.new")).help_keys(crate::keymap::Bind::TabNew.keycaps())
        .preserve_focus_on_press(true)
        .on_press(|s: &mut App, tx: &mut Tx| s.new_session(tx))
        .on_secondary_press(|s: &mut App, press: rune::PointerPress, tx: &mut Tx| crate::recently_closed::open(s, press, tx))
        .child(icon(&ROW_PLUS, 16.0).color(p.icon_muted))
}

/// A titlebar icon button (`Desktop.dc.html` `.oc-ib`): the row's 32 × 32, the hover wash,
/// a press brightening the icon to base ink, and the pressed wash with base ink while `pressed`.
fn nav_button(p: &Pal, key: &str, label: &str, glyph: &'static Icon, pressed: bool) -> El {
    let b = row()
        .key(key.to_owned())
        .role("button")
        .label(label.to_owned())
        .size(ROW_BUTTON, ROW_BUTTON)
        .radius(6.0)
        .focus_inset(p)
        .center()
        .hover(if pressed { rune::Color::TRANSPARENT } else { p.hover })
        // `ghost-muted`'s `:active` brightens the icon to `icon-base`; its pressed wash loses to the
        // hover rule, whose `:not([data-expanded])` makes it the more specific, so the hover wash stays.
        .press_color(p.icon)
        .child(icon(glyph, 16.0).color(if pressed { p.icon } else { p.icon_muted }));
    if pressed { b.fill(p.pressed) } else { b }
}

fn automations_button(p: &Pal, open: bool) -> El {
    nav_button(p, "automations", t!("automations.title"), &crate::automations::CLOCK, open)
        .help(t!("automations.title"))
        .matched(NAV_AUTOMATIONS).matched_crop().motion(GLIDE)
        .on_press(|s: &mut App, tx: &mut Tx| crate::automations::toggle(s, tx))
}

fn home_button(p: &Pal, open: bool) -> El {
    let label = t!("home.title");
    nav_button(p, "home", label, &super::sidebar::pinned_area::SESSIONS_STACK, open)
        .help(label).help_keys(crate::keymap::Bind::Home.keycaps())
        .matched(NAV_HOME).matched_crop().motion(GLIDE)
        .on_press(|s: &mut App, tx: &mut Tx| {
            s.toggle_home(tx);
        })
}

fn search_button(p: &Pal) -> El {
    nav_button(p, "search", t!("command.session.search"), &ic::MAGNIFYING_GLASS, false)
        .help(t!("command.session.search")).help_keys(crate::keymap::Bind::SessionSearch.keycaps())
        .matched(NAV_SEARCH).matched_crop().motion(GLIDE)
        .on_press(|s: &mut App, tx: &mut Tx| {
            s.close_settings();
            s.open_session_search(tx)
        })
}

/// `+` after the last tab (`RecentlyClosedTabsMenu`'s trigger, the row's 32 × 32 as `.oc-tabs`
/// `.oc-ib`): a new session tab, and on a right-click the Recently closed menu.
fn new_button(p: &Pal) -> El {
    row()
        .key("new")
        .role("button")
        .label_static(t!("command.session.new"))
        .size(ROW_BUTTON, ROW_BUTTON)
        .radius(6.0)
        .focus_inset(p)
        .center()
        .hover(p.hover)
        // As `nav_button`: pressed, the icon brightens and the hover wash stays.
        .press_color(p.icon)
        .help(t!("command.session.new")).help_keys(crate::keymap::Bind::TabNew.keycaps())
        .matched(NAV_NEW).matched_crop().motion(GLIDE)
        .preserve_focus_on_press(true)
        .on_press(|s: &mut App, tx: &mut Tx| s.new_session(tx))
        .on_secondary_press(|s: &mut App, press: rune::PointerPress, tx: &mut Tx| crate::recently_closed::open(s, press, tx))
        .child(icon(&ic::PLUS, 16.0).color(p.icon_muted))
}

/// A width at which `tabs` titlebar tabs, the gaps between them and the + after them all fit
/// at their full width: from there up the strip's width changes nothing the view draws. It
/// errs wide (every tab unpinned, a generous gap and +), which only reads the width sooner.
fn full_strip_w(tabs: usize) -> f32 {
    let TabOverflow::ShrinkThenScroll { max_width, .. } = TabOverflow::HORIZONTAL_DEFAULT else { return f32::INFINITY };
    tabs as f32 * (max_width + 8.0) + 96.0
}

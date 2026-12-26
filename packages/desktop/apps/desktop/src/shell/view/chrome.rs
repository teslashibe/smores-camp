//! Where the window's own controls sit over the shell (`Cx::chrome_insets`). Every platform and
//! every layout keeps one 44pt titlebar row (`Desktop.dc.html` `.oc-bar`), and the sidebar and
//! panels start right under it (`.oc-app`). Windows puts the caption buttons at the row's end
//! and the app menu at its start; macOS centres the traffic lights in the row, in place of the
//! app menu, and the sidebar toggle follows them.
//!
//! Linux takes Windows' row where the window has no frame but Rune's (a Wayland compositor that
//! draws none, GNOME's: `Cx::chrome_insets` then has a height): the window's controls sit in the
//! row, in place of a second bar above it. Desktop itself keeps the system's frame on Linux, so
//! this row is ours alone (#1146). Under X11 and compositors that draw the frame, the same row
//! sits under the native frame.

use std::cell::Cell;

use rune::{ChromeInsets, Color, El, Icon, Titlebar, el};

use crate::layout_state::TabLayout;

/// The titlebar row's height at 100 % in every layout and on every platform (`.oc-bar`), and
/// the titlebar the window declares at launch (`App::titlebar`).
pub(crate) const TITLEBAR_H: f32 = 44.0;
/// A row icon button's side (`.oc-ib`), the gap between the row's controls and the row's
/// padding at both ends (`.oc-bar`: `gap: 4px; padding: 0 8px`).
pub(crate) const ROW_BUTTON: f32 = 32.0;
pub(crate) const ROW_GAP: f32 = 4.0;
pub(crate) const ROW_PAD: f32 = 8.0;
/// The shell's margin at the window's sides and foot, and the gap between the sidebar column
/// and the main pane (`.oc-app`: `gap: 8px; padding: 0 8px 8px`).
pub(crate) const SHELL_INSET: f32 = 8.0;
/// The main pane's corner radius (`.oc-pane`, `--r-3`). Its outline is 1pt of `Pal::border_muted`.
pub(crate) const PANE_RADIUS: f32 = 10.0;
/// From the traffic lights' end to the row's first control (`macTrafficLightsGap`).
pub(crate) const LIGHTS_GAP: f32 = 10.0;
/// The traffic lights' left edge: where the app menu's glyph starts on the other platforms.
const LIGHTS_X: f32 = 16.0;
/// The traffic lights' place in the row at 100 %, as `mac_titlebar(1.0, false, false)` declares
/// it: the window's launch chrome (`rune::Chrome::traffic_lights`).
pub(crate) const ROW_LIGHTS: (f32, f32) = (LIGHTS_X, TITLEBAR_H / 2.0 - 7.0);

/// The row's glyphs as the design draws them (`.ico`: a 24 grid, 1.6 strokes, round ends).
pub(crate) static ROW_MENU: Icon = Icon {
    name: "row-menu",
    view: 24.0,
    body: r#"<path d="M4 7h16M4 12h16M4 17h16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>"#,
};
pub(crate) static ROW_SIDEBAR: Icon = Icon {
    name: "row-sidebar",
    view: 24.0,
    body: r#"<path d="M6 5h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM10 5v14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>"#,
};
pub(crate) static ROW_PLUS: Icon = Icon {
    name: "row-plus",
    view: 24.0,
    body: r#"<path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>"#,
};

/// Windows keeps the caption buttons in the titlebar row.
const WINDOWS: bool = cfg!(target_os = "windows");

/// `--bare-window`: draws the window as the design does, on any platform. No room is kept for
/// traffic lights or caption buttons at either edge, the window shows none, and the row opens
/// with the app menu as it does on Windows. For measuring the app against the design.
pub(crate) fn bare_window() -> bool {
    static BARE: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *BARE.get_or_init(|| crate::flag("--bare-window"))
}

/// What the window's own controls take of the titlebar row (`Cx::chrome_insets`), with nothing
/// at either edge under `--bare-window`. Every reader of the insets goes through here.
pub(crate) fn window_insets(cx: &rune::Cx<crate::App>) -> ChromeInsets {
    let mut insets = cx.chrome_insets();
    if bare_window() {
        insets.leading = 0.0;
        insets.trailing = 0.0;
    }
    insets
}

/// The row opens with the app menu (`windows-menu.tsx`): Windows' and Linux's, and every
/// platform's under `--bare-window`. macOS has the menu bar and a browser has none.
pub(crate) fn app_menu_in_row() -> bool {
    bare_window() || !cfg!(any(target_os = "macos", target_arch = "wasm32"))
}

/// The window's chrome as this frame's view sees it: plain data read once per frame.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct WindowChrome {
    /// Physical left inset reserved for the window's own controls (`ChromeInsets::leading`):
    /// macOS LTR traffic lights, mirrored Windows RTL caption buttons, or Linux left-edge buttons.
    /// 0 without controls on the physical left edge.
    pub lights_end: f32,
    /// The titlebar row's height: every layout keeps one.
    pub row_h: f32,
    /// Points above the row's controls: 8 under a phone's notch, else 0 (they sit centred).
    pub row_pad: f32,
    /// Physical right inset reserved for the window's own controls (`ChromeInsets::trailing`):
    /// Windows LTR caption buttons, mirrored macOS RTL traffic lights, or Linux right-edge buttons.
    /// 0 without controls on the physical right edge.
    pub caption_w: f32,
    /// One device pixel in shell points, as Chromium draws a 1px CSS rule at this scale and zoom.
    pub hairline: f32,
    /// The layout the shell shows: top tabs' while the window is narrow.
    pub layout: TabLayout,
    /// The window is below Desktop's 768 px breakpoint (`narrow`).
    pub narrow: bool,
    /// A narrow window keeps its titlebar row along its foot (Settings › Bottom navigation).
    pub bottom: bool,
    /// The window's own controls sit in a titlebar row every layout keeps: Windows, and Linux
    /// where the window's frame is Rune's.
    pub caption_row: bool,
    /// Measured height of the global `window.top` plugin strip mounted directly below the titlebar row.
    pub top_slot_h: f32,
}

thread_local! {
    static CHROME: Cell<WindowChrome> = const {
        Cell::new(WindowChrome { lights_end: 0.0, row_h: 0.0, row_pad: 0.0, caption_w: 0.0, hairline: 1.0, layout: TabLayout::Horizontal, narrow: false, bottom: false, caption_row: WINDOWS, top_slot_h: 0.0 })
    };
}

/// The titlebar's height in window points at the app's `zoom`, for `Cx::titlebar_height`.
/// Grows with a zoom in and holds zoomed out, as Windows caption buttons do (`titleBarOverlay`).
pub(crate) fn titlebar_height(zoom: f32) -> f32 {
    TITLEBAR_H * zoom.max(1.0)
}

/// Hides the window's own buttons under `--bare-window` (`Titlebar::controls`).
fn bare(titlebar: Titlebar) -> Titlebar {
    if bare_window() { titlebar.controls(false) } else { titlebar }
}

/// The titlebar the window declares at launch off macOS (`App::titlebar`).
pub(crate) fn launch_titlebar() -> Titlebar {
    bare(Titlebar::new(TITLEBAR_H))
}

/// The titlebar a `--bare-window` run declares each frame at `zoom`: the row's height, and no
/// buttons of the window's own on any platform.
pub(crate) fn bare_titlebar(zoom: f32) -> Titlebar {
    let h = if cfg!(target_os = "macos") { (TITLEBAR_H * zoom).round() } else { titlebar_height(zoom) };
    Titlebar::new(h).controls(false)
}

/// The titlebar macOS declares at `zoom`: the 44pt row in every layout, with the traffic lights
/// centred in it and `LIGHTS_X` in; at the window's top edge, `(14, 14)`, while a narrow window
/// keeps the row along its foot (`bottom`). Under a whole-window plugin page (`page`) the row is
/// covered and the lights sit on the centre line of the page's own 64pt header (`PAGE_DRAG_H`),
/// level with its wordmark.
pub(crate) fn mac_titlebar(zoom: f32, bottom: bool, page: bool) -> Titlebar {
    let h = (TITLEBAR_H * zoom).round();
    let (x, y) = match () {
        _ if page => (LIGHTS_X, (PAGE_DRAG_H / 2.0 * zoom - 7.0).round()),
        _ if bottom => (14.0, 14.0),
        _ => (LIGHTS_X, (TITLEBAR_H / 2.0 * zoom - 7.0).round()),
    };
    bare(Titlebar::new(h).traffic_lights(x, y))
}

/// The titlebar macOS declares for the dedicated popped-out Settings window (`shell.tsx`,
/// `opencode#67759`): 42 pt band with traffic lights at `(14, 14)`.
pub(crate) fn settings_mac_titlebar() -> Titlebar {
    bare(Titlebar::new(42.0).traffic_lights(14.0, 14.0))
}

/// The titlebar `view::app`'s first run sets in a window of the saved zoom (`App::load_live`,
/// `App::new_window`), for `rune::App::titlebar`: the window opens with its traffic lights
/// there, so Rune draws a launch's first frame once.
#[cfg(target_os = "macos")]
pub(crate) fn saved_mac_titlebar() -> Titlebar {
    let zoom = crate::tabs::load_zoom().or_else(|| crate::arg("--zoom").and_then(|z| z.parse::<f32>().ok())).unwrap_or(1.0);
    let eff = super::active_zoom(zoom.clamp(crate::shortcuts::ZOOM_MIN, crate::shortcuts::ZOOM_MAX));
    mac_titlebar(eff, false, false)
}

/// Notes the window's chrome for this frame's view (`view::app`), drawn at the app's `zoom`.
/// The insets and `scale` are the view's (`window_insets`, `Cx::env`), at the zoom. Where the
/// caption buttons sit in the row it is the titlebar's height (`titlebar_height`), so it lines up
/// with them at every zoom: 44pt zoomed out (`44 / min(zoom, 1)` in the shell, as Desktop's),
/// and 44 shell points zoomed in. Elsewhere it is 44 shell points at every zoom.
/// `notch`: the browser reports a top safe area (a phone's status bar or camera housing).
pub(crate) fn set_chrome(insets: ChromeInsets, zoom: f32, scale: f32, layout: TabLayout, narrow: bool, bottom: bool, notch: bool) {
    // Rune's own frame on Linux reports the titlebar's height, as Windows' does; a native frame
    // reports none.
    let caption_row = WINDOWS || (cfg!(target_os = "linux") && insets.height > 0.0);
    let (row_h, row_pad) = match () {
        // Full screen hides the caption buttons, not the row.
        _ if caption_row => (titlebar_height(zoom) / zoom, 0.0),
        // A narrow page's top row keeps 8 more under a top safe area (`titlebar.tsx`'s
        // `mobileTopClearance`: `max(8px, min(16px, env(safe-area-inset-top) * 1000))`).
        _ if layout == TabLayout::Horizontal && narrow && !bottom && notch => (TITLEBAR_H + 8.0, 8.0),
        _ => (TITLEBAR_H, 0.0),
    };
    let hairline = scale.floor().max(1.0) / scale;
    // Linux's controls are in the row, so it stays at the window's top: along the foot they
    // would sit over the panels with nothing to move the window by.
    let bottom = narrow && bottom && (WINDOWS || !caption_row);
    let chrome = WindowChrome { lights_end: insets.leading, row_h, row_pad, caption_w: insets.trailing, hairline, layout, narrow, bottom, caption_row, top_slot_h: 0.0 };
    CHROME.with(|c| c.set(chrome));
    // The row a modal dialog stays out of while the window's own buttons sit in it: none on the
    // Web, a phone, under a native frame, in full screen (the buttons are hidden) and under
    // `--bare-window`.
    let row = match () {
        _ if chrome.lights_end == 0.0 && chrome.caption_w == 0.0 => 0.0,
        _ if caption_row => chrome.row_h.max(insets.height),
        // macOS centres the traffic lights in the row's 44 shell points at every zoom.
        _ => chrome.row_h,
    };
    // Windows' visible custom-frame caption buttons hit-test `HTCLOSE` ahead of raised client
    // overlays (mirrored RTL caption buttons on the physical left edge included), so there the
    // dialogs' window starts under the row. Elsewhere a dialog centres in the whole window, as
    // the design draws it, and only gets shorter to stay out of the row (`DialogSize::height`).
    let (dialog_top, dialog_band) = if cfg!(target_os = "windows") { (row, 0.0) } else { (0.0, row) };
    opencode_ui::style::set_dialog_top_inset(dialog_top);
    opencode_ui::dialog::set_clear_band(dialog_band);
}

impl std::hash::Hash for WindowChrome {
    fn hash<H: std::hash::Hasher>(&self, state: &mut H) {
        [
            self.lights_end.to_bits(),
            self.row_h.to_bits(),
            self.row_pad.to_bits(),
            self.caption_w.to_bits(),
            self.hairline.to_bits(),
            self.top_slot_h.to_bits(),
        ]
        .hash(state);
        self.layout.hash(state);
        [self.narrow, self.bottom, self.caption_row].hash(state);
    }
}

/// The window's chrome for the view being built.
pub(crate) fn chrome() -> WindowChrome {
    CHROME.with(Cell::get)
}

/// Replaces the thread-local window chrome and returns the previous value so isolated
/// `RetainedRegion` splices keep multi-window chrome state isolated.
pub(crate) fn replace_chrome(next: WindowChrome) -> WindowChrome {
    CHROME.with(|c| c.replace(next))
}

pub(crate) fn set_top_slot_h(h: f32) {
    CHROME.with(|c| {
        let mut next = c.get();
        next.top_slot_h = if h.is_finite() && h > 0.0 { h } else { 0.0 };
        c.set(next);
    });
}

/// The top band of a page with no titlebar row of its own (a plugin's whole-window page, the
/// Connect screen): as tall as S'more's page header (`Desktop.dc.html` `.oc-splash-top`).
pub const PAGE_DRAG_H: f32 = 64.0;

thread_local! {
    /// A whole-window plugin page is among the overlays of the view being built.
    static PAGE_COVER: Cell<bool> = const { Cell::new(false) };
}

/// Notes whether a whole-window plugin page covers the shell in the view being built:
/// `view::app` clears it before it builds the overlays, and the plugin host sets it as it
/// builds such a page. macOS places the traffic lights by it (`mac_titlebar`).
pub(crate) fn set_page_cover(covered: bool) {
    PAGE_COVER.with(|c| c.set(covered));
}

/// Whether the overlays built so far in this view hold a whole-window plugin page.
pub(crate) fn page_cover() -> bool {
    PAGE_COVER.with(Cell::get)
}

/// A strip along the window's top edge that moves the window, clear of the window's own buttons
/// at both physical edges. It stays live while a dialog is open (`modal_exempt`): a whole-window
/// modal turns every other drag region off, so the window could not be moved until it closed.
pub fn drag_strip(key: &'static str, h: f32) -> El {
    let (left, right) = chrome().physical_chrome_insets();
    el().key(key).pin(Some(left), Some(0.0), Some(right), None).h(h).window_drag_thresholded().modal_exempt(true).unmirrored()
}

impl WindowChrome {
    /// Physical left and right insets reserved for the window's own controls (`ChromeInsets::leading`
    /// and `ChromeInsets::trailing`): macOS traffic lights, Windows caption buttons (including
    /// mirrored RTL caption buttons on the physical left edge), or Linux frame buttons. Pair with
    /// `.unmirrored()` so physical pin edges always clear the native controls.
    pub fn physical_chrome_insets(&self) -> (f32, f32) {
        (self.lights_end, self.caption_w)
    }

    /// Where the sidebar and panels start: right under the titlebar row (`.oc-app`).
    pub fn top(&self) -> f32 {
        self.chrome_top() + self.top_slot_h
    }

    /// Top inset reserved solely by the titlebar row (excluding `window.top`).
    pub fn chrome_top(&self) -> f32 {
        // A titlebar along the foot leaves the panels' top edge to the window's (`shell.tsx:221`).
        if self.bottom { 0.0 } else { self.row_h }
    }

    /// Where the main area starts (`<main>`, `shell.tsx`): right under the titlebar row, above
    /// the inset the panels keep in it. A plugin's server cover fills it from there.
    pub fn main_top(&self) -> f32 {
        let bar = if self.bottom { 0.0 } else { self.row_h };
        bar + self.top_slot_h
    }

    /// Room the shell keeps along its foot for a titlebar there.
    pub fn foot(&self) -> f32 {
        if self.bottom { self.row_h } else { 0.0 }
    }

    /// Whether the sidebar opens with its own header line: only without a titlebar row, which
    /// every layout now keeps.
    pub fn sidebar_header(&self) -> bool {
        self.row_h == 0.0
    }

    /// The room a header at the panel's top-left keeps for the collapsed sidebar toggle,
    /// counted from the shell inset plus the header's padding (18): past the traffic lights and
    /// their 10pt gap (`macTrafficLightsGap`), or just the toggle and its gap (32). None while
    /// the toggle stays in the titlebar row, or top tabs have no sidebar.
    pub fn collapsed_slot(&self) -> f32 {
        if !self.sidebar_header() {
            return 0.0;
        }
        if self.lights_end > 0.0 { self.lights_end + 10.0 - 18.0 + 32.0 } else { 32.0 }
    }

    /// What a header's `toggle-space` takes: the collapsed slot less the toggle's 4pt gap
    /// while the sidebar is closed.
    pub fn toggle_space(&self, sidebar_open: bool) -> f32 {
        let slot = self.collapsed_slot();
        if sidebar_open || slot == 0.0 { 0.0 } else { slot - 4.0 }
    }

    /// The header line's sidebar toggle's resting spot, top-left in window points, with the
    /// sidebar open `w` wide or closed.
    pub fn toggle_at(&self, open: bool, w: f32) -> (f32, f32) {
        let x = if open { w - super::INSET_END - 28.0 } else { 18.0 + self.collapsed_slot() - 4.0 - 28.0 };
        (x, 18.0)
    }
}

/// The caption buttons' symbols: white over a dark titlebar, black over a light one, as
/// Electron's `symbolColor` follows Desktop's tone. It's judged from the theme's own
/// background, so every theme reads in both modes: whichever of the two contrasts more
/// (relative luminance 0.179 is where they tie).
pub(crate) fn caption_color(bg: Color) -> Color {
    if bg.luminance() < 0.179 { Color::WHITE } else { Color::BLACK }
}

//! The settings search's own rows on Preferences, Appearance, Notifications, Shortcuts and
//! Advanced: the ones no `PreferenceRow` describes.

use opencode_i18n::key;

use crate::pages::Page;

const TIMELINE: Option<opencode_i18n::Key> = Some(key!("settings.timeline.title"));
const GENERAL: Option<opencode_i18n::Key> = Some(key!("settings.general.section.general"));
const LOOK: Option<opencode_i18n::Key> = Some(key!("settings.general.section.appearance"));

pub(in crate::search) const ROWS: &[crate::search::Row] = &[
    (Page::General, "settings-share-usage", key!("rune.camp.setprefs.usage.title"), Some(key!("rune.camp.setprefs.privacy")), Some(key!("rune.camp.setprefs.usage.description")), "privacy telemetry analytics usage anonymous"),
    (Page::Appearance, "settings-ui-font", key!("rune.camp.setprefs.uiFont.title"), None, Some(key!("rune.camp.setprefs.uiFont.description")), "interface typeface font"),
    (Page::Appearance, "settings-code-font", key!("rune.camp.setprefs.codeFont.title"), None, Some(key!("rune.camp.setprefs.codeFont.description")), "code typeface font monospace"),
    (Page::Appearance, "settings-zoom", key!("settings.appearance.row.zoom.title"), None, Some(key!("rune.camp.setprefs.zoom.description")), "scale size text font larger bigger accessibility"),
    // setprefsfix: the rows Advanced draws itself (`pages/more.rs`).
    (Page::More, "terminal-placement", key!("rune.settings.general.row.terminalPlacement.title"), GENERAL, Some(key!("rune.settings.general.row.terminalPlacement.description")), "terminal dock side bottom"),
    #[cfg(windows)]
    (Page::More, "terminal-marks-pwsh", key!("rune.settings.general.row.terminalMarks.search"), GENERAL, None, "terminal shell integration prompt marks osc 133 powershell pwsh cmd git bash wsl"),
    (Page::More, "settings-timeline-detail", key!("settings.timeline.detail"), TIMELINE, None, "thinking reasoning tools timeline summary detailed"),
    (Page::More, "settings-terminal-font", key!("settings.general.row.terminalFont.title"), LOOK, Some(key!("settings.general.row.terminalFont.description")), "terminal typeface font"),
    (Page::More, "settings-text-renderer", key!("rune.textRendering.title"), LOOK, Some(key!("rune.textRendering.description")), "font antialiasing smoothing windfoil directwrite cleartype retina"),
    #[cfg(not(target_arch = "wasm32"))]
    (Page::More, "settings-renderer", key!("rune.renderer.title"), LOOK, Some(key!("rune.renderer.description")), "graphics gpu cpu software hardware acceleration memory remote desktop rdp vm restart"),
    #[cfg(target_arch = "wasm32")]
    (Page::More, "settings-renderer", key!("rune.renderer.title"), LOOK, Some(key!("rune.renderer.description.web")), "graphics gpu cpu software hardware acceleration memory webgpu canvas reload"),
];

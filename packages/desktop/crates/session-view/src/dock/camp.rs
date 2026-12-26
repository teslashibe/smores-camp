//! The parts the question and permission docks share as the Camp boards draw them
//! (DesktopQuestion, DesktopPermission): their text sizes, two glyphs and the buttons.

use rune::{El, Icon, TextStyle, Tx};
use rune_kit::{ButtonSkin, ButtonVariant};

use crate::palette::Pal;

/// Words 13/20 at 400, and at 500 for titles, answers and buttons.
pub(super) const WORDS: TextStyle = TextStyle::new(13.0, 400.0).lh(20.0);
pub(super) const WORDS_MED: TextStyle = TextStyle::new(13.0, 500.0).lh(20.0);
/// A question over its answers: 14/22 at 500.
pub(super) const LEGEND: TextStyle = TextStyle::new(14.0, 500.0).lh(22.0);
/// A command: 13/20 in the boards' mono face.
pub(super) const CODE: TextStyle =
    TextStyle::new(13.0, 400.0).family(rune::Family::Named("IBM Plex Mono, OpenMono")).lh(20.0);

/// The boards' padlock (`icons/lock.svg`).
pub(super) static LOCK: Icon = Icon {
    name: "dock-lock",
    view: 24.0,
    body: r#"<g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></g>"#,
};

/// The boards' minus sign (`icons/minus.svg`).
pub(super) static MINUS: Icon = Icon {
    name: "dock-minus",
    view: 24.0,
    body: r#"<path d="M6 12h12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>"#,
};

/// The boards' plus sign, which brings a minimized question back.
pub(super) static PLUS: Icon = Icon {
    name: "dock-plus",
    view: 24.0,
    body: r#"<path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>"#,
};

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Kind {
    /// The main answer, on the flame fill.
    Primary,
    /// A second answer, inside a hairline in the border colour.
    Outline,
    /// A quiet answer in the muted text colour.
    Ghost,
}

/// A dock button: the app's 32 pt button in one of the boards' three looks. Without `press` it
/// is drawn dimmed and takes no input, as while a reply is on its way.
pub(super) fn button<S: 'static>(
    p: &Pal,
    key: &str,
    label: &str,
    kind: Kind,
    press: Option<impl Fn(&mut S, &mut Tx) + 'static>,
) -> El {
    let variant = match kind {
        Kind::Primary => ButtonVariant::Submit,
        Kind::Outline => ButtonVariant::Outline,
        Kind::Ghost => ButtonVariant::Ghost,
    };
    let live = press.is_some();
    let mut b = opencode_ui::widgets::button(label, variant).disabled(!live);
    if kind == Kind::Outline {
        // The board's outline is a 1 pt edge in `border-base`; the kit's is an inset ring.
        b = b.skin_with(|skin| ButtonSkin { ring: None, sheen: None, disabled_opacity: 0.5, ..skin });
    }
    if let Some(press) = press {
        b = b.on_press(press);
    }
    let el = b.build(&crate::palette::kit(p)).key(key.to_owned());
    let el = if kind == Kind::Outline { el.border(1.0, p.border) } else { el };
    opencode_ui::widgets::not_allowed(el, !live)
}

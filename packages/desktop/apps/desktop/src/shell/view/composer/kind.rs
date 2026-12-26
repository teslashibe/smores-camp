//! Which composer the page that shows draws.
//!
//! A session's page draws one of three kinds ([`ComposerKind`]): a plain session's, the camp
//! leader's, or a team member's. [`look`] turns the kind and what else the host knows into what
//! is drawn: which bar, which placeholder and the permission mode. [`held`] says whether the
//! set-up dialog holds Send back. Everything in the composer that differs between pages reads
//! these, and [`look_stamp`] goes into every stamp the composer is cached under.

use std::hash::{Hash, Hasher};

use opencode_i18n::t;
use opencode_kernel::Slot;

use crate::palette::Pal;
use crate::plugin_host::services::session::owners::{self, OwnerKind};
use crate::session::composer::permissions::{self, PermissionMode};
use crate::{App, Route};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub(crate) enum ComposerKind {
    Session,
    Leader,
    Member,
}

/// The kind of composer `session_id`'s page draws, with the name a member's words address:
/// whose session it is comes from the one call that says it, [`owners::kind_of`]. A member
/// whose owner gave no name goes by the session's title, as the page's header does.
pub(crate) fn composer_kind<'a>(app: &'a App, session_id: &str) -> (ComposerKind, &'a str) {
    match owners::kind_of(app, session_id) {
        Some((OwnerKind::Leader, _)) => (ComposerKind::Leader, ""),
        Some((OwnerKind::Member, Some(name))) => (ComposerKind::Member, name),
        Some((OwnerKind::Member, None)) => (ComposerKind::Member, app.session_untracked(session_id).map_or("", |info| info.title.trim())),
        None => (ComposerKind::Session, ""),
    }
}

/// The bar under the editor.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub(crate) enum Bar {
    /// The add button, the agent, the permission mode, the model and its effort.
    Full,
    /// The add button and the model.
    Short,
    /// The landing page before a camp leader exists: a plus mark and the one word S’mores.
    Landing,
}

/// Whom the placeholder addresses.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub(crate) enum Words {
    Session,
    Leader,
    /// A member who has a message already.
    Member(String),
    /// A member's page with no message yet.
    MemberNew(String),
}

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub(crate) struct Look {
    pub bar: Bar,
    pub words: Words,
    pub mode: PermissionMode,
}

/// A scene's stand-in for a page the fixture has no session for: the kind, whether the page
/// has a message, and the member's name. Only scenes set it.
#[derive(Default)]
pub(crate) struct SceneKind(pub(crate) Option<(ComposerKind, bool, &'static str)>);

pub(crate) static COMPOSER_SCENE: Slot<SceneKind> = Slot::new();

/// The plugin that owns set-up, and the ids it gives its set-up dialog: `setup` for the steps of
/// a set height, `setup-fit` for the steps as tall as their content. Another plugin's dialog with
/// the same id holds nothing.
const SETUP_PLUGIN: &str = "smore-openwork";
const SETUP_DIALOGS: [&str; 2] = ["setup", "setup-fit"];
/// Where that plugin saves how far set-up has come (its store `onboarding`, field `stage`), and
/// the command that opens set-up at its first step: the sidebar's Finish set-up row runs the same
/// action (`camp.actions.setup.open()`).
const SETUP_STORE: (&str, &str) = ("plugin.smore-openwork", "onboarding");
const SETUP_COMMAND: &str = "smore-openwork.run-setup";

/// Whether the set-up dialog is open over the page.
pub(crate) fn setup_open(app: &App) -> bool {
    rune::Tracked::untracked(&app.plugins).dialog.as_ref().is_some_and(|d| d.plugin.as_ref() == SETUP_PLUGIN && SETUP_DIALOGS.iter().any(|id| d.id == *id))
}

/// What the page's composer follows that no view reads by itself: [`poll`] keeps it, so the
/// composer draws again when the set-up dialog opens or closes over it.
#[derive(Clone, Copy, Default, PartialEq, Eq)]
pub(crate) enum PageFacts {
    /// No set-up dialog is open.
    #[default]
    Open,
    /// The set-up dialog is open over the page: Send is disabled and nothing sends.
    Held,
    /// The set-up dialog is open over the landing page before a camp leader exists: the New
    /// session page of a window that lists no session at all, or Home while the app's first open
    /// waits on set-up. Send is held here too. Once the dialog is closed the New session page
    /// draws the plain composer, model picker and folder row included.
    Landing,
    /// Home while the app's first open waits on a set-up that was closed before it was finished:
    /// the pane still draws the landing page's composer. It takes no typing, and a press on it or
    /// a key typed into it opens set-up again ([`reopen_setup`]).
    Unfinished,
}

pub(crate) static COMPOSER_PAGE: Slot<PageFacts> = Slot::new();

/// Keeps [`COMPOSER_PAGE`] in step with the host, once a tick.
pub(crate) fn poll(app: &mut App) -> bool {
    let setup = setup_open(app);
    let now = if first_open_waits(app) {
        if setup { PageFacts::Landing } else { PageFacts::Unfinished }
    } else if !setup {
        PageFacts::Open
    } else if matches!(rune::Tracked::untracked(&app.route), Route::Draft(_)) && rune::Tracked::untracked(&app.sessions).is_empty() {
        PageFacts::Landing
    } else {
        PageFacts::Held
    };
    let changed = *app.kernel.slots.untracked(&COMPOSER_PAGE) != now;
    if changed {
        *app.kernel.slots.get_mut(&COMPOSER_PAGE) = now;
    }
    changed
}

/// Whether the window rests on an empty Home only because the app's first open waits on set-up:
/// set-up makes the work folder when it finishes, so until then there is no folder for a draft
/// (`resolve_landing` lands none) and nothing else fills the pane. A profile whose set-up is done
/// or not yet started (the Welcome page covers the window) keeps its pane as it was.
fn first_open_waits(app: &App) -> bool {
    matches!(rune::Tracked::untracked(&app.route), Route::Home)
        && crate::launch::onboarding::is_pending()
        && crate::launch::onboarding::eligible_for_onboarding(app)
        && !*rune::Tracked::untracked(&app.gestures.home_open)
        && crate::plugin_host::ui::pages::current(app).is_none()
        && !crate::view::home::connection_required(app)
        && crate::storage::json(SETUP_STORE.0, SETUP_STORE.1).is_some_and(|v| v.get("stage").and_then(|st| st.as_str()) == Some("setup"))
}

/// Whether the set-up dialog holds Send on the page that shows.
pub(crate) fn held(app: &App) -> bool {
    matches!(*app.kernel.slots.get(&COMPOSER_PAGE), PageFacts::Held | PageFacts::Landing)
}

/// Whether the page that shows is the landing page before a camp leader exists.
pub(crate) fn landing_page(app: &App) -> bool {
    matches!(*app.kernel.slots.get(&COMPOSER_PAGE), PageFacts::Landing | PageFacts::Unfinished)
        && matches!(rune::Tracked::untracked(&app.route), Route::Draft(_) | Route::Home)
}

/// Whether the landing page's composer leads back to a set-up closed before it was finished.
pub(crate) fn unfinished(app: &App) -> bool {
    *app.kernel.slots.get(&COMPOSER_PAGE) == PageFacts::Unfinished
}

/// Opens set-up again at its first step, through the plugin's own command. Nothing is sent and
/// nothing typed is kept.
pub(crate) fn reopen_setup(app: &mut App, tx: &mut rune::Tx) {
    crate::plugin_host::bridge::commands::run_command(app, SETUP_COMMAND, tx);
}

fn has_message(app: &App, session_id: &str) -> bool {
    rune::Tracked::untracked(&app.transcripts)
        .get(session_id)
        .is_some_and(|t| !t.messages.is_empty() || t.has_cold())
}

/// Whom the placeholder addresses, without the name.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
enum Who {
    Session,
    Leader,
    Member,
    MemberNew,
}

/// What [`look`] is made of, with the member's name borrowed, so [`look_stamp`] hashes it
/// without building the words: the bar, whom the words address, the name, whether Send is held,
/// and the permission mode.
fn parts(app: &App) -> (Bar, Who, &str, bool, PermissionMode) {
    let held = held(app);
    // Read-only examples may describe a mode that the installed server cannot run.
    // Keep their appearance separate from the policy used for every real send.
    let mode = if matches!(rune::Tracked::untracked(&app.source), crate::Source::Fixture)
        && rune::Tracked::untracked(&app.fixture_run.fixture)["composerPreview"]["mode"] == "auto"
    {
        PermissionMode::Auto
    } else {
        permissions::shown_mode(app)
    };
    let plain = |bar, who| (bar, who, "", held, mode);
    let id = match rune::Tracked::untracked(&app.route) {
        Route::Session { id, .. } => id,
        Route::Draft(_) | Route::Home if landing_page(app) => return plain(Bar::Landing, Who::Leader),
        _ => return plain(Bar::Full, Who::Session),
    };
    let (kind, started, name) = match app.kernel.slots.get(&COMPOSER_SCENE).0 {
        Some(scene) => scene,
        None => {
            let (kind, name) = composer_kind(app, id);
            (kind, has_message(app, id), name)
        }
    };
    match kind {
        ComposerKind::Session => plain(Bar::Full, Who::Session),
        ComposerKind::Leader => plain(Bar::Short, Who::Leader),
        // A member's page draws the short bar until it has a message, then the full one.
        ComposerKind::Member if name.is_empty() => plain(if started { Bar::Full } else { Bar::Short }, Who::Session),
        ComposerKind::Member if started => (Bar::Full, Who::Member, name, held, mode),
        ComposerKind::Member => (Bar::Short, Who::MemberNew, name, held, mode),
    }
}

/// What the composer on the page that shows draws.
pub(crate) fn look(app: &App) -> Look {
    let (bar, who, name, _, mode) = parts(app);
    let words = match who {
        Who::Session => Words::Session,
        Who::Leader => Words::Leader,
        Who::Member => Words::Member(name.to_owned()),
        Who::MemberNew => Words::MemberNew(name.to_owned()),
    };
    Look { bar, words, mode }
}

/// [`look`] as one number, for the stamps the composer is cached under.
pub(crate) fn look_stamp(app: &App) -> u64 {
    let mut h = rustc_hash::FxHasher::default();
    parts(app).hash(&mut h);
    h.finish()
}

/// The empty prompt's words for a page.
pub(crate) fn placeholder(words: &Words) -> String {
    match words {
        Words::Session => t!("rune.camp.composer.placeholder.session", slash = "/", at = "@"),
        Words::Leader => t!("rune.camp.composer.placeholder.leader").to_owned(),
        Words::Member(name) => t!("rune.camp.composer.placeholder.member", name = name),
        Words::MemberNew(name) => t!("rune.camp.composer.placeholder.memberNew", name = name),
    }
}

/// The permission dock's mode chip: the composer's, named by the mode it shows so its name starts
/// with its words, with the mode's line read after it. The word before it names its group.
pub(super) fn dock_chip(app: &App, p: &Pal) -> rune::El {
    let mode = permissions::shown_mode(app);
    let face = permissions::mode_face(mode);
    super::chips::permission(app, p, mode).label_static(face.label).description_static(face.line)
}

/// Who a permission raised in `session` comes from, a team member by name or else the assistant,
/// and the folder it works in, for the permission dock's first line.
pub(super) fn dock_asker(app: &App, session: &str) -> Option<session_view::dock::Asker> {
    let info = app.session_untracked(session)?;
    let name = match composer_kind(app, session) {
        (ComposerKind::Member, name) if !name.is_empty() => Some(name.to_owned()),
        _ => None,
    };
    let folder = (!opencode_kit::path::is_scratch(&info.directory)).then(|| app.project_label(info));
    Some(session_view::dock::Asker { name, folder })
}

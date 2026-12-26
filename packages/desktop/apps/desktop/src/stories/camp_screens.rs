//! Forced screens: `--openwork-screen NAME` shows one of the design boards' native screens with
//! the board's sample data, in every build.
//!
//! A name in the table loads its embedded fixture (`assets/camp-screens/`) and runs its stage once
//! the first frame has shown, so the right route, popover, dock, panel or dialog is open. With
//! `--fixture FILE` the file is the whole fixture: the screen's embedded layers are not laid over
//! it, so the file has to open the session and hold the data the screen shows. A name that isn't
//! in the table belongs to the plugin, which draws it or reports that no screen has that name;
//! this file gives it the app fixture's world with no sessions, and no stage.
//!
//! Every run with `--openwork-screen` is read-only, whatever follows the option (`forced`): it
//! counts as a demo run (`demo::requested`), so it never reads or writes the app's server, its
//! storage stays in memory, and no tabs, settings, window state or recent items are saved. The
//! option is read as `--openwork-screen NAME` or `--openwork-screen=NAME`, here and by plugins.
//!
//! Each later package owns one file under `camp_screens/` (its names, their fixture layers and
//! their stages) and its own fixture files. The table below only joins them.

use std::sync::OnceLock;

use rune::Tx;
use serde_json::Value;

use crate::{App, Route, Source};

mod credits;
mod docks;
mod leader;
mod member;
mod menus;
mod picker;
mod review;
mod session;
mod settings;
mod sidebar;
// listsfix: the host asks `slash::commands_board` whether the `/` list shows the board's nine.
pub(crate) mod slash;
mod terminal;

/// The session boards' world: six sessions in two folders in an early afternoon, two questions and
/// a permission pending.
const CAMP_APP: &str = include_str!("../../assets/camp-screens/camp-app.json");
/// The camp leader boards' world: the leader's chat, Scout and Hoot.
const LEADER: &str = include_str!("../../assets/camp-screens/leader.json");

/// Presentation data for inert composer examples. The simulated chip cannot set
/// a mode or affect the permission checks applied to a prompt.
const AUTO_EXAMPLE: &str = r#"{"composerPreview":{"mode":"auto"}}"#;

/// Opens what a screen shows once its first frame is up. `false` asks for another run shortly:
/// what it opens (a plugin's panel or command) hasn't loaded yet.
type Stage = fn(&mut App, &mut Tx) -> bool;

/// One forced screen.
struct Screen {
    /// Its name in `--openwork-screen NAME`, as the boards' list has it.
    name: &'static str,
    /// Its fixture: a whole one, then layers that change it. A layer's `sessions` and `messages`
    /// replace by id and add the rest; any other key replaces the one below.
    fixture: &'static [&'static str],
    stage: Stage,
}

/// Names the app had before the boards' list, each with the name it means now.
const ALIASES: &[(&str, &str)] = &[("done", "leader"), ("settings-preferences", "settings-general"), ("settings-plugins", "settings-extensions"), ("settings-workspaces", "settings-worktrees"), ("settings-server", "settings-servers"), ("settings-keybinds", "settings-shortcuts")];

fn table() -> impl Iterator<Item = &'static Screen> {
    [session::SCREENS, sidebar::SCREENS, docks::SCREENS, review::SCREENS, terminal::SCREENS, picker::SCREENS, slash::SCREENS, menus::SCREENS, settings::SCREENS, settings::main::SCREENS, settings::work::SCREENS, settings::system::SCREENS, leader::SCREENS, member::SCREENS, credits::SCREENS].into_iter().flatten()
}

/// What follows `--openwork-screen`, in either way of writing it; empty when nothing follows it.
fn asked() -> Option<&'static str> {
    static ASKED: OnceLock<Option<String>> = OnceLock::new();
    ASKED.get_or_init(|| crate::plugin_host::services::launch_arg("--openwork-screen").or_else(|| crate::flag("--openwork-screen").then(String::new))).as_deref()
}

fn requested() -> Option<&'static Screen> {
    static REQUESTED: OnceLock<Option<&'static Screen>> = OnceLock::new();
    *REQUESTED.get_or_init(|| {
        let asked = asked()?;
        let name = ALIASES.iter().find(|(old, _)| *old == asked).map_or(asked, |(_, now)| now);
        table().find(|screen| screen.name == name)
    })
}

/// `--openwork-screen` was given: the run is read-only, whether the app or the plugin draws the
/// screen and whether or not a screen has that name.
pub fn forced() -> bool {
    asked().is_some()
}

/// The asked screen's embedded fixture, its layers merged. A forced name that is not the app's
/// own gets the sample world with no sessions: the plugin draws that screen over it, and no
/// folder, session, model or server of the person running it shows behind.
pub fn fixture() -> Option<String> {
    let Some(screen) = requested() else { return forced().then(empty_app) };
    let mut layers = screen.fixture.iter().map(|src| serde_json::from_str::<Value>(src).unwrap_or_else(|e| panic!("camp screen fixture JSON: {e}")));
    let mut whole = layers.next()?;
    for layer in layers {
        merge(&mut whole, layer);
    }
    Some(whole.to_string())
}

/// What the app fixture says of the world around the sessions: the clock, the home folder, the
/// folders, the agents, the platforms and their models.
const WORLD: &[&str] = &["now", "home", "projects", "agents", "agent_list", "skills", "models", "providers", "integrations"];

/// The app fixture with no sessions.
fn empty_app() -> String {
    let mut app: Value = serde_json::from_str(CAMP_APP).unwrap_or_else(|e| panic!("camp screen fixture JSON: {e}"));
    if let Value::Object(keys) = &mut app {
        keys.retain(|key, _| WORLD.contains(&key.as_str()));
    }
    app.to_string()
}

fn merge(whole: &mut Value, layer: Value) {
    let Value::Object(layer) = layer else { return };
    for (key, value) in layer {
        match (key.as_str(), &mut whole[key.as_str()], value) {
            ("messages", Value::Object(below), Value::Object(above)) => below.extend(above),
            ("sessions", Value::Array(below), Value::Array(above)) => {
                for session in above {
                    match below.iter_mut().find(|s| s["id"] == session["id"]) {
                        Some(slot) => *slot = session,
                        None => below.push(session),
                    }
                }
            }
            (_, slot, value) => *slot = value,
        }
    }
}

/// How long after the load a stage first runs, and how long it waits before each further run.
const STAGE_AFTER: f64 = 0.25;
/// How many runs a stage gets before it gives up: four seconds in all, so a picture taken at
/// five has the line that says so in its log.
const STAGE_RUNS: u64 = 16;
/// The playback event that runs the stage (`demo::apply`).
pub(super) const STAGE_EVENT: &str = "demo.camp";

/// A stage between two of its runs.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Staging {
    /// It has run `runs` times and what it opens wasn't there yet.
    Waiting { runs: u64 },
    /// It opened what the screen shows.
    Opened,
    /// It ran out of runs: the screen stays without what the stage opens.
    GaveUp,
}

/// What follows a run of the stage.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Next {
    /// Run it again, this many seconds from now.
    Again(f64),
    /// Say in the log that the screen is not as its board draws it.
    Report,
    Nothing,
}

/// The stage ran and said whether it opened what the screen shows.
fn step(staging: &mut Staging, opened: bool) -> Next {
    let (to, next) = match *staging {
        Staging::Waiting { .. } if opened => (Staging::Opened, Next::Nothing),
        Staging::Waiting { runs } if runs + 1 < STAGE_RUNS => (Staging::Waiting { runs: runs + 1 }, Next::Again(STAGE_AFTER)),
        Staging::Waiting { .. } => (Staging::GaveUp, Next::Report),
        done => (done, Next::Nothing),
    };
    *staging = to;
    next
}

/// At the end of `App::load`: one line in the log that says what the option did, then, for one of
/// the app's own screens, the fixture's open session at rest, its pending question and permission
/// asked, and the screen's stage queued for after the first frame.
pub fn loaded(s: &mut App) {
    let Some(asked) = asked() else { return };
    let Some(screen) = requested() else {
        eprintln!("forced screen: {asked:?} is not one of the app's own screens, so the plugin draws it or reports it. This run saves nothing");
        return;
    };
    if !matches!(*s.source, Source::Fixture) {
        return;
    }
    eprintln!("forced screen: {} is the app's own, on its sample data{}. This run saves nothing", screen.name, if crate::arg("--fixture").is_some() { " from the --fixture file" } else { "" });
    if let Some(id) = s.fixture_run.fixture["open"].as_str().map(str::to_owned) {
        *s.route = Route::here(id);
    }
    s.finish_stream();
    sessions_sidebar(s);
    platforms(s);
    settings_values(s);
    for event in s.fixture_run.fixture["status_events"].as_array().cloned().unwrap_or_default() {
        s.fixture_run.playback.push_back((event["t"].as_f64().unwrap_or(0.0), event["type"].as_str().unwrap_or("").into(), event["data"].clone()));
    }
    queue(s, Staging::Waiting { runs: 0 }, STAGE_AFTER);
}

fn queue(s: &mut App, staging: Staging, after: f64) {
    let Staging::Waiting { runs } = staging else { return };
    s.fixture_run.playback.push_back((*s.clock + after, STAGE_EVENT.into(), serde_json::json!({ "runs": runs })));
    s.fixture_run.playback.make_contiguous().sort_by(|a, b| a.0.total_cmp(&b.0));
    s.wake_at_playback();
}

/// The queued stage is due (`demo::apply`).
pub fn apply(s: &mut App, data: &Value, tx: &mut Tx) {
    let Some(screen) = requested() else { return };
    let mut staging = Staging::Waiting { runs: data["runs"].as_u64().unwrap_or(0) };
    tx.instant();
    let opened = (screen.stage)(s, tx);
    match step(&mut staging, opened) {
        Next::Again(after) => queue(s, staging, after),
        Next::Report => eprintln!("forced screen error: {} could not open what its board shows (a plugin's panel or command that never loaded, or a sidebar that is hidden in this layout)", screen.name),
        Next::Nothing => {}
    }
}

/// A stage for a screen that is its fixture's open session and nothing more.
fn at_rest(_: &mut App, _: &mut Tx) -> bool {
    true
}

/// The Sessions sidebar as the session boards draw it: by status, the latest first.
fn sessions_sidebar(s: &mut App) {
    use crate::settings::new_navigation::{GroupBy, NavMode, SidebarSort};
    let nav = &mut s.settings.new_navigation;
    (nav.mode, nav.sidebar_sort, nav.group_by) = (NavMode::Sessions, SidebarSort::Recent, GroupBy::Status);
    *s.layout = crate::layout_state::Shell::at_rest(s.settings.effective_tab_layout());
}

/// The fixture's `integrations` and `providers`, as a server would list them: the platforms
/// Settings shows as connected and to add.
fn platforms(s: &mut App) {
    use opencode_feature_connect::{ProviderInfo, seed_catalogs};
    let fixture = &s.fixture_run.fixture;
    let integrations = opencode_kit::integration::parse_integrations(&fixture["integrations"]);
    let providers = fixture["providers"].as_array().into_iter().flatten()
        .map(|p| ProviderInfo { id: p["id"].as_str().unwrap_or("").into(), name: p["name"].as_str().unwrap_or("").into(), integration: p["integrationID"].as_str().map(str::to_owned), wants_key: false })
        .collect();
    seed_catalogs(s, integrations, providers);
}

/// The fixture's `settings`, in the shape of the app's own settings file, laid over the settings
/// this run started with. They stay in memory: a forced screen saves nothing.
fn settings_values(s: &mut App) {
    let Value::Object(values) = s.fixture_run.fixture["settings"].clone() else { return };
    let mut whole = s.settings.to_json();
    for (key, value) in values {
        match (&mut whole[key.as_str()], value) {
            (Value::Object(below), Value::Object(above)) => below.extend(above),
            (slot, value) => *slot = value,
        }
    }
    *s.settings = crate::settings::Settings::from_json(&whole);
}

/// Whether the docked sidebar is on screen: top tabs and a closed sidebar have none, so a menu
/// that opens from one of its rows has nowhere to open.
fn sidebar_shown(s: &App) -> bool {
    s.sidebar_shown_w() > 0.0
}

/// Settings on `page`, over the session boards' world.
fn settings_page(s: &mut App, page: &str) -> bool {
    s.open_settings_at(crate::settings::pages::Page::parse(page));
    true
}

/// Runs a plugin's command, as its shortcut would; `false` until the plugin has loaded it.
fn plugin_command(s: &mut App, id: &str, tx: &mut Tx) -> bool {
    crate::plugin_host::bridge::commands::run_command(s, id, tx)
}

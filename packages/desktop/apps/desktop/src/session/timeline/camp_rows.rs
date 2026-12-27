//! What Camp's timeline rows ask of the app (`session_view::activity::call_row::CampRows`): the
//! plan's card, the camp team's faces, the calls the reader allowed once, and the clock a
//! run's note reads its time on.

use std::collections::{HashSet, VecDeque};

use opencode_kernel::Slot;
use opencode_kit::model::Pending;
use rune::{El, Icon, LocalTime};
use session_view::activity::call_row::{CampRows, waiting_call};
use session_view::palette::Pal;
use session_view::tools::Call;

use crate::{App, Source};

/// The calls the reader let through once, newest last. It forgets its oldest past [`KEPT`]: a
/// call that old has long finished, and "Allowed once" over it is history nobody scrolls to.
#[derive(Default)]
pub(crate) struct AllowedOnce {
    calls: HashSet<Box<str>>,
    order: VecDeque<Box<str>>,
}

const KEPT: usize = 512;

impl AllowedOnce {
    fn note(&mut self, call: &str) {
        if !self.calls.insert(call.into()) {
            return;
        }
        self.order.push_back(call.into());
        if self.order.len() > KEPT
            && let Some(oldest) = self.order.pop_front()
        {
            self.calls.remove(&oldest);
        }
    }
}

pub(crate) static ALLOWED_ONCE: Slot<AllowedOnce> = Slot::new();

/// The server took "once" for permission `request`: remember the call it held up. The request
/// names its call (`Pending::Permission::call`); for one that names none, the call is the
/// session's latest still waiting to run.
pub(crate) fn allowed(s: &mut App, request: &str) {
    let asked = s.pending.iter().find_map(|p| match p {
        Pending::Permission { id, session, call, .. } if id == request => Some((session.clone(), call.to_string())),
        _ => None,
    });
    let Some((session, named)) = asked else { return };
    let call = if named.is_empty() { rune::Tracked::untracked(&s.transcripts).get(&session).and_then(waiting_call) } else { Some(named) };
    if let Some(call) = call {
        s.kernel.slots.get_or_default(&ALLOWED_ONCE).note(&call);
    }
}

impl CampRows for App {
    fn plan_card(&self, p: &Pal, call: &Call) -> Option<El> {
        crate::todos::card(p, call)
    }

    fn allowed_once(&self, call: &str) -> bool {
        self.kernel.slots.try_get(&ALLOWED_ONCE).is_some_and(|allowed| allowed.calls.contains(call))
    }

    fn face(&self, name: &str, size: f32) -> Option<El> {
        FACES.iter().find(|(face, _)| *face == name).map(|(_, face)| rune::icon(face, size))
    }

    fn squad(&self, p: &Pal, session: &str, child: Option<&str>) -> Option<El> {
        super::squad::row(self, p, session, child)
    }

    fn squad_stamp(&self, session: &str, child: Option<&str>) -> Option<u64> {
        super::squad::stamp(self, session, child)
    }

    fn squad_working(&self, session: &str) -> Option<&str> {
        super::squad::working(self, session)
    }

    /// A fixture that pins its zone (`utc_offset`, in seconds east of UTC) reads the same on
    /// every machine: the forced screens' "Today, 7:30 am". Live data reads on the reader's clock.
    fn clock(&self, epoch_ms: i64) -> LocalTime {
        let pinned = match &*rune::Tracked::untracked(&self.source) {
            Source::Fixture => rune::Tracked::untracked(&self.fixture_run.fixture)["utc_offset"].as_i64(),
            Source::Live { .. } => None,
        };
        pinned.and_then(|secs| i32::try_from(secs).ok()).map_or_else(|| LocalTime::at(epoch_ms), |secs| LocalTime::at_offset(epoch_ms, secs))
    }
}

/// The camp team's six faces, as the design draws them: 24 by 24 tiles on their own ground.
static FACES: [(&str, Icon); 6] = [
    ("fox", Icon { name: "camp-face-fox", view: 24.0, body: r##"<rect width="24" height="24" fill="#FFE3D3"/><path d="M4.6 4.4 10 7.6 6 11.4Z" fill="#E8551B"/><path d="M19.4 4.4 14 7.6l4 3.8Z" fill="#E8551B"/><path d="M12 21c-4.4-1.5-7.4-4.6-7.4-8.3 0-3.2 3.3-5.5 7.4-5.5s7.4 2.3 7.4 5.5c0 3.7-3 6.8-7.4 8.300Z" fill="#FF6A2B"/><path d="M12 21c-3-1-5.4-2.900-6.600-5.200 2.600-.5 4.900.4 6.600 2.400 1.700-2 4-2.900 6.600-2.400-1.200 2.300-3.600 4.200-6.600 5.200Z" fill="#FFF8F1"/><circle cx="9.2" cy="12.8" r="1.05" fill="#1E2A22"/><circle cx="14.8" cy="12.8" r="1.05" fill="#1E2A22"/><ellipse cx="12" cy="18.3" rx="1.3" ry="1" fill="#1E2A22"/>"## }),
    ("raccoon", Icon { name: "camp-face-raccoon", view: 24.0, body: r##"<rect width="24" height="24" rx="12" fill="#DCEAEE"/><path fill="#394950" d="M4.5 10Q2.8 6 4.2 4.3Q5.8 3.8 9.3 6.6L8 10ZM19.5 10Q21.2 6 19.8 4.3Q18.2 3.8 14.7 6.6L16 10Z"/><path fill="#ECA88A" d="M5.3 8.7Q4.6 7 5.1 5.6L8.2 7.8ZM18.7 8.7Q19.4 7 18.9 5.6L15.8 7.8Z"/><path fill="#8298A0" d="M12 5.6C7.6 5.6 5.8 8.2 4.4 11.2L2.6 13.5L4.2 13.6L3.1 15.4Q7.5 19.6 12 19.9Q16.5 19.6 20.9 15.4L19.8 13.6L21.4 13.5L19.6 11.2C18.2 8.2 16.4 5.6 12 5.6Z"/><path fill="#FFF9EF" d="M3.9 15.2Q5.5 8.3 9 9.1Q10.5 9.3 12 11.6Q13.5 9.3 15 9.1Q18.5 8.3 20.1 15.2Q16.2 19.2 12 19.9Q7.8 19.2 3.9 15.2Z"/><path fill="#314149" d="M4.3 13.5Q7.8 7.6 11 12.2L12 13.3L13 12.2Q16.2 7.6 19.7 13.5Q19 16.2 15.6 15.9Q13.4 15.8 12 16.9Q10.6 15.8 8.4 15.9Q5 16.2 4.3 13.5Z"/><circle cx="8.8" cy="12.85" r="1.57" fill="#FFF9EF"/><circle cx="15.2" cy="12.85" r="1.57" fill="#FFF9EF"/><circle cx="9.04" cy="12.9" r=".94" fill="#1E2A22"/><circle cx="14.96" cy="12.9" r=".94" fill="#1E2A22"/><ellipse cx="12" cy="17" rx="3.1" ry="2.3" fill="#FFF9EF"/><path fill="#1E2A22" d="M10.5 16.05Q10.4 15.4 12 15.4T13.5 16.05Q13.2 17.15 12 17.25Q10.8 17.15 10.5 16.05Z"/>"## }),
    ("beaver", Icon { name: "camp-face-beaver", view: 24.0, body: r##"<rect width="24" height="24" fill="#F8EBCB"/><circle cx="6.6" cy="8" r="2.2" fill="#7A4E36"/><circle cx="17.4" cy="8" r="2.2" fill="#7A4E36"/><ellipse cx="12" cy="13.4" rx="7" ry="6.6" fill="#93603F"/><ellipse cx="12" cy="16.8" rx="3.6" ry="2.8" fill="#E9C9A6"/><circle cx="9.1" cy="12" r="2.1" fill="#FFF8F1" stroke="#1E2A22" stroke-width=".7"/><circle cx="14.9" cy="12" r="2.1" fill="#FFF8F1" stroke="#1E2A22" stroke-width=".7"/><path d="M11.2 12h1.6" stroke="#1E2A22" stroke-width=".7"/><circle cx="9.3" cy="12.2" r=".8" fill="#1E2A22"/><circle cx="14.7" cy="12.2" r=".8" fill="#1E2A22"/><ellipse cx="12" cy="15.5" rx="1.2" ry=".8" fill="#1E2A22"/><rect x="10.9" y="16.8" width="2.2" height="2.6" rx=".4" fill="#FFF8F1"/><path d="M12 16.8v2.6" stroke="#D8C7B0" stroke-width=".4"/>"## }),
    ("owl", Icon { name: "camp-face-owl", view: 24.0, body: r##"<rect width="24" height="24" fill="#DCE4DA"/><path d="M5.4 6.200 9 7.600 6.200 10Z" fill="#3D5545"/><path d="M18.600 6.200 15 7.600l2.800 2.400Z" fill="#3D5545"/><ellipse cx="12" cy="13.6" rx="6.8" ry="7" fill="#4B6753"/><ellipse cx="12" cy="17.4" rx="3.6" ry="2.9" fill="#A3C7AC"/><circle cx="9" cy="11.6" r="2.9" fill="#FDFEFC"/><circle cx="15" cy="11.6" r="2.9" fill="#FDFEFC"/><circle cx="9.9" cy="11.9" r="1.15" fill="#1E2A22"/><circle cx="14.1" cy="11.9" r="1.15" fill="#1E2A22"/><path d="M12 13.3 13.200 15.300h-2.400Z" fill="#F2A93B"/>"## }),
    ("deer", Icon { name: "camp-face-deer", view: 24.0, body: r##"<rect width="24" height="24" fill="#F3E7D6"/><path d="M8.3 7.6 6.8 3.2M7.4 5.3 5.1 4.7M15.7 7.6 17.2 3.2M16.600 5.3 18.900 4.7" fill="none" stroke="#8B5632" stroke-width="1.1" stroke-linecap="round"/><ellipse cx="5.3" cy="10.4" rx="2.7" ry="1.5" fill="#8B5632" transform="rotate(-22 5.3 10.4)"/><ellipse cx="18.7" cy="10.4" rx="2.7" ry="1.5" fill="#8B5632" transform="rotate(22 18.7 10.4)"/><path d="M12 21.600c-3 0-4.700-2.600-5.100-6.100C6.500 11.500 8.700 8.300 12 8.300s5.500 3.200 5.100 7.200c-.4 3.500-2.100 6.100-5.100 6.100Z" fill="#A9703F"/><ellipse cx="12" cy="18.5" rx="2.8" ry="2.4" fill="#E9C9A6"/><circle cx="9.3" cy="13.7" r="1" fill="#1E2A22"/><circle cx="14.7" cy="13.7" r="1" fill="#1E2A22"/><ellipse cx="12" cy="17.5" rx="1.2" ry=".85" fill="#1E2A22"/>"## }),
    ("bird", Icon { name: "camp-face-bird", view: 24.0, body: r##"<g transform="scale(0.352941) translate(3.5 6.0)"><rect x="-3.5" y="-6" width="68" height="68" fill="#E6ECDD"/><path d="M25 42Q23.6 45.9 24 50Q25.4 46.1 25 42ZM31 42Q30.1 46 31 50Q31.9 46 31 42ZM21 50Q27.5 50.7 34 50Q27.5 49.3 21 50Z" fill="#8B5632"></path><path d="M41 28 C 45 21 49 14 53 8 C 56 8 58 10 57 13 C 54 20 50 27 47 33 Z" fill="#2C3C31"></path><path d="M46 24Q50.7 17.9 54 11Q49.3 17.1 46 24Z" fill="#F5F4EE"></path><path d="M12 31 C12.5 28.7 13.7 25 16 23 C18.3 21 22.5 19.3 26 19 C29.5 18.7 33.8 19.5 37 21 C40.2 22.5 43.5 25.7 45 28 C46.5 30.3 46.8 32.8 46 35 C45.2 37.2 42.7 39.5 40 41 C37.3 42.5 33.3 43.8 30 44 C26.7 44.2 22.8 43.2 20 42 C17.2 40.8 14.3 38.8 13 37 C11.7 35.2 11.5 33.3 12 31 Z" fill="#4B6753"></path><clipPath id="wnk44"><path d="M12 31 C12.5 28.7 13.7 25 16 23 C18.3 21 22.5 19.3 26 19 C29.5 18.7 33.8 19.5 37 21 C40.2 22.5 43.5 25.7 45 28 C46.5 30.3 46.8 32.8 46 35 C45.2 37.2 42.7 39.5 40 41 C37.3 42.5 33.3 43.8 30 44 C26.7 44.2 22.8 43.2 20 42 C17.2 40.8 14.3 38.8 13 37 C11.7 35.2 11.5 33.3 12 31 Z"></path></clipPath><g clip-path="url(#wnk44)"><path d="M10 30 C9.8 32.2 11.2 35.8 13 38 C14.8 40.2 18 41.8 21 43 C24 44.2 28.8 45.3 31 45 C33.2 44.7 34.5 42.5 34 41 C33.5 39.5 30.3 37.8 28 36 C25.7 34.2 22.3 31.8 20 30 C17.7 28.2 15.7 25 14 25 C12.3 25 10.2 27.8 10 30 Z" fill="#F2CB5E"></path></g><path d="M25 29 C25.8 27.5 30.3 26.2 33 26 C35.7 25.8 38.8 26.8 41 28 C43.2 29.2 45.7 31.5 46 33 C46.3 34.5 44.8 36.2 43 37 C41.2 37.8 37.5 38.3 35 38 C32.5 37.7 29.7 36.5 28 35 C26.3 33.5 24.2 30.5 25 29 Z" fill="#2C3C31"></path><path d="M29 31Q34.9 32.8 41 33Q35.1 31.2 29 31ZM31 35Q36.4 36.2 42 36Q36.6 34.8 31 35Z" fill="#F5F4EE"></path><g transform="rotate(-15 28 23)"><path d="M11 21 C 11 13 17 8 24 8 C 31 8 35 13 34 19 C 33 25 27 28 21 28 C 15 28 11 26 11 21 Z" fill="#4B6753"></path><clipPath id="wnk43"><path d="M11 21 C 11 13 17 8 24 8 C 31 8 35 13 34 19 C 33 25 27 28 21 28 C 15 28 11 26 11 21 Z"></path></clipPath><g clip-path="url(#wnk43)"><path d="M5 16 C 10 10 18 5 28 5 C 34 5 38 10 38 16 C 30 13 20 13 5 18 Z" fill="#2C3C31"></path></g><path d="M12 17 L 3 19.5 L 12 21.5 Z" fill="#2C3C31"></path></g></g>"## }),
];

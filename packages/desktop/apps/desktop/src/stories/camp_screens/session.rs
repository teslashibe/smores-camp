//! DesktopApp: `session`, "Update the pricing page" at rest.

use super::{CAMP_APP, Screen, at_rest};

pub(super) const SCREENS: &[Screen] = &[Screen { name: "session", fixture: &[CAMP_APP, super::AUTO_EXAMPLE], stage: at_rest }];

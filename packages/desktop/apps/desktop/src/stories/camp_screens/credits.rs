//! DesktopModelPickerCredits, DesktopNoCredits and DesktopNoCreditsMember: `model-picker-credits`
//! (the model picker open, where each model of the key's account says what it costs) and the two
//! out of credits screens, whose dock the plugin draws over "Make the January invoices" with its
//! command allowed and run.
//!
//! Live, a price reaches the picker only through `Models.SetBadges`. This screen puts the board's
//! three sample prices in the same place, in memory.

use rune::Tx;

use super::{CAMP_APP, Screen, at_rest, picker};
use crate::App;

const NO_CREDITS: &str = include_str!("../../../assets/camp-screens/no-credits.json");

pub(super) const SCREENS: &[Screen] = &[
    Screen { name: "model-picker-credits", fixture: &[CAMP_APP, super::AUTO_EXAMPLE], stage: open },
    // The model turn stopped at the credit limit. A separate local job is still checking the PDFs.
    // pagekind: "Make the January invoices" has no changed file, so its header draws no button for one.
    Screen { name: "no-credits", fixture: &[CAMP_APP, NO_CREDITS, super::leader::NO_DIFFS], stage: at_rest },
    Screen { name: "no-credits-member", fixture: &[CAMP_APP, NO_CREDITS, super::leader::NO_DIFFS], stage: at_rest },
];

fn open(s: &mut App, tx: &mut Tx) -> bool {
    let sample = picker::sample();
    let prices = sample["prices"].as_object().into_iter().flatten();
    let badges = prices.filter_map(|(key, price)| Some((key.clone(), (price.as_str()?.to_owned(), false, None)))).collect();
    s.plugins.set_model_badges("camp-screen", 0, badges);
    picker::open(s, tx)
}

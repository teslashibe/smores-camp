//! DesktopModelPicker: `model-picker`, the model picker open over "Update the pricing page". Its
//! rows are the fixture's `models`. What the board says beside them that the app has no source
//! for yet (credits left, requests left, when usage is back, context sizes, the count of folded
//! free models) is sample content from `model-picker.json`, staged in the picker's state, in memory.

use rune::Tx;
use serde_json::Value;

use super::{CAMP_APP, Screen};
use crate::App;
use crate::pickers::PickerHost as _;
use opencode_pickers::presets::view::groups::{Sample, Staged, stage};

const SAMPLE: &str = include_str!("../../../assets/camp-screens/model-picker.json");

pub(super) const SCREENS: &[Screen] = &[Screen { name: "model-picker", fixture: &[CAMP_APP, super::AUTO_EXAMPLE], stage: open }];

pub(super) fn open(s: &mut App, _: &mut Tx) -> bool {
    let sample = sample();
    let word = |value: &Value| value.as_str().map(str::to_owned);
    let accounts = sample["accounts"].as_array().into_iter().flatten();
    let sizes = sample["sizes"].as_object().into_iter().flatten();
    let staged = Staged {
        accounts: accounts
            .map(|a| Sample {
                provider: word(&a["provider"]).unwrap_or_default(),
                caption: word(&a["caption"]),
                out: a["out"].as_bool().unwrap_or(false),
                more: a["more"].as_u64().unwrap_or(0) as usize,
            })
            .collect(),
        sizes: sizes.filter_map(|(key, size)| Some((key.clone(), word(size)?))).collect(),
    };
    stage(s.pickers_mut(), staged);
    s.open_picker(crate::pickers::Kind::Model);
    true
}

/// The picker boards' sample notes.
pub(super) fn sample() -> Value {
    serde_json::from_str(SAMPLE).unwrap_or_default()
}

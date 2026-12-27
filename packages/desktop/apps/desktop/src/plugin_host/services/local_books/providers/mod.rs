use super::contract::{Checked, Output, Permit};
use opencode_plugin_spec::BookStatus;

pub fn dispatch(_: &Permit) -> Checked<Output> {
    Err(BookStatus::Unavailable)
}

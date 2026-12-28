use super::contract::{Checked, Output, Permit};
use opencode_plugin_spec::BookStatus;

pub fn check_setup(_: &Permit) -> Checked<()> {
    Err(BookStatus::Unavailable)
}

pub fn grant(_: &Permit) -> Checked<Output> {
    Err(BookStatus::Unavailable)
}

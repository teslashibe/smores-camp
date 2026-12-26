//! How wide the composer may grow.

/// The composer's widest: the dock's own limit, [`crate::style::dock_w`], which no pane reaches,
/// so the frame's `w_full()` inside `composer-dock`'s side padding (12, `DOCK_SIDE`, from each
/// side) decides. Everything that sits in or over the composer's place takes the same limit.
pub fn composer_w() -> f32 {
    crate::style::dock_w()
}

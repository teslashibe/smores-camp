//! Pure state machine (`Capture`, `Event`, `Effect`) for Settings › Shortcuts capture and inline
//! conflict confirmation (`keybinds/machine.ts`).

use std::borrow::Cow;

use opencode_ui::keymap::sequence;
use rune::{Chord, KeySequence, TextEdit};

use super::cache::InstanceId;
use super::conflicts::{ConflictCheck, ConflictTarget, has_leader_modifier};
use super::LEADER_KEY_ID;

pub(super) fn capture_button_key(id: &str) -> Cow<'static, str> {
    if id == LEADER_KEY_ID {
        Cow::Borrowed("shortcut-button-terminal-leader-key")
    } else {
        Cow::Owned(format!("shortcut-button-{id}"))
    }
}

#[derive(Default)]
pub struct State {
    pub filter: TextEdit,
    pub capture: Capture,
    pub(super) instance_id: InstanceId,
}

/// Recording a shortcut (`KeybindCaptureState`) or resolving a replaceable conflict inline. The
/// page draws no Record keys button (DesktopSettingsKeys has none), so the search finds a
/// shortcut by its keys' names instead (`render::typed_chord`).
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub enum Capture {
    #[default]
    Idle,
    /// Idle, and this command's row was just saved: it offers + to add a key (`idle.recent`).
    Saved(String),
    /// The next key becomes command `id`'s shortcut, added to `prefix` (from +).
    Recording { id: String, prefix: Vec<Chord> },
    /// Inline conflict confirmation for command `id` binding `strokes`. Every entry in `conflicts`
    /// is a listed command whose clashing alternative(s) will be removed on Replace; cancelling
    /// restores `Recording` with `previous_prefix`.
    Conflict {
        id: String,
        strokes: Vec<Chord>,
        conflicts: Vec<ConflictTarget>,
        previous_prefix: Vec<Chord>,
    },
}

/// What happens to a recording (`KeybindCaptureEvent`); the driver classifies a pressed key.
pub enum Event {
    Toggled(String),
    Extended { id: String, chord: Vec<Chord> },
    Cancelled,
    ConfirmReplace,
    Unbind(String),
    ResetOne(String),
    Reset,
    Escape,
    Backspace,
    Stroke { chord: Chord, conflicts: ConflictCheck },
}

/// What a transition asks of the page (`KeybindCaptureEffect`).
pub enum Effect {
    Bind { id: String, spec: String },
    Replace { id: String, spec: String, conflicts: Vec<ConflictTarget> },
    ResetOne(String),
    Reset,
    ConflictToast { keys: String, titles: Vec<String> },
    Focus { key: String, ring: bool },
}

impl Capture {
    pub fn recording(&self) -> Option<&str> {
        match self {
            Self::Recording { id, .. } => Some(id),
            _ => None,
        }
    }

    pub fn is_capturing(&self) -> bool {
        matches!(self, Self::Recording { .. })
    }

    pub fn is_conflicting(&self) -> bool {
        matches!(self, Self::Conflict { .. })
    }

    pub(super) fn conflict(&self) -> Option<(&str, &[Chord], &[ConflictTarget])> {
        match self {
            Self::Conflict { id, strokes, conflicts, .. } => Some((id, strokes, conflicts)),
            _ => None,
        }
    }

    pub(super) fn prefix(&self) -> &[Chord] {
        match self {
            Self::Recording { prefix, .. } => prefix,
            _ => &[],
        }
    }

    pub fn step(&mut self, event: Event) -> Vec<Effect> {
        match event {
            Event::Unbind(id) => {
                *self = Self::Idle;
                vec![Effect::Bind { id, spec: "none".into() }]
            }
            Event::ResetOne(id) => {
                *self = Self::Idle;
                vec![Effect::ResetOne(id)]
            }
            Event::Reset => {
                *self = Self::Idle;
                vec![Effect::Reset]
            }
            Event::ConfirmReplace => match std::mem::take(self) {
                Self::Conflict { id, strokes, conflicts, .. } => {
                    let Ok(seq) = KeySequence::from_chords(strokes) else { return Vec::new() };
                    let key = capture_button_key(&id).into_owned();
                    *self = Self::Saved(id.clone());
                    vec![
                        Effect::Replace { id, spec: seq.to_string(), conflicts },
                        Effect::Focus { key, ring: false },
                    ]
                }
                other => {
                    *self = other;
                    Vec::new()
                }
            },
            Event::Toggled(id) => match self {
                Self::Recording { id: now, .. } if *now == id => {
                    *self = Self::Idle;
                    Vec::new()
                }
                _ => {
                    *self = Self::Recording { id, prefix: Vec::new() };
                    Vec::new()
                }
            },
            Event::Extended { id, chord } => {
                *self = Self::Recording { id, prefix: chord };
                Vec::new()
            }
            Event::Escape => match std::mem::take(self) {
                // Cancel the conflict bar and resume recording with the previous prefix.
                Self::Conflict { id, previous_prefix, .. } => {
                    let key = capture_button_key(&id).into_owned();
                    *self = Self::Recording { id, prefix: previous_prefix };
                    vec![Effect::Focus { key, ring: false }]
                }
                Self::Recording { .. } => Vec::new(),
                other => {
                    *self = other;
                    Vec::new()
                }
            },
            Event::Cancelled => {
                if self.is_capturing() || self.is_conflicting() {
                    *self = Self::Idle;
                }
                Vec::new()
            }
            Event::Backspace => match self {
                Self::Recording { id, prefix } => {
                    if prefix.pop().is_none() {
                        let id = std::mem::take(id);
                        *self = Self::Idle;
                        return vec![Effect::Bind { id, spec: "none".into() }];
                    }
                    Vec::new()
                }
                Self::Idle | Self::Saved(_) | Self::Conflict { .. } => Vec::new(),
            },
            Event::Stroke { chord, conflicts } => self.step_stroke(chord, conflicts),
        }
    }

    fn step_stroke(&mut self, chord: Chord, conflicts: ConflictCheck) -> Vec<Effect> {
        match self {
            Self::Recording { id, prefix } => {
                if id.as_str() == LEADER_KEY_ID {
                    if !has_leader_modifier(chord) {
                        return Vec::new();
                    }
                    let id = std::mem::take(id);
                    *self = Self::Idle;
                    return vec![Effect::Bind { id, spec: chord.to_string() }];
                }
                let mut strokes = prefix.clone();
                strokes.push(chord);
                match conflicts {
                    ConflictCheck::Blocked(titles) => {
                        vec![Effect::ConflictToast { keys: sequence::label(&strokes), titles }]
                    }
                    ConflictCheck::Replaceable(targets) => {
                        let id = std::mem::take(id);
                        let previous_prefix = std::mem::take(prefix);
                        let key = format!("shortcut-replace-{id}");
                        *self = Self::Conflict { id, strokes, conflicts: targets, previous_prefix };
                        vec![Effect::Focus { key, ring: true }]
                    }
                    ConflictCheck::None => {
                        let Ok(seq) = KeySequence::from_chords(strokes) else { return Vec::new() };
                        let id = std::mem::take(id);
                        *self = Self::Saved(id.clone());
                        vec![Effect::Bind { id, spec: seq.to_string() }]
                    }
                }
            }
            Self::Idle | Self::Saved(_) | Self::Conflict { .. } => Vec::new(),
        }
    }
}

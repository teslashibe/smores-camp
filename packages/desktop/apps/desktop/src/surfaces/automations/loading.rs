#[derive(Clone, Copy, Default, PartialEq)]
pub(super) enum Load {
    #[default]
    Ready,
    Waiting(f64),
    Failed,
}

impl Load {
    pub(super) fn retry(&mut self) -> bool {
        if *self != Self::Failed {
            return false;
        }
        *self = Self::Ready;
        true
    }

    pub(super) fn observe(self, now: f64, waiting: bool, failed: bool) -> Self {
        if failed {
            return Self::Failed;
        }
        if !waiting {
            return Self::Ready;
        }
        match self {
            Self::Ready => Self::Waiting(now + 8.0),
            Self::Waiting(deadline) if now >= deadline => Self::Failed,
            state => state,
        }
    }
}

//! A Camp reporting root is also the model source for delegated children. Its
//! explicit picker choice must reach the server without requiring a direct turn.
use std::ops::ControlFlow;

use opencode_kernel::Slot;
use opencode_kit::{
    async_task::{AsyncQueue, async_queue},
    client::Server,
    model::ModelRef,
};

use super::{PickerHost, same_model};
use crate::{App, Route};

fn owner_pick(local: bool, child: bool, agent: &str, selected_agent: &str) -> bool {
    local
        && !child
        && agent == selected_agent
        && agent
            .strip_prefix("camp-team-")
            .is_some_and(|member| !member.is_empty())
}

struct ModelWrite {
    server: Server,
    session: String,
    model: ModelRef,
}
struct OwnerWrites(AsyncQueue<ModelWrite>);
static WRITES: Slot<OwnerWrites> = Slot::new();

impl Default for OwnerWrites {
    fn default() -> Self {
        Self(async_queue(
            "camp-owner-model",
            |write: ModelWrite| async move {
                if write
                    .server
                    .switch_model(&write.session, &write.model)
                    .await
                    .is_err()
                {
                    // Keep the held picker choice; the existing prompt path can retry it.
                    eprintln!("opencode-rune: Camp reporting model selection could not be saved");
                }
                ControlFlow::Continue(())
            },
        ))
    }
}

pub(super) fn persist(app: &mut App, scope: &str) {
    let Route::Session { id, server } = rune::Tracked::untracked(&app.route) else {
        return;
    };
    if id != scope || server != app.checkout.active_untracked() || !app.can_write() {
        return;
    }
    let Some(info) = app.session_untracked(id) else {
        return;
    };
    let selected = app.selection();
    if !owner_pick(
        server.is_sidecar(),
        info.parent.is_some(),
        info.agent.as_str(),
        &selected.agent,
    ) || !app.composer_ext.pickers.is_model_available(&selected.model)
        || info
            .model
            .as_deref()
            .is_some_and(|model| same_model(model, &selected.model))
    {
        return;
    }
    let Some(server) = app.live_server_cloned() else {
        return;
    };
    let session = id.clone();
    let model = selected.model;
    let held = app.track_pick_commit(&session, Some(&selected.agent), Some(&model));
    let sent = app.kernel.slots.get_or_default(&WRITES).0.send(ModelWrite {
        server,
        session: session.clone(),
        model,
    });
    if sent.is_err()
        && let Some(held) = held
    {
        app.composer_ext
            .pickers
            .selections
            .cancel_commit(&session, &held);
    }
}

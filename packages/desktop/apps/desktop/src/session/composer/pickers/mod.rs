use std::collections::HashMap;
use std::sync::Arc;

use opencode_kernel::Slot;
use opencode_kit::client::Prompt;
use rune::{El, KeyEvent, Tx};
use serde_json::Value;

use crate::palette::Pal;
use crate::send_failed::State;
use crate::{App, Route};
use opencode_kit::model::ModelRef;

pub use opencode_pickers::*;

const CATALOG_STALE_REFRESH: std::time::Duration = std::time::Duration::from_secs(60);
const PICKER_MISSING_RETRY_COOLDOWN: std::time::Duration = std::time::Duration::from_secs(5);

mod teammate;
pub(crate) use teammate::agent_label;

impl PickerHost for App {
    fn picker_items(&self) -> PickerItems {
        match self.pickers().open() {
            Some(Kind::Agent) => PickerItems::from_vec(self.pickers().catalog.agents.iter()
                .map(|id| Item::new(id.clone(), agent_label(id)))
                .collect()),
            Some(kind) => self.picker_items_for(kind),
            None => PickerItems::empty(),
        }
    }

    fn knobs(&self) -> &rune_knobs::Knobs {
        &self.diag.knobs
    }
    fn composer_edit_mut(&mut self) -> &mut rune::TextEdit {
        &mut self.composer
    }
    fn picker_docked_actions(&self) -> bool {
        <Self as session_view::composer::ComposerHost>::composer_docked_actions(self)
    }
    fn pickers(&self) -> &Pickers {
        &self.composer_ext.pickers
    }
    fn pickers_mut(&mut self) -> &mut Pickers {
        crate::model_prefs::ensure_loaded(self);
        &mut self.composer_ext.pickers
    }
    fn picker_prepare_prefs(&mut self) {
        crate::model_prefs::ensure_loaded(self);
    }
    fn picker_provider_mark(&self, p: &crate::palette::Pal, provider: &str) -> Option<rune::El> {
        Some(crate::widgets::provider_mark(provider, p.icon))
    }
    fn picker_scope(&self) -> String {
        match rune::Tracked::untracked(&self.route) {
            Route::Session { id, .. } | Route::Draft(id) => id.clone(),
            _ => DRAFT.into(),
        }
    }
    fn picker_draft(&self) -> bool {
        !matches!(*rune::Tracked::untracked(&self.route), Route::Session { .. })
    }
    fn picker_presets_side(&self) -> rune::Side {
        if opencode_pickers::presets::view::groups::on() || !self.picker_draft() { rune::Side::Top } else { rune::Side::Bottom }
    }
    fn picker_running(&self) -> Option<Selection> {
        let Route::Session { id, .. } = rune::Tracked::untracked(&self.route) else { return None };
        self.session_untracked(id).map(|i| Selection {
            model: i.model.as_deref().cloned().unwrap_or_default(),
            agent: i.agent.as_str().to_owned(),
            effort: Effort::Chosen,
        })
    }
    fn picker_reverted(&self) -> bool {
        let Route::Session { id, .. } = rune::Tracked::untracked(&self.route) else { return false };
        self.session_untracked(id).is_some_and(opencode_kit::model::SessionInfo::has_revert)
    }
    fn picker_fallback_model(&self) -> Option<ModelRef> {
        self.composer_ext.pickers.fallback_model()
    }
    fn picker_subagent(&self) -> Option<(String, Selection)> {
        let Route::Session { id, .. } = rune::Tracked::untracked(&self.route) else { return None };
        self.session_untracked(id).filter(|i| i.parent.is_some()).map(|i| (
            i.id.to_string(),
            Selection {
                model: i.model.as_deref().cloned().unwrap_or_default(),
                agent: i.agent.as_str().to_owned(),
                effort: Effort::Chosen,
            },
        ))
    }
    fn picker_changed(&mut self, scope: &str) {
        saved::save(self, scope);
        owner::persist(self, scope);
        crate::go_limit::on_model_changed(self, scope);
        if self.picker_scope() == scope {
            crate::attachments::stage_incompatible_audio(self);
        }
    }
    fn picker_agent_enabled(&self) -> bool {
        if self.settings.show_agent {
            return true;
        }
        let (is_subagent, current_agent) = match rune::Tracked::untracked(&self.route) {
            Route::Session { id, .. } => match self.session_untracked(id) {
                Some(info) => (info.parent.is_some(), Some(info.agent.as_str())),
                None => (false, None),
            },
            _ => (false, None),
        };
        self.agent_enabled_for(is_subagent, current_agent)
    }
    fn picker_uses_drawer(&self, kind: Kind) -> bool {
        kind != Kind::Project
            && (session_view::style::narrow() || (kind == Kind::Agent && self.web_touch_composer()))
    }
    fn picker_model_presets(&self) -> bool {
        if opencode_pickers::presets::view::groups::on() {
            return !self.narrow();
        }
        !self.narrow()
            && !self.composer_ext.pickers.catalog.models.is_empty()
            && self.composer_ext.pickers.has_paid_provider()
    }
    fn picker_number_hints(&self) -> bool {
        crate::tab_hints::picker_numbers(self)
    }
    fn picker_search_key(&mut self, ev: &KeyEvent, tx: &mut Tx) -> bool {
        self.shortcut(ev, tx)
    }
    fn picker_model_opening(&mut self, tx: &mut Tx) {
        crate::model_prefs::ensure_loaded(self);
        let dir = match &*self.route {
            Route::Session { id, .. } => self.session(id).map(|s| s.directory.clone()).filter(|d| !d.is_empty()),
            _ => Some(self.draft_dir().to_owned()).filter(|d| !d.is_empty()),
        };
        crate::connect::picker_reads::ensure_active(
            self,
            &[
                crate::connect::PickerList::Providers,
                crate::connect::PickerList::Config,
                crate::connect::PickerList::Models,
            ],
            false,
            tx,
        );
        if !self.live() {
            return;
        }
        crate::plugin_host::notify_picker_opening(self, Kind::Model, tx);
        let selected = self.selection().model;
        let missing_selected = !selected.id.is_empty() && !self.composer_ext.pickers.is_model_available(&selected);
        if self.composer_ext.pickers.catalog.models.is_empty() || missing_selected {
            crate::connect::picker_reads::refresh_if_stale(
                self,
                &[
                    crate::connect::PickerList::Providers,
                    crate::connect::PickerList::Config,
                    crate::connect::PickerList::Models,
                    crate::connect::PickerList::Agents,
                    crate::connect::PickerList::Integrations,
                ],
                PICKER_MISSING_RETRY_COOLDOWN,
            );
        } else {
            crate::connect::picker_reads::refresh_if_stale(
                self,
                &[
                    crate::connect::PickerList::Providers,
                    crate::connect::PickerList::Models,
                ],
                CATALOG_STALE_REFRESH,
            );
            let server = crate::servers::runtime::active(self).clone();
            let need_integrations = !crate::connect::ConnectHost::catalogs(self)
                .has_exact_integrations(&server, dir.as_deref());
            if need_integrations {
                crate::connect::picker_reads::refresh_if_stale(
                    self,
                    &[crate::connect::PickerList::Integrations],
                    PICKER_MISSING_RETRY_COOLDOWN,
                );
            }
        }
    }
    fn picker_agent_opening(&mut self, tx: &mut Tx) {
        crate::connect::picker_reads::ensure_active_agents(self, true, tx);
    }
    fn model_budget(&self, key: &str) -> Option<(String, bool)> {
        rune::Tracked::untracked(&self.plugins).model_badge(key)
    }
    fn model_budget_left(&self, key: &str) -> Option<f64> {
        rune::Tracked::untracked(&self.plugins).model_budget_left(key)
    }
    fn picker_own_key(&self, integration: &str) -> bool {
        self.integrations(None).is_some_and(|list| list.iter().any(|i| i.id == integration && i.connections.iter().any(|c| c.method == "key")))
    }
    fn picker_waiting(&self, provider: &str) -> bool {
        use opencode_kit::integration::MethodKind;
        let dir = crate::connect::ConnectHost::agent_directory_ref(self);
        let dir = dir.as_deref();
        let Some(info) = self.provider_infos(dir).and_then(|list| list.iter().find(|p| p.id == provider)) else { return false };
        let id = info.integration.as_deref().unwrap_or(&info.id);
        info.wants_key && self.integrations(dir).is_some_and(|list| list.iter().any(|i| {
            i.id == id && i.connections.is_empty() && i.status.is_none() && i.methods.iter().any(|m| matches!(m.kind, MethodKind::Key | MethodKind::Env))
        }))
    }
    fn picker_workspace_header(&self) -> Option<WorkspaceHeaderInfo> {
        let group = opencode_pickers::workspace::console_provider_group(&self.composer_ext.pickers)?;
        let dir = match &*self.route {
            Route::Session { id, .. } => self.session_untracked(id).map(|s| s.directory.as_str()).filter(|d| !d.is_empty()),
            _ => Some(self.draft_dir()).filter(|d| !d.is_empty()),
        };
        let creds = self.integrations(dir)?.iter().find(|i| i.id == CONSOLE_INTEGRATION)?.accounts();
        let active = creds.first()?;
        let workspace = active.label.clone();
        let accounts = if active.method == "oauth" {
            creds
                .iter()
                .filter(|c| c.method == "oauth")
                .map(|c| WorkspaceAccount { id: c.id.clone(), label: c.label.clone() })
                .collect()
        } else {
            Vec::new()
        };
        Some(WorkspaceHeaderInfo {
            workspace,
            accounts,
            has_go: group.has_go(),
            go_usage: rune::Tracked::untracked(&self.plugins).go_usage(),
        })
    }
    fn picker_activate_account(&mut self, account_id: &str, label: &str, _tx: &mut Tx) {
        self.activate_provider_account(opencode_i18n::t!("provider.connect.opencode.name"), account_id, label);
    }
    fn picker_connect_opencode(&mut self, accounts: bool, tx: &mut Tx) {
        self.close_picker(false);
        if accounts {
            self.open_connect_accounts(CONSOLE_INTEGRATION, false, tx);
        } else {
            self.open_connect(Some(CONSOLE_INTEGRATION), false, tx);
        }
    }
    fn picker_view_usage(&mut self, tx: &mut Tx) {
        self.close_picker(false);
        crate::plugin_host::run_command(self, "usage.view", tx);
    }
    fn picker_now_ms(&self) -> i64 {
        self.now_minute_ms()
    }

    fn picker_model_actions(&self) -> Vec<ModelAction> {
        vec![ModelAction::Connect, ModelAction::Manage]
    }
    fn picker_model_action(&mut self, action: ModelAction, tx: &mut Tx) {
        if action == ModelAction::Connect {
            self.open_connect(None, false, tx);
        }
    }
    fn picker_open_unpaid(&mut self, tx: &mut Tx) -> bool {
        if opencode_pickers::presets::view::groups::on() && self.picker_model_presets() {
            return false;
        }
        crate::connect::open_unpaid(self, tx);
        true
    }
    fn picker_projects(&self) -> Vec<Item> {
        self.projects.iter().map(|p| Item::new(p.id.clone(), p.name.clone()))
            .chain(std::iter::once(Item::new(ADD_PROJECT_KEY, opencode_i18n::t!("session.new.project.add"))))
            .collect()
    }
    fn picker_project_current(&self) -> String {
        self.draft_project().map_or_else(String::new, |p| p.id.clone())
    }
    fn picker_choose_project(&mut self, key: &str, tx: &mut Tx) {
        if key == ADD_PROJECT_KEY {
            self.open_project_dialog(tx);
            return;
        }
        if let Some(p) = self.projects.iter().find(|p| p.id == key).cloned() {
            self.set_draft_dir(p.directory);
            self.touch_project(&p.id);
        }
    }
    fn picker_project_lead(&self, p: &Pal, key: &str, label: &str) -> Option<El> {
        Some(crate::icons::badge(self, p, self.project(key), label))
    }
}

impl App {
    pub(crate) fn apply_draft_default(&mut self, reused: bool) {
        let Route::Draft(id) = &*self.route else { return };
        let plugin = "smore-openwork";
        if (!reused && self.pickers().selections.get(id).is_some())
            || self.draft_has_content(id)
            || !self.plugins.is_builtin_or_override_plugin(plugin)
        {
            return;
        }
        let ns = opencode_storage::plugin_namespace(plugin);
        let Some(preferences) = crate::plugin_host::stores::text(plugin, &ns, "squad") else { return };
        let Ok(prefs) = serde_json::from_str::<Value>(&preferences) else { return };
        let Some((provider, model)) = prefs["defaultModel"].as_str().and_then(|key| key.split_once('/')) else { return };
        let Some(cat_model) = self
            .pickers()
            .catalog
            .models
            .iter()
            .find(|m| m.provider() == provider && m.id() == model)
        else {
            return;
        };
        let requested = match prefs["effort"].as_str() {
            Some(level @ ("low" | "medium" | "high")) => Some(level),
            Some("") | Some("default") => None,
            _ => Some("high"),
        };
        let (variant, effort_state) = match requested {
            Some(level) if cat_model.variants.iter().any(|x| x == level) => {
                (level.to_owned(), Effort::Chosen)
            }
            _ => (String::new(), Effort::Inherited),
        };
        let model = ModelRef { provider: provider.into(), id: model.into(), variant };
        let selection = Selection { model, agent: self.selection().agent, effort: effort_state };
        let scope = id.clone();
        self.composer_ext.pickers.pick(scope.clone(), selection, true);
        saved::save(self, &scope);
    }

    pub(crate) fn with_selection<R>(&self, f: impl FnOnce(&str, &str, &str, &str) -> R) -> R {
        let pk = self.pickers();
        let scope = match rune::Tracked::untracked(&self.route) {
            Route::Session { id, .. } | Route::Draft(id) => id.as_str(),
            _ => DRAFT,
        };
        if let Some(pick) = pk.selections.get(scope) {
            let variant = pk.resolve_variant_ref(
                &pick.agent,
                &pick.model.provider,
                &pick.model.id,
                &pick.model.variant,
                pick.effort,
                || self.picker_uses_presets(),
            );
            return f(&pick.agent, &pick.model.provider, &pick.model.id, variant);
        }
        let running = match rune::Tracked::untracked(&self.route) {
            Route::Session { id, .. } => self.session_untracked(id),
            _ => None,
        };
        let running_agent = running.map_or("", |i| i.agent.as_str());
        let agent = pk.effective_agent(running_agent, self.picker_agent_enabled());
        if let Some(model) = running.and_then(|i| i.model.as_deref()).filter(|m| !m.id.is_empty()) {
            let variant = pk.resolve_variant_ref(
                agent,
                &model.provider,
                &model.id,
                &model.variant,
                Effort::Chosen,
                || self.picker_uses_presets(),
            );
            return f(agent, &model.provider, &model.id, variant);
        }
        let (provider, id, raw_variant) = pk
            .catalog
            .agent_models
            .get(agent)
            .filter(|m| !pk.models_loaded() || pk.is_model_available(m))
            .map(|m| {
                let (p, i) = pk.remembered_speed_parts(&m.provider, &m.id);
                (p, i, m.variant.as_str())
            })
            .or_else(|| pk.fallback_model_ref())
            .unwrap_or(("", "", ""));
        let variant = pk.resolve_variant_ref(
            agent,
            provider,
            id,
            raw_variant,
            Effort::Inherited,
            || self.picker_uses_presets(),
        );
        f(agent, provider, id, variant)
    }
}

#[derive(Default)]
struct SentPicks(HashMap<String, (String, Arc<Selection>)>);

static SENT_PICKS: Slot<SentPicks> = Slot::new();

impl SentPicks {
    fn record(&mut self, id: &str, scope: &str, pick: Option<Arc<Selection>>) {
        match pick {
            Some(pick) => self.0.insert(id.to_owned(), (scope.to_owned(), pick)),
            None => self.0.remove(id),
        };
    }

    fn release(&mut self, id: &str) -> Option<(String, Arc<Selection>)> {
        self.0.remove(id)
    }
}

impl App {
    fn web_touch_composer(&self) -> bool {
        cfg!(target_arch = "wasm32")
            && session_view::style::touch_controls()
            && rune::Tracked::untracked(&self.fixture_run.stage).is_none()
    }

    fn agent_enabled_for(&self, is_subagent: bool, current_agent: Option<&str>) -> bool {
        if self.settings.show_agent || is_subagent {
            return true;
        }
        if !self.web_touch_composer() {
            return false;
        }
        let agents = &self.composer_ext.pickers.catalog.agents;
        agents.len() > 1
            || current_agent
                .filter(|a| !a.is_empty())
                .is_some_and(|cur| agents.iter().any(|a| a != cur))
    }

    pub fn apply_selected(&mut self, ty: &str, data: &Value, sid: &str) -> Option<Box<SelectedEvent>> {
        let kind = match ty {
            "session.agent.selected" => SelectedKind::Agent,
            "session.model.selected" => SelectedKind::Model,
            _ => return None,
        };
        if sid.is_empty() {
            return None;
        }
        let (has_durable, event_agent, event_model) = match kind {
            SelectedKind::Agent => {
                let agent = data["agent"].as_str().unwrap_or("");
                (!agent.is_empty(), Some(agent.to_owned()), None)
            }
            SelectedKind::Model => {
                let m = &data["model"];
                let s = |v: &Value| v.as_str().unwrap_or("").to_owned();
                let model = ModelRef {
                    id: s(&m["id"]),
                    provider: s(&m["providerID"]),
                    variant: normalized_variant(m["variant"].as_str().unwrap_or("")).to_owned(),
                };
                (!model.id.is_empty(), None, Some(model))
            }
        };
        let (agent, model) = if let Some(idx) = self.session_index(sid) {
            let set_agent = event_agent.as_deref().filter(|a| !a.is_empty());
            let set_model = event_model.filter(|m| !m.id.is_empty());
            if set_agent.is_some() || set_model.is_some() {
                self.write_session_meta_at(idx, |info| {
                    if let Some(a) = set_agent {
                        info.agent = opencode_kit::model::intern_agent_opt(a);
                    }
                    if let Some(m) = set_model {
                        info.model = opencode_kit::model::intern_model_opt(m);
                    }
                });
            }
            let info = &rune::Tracked::untracked(&self.sessions)[idx];
            (info.agent.as_str().to_owned(), info.model.as_deref().cloned().unwrap_or_default())
        } else if has_durable {
            (event_agent.unwrap_or_default(), event_model.unwrap_or_default())
        } else {
            return None;
        };
        Some(Box::new(SelectedEvent {
            kind,
            durable: Selection { model, agent, effort: Effort::Chosen },
            has_durable,
        }))
    }

    pub fn selected_landed(&mut self, sid: &str, event: &SelectedEvent) {
        if event.kind == SelectedKind::Model && event.has_durable {
            self.composer_ext.pickers.clear_switched(sid);
        }
        let is_subagent = !self.settings.show_agent && self.session(sid).is_some_and(|s| s.parent.is_some());
        let agent_enabled = self.agent_enabled_for(is_subagent, Some(event.durable.agent.as_str()));
        let visible = matches!(&*self.route, Route::Session { id, .. } if id == sid)
            || self.subagent_page().is_some_and(|i| i.id == sid);
        let durable_agent = self.composer_ext.pickers.effective_agent(&event.durable.agent, agent_enabled).to_owned();
        if self.composer_ext.pickers.reconcile_selection(sid, event, &durable_agent, visible) {
            saved::save(self, sid);
        }
        if visible && event.kind == SelectedKind::Model && event.has_durable {
            self.refresh_catalog_if_model_ref_unavailable(&event.durable.model);
        }
    }

    pub(crate) fn refresh_catalog_if_model_ref_unavailable(&mut self, model: &ModelRef) {
        if !self.live()
            || !self.composer_ext.pickers.models_loaded()
            || model.id.is_empty()
            || self.composer_ext.pickers.is_model_available(model)
        {
            return;
        }
        crate::connect::picker_reads::recover_missing_model(self, &model.key(), CATALOG_STALE_REFRESH);
    }

    pub(crate) fn refresh_catalog_if_model_unavailable(&mut self, sid: &str) {
        if !self.live() || !self.composer_ext.pickers.models_loaded() {
            return;
        }
        let Some(model) = self
            .session_untracked(sid)
            .and_then(|i| i.model.as_deref())
            .filter(|m| !m.id.is_empty())
            .cloned()
        else {
            return;
        };
        self.refresh_catalog_if_model_ref_unavailable(&model);
    }

    pub(crate) fn recover_active_session_missing_model(&mut self) {
        let active_srv = self.checkout.active_untracked();
        let sid = match rune::Tracked::untracked(&self.route) {
            Route::Session { id, server } if server == active_srv => id.clone(),
            _ => return,
        };
        self.refresh_catalog_if_model_unavailable(&sid);
    }

    pub(crate) fn track_pick_commit(
        &mut self,
        scope: &str,
        agent: Option<&str>,
        model: Option<&ModelRef>,
    ) -> Option<Arc<Selection>> {
        let held = self.composer_ext.pickers.selections.submitted(scope, agent, model)?;
        let resolved = self.composer_ext.pickers.resolve_selection((*held).clone());
        let agent_enabled = self.picker_agent_enabled() || self.subagent_page().is_some();
        let target_agent = match agent.filter(|a| !a.is_empty()) {
            Some(a) => a.to_owned(),
            None => self.composer_ext.pickers.effective_agent(&resolved.agent, agent_enabled).to_owned(),
        };
        let mut target_model = model.filter(|m| !m.id.is_empty()).cloned().unwrap_or(resolved.model);
        target_model.variant = normalized_variant(&target_model.variant).to_owned();
        self.composer_ext.pickers.selections.track_commit(
            scope,
            CommitTarget { agent: target_agent, model: target_model },
        );
        Some(held)
    }

    pub(crate) fn note_pick(&mut self, id: &str, prompt: &Prompt) {
        let scope = self.picker_scope();
        let pick = if prompt.delivery != Some(opencode_kit::model::Delivery::Queue)
            && matches!(*self.route, Route::Session { .. })
        {
            self.track_pick_commit(&scope, prompt.agent.as_deref(), prompt.model.as_ref())
        } else {
            self.composer_ext.pickers.selections.submitted(
                &scope,
                prompt.agent.as_deref(),
                prompt.model.as_ref(),
            )
        };
        self.kernel.slots.get_or_default(&SENT_PICKS).record(id, &scope, pick);
        self.note_switched(&scope, prompt);
    }

    pub(crate) fn note_switched(&mut self, session: &str, prompt: &Prompt) {
        if prompt.delivery == Some(opencode_kit::model::Delivery::Queue) {
            return;
        }
        if let Some(model) = &prompt.model
            && matches!(*self.route, Route::Session { .. })
        {
            self.composer_ext.pickers.note_switched(session, model.clone());
        }
    }

    #[inline]
    pub(crate) fn has_sent_picks(&self) -> bool {
        self.kernel
            .slots
            .try_untracked(&SENT_PICKS)
            .is_some_and(|p| !p.0.is_empty())
    }

    pub(crate) fn settle_picks(&mut self) -> bool {
        let waiting: Vec<String> = match self.kernel.slots.try_untracked(&SENT_PICKS) {
            Some(picks) if !picks.0.is_empty() => picks.0.keys().cloned().collect(),
            _ => return false,
        };
        let mut landed = false;
        for id in waiting {
            match self.unsent.get(&id).map(|sent| sent.state()) {
                Some(State::Accepted) => {
                    let released = self.kernel.slots.get_or_default(&SENT_PICKS).release(&id);
                    if let Some((scope, pick)) = released
                        && self.composer_ext.pickers.selections.admitted(&scope, &pick)
                    {
                        saved::save(self, &scope);
                        landed = true;
                    }
                }
                None => {
                    if let Some((scope, pick)) = self.kernel.slots.get_or_default(&SENT_PICKS).release(&id) {
                        self.composer_ext.pickers.selections.cancel_commit(&scope, &pick);
                    }
                }
                Some(_) => {}
            }
        }
        landed
    }

    pub fn serve_choice(&mut self, session: &str, prompt: &opencode_kit::client::Prompt, at: f64) {
        if let Some(agent) = &prompt.agent {
            self.schedule(at, "session.agent.selected", serde_json::json!({ "sessionID": session, "agent": agent }));
        }
        if let Some(m) = &prompt.model {
            let model = serde_json::json!({ "id": m.id, "providerID": m.provider, "variant": m.variant });
            self.schedule(at, "session.model.selected", serde_json::json!({ "sessionID": session, "model": model }));
        }
    }

    pub fn draft_project(&self) -> Option<&opencode_kit::model::Project> {
        self.project_at(self.draft_dir())
    }
}

pub(crate) mod saved;
mod owner;
#[cfg(all(not(target_arch = "wasm32"), feature = "stories"))]
mod stories;

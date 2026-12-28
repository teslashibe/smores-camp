mod contract;
mod providers;
mod receipts;
mod store;
mod transfer;
mod vault;

use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::rc::Rc;

use opencode_plugin_runtime::bindings::{TypedCompleter, services::local_books as binding};
use opencode_plugin_spec::{BookStatus, Platform, ServiceName};

use super::{
    HostCtx, JsError, JsResult, Val, arg_data, async_method, check_service_capability, spec_half,
};
use crate::App;
use crate::plugin_host::runtime::lifecycle::{WINDOW_DISPOSE, WindowDisposePhase};
use crate::plugin_host::ui::inspector::{InspectorState, PLUGIN_INSPECTOR};
use crate::plugin_host::{Life, commands, cx, sources, tasks, vm};
use contract::{Boundary, Caller, Checked, Owner, PLUGIN, Principal, Profile, Request, failure};

thread_local! {
    static DIAGNOSTIC: Cell<Option<String>> = const { Cell::new(None) };
    static BOOKS: RefCell<HashMap<(u64, u64), Boundary>> = RefCell::default();
}

fn diagnose(message: String) {
    DIAGNOSTIC.set(Some(message));
}

fn report(message: &str) {
    crate::plugin_host::console::push(
        PLUGIN,
        rune_psychoscript::LogLevel::Error,
        &format!("Penny Books {message}"),
    );
}

fn boundary(id: Owner) -> Boundary {
    BOOKS.with_borrow_mut(|windows| {
        windows.entry((id.instance, id.vm)).or_insert_with(|| Boundary::new(leased)).clone()
    })
}

fn leased() -> bool {
    crate::storage::is_ready() && opencode_storage::holds_profile() == Some(true)
}

pub(super) fn reap(instance: u64, keep_vm: Option<u64>) {
    BOOKS.with_borrow_mut(|windows| {
        windows.retain(|&(owner, vm), gate| {
            if owner != instance || keep_vm == Some(vm) {
                return true;
            }
            gate.reap(instance, keep_vm);
            false
        });
    });
}

fn owner(ctx: &HostCtx<'_>, vmx: &Rc<vm::Vmx>) -> Checked<Owner> {
    if !vm::vmx_of(ctx).is_some_and(|active| Rc::ptr_eq(&active, vmx))
        || vmx.vm.get() != ctx.vm_id()
        || !vmx.half.is_builtin(PLUGIN)
        || cx::with_app(|app| {
            app.plugins
                .list
                .iter()
                .any(|p| Rc::ptr_eq(&p.half, &vmx.half))
        }) != Some(true)
        || check_service_capability(&vmx.half, binding::SERVICE).is_err()
    {
        return Err(BookStatus::Denied);
    }
    let tools = commands::current_tool_scope_snapshot(ctx);
    if tools.caller.is_some() || tools.target.is_some() || !tools.in_flight.is_empty() {
        return Err(BookStatus::Denied);
    }
    Ok(Owner {
        instance: vmx.half.instance_id,
        vm: ctx.vm_id(),
    })
}

fn live(app: &App, owner: Owner) -> Checked<Principal> {
    let platform = if cfg!(target_os = "macos") {
        Platform::Macos
    } else if cfg!(target_os = "windows") {
        Platform::Windows
    } else {
        return Err(BookStatus::Unavailable);
    };
    if crate::headless()
        || crate::flag("--plugin-hot")
        || super::launch_arg("--openwork-screen").is_some()
        || app.plugins.is_disabled(PLUGIN)
        || app.kernel.slots.try_untracked(&WINDOW_DISPOSE) != Some(&WindowDisposePhase::Running)
        || app
            .kernel
            .slots
            .try_untracked(&PLUGIN_INSPECTOR)
            .is_some_and(|s| matches!(s.state, InspectorState::Open(_)))
    {
        return Err(BookStatus::Denied);
    }
    let current = app
        .plugins
        .list
        .iter()
        .find(|p| p.half.instance_id == owner.instance)
        .ok_or(BookStatus::Denied)?;
    let builtin = sources::builtin_by_id(PLUGIN).ok_or(BookStatus::Denied)?;
    if !current.half.is_builtin(PLUGIN)
        || current.tier != current.half.tier
        || check_service_capability(&current.half, binding::SERVICE).is_err()
    {
        return Err(BookStatus::Denied);
    }
    if !leased() || !crate::storage::on_disk() {
        report("profile storage unavailable or lease missing");
        return Err(BookStatus::Unavailable);
    }
    let dirs = crate::dirs::app().ok_or_else(|| {
        report("profile directories unavailable");
        BookStatus::Unavailable
    })?;
    let profile = Profile {
        channel: format!(
            "{}:{}",
            option_env!("OPENCODE_RUNE_BUNDLE_ID").unwrap_or("smore-openwork"),
            crate::updater::build_channel()
        ),
        root: dirs.state().to_owned(),
        legacy: dirs.data().to_owned(),
    };
    Caller {
        owner,
        platform,
        half: spec_half(current.half.kind),
        tier: current.tier,
        manifest: &current.manifest,
        origin: &current.origin,
        server: current.half.server.as_deref(),
        adopted: current.adopted_script().and_then(|script| script.vm_id()),
        trusted: current.trust.allows() && matches!(current.life, Life::Running(_)),
        tool: false,
    }
    .authorize(&builtin, profile)
}

pub(super) fn acquire(ctx: &HostCtx<'_>, vmx: &Rc<vm::Vmx>) -> JsResult<()> {
    owner(ctx, vmx)
        .and_then(|id| cx::with_app(|app| live(app, id)).ok_or(BookStatus::Denied)?)
        .map(|_| ())
        .map_err(|status| JsError::runtime(status.as_str()))
}

pub(super) fn build(ctx: &mut HostCtx<'_>, vmx: &Rc<vm::Vmx>, obj: Val) -> JsResult<()> {
    for &method in ServiceName::LocalBooks.members() {
        let vmx = vmx.clone();
        async_method(ctx, obj, method, move |ctx, args, done| {
            let done = TypedCompleter::new(done);
            let start = || {
                let id = owner(ctx, &vmx)?;
                if args.len() != 1 {
                    return Err(BookStatus::Denied);
                }
                let input = arg_data(ctx, args, 0)
                    .map_err(|_| BookStatus::Denied)?
                    .to_json();
                let request = Request::decode(method, &input)?;
                cx::with_app(|app| {
                    let caller = live(app, id)?;
                    let permit = boundary(id).begin(caller, request)?;
                    let deliver: Box<dyn FnOnce(crate::jobs::Apply) + Send> =
                        Box::new(app.deliverer());
                    Ok((id, permit, deliver))
                })
                .ok_or(BookStatus::Denied)?
            };
            match start() {
                Ok((id, permit, deliver)) => tasks::run(move || {
                    DIAGNOSTIC.set(None);
                    let output = permit.dispatch().and_then(inventory);
                    let diagnostic = DIAGNOSTIC.take();
                    deliver(Box::new(move |app, _| {
                        if let Some(message) = diagnostic {
                            report(&message);
                        }
                        done.resolve(permit.finish(live(app, id), output));
                    }));
                }),
                Err(status) => done.resolve(failure(status)),
            }
            Ok(())
        })?;
    }
    Ok(())
}

fn inventory(output: contract::Output) -> Checked<contract::Output> {
    use contract::Output;
    use opencode_storage::{Lookup, plugin_namespace};

    if !matches!(&output, Output::Inventory { ticket: None, .. }) {
        return Ok(output);
    }
    let namespace = plugin_namespace(PLUGIN);
    for key in ["penny-legacy-cleanup", "penny-books", "penny-checks", "penny-reviews",
        "penny-confirmations", "penny-result-reports"] {
        let Lookup::Ready(value) = crate::storage::plugin_value(&namespace, key) else {
            return Err(BookStatus::Incomplete);
        };
        let Some(value) = value else { continue };
        let data: serde_json::Value =
            serde_json::from_str(&value).map_err(|_| BookStatus::Incomplete)?;
        let empty = match key {
            "penny-books" => serde_json::json!({"contexts": {}}),
            "penny-checks" => serde_json::json!({"businesses": {}, "prompted": {}}),
            "penny-reviews" => serde_json::json!({"active": "", "reviews": {}}),
            _ => serde_json::json!({}),
        };
        if data.is_null() || data == serde_json::json!({}) || data == empty {
            continue;
        }
        return Ok(Output::Inventory {
            ticket: Some(contract::selector()?),
            pending: key == "penny-legacy-cleanup",
            choices: Vec::new(),
        });
    }
    Ok(output)
}

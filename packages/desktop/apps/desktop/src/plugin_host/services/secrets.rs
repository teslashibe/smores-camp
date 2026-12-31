#![forbid(unsafe_code)]

use std::rc::Rc;

use opencode_plugin_runtime::bindings::{EncodeData, TypedCompleter, services::secrets as binding};
use opencode_plugin_runtime::secrets::{self, SecretValue};

use super::{HostCtx, JsResult, Val, spec_half};
#[cfg(camp_login)]
use super::camp_login::{Operation, perform};
use crate::plugin_host::vm::Vmx;

#[cfg(not(target_arch = "wasm32"))]
const MAX_IN_FLIGHT_SECRET_OPS: usize = 8;

#[cfg(not(target_arch = "wasm32"))]
static IN_FLIGHT_SECRET_OPS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

#[cfg(not(target_arch = "wasm32"))]
struct SecretOpGuard;

#[cfg(not(target_arch = "wasm32"))]
impl Drop for SecretOpGuard {
    fn drop(&mut self) {
        IN_FLIGHT_SECRET_OPS.fetch_sub(1, std::sync::atomic::Ordering::AcqRel);
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn try_acquire_secret_slot() -> Option<SecretOpGuard> {
    use std::sync::atomic::Ordering;
    let mut cur = IN_FLIGHT_SECRET_OPS.load(Ordering::Acquire);
    loop {
        if cur >= MAX_IN_FLIGHT_SECRET_OPS {
            return None;
        }
        match IN_FLIGHT_SECRET_OPS.compare_exchange_weak(
            cur,
            cur + 1,
            Ordering::AcqRel,
            Ordering::Acquire,
        ) {
            Ok(_) => return Some(SecretOpGuard),
            Err(actual) => cur = actual,
        }
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn run_secret_op<R: EncodeData + Send + 'static>(
    persistent: bool,
    done: TypedCompleter<R>,
    fallback: R,
    op: impl FnOnce() -> Result<R, &'static str> + Send + 'static,
) {
    if !persistent {
        done.resolve(op().unwrap_or(fallback));
        return;
    }
    let Some(guard) = try_acquire_secret_slot() else {
        done.reject("Secret store busy");
        return;
    };
    let slot = std::sync::Arc::new(std::sync::Mutex::new(Some(done)));
    let worker_slot = slot.clone();
    let spawned = std::thread::Builder::new().name("plugin-secret".into()).spawn(move || {
        let _guard = guard;
        let result = op();
        if let Some(done) =
            worker_slot.lock().unwrap_or_else(std::sync::PoisonError::into_inner).take()
        {
            match result {
                Ok(value) => done.resolve(value),
                Err(reason) => done.reject(reason),
            }
        }
    });
    if spawned.is_err()
        && let Some(done) = slot.lock().unwrap_or_else(std::sync::PoisonError::into_inner).take()
    {
        done.reject("Secret store unavailable");
    }
}

#[cfg(target_arch = "wasm32")]
fn run_secret_op<R: EncodeData + Send + 'static>(
    _persistent: bool,
    done: TypedCompleter<R>,
    fallback: R,
    op: impl FnOnce() -> Result<R, &'static str> + Send + 'static,
) {
    done.resolve(op().unwrap_or(fallback));
}

struct SecretsHost {
    plugin: String,
    #[cfg(camp_login)]
    camp: bool,
}

impl binding::Service for SecretsHost {
    fn available(&self, _ctx: &mut HostCtx<'_>) -> JsResult<bool> {
        Ok(secrets::available())
    }

    fn get_async(
        &self,
        _ctx: &mut HostCtx<'_>,
        key: String,
        done: TypedCompleter<Option<String>>,
    ) -> JsResult<()> {
        let plugin = self.plugin.clone();
        let store = secrets::default_store();
        let persistent = store.is_persistent();
        #[cfg(camp_login)]
        let login = persistent && self.camp && key == "smore.session";
        run_secret_op(persistent, done, None, move || {
            #[cfg(camp_login)]
            if login {
                return perform(Operation::Read).map(|value| value.map(SecretValue::into_unprotected_string));
            }
            Ok(secrets::get_in(&store, &plugin, &key).map(SecretValue::into_unprotected_string))
        });
        Ok(())
    }

    fn set_async(
        &self,
        _ctx: &mut HostCtx<'_>,
        key: String,
        value: String,
        done: TypedCompleter<bool>,
    ) -> JsResult<()> {
        let value = SecretValue::new(value);
        let plugin = self.plugin.clone();
        let store = secrets::default_store();
        let persistent = store.is_persistent();
        #[cfg(camp_login)]
        let login = persistent && self.camp && key == "smore.session";
        run_secret_op(persistent, done, false, move || {
            #[cfg(camp_login)]
            if login {
                return perform(Operation::Save(value.as_str())).map(|_| true);
            }
            Ok(secrets::set_in(&store, &plugin, &key, value.as_str()))
        });
        Ok(())
    }

    fn delete_async(
        &self,
        _ctx: &mut HostCtx<'_>,
        key: String,
        done: TypedCompleter<bool>,
    ) -> JsResult<()> {
        let plugin = self.plugin.clone();
        let store = secrets::default_store();
        let persistent = store.is_persistent();
        #[cfg(camp_login)]
        let login = persistent && self.camp && key == "smore.session";
        run_secret_op(persistent, done, false, move || {
            #[cfg(camp_login)]
            if login {
                return perform(Operation::Remove).map(|_| true);
            }
            Ok(secrets::delete_in(&store, &plugin, &key))
        });
        Ok(())
    }
}

pub fn build(ctx: &mut HostCtx<'_>, vmx: &Rc<Vmx>, obj: Val) -> JsResult<()> {
    binding::register(
        ctx,
        obj,
        spec_half(vmx.half.kind),
        Rc::new(SecretsHost {
            plugin: opencode_plugin_runtime::sources::secret_owner(&vmx.half.id, vmx.half.server.as_deref()).into_owned(),
            #[cfg(camp_login)]
            camp: vmx.half.is_builtin("smore-openwork") && vmx.half.server.is_none(),
        }),
    )
}

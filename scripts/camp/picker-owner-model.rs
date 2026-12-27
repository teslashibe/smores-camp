//! External regression for the production persistence helper using narrow offline adapters
//! Checks target guards and exact queued selections, without a GUI, HTTP or model calls
#![allow(dead_code)]
extern crate self as opencode_kernel;
extern crate self as opencode_kit;
extern crate self as rune;
use std::{
    any::{Any, TypeId},
    collections::HashMap,
    future::Future,
    marker::PhantomData,
    ops::ControlFlow,
    pin::pin,
    sync::{Arc, Mutex},
    task::{Context, Poll, Waker},
};
pub struct Slot<T>(PhantomData<fn(T)>);
impl<T> Slot<T> {
    pub const fn new() -> Self {
        Self(PhantomData)
    }
}
#[derive(Default)]
pub struct Slots(HashMap<TypeId, Box<dyn Any>>);
impl Slots {
    pub fn get_or_default<T: Default + 'static>(&mut self, _: &'static Slot<T>) -> &mut T {
        self.0
            .entry(TypeId::of::<T>())
            .or_insert_with(|| Box::new(T::default()))
            .downcast_mut()
            .unwrap()
    }
}
pub struct Tracked<T>(T);
impl<T> Tracked<T> {
    pub fn untracked(v: &Self) -> &T {
        &v.0
    }
}
pub mod model {
    #[derive(Clone, Debug, Default, PartialEq)]
    pub struct ModelRef {
        pub provider: String,
        pub id: String,
        pub variant: String,
    }
}
pub mod client {
    use super::*;
    #[derive(Clone, Default)]
    pub struct Server {
        pub calls: Arc<Mutex<Vec<(String, model::ModelRef)>>>,
        pub fail: bool,
    }
    impl Server {
        pub async fn switch_model(&self, id: &str, m: &model::ModelRef) -> Result<(), ()> {
            if self.fail {
                return Err(());
            }
            self.calls.lock().unwrap().push((id.into(), m.clone()));
            Ok(())
        }
    }
}
pub mod async_task {
    use super::*;
    pub struct AsyncQueue<T>(Mutex<Box<dyn FnMut(T) -> ControlFlow<()>>>);
    impl<T> AsyncQueue<T> {
        pub fn send(&self, v: T) -> Result<(), ()> {
            let _ = (self.0.lock().unwrap())(v);
            Ok(())
        }
    }
    pub fn async_queue<T, F, Fut>(_: &str, mut each: F) -> AsyncQueue<T>
    where
        F: FnMut(T) -> Fut + 'static,
        Fut: Future<Output = ControlFlow<()>>,
    {
        AsyncQueue(Mutex::new(Box::new(move |v| {
            let mut f = pin!(each(v));
            match f.as_mut().poll(&mut Context::from_waker(Waker::noop())) {
                Poll::Ready(v) => v,
                _ => panic!("fixture futures must be immediate"),
            }
        })))
    }
}
#[derive(Clone)]
pub struct Selection {
    pub agent: String,
    pub model: model::ModelRef,
}
#[derive(PartialEq)]
pub struct ServerKey(pub bool);
pub struct Checkout(ServerKey);
impl Checkout {
    fn active_untracked(&self) -> &ServerKey {
        &self.0
    }
}
impl ServerKey {
    pub fn is_sidecar(&self) -> bool {
        self.0
    }
}
pub enum Route {
    Session { id: String, server: ServerKey },
    Draft,
}
pub struct Info {
    pub parent: Option<String>,
    pub agent: String,
    pub model: Option<Arc<model::ModelRef>>,
}
pub struct Kernel {
    pub slots: Slots,
}
pub struct Selections;
impl Selections {
    pub fn cancel_commit(&mut self, _: &str, _: &Arc<Selection>) {}
}
pub struct Pickers {
    pub available: bool,
    pub selections: Selections,
}
impl Pickers {
    pub fn is_model_available(&self, m: &model::ModelRef) -> bool {
        self.available && !m.id.is_empty()
    }
}
pub struct Composer {
    pub pickers: Pickers,
}
pub struct App {
    pub checkout: Checkout,
    pub route: Tracked<Route>,
    pub info: Info,
    pub selected: Selection,
    pub server: client::Server,
    pub composer_ext: Composer,
    pub kernel: Kernel,
    pub writable: bool,
    pub tracked: usize,
}
impl App {
    pub fn can_write(&self) -> bool {
        self.writable
    }
    pub fn session_untracked(&self, id: &str) -> Option<&Info> {
        if id == "owner" {
            Some(&self.info)
        } else {
            None
        }
    }
    pub fn live_server_cloned(&self) -> Option<client::Server> {
        Some(self.server.clone())
    }
    pub fn track_pick_commit(
        &mut self,
        _: &str,
        a: Option<&str>,
        m: Option<&model::ModelRef>,
    ) -> Option<Arc<Selection>> {
        assert_eq!(a, Some(self.selected.agent.as_str()));
        assert_eq!(m, Some(&self.selected.model));
        self.tracked += 1;
        Some(Arc::new(self.selected.clone()))
    }
}
pub trait PickerHost {
    fn selection(&self) -> Selection;
}
impl PickerHost for App {
    fn selection(&self) -> Selection {
        self.selected.clone()
    }
}
pub fn same_model(a: &model::ModelRef, b: &model::ModelRef) -> bool {
    a == b
}
#[path = "../../packages/desktop/apps/desktop/src/session/composer/pickers/owner.rs"]
mod owner;
pub fn persist(a: &mut App, s: &str) {
    owner::persist(a, s)
}

fn app() -> App {
    App {
        checkout: Checkout(ServerKey(true)),
        route: Tracked(Route::Session {
            id: "owner".into(),
            server: ServerKey(true),
        }),
        info: Info {
            parent: None,
            agent: "camp-team-hoot".into(),
            model: Some(Arc::new(model::ModelRef {
                provider: "opencode".into(),
                id: "free-old".into(),
                variant: "".into(),
            })),
        },
        selected: Selection {
            agent: "camp-team-hoot".into(),
            model: model::ModelRef {
                provider: "openai".into(),
                id: "gpt-6.3-astra-fast".into(),
                variant: "high".into(),
            },
        },
        server: client::Server::default(),
        composer_ext: Composer {
            pickers: Pickers {
                available: true,
                selections: Selections,
            },
        },
        kernel: Kernel {
            slots: Slots::default(),
        },
        writable: true,
        tracked: 0,
    }
}
fn main() {
    let mut a = app();
    persist(&mut a, "owner");
    assert_eq!(
        a.server.calls.lock().unwrap().as_slice(),
        &[("owner".into(), a.selected.model.clone())]
    );
    assert_eq!(a.tracked, 1);
    a.selected.model.variant = "medium".into();
    persist(&mut a, "owner");
    a.selected.model.variant = "high".into();
    persist(&mut a, "owner");
    assert_eq!(
        a.server
            .calls
            .lock()
            .unwrap()
            .iter()
            .map(|(_, m)| m.variant.as_str())
            .collect::<Vec<_>>(),
        vec!["high", "medium", "high"]
    );
    for n in 0..8 {
        let mut a = app();
        match n {
            0 => a.route = Tracked(Route::Draft),
            1 => {
                a.route = Tracked(Route::Session {
                    id: "owner".into(),
                    server: ServerKey(false),
                })
            }
            2 => a.info.parent = Some("parent".into()),
            3 => a.info.agent = "build".into(),
            4 => a.selected.agent = "build".into(),
            5 => a.writable = false,
            6 => a.composer_ext.pickers.available = false,
            _ => a.info.model = Some(Arc::new(a.selected.model.clone())),
        };
        persist(&mut a, "owner");
        assert!(a.server.calls.lock().unwrap().is_empty(), "guard {n}");
    }
    println!(
        "PASS production owner persistence before prompt, exact Fast High, ordered queue submissions, draft/remote/child/agent/read-only/catalog/no-op guards"
    );
}

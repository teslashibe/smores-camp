#[cfg(target_os = "macos")]
mod staging;

#[cfg(all(any(target_os = "windows", target_os = "macos"), not(code_layers)))]
#[global_allocator]
static ALLOC: procwatch::alloc::Counting<opencode_desktop::OomGuard<std::alloc::System>> =
    procwatch::alloc::Counting::new(opencode_desktop::OomGuard(std::alloc::System));

#[cfg(all(
    not(target_arch = "wasm32"),
    not(any(target_os = "windows", target_os = "macos")),
    not(code_layers),
))]
#[global_allocator]
static ALLOC: procwatch::alloc::Counting<opencode_desktop::OomGuard<mimalloc::MiMalloc>> =
    procwatch::alloc::Counting::new(opencode_desktop::OomGuard(mimalloc::MiMalloc));

#[cfg(code_layers)]
include!("../layers/gen/all.rs");

#[cfg(not(target_arch = "wasm32"))]
fn main() {
    #[cfg(target_os = "macos")]
    staging::launch();
    #[cfg(code_layers)]
    opencode_layer_base::on_alloc_failure(opencode_desktop::alloc_failed);
    opencode_desktop::run_native();
}

#[cfg(target_arch = "wasm32")]
fn main() {}

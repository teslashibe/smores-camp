const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

function nativeFunction(file, name) {
    const source = fs.readFileSync(path.join(__dirname, "../plugin_host/services/local_books", file), "utf8");
    const start = source.indexOf("fn " + name);
    const end = source.indexOf("\n}", start);
    assert.ok(start >= 0 && end > start, name);
    return source.slice(start, end + 2);
}

test("a fresh window creates a private state directory and only initializes a missing Keychain item for a new catalog", t => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "penny-")));
    t.after(() => fs.rmSync(root, { force: true, recursive: true }));
    const exe = path.join(root, process.platform === "win32" ? "probe.exe" : "probe");
    const linker = process.env.OPENCODE_RUNE_CC;
    const source = `
        fn diagnose(message: String) { println!("{message}"); }
        mod books {
            use std::{cell::Cell, fs, io, path::{Component, Path, PathBuf}};
            #[derive(Debug, PartialEq)]
            enum BookStatus { Cancelled, Locked, Denied, Incomplete, Unavailable }
            type Checked<T> = Result<T, BookStatus>;
            ${nativeFunction("store.rs", "prepare_profile")}
            ${nativeFunction("vault.rs", "keychain_error")}
            ${nativeFunction("vault.rs", "read_or_create")}
            pub fn exercise(root: &Path) {
                let state = root.join("profile/state");
                prepare_profile(&state).unwrap();
                prepare_profile(&state).unwrap();
                assert!(state.is_dir());
                fs::write(root.join("file"), b"").unwrap();
                assert!(prepare_profile(&root.join("file")).is_err());
                #[cfg(unix)] {
                    use std::os::unix::fs::{PermissionsExt, symlink};
                    assert_eq!(fs::metadata(&state).unwrap().permissions().mode() & 0o777, 0o700);
                    symlink(&state, root.join("alias")).unwrap();
                    assert!(prepare_profile(&root.join("alias")).is_err());
                    assert!(prepare_profile(&root.join("alias/other")).is_err());
                    assert!(!state.join("other").exists());
                }
                let item = Cell::new(None);
                let read = || item.get().ok_or(-25300);
                assert_eq!(read_or_create(false, read, || panic!()), Err(BookStatus::Incomplete));
                assert_eq!(read_or_create(true, read, || { item.set(Some(42)); Ok(()) }), Ok(42));
                assert_eq!(read_or_create(true, read, || panic!()), Ok(42));
                assert_eq!(read_or_create::<()>(true, || Err(-25308), || panic!()), Err(BookStatus::Locked));
                assert_eq!(read_or_create::<()>(true, || Err(-25300), || Ok(())), Err(BookStatus::Incomplete));
                assert_eq!(keychain_error("create", -34018), BookStatus::Denied);
            }
        }
        fn main() { books::exercise(std::path::Path::new(&std::env::args_os().nth(1).unwrap())); }
    `;
    execFileSync("rustc", ["--edition=2024", ...(linker ? ["-C", "linker=" + linker] : []), "-", "-o", exe], { input: source });
    assert.deepEqual(execFileSync(exe, [root], { encoding: "utf8" }).trim().split(/\r?\n/), [
        "Keychain read (OSStatus -25300)",
        "Keychain read (OSStatus -25308)",
        "Keychain verify (OSStatus -25300)",
        "Keychain create (OSStatus -34018)",
    ]);
});

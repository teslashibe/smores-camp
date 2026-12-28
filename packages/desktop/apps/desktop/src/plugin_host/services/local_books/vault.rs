use super::contract::{Checked, Output, Permit};
use opencode_plugin_spec::BookStatus;

#[cfg(target_os = "macos")]
fn keychain_error(stage: &str, code: i32) -> BookStatus {
    if code != -128 {
        super::diagnose(format!("Keychain {stage} (OSStatus {code})"));
    }
    match code {
        -128 => BookStatus::Cancelled,
        -25293 | -25308 | -25315 => BookStatus::Locked,
        -34018 | -25243 => BookStatus::Denied,
        -25300 => BookStatus::Incomplete,
        _ => BookStatus::Unavailable,
    }
}

#[cfg(target_os = "macos")]
fn read_or_create<T>(
    create: bool,
    read: impl Fn() -> Result<T, i32>,
    initialize: impl FnOnce() -> Checked<()>,
) -> Checked<T> {
    match read() {
        Ok(value) => Ok(value),
        Err(-25300) if create => {
            initialize()?;
            read().map_err(|code| keychain_error("verify", code))
        }
        Err(code) => Err(keychain_error("read", code)),
    }
}

#[cfg(any(target_os = "macos", all(test, target_os = "linux")))]
fn login_keychain_path() -> Option<std::path::PathBuf> {
    use std::ffi::{CStr, OsStr};
    use std::os::unix::ffi::OsStrExt;
    use std::path::Path;

    let mut buffer = vec![0u8; 4096];
    loop {
        let mut entry = std::mem::MaybeUninit::<libc::passwd>::uninit();
        let mut result = std::ptr::null_mut();
        let status = unsafe {
            libc::getpwuid_r(
                libc::getuid(),
                entry.as_mut_ptr(),
                buffer.as_mut_ptr().cast(),
                buffer.len(),
                &mut result,
            )
        };
        if status == libc::ERANGE && buffer.len() < 1024 * 1024 {
            buffer.resize(buffer.len() * 2, 0);
            continue;
        }
        if status != 0 || result.is_null() {
            return None;
        }
        let dir = unsafe { (*result).pw_dir };
        if dir.is_null() {
            return None;
        }
        let home = Path::new(OsStr::from_bytes(unsafe { CStr::from_ptr(dir) }.to_bytes()));
        return home.is_absolute().then(|| home.join("Library/Keychains/login.keychain-db"));
    }
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
#[test]
fn login_keychain_ignores_profile_home() {
    use std::{env, path::PathBuf, process::Command};

    let path = login_keychain_path().unwrap();
    assert!(path.ends_with("Library/Keychains/login.keychain-db"));
    if let Some(expected) = env::var_os("CAMP_TEST_LOGIN_KEYCHAIN") {
        let profile = PathBuf::from(env::var_os("HOME").unwrap());
        assert!(!profile.join("Library/Keychains").exists());
        assert!(!path.starts_with(profile));
        assert_eq!(path, PathBuf::from(expected));
        return;
    }
    let profile = tempfile::tempdir().unwrap();
    let status = Command::new(env::current_exe().unwrap())
        .arg("login_keychain_ignores_profile_home")
        .env("HOME", profile.path())
        .env("CAMP_TEST_LOGIN_KEYCHAIN", path)
        .status()
        .unwrap();
    assert!(status.success());
}

#[cfg(target_os = "macos")]
pub fn catalog_key(account: &str, create: bool) -> Checked<ring::aead::LessSafeKey> {
    use ring::aead::{AES_256_GCM, LessSafeKey, UnboundKey};
    use security_framework::os::macos::keychain::SecKeychain;
    use zeroize::Zeroizing;

    const SERVICE: &str = "smore-openwork.penny.local-books.v1";
    let keychain = login_keychain_path()
        .filter(|path| path.is_file())
        .and_then(|path| SecKeychain::open(path).ok())
        .map_or_else(SecKeychain::default, Ok)
        .map_err(|e| keychain_error("open", e.code()))?;
    let bytes = read_or_create(
        create,
        || {
            keychain
                .find_generic_password(SERVICE, account)
                .map(|(password, _)| Zeroizing::new(password.to_vec()))
                .map_err(|e| e.code())
        },
        || {
            let mut value = Zeroizing::new(vec![0; AES_256_GCM.key_len()]);
            getrandom::fill(&mut value).map_err(|_| {
                super::diagnose("catalog key generation failed".into());
                BookStatus::Unavailable
            })?;
            keychain
                .add_generic_password(SERVICE, account, &value)
                .map_err(|e| keychain_error("create", e.code()))
        },
    )?;
    UnboundKey::new(&AES_256_GCM, &bytes)
        .map(LessSafeKey::new)
        .map_err(|_| {
            super::diagnose("Keychain returned an invalid catalog key".into());
            BookStatus::Incomplete
        })
}

#[cfg(not(target_os = "macos"))]
pub fn catalog_key(_: &str, _: bool) -> Checked<ring::aead::LessSafeKey> {
    Err(BookStatus::Unavailable)
}

pub fn grant(_: &Permit) -> Checked<Output> {
    Err(BookStatus::Unavailable)
}

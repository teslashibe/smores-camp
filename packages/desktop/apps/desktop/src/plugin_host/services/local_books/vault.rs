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

#[cfg(target_os = "macos")]
pub fn catalog_key(account: &str, create: bool) -> Checked<ring::aead::LessSafeKey> {
    use ring::aead::{AES_256_GCM, LessSafeKey, UnboundKey};
    use security_framework::passwords::{get_generic_password, set_generic_password};
    use zeroize::Zeroizing;

    const SERVICE: &str = "smore-openwork.penny.local-books.v1";
    let bytes = read_or_create(
        create,
        || get_generic_password(SERVICE, account).map(Zeroizing::new).map_err(|e| e.code()),
        || {
            let mut value = Zeroizing::new(vec![0; AES_256_GCM.key_len()]);
            getrandom::fill(&mut value).map_err(|_| {
                super::diagnose("catalog key generation failed".into());
                BookStatus::Unavailable
            })?;
            set_generic_password(SERVICE, account, &value)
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

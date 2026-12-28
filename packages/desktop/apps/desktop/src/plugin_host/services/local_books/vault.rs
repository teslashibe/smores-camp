use super::contract::{Checked, Output, Permit};
use opencode_plugin_spec::BookStatus;

#[cfg(target_os = "macos")]
pub fn catalog_key(account: &str, create: bool) -> Checked<ring::aead::LessSafeKey> {
    use ring::aead::{AES_256_GCM, LessSafeKey, UnboundKey};
    use security_framework::passwords::{get_generic_password, set_generic_password};
    use zeroize::Zeroizing;

    const SERVICE: &str = "smore-openwork.penny.local-books.v1";
    let status = |error: security_framework::base::Error| match error.code() {
        -128 => BookStatus::Cancelled,
        -25293 | -25308 | -25315 => BookStatus::Locked,
        -34018 | -25243 => BookStatus::Denied,
        -25300 => BookStatus::Incomplete,
        _ => BookStatus::Unavailable,
    };
    let bytes = match get_generic_password(SERVICE, account) {
        Ok(value) => Zeroizing::new(value),
        Err(error) if error.code() == -25300 && create => {
            let mut value = Zeroizing::new(vec![0; AES_256_GCM.key_len()]);
            getrandom::fill(&mut value).map_err(|_| BookStatus::Unavailable)?;
            set_generic_password(SERVICE, account, &value).map_err(status)?;
            Zeroizing::new(get_generic_password(SERVICE, account).map_err(status)?)
        }
        Err(error) => return Err(status(error)),
    };
    UnboundKey::new(&AES_256_GCM, &bytes)
        .map(LessSafeKey::new)
        .map_err(|_| BookStatus::Incomplete)
}

#[cfg(not(target_os = "macos"))]
pub fn catalog_key(_: &str, _: bool) -> Checked<ring::aead::LessSafeKey> {
    Err(BookStatus::Unavailable)
}

pub fn grant(_: &Permit) -> Checked<Output> {
    Err(BookStatus::Unavailable)
}

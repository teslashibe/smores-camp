use std::fs;
use std::io::Write;
use std::sync::Mutex;

use opencode_plugin_spec::{BookBusiness, BookRecovery, BookSource, BookStatus};
use ring::aead::{Aad, LessSafeKey, Nonce};
use ring::digest::{SHA256, digest};
use zeroize::Zeroizing;

use super::contract::{Access, Action, Business, Checked, Output, Permit, SavedEvidence, selector};

static CATALOG: Mutex<()> = Mutex::new(());

pub fn evidence(_: &Permit) -> Checked<SavedEvidence> {
    Err(BookStatus::Unavailable)
}

fn load(path: &std::path::Path, key: &LessSafeKey, account: &str) -> Checked<Vec<BookBusiness>> {
    let meta = fs::symlink_metadata(path).map_err(|_| BookStatus::Unavailable)?;
    if !meta.is_file() || meta.len() > 8 * 1024 * 1024 {
        return Err(BookStatus::Incomplete);
    }
    let mut bytes = Zeroizing::new(fs::read(path).map_err(|_| BookStatus::Unavailable)?);
    let (nonce, ciphertext) = bytes.split_at_mut_checked(12).ok_or(BookStatus::Incomplete)?;
    let nonce = Nonce::try_assume_unique_for_key(nonce).map_err(|_| BookStatus::Incomplete)?;
    let plain = key.open_in_place(nonce, Aad::from(account.as_bytes()), ciphertext)
        .map_err(|_| BookStatus::Incomplete)?;
    serde_json::from_slice(plain).map_err(|_| BookStatus::Incomplete)
}

fn save(permit: &Permit, path: &std::path::Path, key: &LessSafeKey, account: &str,
    rows: &[BookBusiness]) -> Checked<()> {
    let mut nonce = [0; 12];
    getrandom::fill(&mut nonce).map_err(|_| BookStatus::Unavailable)?;
    let mut bytes = Zeroizing::new(serde_json::to_vec(rows).map_err(|_| BookStatus::Incomplete)?);
    key.seal_in_place_append_tag(Nonce::assume_unique_for_key(nonce), Aad::from(account.as_bytes()), &mut *bytes)
        .map_err(|_| BookStatus::Unavailable)?;
    let mut file = tempfile::NamedTempFile::new_in(&permit.profile().root)
        .map_err(|_| BookStatus::Unavailable)?;
    file.write_all(&nonce).and_then(|_| file.write_all(&bytes)).and_then(|_| file.as_file().sync_all())
        .map_err(|_| BookStatus::Unavailable)?;
    permit.checked(|| file.persist(path).map(|_| ()).map_err(|_| BookStatus::Unavailable))
}

pub fn dispatch(permit: &Permit) -> Checked<Output> {
    let action = &permit.request.action;
    let inventory = matches!(action, Action::RecoverLegacy(r) if r.action == BookRecovery::Inventory);
    if !inventory && !matches!(action, Action::ListBusinesses | Action::CreateBusiness(_) | Action::Open(_)) {
        return Err(BookStatus::Unavailable);
    }
    let profile = permit.profile();
    if !profile.root.is_dir() {
        return Err(BookStatus::Unavailable);
    }
    let _guard = CATALOG.lock().map_err(|_| BookStatus::Unavailable)?;
    permit.checked(|| Ok(()))?;
    let mut identity = profile.channel.as_bytes().to_vec();
    identity.push(0);
    identity.extend_from_slice(profile.root.as_os_str().as_encoded_bytes());
    let account = digest(&SHA256, &identity).as_ref().iter()
        .map(|byte| format!("{byte:02x}")).collect::<String>();
    let path = profile.root.join(format!("penny-{account}.books"));
    let exists = match fs::symlink_metadata(&path) {
        Ok(_) => true,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound && inventory => false,
        Err(_) => return Err(BookStatus::Unavailable),
    };
    let key = super::vault::catalog_key(&account, !exists)?;
    if !exists {
        save(permit, &path, &key, &account, &[])?;
    }
    let mut rows = load(&path, &key, &account)?;
    match action {
        Action::RecoverLegacy(_) => Ok(Output::Inventory {
            ticket: None,
            pending: false,
            choices: Vec::new(),
        }),
        Action::ListBusinesses => Ok(Output::Businesses(rows)),
        Action::CreateBusiness(request) => {
            if rows.len() >= 4096 {
                return Err(BookStatus::Denied);
            }
            let business = selector()?;
            rows.push(BookBusiness { business: business.clone(), name: request.name.trim().to_owned() });
            save(permit, &path, &key, &account, &rows)?;
            Ok(Output::Created(business))
        }
        Action::Open(request) => {
            let row = rows.into_iter().find(|row| row.business == request.business)
                .ok_or(BookStatus::Stale)?;
            Ok(Output::Opened {
                business: Business { profile: profile.clone(), selector: row.business },
                revision: 1,
                access: Access::Active,
            })
        }
        _ => Err(BookStatus::Unavailable),
    }
}

#[allow(dead_code)]
#[derive(Clone, PartialEq, Eq, Hash)]
pub struct VaultScope {
    pub business: Business,
    pub provider: BookSource,
    pub grant: String,
}

#[allow(dead_code)]
pub struct SealedGrant {
    pub scope: VaultScope,
    pub version: u64,
    pub nonce: [u8; 12],
    pub ciphertext: Vec<u8>,
}

#[allow(dead_code)]
pub trait GrantStore {
    fn put(&self, sealed: SealedGrant) -> Checked<()>;
    fn read(&self, scope: &VaultScope, version: u64) -> Checked<SealedGrant>;
    fn rotate(&self, scope: &VaultScope, expected: u64, replacement: SealedGrant) -> Checked<()>;
    fn purge(&self, scope: &VaultScope, expected: u64) -> Checked<()>;
}

#[allow(dead_code)]
pub struct Grants;

impl GrantStore for Grants {
    fn put(&self, _: SealedGrant) -> Checked<()> {
        Err(BookStatus::Unavailable)
    }

    fn read(&self, _: &VaultScope, _: u64) -> Checked<SealedGrant> {
        Err(BookStatus::Unavailable)
    }

    fn rotate(&self, _: &VaultScope, _: u64, _: SealedGrant) -> Checked<()> {
        Err(BookStatus::Unavailable)
    }

    fn purge(&self, _: &VaultScope, _: u64) -> Checked<()> {
        Err(BookStatus::Unavailable)
    }
}

pub mod access {
    use super::{BookStatus, Checked, Permit};

    #[allow(dead_code)]
    pub fn open(_: &Permit, _: &str) -> Checked<impl std::io::Read> {
        Err::<std::fs::File, _>(BookStatus::Unavailable)
    }
}

use std::fs;
use std::io::{self, Write};
use std::path::{Component, Path, PathBuf};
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

fn prepare_profile(root: &Path) -> io::Result<()> {
    if !root.is_absolute() || root.components().any(|part| part == Component::ParentDir) {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    let mut path = PathBuf::new();
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    for part in root.components() {
        path.push(part);
        if !matches!(part, Component::Normal(_)) {
            continue;
        }
        let metadata = match fs::symlink_metadata(&path) {
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                builder.create(&path)?;
                fs::symlink_metadata(&path)?
            }
            result => result?,
        };
        if !metadata.is_dir() || metadata.file_type().is_symlink() {
            return Err(io::ErrorKind::NotADirectory.into());
        }
    }
    Ok(())
}

fn unavailable(stage: &'static str) -> impl FnOnce(io::Error) -> BookStatus {
    move |error| {
        super::diagnose(format!("{stage} ({:?})", error.kind()));
        BookStatus::Unavailable
    }
}

fn load(path: &std::path::Path, key: &LessSafeKey, account: &str) -> Checked<Vec<BookBusiness>> {
    let meta = fs::symlink_metadata(path).map_err(unavailable("catalog metadata"))?;
    if !meta.is_file() || meta.len() > 8 * 1024 * 1024 {
        return Err(BookStatus::Incomplete);
    }
    let mut bytes = Zeroizing::new(fs::read(path).map_err(unavailable("catalog read"))?);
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
        .map_err(unavailable("catalog temporary file"))?;
    file.write_all(&nonce).and_then(|_| file.write_all(&bytes)).and_then(|_| file.as_file().sync_all())
        .map_err(unavailable("catalog write"))?;
    permit.checked(|| file.persist(path).map(|_| ()).map_err(|e| unavailable("catalog persist")(e.error)))
}

pub fn dispatch(permit: &Permit) -> Checked<Output> {
    let action = &permit.request.action;
    let inventory = matches!(action, Action::RecoverLegacy(r) if r.action == BookRecovery::Inventory);
    if !inventory && !matches!(action, Action::ListBusinesses | Action::CreateBusiness(_) | Action::Open(_)) {
        return Err(BookStatus::Unavailable);
    }
    let profile = permit.profile();
    let _guard = CATALOG.lock().map_err(|_| BookStatus::Unavailable)?;
    permit.checked(|| prepare_profile(&profile.root).map_err(unavailable("profile state directory")))?;
    let mut identity = profile.channel.as_bytes().to_vec();
    identity.push(0);
    identity.extend_from_slice(profile.root.as_os_str().as_encoded_bytes());
    let account = digest(&SHA256, &identity).as_ref().iter()
        .map(|byte| format!("{byte:02x}")).collect::<String>();
    let path = profile.root.join(format!("penny-{account}.books"));
    let exists = match fs::symlink_metadata(&path) {
        Ok(meta) if meta.is_file() => true,
        Ok(_) => {
            super::diagnose("catalog is not a regular file".into());
            return Err(BookStatus::Incomplete);
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound && inventory => false,
        Err(error) => return Err(unavailable("catalog lookup")(error)),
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

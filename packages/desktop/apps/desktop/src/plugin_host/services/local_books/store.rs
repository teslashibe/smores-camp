use opencode_plugin_spec::{BookRecovery, BookSource, BookStatus};

use super::contract::{Action, Business, Checked, Output, Permit, SavedEvidence};

pub fn evidence(_: &Permit) -> Checked<SavedEvidence> {
    Err(BookStatus::Unavailable)
}

pub fn dispatch(permit: &Permit) -> Checked<Output> {
    if let Action::RecoverLegacy(request) = &permit.request.action
        && request.action == BookRecovery::Inventory
    {
        super::vault::check_setup(permit)?;
    }
    Err(BookStatus::Unavailable)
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

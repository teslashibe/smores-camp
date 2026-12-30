use std::env;
use std::ffi::OsStr;
use std::os::unix::fs::DirBuilderExt;
use std::os::unix::process::CommandExt;
use std::path::Path;
use std::process::Command;

fn needs_profile(bundle: Option<&str>, root: Option<&OsStr>) -> bool {
    bundle == Some("com.makesmores.openwork.dev") && root.is_none_or(OsStr::is_empty)
}

fn configure(command: &mut Command, home: &Path, root: &Path) {
    command
        .current_dir(root)
        .env("HOME", root)
        .env("RUNE_DIRS_ROOT", root)
        .env("SMORE_OPENWORK_MIGRATION_HOME", root)
        .env("OPENCODE_CONFIG_DIR", root.join(".config/opencode"))
        .env("OPENCODE_DISABLE_AUTOUPDATE", "1")
        .env("XDG_CONFIG_HOME", root.join(".config"))
        .env("XDG_DATA_HOME", root.join(".local/share"))
        .env("XDG_CACHE_HOME", root.join(".cache"))
        .env("XDG_STATE_HOME", root.join(".local/state"))
        .env_remove("OPENCODE_CONFIG")
        .env_remove("OPENCODE_CONFIG_CONTENT")
        .env_remove("CAMP_GOOGLE_BUNDLE_CLIENT_FILE")
        .env_remove("CAMP_GOOGLE_REVIEW");
    if env::var_os("CAMP_GOOGLE_CLIENT_FILE").is_none() {
        command.env("CAMP_GOOGLE_CLIENT_FILE", home.join(".google-mcp/oauth-keys.json"));
    }
}

pub fn launch() {
    if !needs_profile(option_env!("OPENCODE_RUNE_BUNDLE_ID"), env::var_os("RUNE_DIRS_ROOT").as_deref()) {
        return;
    }
    let home = env::home_dir().expect("Camp Staging needs a home directory");
    let root = home.join("Library/Application Support/Smore Camp Staging");
    std::fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(&root)
        .expect("Cannot open the Camp Staging profile");
    let mut command = Command::new(env::current_exe().expect("Cannot locate Camp Staging"));
    configure(&mut command, &home, &root);
    let error = command.args(env::args_os().skip(1)).exec();
    panic!("Cannot start Camp Staging in its own profile: {error}");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn isolates_only_unrooted_staging_launches() {
        let staging = Some("com.makesmores.openwork.dev");
        assert!(needs_profile(staging, None));
        assert!(needs_profile(staging, Some(OsStr::new(""))));
        assert!(!needs_profile(staging, Some(OsStr::new("/tmp/Verification"))));
        assert!(!needs_profile(Some("com.makesmores.openwork"), None));
        assert!(!needs_profile(Some("com.makesmores.openwork.beta"), None));
        assert!(!needs_profile(None, None));
    }

    #[test]
    fn service_and_app_share_one_private_profile() {
        let home = Path::new("/Users/Camp Test");
        let root = home.join("Library/Application Support/Smore Camp Staging");
        let mut cmd = Command::new("camp");
        configure(&mut cmd, home, &root);
        assert_eq!(cmd.get_current_dir(), Some(root.as_path()));
        let vars = cmd.get_envs().collect::<std::collections::HashMap<_, _>>();
        for (key, suffix) in [
            ("HOME", ""),
            ("RUNE_DIRS_ROOT", ""),
            ("SMORE_OPENWORK_MIGRATION_HOME", ""),
            ("OPENCODE_CONFIG_DIR", ".config/opencode"),
            ("XDG_CONFIG_HOME", ".config"),
            ("XDG_STATE_HOME", ".local/state"),
            ("XDG_DATA_HOME", ".local/share"),
            ("XDG_CACHE_HOME", ".cache"),
        ] {
            assert_eq!(vars[OsStr::new(key)].map(Path::new), Some(root.join(suffix).as_path()));
        }
        assert_eq!(vars[OsStr::new("OPENCODE_CONFIG")], None);
        assert_eq!(vars[OsStr::new("OPENCODE_CONFIG_CONTENT")], None);
    }
}

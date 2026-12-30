mod staging {
    include!("../../packages/desktop/apps/desktop/src/staging.rs");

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

mod channel {
    include!("../../packages/desktop/features/browser/src/rpc/start_gate/channel.rs");

    #[test]
    fn channel_chats_keep_their_allowlist() {
        for name in ["ollie", "rufus", "tweety"] {
            assert!(has_fixed_permissions(&format!(
                "ses_camp_team_a3466942a390c07a_{name}"
            )));
            assert!(has_fixed_permissions(&format!("ses_camp_team_{name}")));
        }
    }

    #[test]
    fn other_sessions_keep_browser_access() {
        for id in [
            "ses_regular",
            "ses_camp_leader_abc",
            "ses_camp_team_a123_scout",
            "ses_camp_team_a123_own-1",
            "ses_camp_team_other_ollie",
            "ses_camp_team_a123_ollie_fork",
        ] {
            assert!(!has_fixed_permissions(id));
        }
    }
}

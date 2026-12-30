pub fn has_fixed_permissions(id: &str) -> bool {
    let Some(member) = id.strip_prefix("ses_camp_team_") else {
        return false;
    };
    let name = match member.rsplit_once('_') {
        Some((scope, name))
            if !scope.is_empty() && scope.bytes().all(|b| b.is_ascii_hexdigit()) =>
        {
            name
        }
        Some(_) => return false,
        None => member,
    };
    matches!(name, "ollie" | "rufus" | "tweety")
}

#[cfg(test)]
mod tests {
    use super::*;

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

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

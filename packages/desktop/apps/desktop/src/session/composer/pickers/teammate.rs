use opencode_kit::model::capitalize;
use serde_json::Value;

fn scope_key(scope: &str) -> String {
    let (mut a, mut b) = (2166136261_u32, 5381_u32);
    for ch in scope.chars() {
        let n = u32::from(ch.encode_utf16(&mut [0; 2])[0]);
        a = (a ^ n).wrapping_mul(16777619);
        b = b.wrapping_mul(33) ^ n;
    }
    format!("{a:x}{b:x}")
}

fn member_label(agent: &str, team: &Value) -> Option<String> {
    let members = team.get("members")?.as_array()?;
    for member in members {
        let Some(id) = member["id"].as_str() else { continue };
        let scope = member["scope"].as_str().unwrap_or_default();
        let key = if scope.is_empty() { id.to_owned() } else { format!("{}-{id}", scope_key(scope)) };
        if agent != key {
            continue;
        }
        let name = member["name"].as_str()?.trim();
        if name.is_empty() {
            return None;
        }
        let role = member["role"].as_str().unwrap_or_default().trim();
        return Some(if role.is_empty() { name.to_owned() } else { format!("{name} · {role}") });
    }
    None
}

pub(crate) fn agent_label(raw: &str) -> String {
    let Some(agent) = raw.strip_prefix("camp-team-").or_else(|| raw.strip_prefix("Camp-team-")) else {
        return capitalize(raw);
    };
    let plugin = "smore-openwork";
    let ns = opencode_storage::plugin_namespace(plugin);
    if let Some(json) = crate::plugin_host::stores::text(plugin, &ns, "camp")
        && let Ok(team) = serde_json::from_str::<Value>(&json)
        && let Some(label) = member_label(agent, &team)
    {
        return label;
    }
    match agent.rsplit('-').next() {
        Some("scout") => "Scout · Assistant".into(),
        Some("penny") => "Penny · Books".into(),
        Some("rivet") => "Rivet · Engineering Manager".into(),
        Some("hoot") => "Hoot · Planner".into(),
        _ => "Camp teammate".into(),
    }
}

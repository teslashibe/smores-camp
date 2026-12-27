//! The SSE adapter preserves the server envelope's `location` as `eventLocation`
//! inside event data, for ordinary and RPC events alike. Subject/session fields
//! are not routing metadata and must never supply a missing location.

pub(super) fn directory(data: &serde_json::Value) -> Option<&str> {
    data.get("eventLocation")?
        .get("directory")?
        .as_str()
        .filter(|directory| !directory.is_empty())
}

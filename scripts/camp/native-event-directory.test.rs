//! Standalone regression harness for the native Server.OnEvent projection.
//! Compile with rustc --test and the existing serde_json/deps build artifacts;
//! no application/Cargo rebuild or live server is required.

#[path = "../../packages/desktop/apps/desktop/src/plugin_host/runtime/lifecycle/event_directory.rs"]
mod event_directory;

use serde_json::json;

#[test]
fn ordinary_server_event_keeps_the_envelope_directory() {
    let data = json!({
        "info": {"location": {"directory": "/synthetic/subject"}},
        "eventLocation": {"directory": "/synthetic/camp", "workspaceID": "workspace"}
    });
    assert_eq!(event_directory::directory(&data), Some("/synthetic/camp"));
}

#[test]
fn rpc_refresh_keeps_unicode_and_percent_without_unwrapping_payloads() {
    let data = json!({
        "scope": "fixture", "rootSessionID": "leader", "requestID": "refresh",
        "directory": "/synthetic/subject",
        "eventLocation": {"directory": "/synthetic/新 camp/100%"}
    });
    assert_eq!(
        event_directory::directory(&data),
        Some("/synthetic/新 camp/100%")
    );
}

#[test]
fn missing_or_malformed_envelope_location_never_infers_a_directory() {
    for data in [
        json!(null),
        json!({}),
        json!({"directory": "/synthetic/subject"}),
        json!({"location": {"directory": "/synthetic/subject"}}),
        json!({"data": {"eventLocation": {"directory": "/synthetic/nested"}}}),
        json!({"eventLocation": null}),
        json!({"eventLocation": {"directory": ""}}),
        json!({"eventLocation": {"directory": 42}}),
    ] {
        assert_eq!(event_directory::directory(&data), None);
    }
}

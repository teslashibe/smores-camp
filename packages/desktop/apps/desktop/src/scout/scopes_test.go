package main

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func TestScoutConsent(t *testing.T) {
	full := strings.Join(scoutScopes, " ")
	for _, name := range []string{"gmail.modify", "gmail.send", "calendar", "drive", "documents", "spreadsheets", "contacts"} {
		if !slices.Contains(scoutScopes, scopePrefix+name) {
			t.Fatal("Missing consent scope", name)
		}
		reduced := strings.Replace(full, scopePrefix+name, "", 1)
		if missing := missingScoutScopes(reduced); !slices.Equal(missing, []string{name}) || scopesOK(reduced) {
			t.Fatal("Undetected partial consent", name, missing)
		}
	}
	alias := strings.Replace(full, " email", " "+scopePrefix+"userinfo.email", 1)
	if !scopesOK(alias) || !scopesOK(full) || scopesOK(full+" "+scopePrefix+"cloud-platform") {
		t.Fatal("Unexpected scope validation result")
	}
	if len(missingScoutScopes(strings.Join(standardScopes, " "))) == 0 {
		t.Fatal("Standard access cannot stand in for Scout consent")
	}
	g := grant{Scopes: full}
	for _, name := range []string{"inbox", "calendar", "drive", "send"} {
		if !capability(g, name) {
			t.Fatal("Unavailable capability", name)
		}
	}
	for _, purpose := range []string{"receipts", "scout"} {
		a := memberAccess{Purpose: purpose, Capabilities: []string{"inbox", "gmail_receipts"}}
		if a.permits(g, sendTool) {
			t.Fatal("Consent bypassed the member assignment", purpose)
		}
	}
}

func TestScoutDesktopConfig(t *testing.T) {
	path := filepath.Join(t.TempDir(), "synthetic.json")
	data := []byte(`{"installed":{"client_id":"synthetic","client_secret":"fixture","project_id":"makesmores-codex-mcp"}}`)
	if err := os.WriteFile(path, data, 0600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CAMP_GOOGLE_CLIENT_FILE", path)
	t.Setenv("CAMP_GOOGLE_REVIEW", "")
	for flag, expected := range map[string][]string{"1": scoutScopes, "": standardScopes} {
		t.Setenv("CAMP_GOOGLE_SCOUT", flag)
		cfg, err := desktopConfig()
		if err != nil || !slices.Equal(cfg.Scopes, expected) {
			t.Fatal("Incorrect OAuth scope request", flag, err)
		}
	}
}

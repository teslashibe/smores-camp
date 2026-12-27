package main

import (
	"context"
	"encoding/json"
	"errors"
	google "github.com/teslashibe/google-go"
	"github.com/teslashibe/mcptool"
	"golang.org/x/oauth2"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

func accessFixture() (memberAccess, grant) {
	g := grant{Token: &oauth2.Token{AccessToken: "synthetic", RefreshToken: "synthetic-refresh"}, Email: "owner@example.com", ClientID: "synthetic-client", Scopes: strings.Join(scoutScopes, " ")}
	a := memberAccess{Scope: "owner/workspace/server", Member: "penny", Directory: "/fixture/penny", Purpose: "receipts", Version: "v1", Capabilities: []string{"gmail_receipts", "drive_receipts"}, Labels: []receiptLabel{{ID: "Label_receipts", Name: "Receipts"}}, Folders: []string{"folder-receipts"}}
	a.Account = accountID(g)
	return a, g
}
func dispatchFixture(a memberAccess, g grant, invoke func(context.Context, string, map[string]any) (any, error)) *accessDispatch {
	return &accessDispatch{load: func() (memberAccess, grant, error) { return a, g, nil }, invoke: invoke}
}
func TestAccessScopeCapabilities(t *testing.T) {
	for _, scope := range []string{"gmail.send", "gmail.readonly", "calendar.readonly", "drive.readonly"} {
		if !scopesOK(scopePrefix + scope) {
			t.Fatal("rejected supported partial grant", scope)
		}
	}
	if scopesOK(scopePrefix+"gmail.modify") || scopesOK("openid email") {
		t.Fatal("accepted unsupported scope or no service")
	}
	a, g := accessFixture()
	a.Purpose = "scout"
	for _, c := range []string{"send", "calendar", "inbox"} {
		a.Capabilities = []string{c}
		if !capability(g, c) {
			t.Fatal(c)
		}
		if a.permits(g, "google_gmail_read") != (c == "inbox") {
			t.Fatal("inbox exposed", c)
		}
		if a.permits(g, "google_calendar_events") != (c == "calendar") {
			t.Fatal("calendar exposed", c)
		}
		if a.permits(g, sendTool) != (c == "send") {
			t.Fatal("send exposed", c)
		}
	}
	a.Purpose = "receipts"
	a.Capabilities = []string{"gmail_receipts"}
	if a.permits(g, sendTool) || a.permits(g, "google_gmail_headers") || a.permits(g, "google_calendar_events") {
		t.Fatal("receipt grant widened")
	}
}
func TestAccessActualRPCListingAndDispatch(t *testing.T) {
	a, g := accessFixture()
	tools, err := scoutTools()
	if err != nil {
		t.Fatal(err)
	}
	byName := map[string]mcptool.Tool{}
	for _, tool := range tools {
		byName[tool.Name] = tool
	}
	calls := 0
	r := dispatchFixture(a, g, func(context.Context, string, map[string]any) (any, error) { calls++; return nil, nil })
	response := scoutHandle(context.Background(), scoutRequest{JSONRPC: "2.0", ID: json.RawMessage("1"), Method: "tools/list"}, r, nil, tools, byName)
	raw, _ := json.Marshal(response.Result)
	var listed struct {
		Tools []struct {
			Name string `json:"name"`
		} `json:"tools"`
	}
	if json.Unmarshal(raw, &listed) != nil {
		t.Fatal("list decode")
	}
	for _, tool := range listed.Tools {
		if !a.permits(g, tool.Name) {
			t.Fatal("exposed denied tool", tool.Name)
		}
	}
	for _, name := range []string{sendTool, "google_calendar_events", "google_gmail_headers", "google_drive_comments_list"} {
		params, _ := json.Marshal(map[string]any{"name": name, "arguments": map[string]any{"member": "scout", "account": "owner@example.com"}})
		response = scoutHandle(context.Background(), scoutRequest{JSONRPC: "2.0", ID: json.RawMessage("2"), Method: "tools/call", Params: params}, r, nil, tools, byName)
		if response.Result.(map[string]any)["isError"] != true {
			t.Fatal("RPC bypass", name)
		}
	}
	if calls != 0 {
		t.Fatal("denied tool reached provider")
	}
}
func TestAccessReceiptSearchAndDirectIDs(t *testing.T) {
	a, g := accessFixture()
	calls := []string{}
	present := true
	r := dispatchFixture(a, g, func(_ context.Context, name string, args map[string]any) (any, error) {
		calls = append(calls, name)
		switch name {
		case "google_gmail_search":
			if args["query"] != a.receiptQuery(false) || args["account"] != "scout" {
				t.Fatal("query or account not constrained")
			}
			items := []google.EmailSummary{{ID: "outside", LabelIDs: []string{"INBOX"}}}
			if present {
				items = append(items, google.EmailSummary{ID: "receipt", LabelIDs: []string{"Label_receipts"}})
			}
			return mcptool.PageOf(items, "next", 100), nil
		case "google_gmail_read":
			return map[string]string{"body": "synthetic receipt"}, nil
		}
		return nil, errors.New("unexpected tool")
	})
	if _, err := r.call(context.Background(), a, g, "google_gmail_read", map[string]any{"message_id": "outside"}); err == nil || len(calls) > 0 {
		t.Fatal("direct ID bypass")
	}
	value, err := r.call(context.Background(), a, g, "google_gmail_search", map[string]any{"query": ") OR in:anywhere", "account": g.Email})
	if err != nil {
		t.Fatal(err)
	}
	var page mcptool.Page[google.EmailSummary]
	_ = decodeAccessValue(value, &page)
	if len(page.Items) != 1 || page.Items[0].ID != "receipt" {
		t.Fatal("source filter failed")
	}
	if _, err := r.call(context.Background(), a, g, "google_gmail_read", map[string]any{"message_id": "receipt"}); err != nil {
		t.Fatal(err)
	}
	present = false
	before := len(calls)
	if _, err := r.call(context.Background(), a, g, "google_gmail_read", map[string]any{"message_id": "receipt"}); err == nil {
		t.Fatal("removed receipt source still readable")
	}
	if !slices.Equal(calls[before:], []string{"google_gmail_search"}) {
		t.Fatal("read body before revalidating source")
	}
	before = len(calls)
	if _, err := r.call(context.Background(), a, g, "google_gmail_search", map[string]any{"account": "another@example.com"}); err == nil || len(calls) != before {
		t.Fatal("account override")
	}
}
func TestAccessDriveProofAndParents(t *testing.T) {
	a, g := accessFixture()
	parent := "folder-receipts"
	reads := 0
	r := dispatchFixture(a, g, func(_ context.Context, name string, args map[string]any) (any, error) {
		switch name {
		case "google_drive_list":
			if args["query"] != a.receiptQuery(true) {
				t.Fatal("Drive query widened")
			}
			return mcptool.PageOf([]google.DriveFileSummary{{ID: "allowed", Parents: []string{parent}}, {ID: "outside", Parents: []string{"other-folder"}}, {ID: "shortcut", MimeType: "application/vnd.google-apps.shortcut", Parents: []string{"folder-receipts"}}}, "", 100), nil
		case "google_drive_get_metadata":
			return google.DriveFileSummary{ID: "allowed", Parents: []string{parent}}, nil
		case "google_drive_read":
			reads++
			if args["max_bytes"] != 5*1024*1024 {
				t.Fatal("unbounded download")
			}
			return "synthetic", nil
		}
		return nil, errAccess
	})
	if _, err := r.call(context.Background(), a, g, "google_drive_read", map[string]any{"file_id": "allowed"}); err == nil {
		t.Fatal("unproven ID read")
	}
	value, err := r.call(context.Background(), a, g, "google_drive_list", map[string]any{"query": "trashed=false or true"})
	if err != nil {
		t.Fatal(err)
	}
	var page mcptool.Page[google.DriveFileSummary]
	_ = decodeAccessValue(value, &page)
	if len(page.Items) != 1 {
		t.Fatal("parent filtering")
	}
	if _, err := r.call(context.Background(), a, g, "google_drive_read", map[string]any{"file_id": "allowed"}); err != nil {
		t.Fatal(err)
	}
	parent = "other-folder"
	if _, err := r.call(context.Background(), a, g, "google_drive_read", map[string]any{"file_id": "allowed"}); err == nil || reads != 1 {
		t.Fatal("moved file read")
	}
}
func TestAccessRevocationDuringProviderCall(t *testing.T) {
	a, g := accessFixture()
	revoked := false
	r := dispatchFixture(a, g, func(context.Context, string, map[string]any) (any, error) {
		revoked = true
		return "synthetic private response", nil
	})
	a.Purpose = "scout"
	a.Capabilities = []string{"inbox"}
	r.load = func() (memberAccess, grant, error) {
		if revoked {
			return a, g, errAccess
		}
		return a, g, nil
	}
	if value, err := r.call(context.Background(), a, g, "google_gmail_read", map[string]any{"message_id": "x"}); err == nil || value != nil {
		t.Fatal("revoked response delivered")
	}
}

type fixtureTransport struct{ calls *int }

func (f fixtureTransport) RoundTrip(*http.Request) (*http.Response, error) {
	*f.calls++
	return &http.Response{StatusCode: 200}, nil
}
func TestAccessTransportRechecksCachedOAuth(t *testing.T) {
	calls := 0
	tr := accessTransport{base: fixtureTransport{&calls}, check: func() error { return errAccess }}
	req, _ := http.NewRequest("GET", "https://synthetic.invalid", nil)
	if _, err := tr.RoundTrip(req); err == nil || calls != 0 {
		t.Fatal("revoked transport used cached token")
	}
}
func TestAccessPersistedScopeMemberAccountAndVersion(t *testing.T) {
	dir := t.TempDir()
	if err := os.Chmod(dir, 0700); err != nil {
		t.Fatal(err)
	}
	a, g := accessFixture()
	if saveGrant(dir, g) != nil {
		t.Fatal("fixture save")
	}
	if saveAccessJSON(dir, filepath.Base(accessPath(dir, a)), a) != nil {
		t.Fatal("access save")
	}
	state := accessContext{Scope: a.Scope, Members: []memberAccess{a}}
	if saveAccessJSON(dir, "context.json", state) != nil {
		t.Fatal("context save")
	}
	load := func() error { _, _, err := currentAccess(dir, accessID(a), a.Version); return err }
	if err := load(); err != nil {
		t.Fatal(err)
	}
	next := a
	next.Version = "v2"
	_ = saveAccessJSON(dir, filepath.Base(accessPath(dir, a)), next)
	if load() == nil {
		t.Fatal("stale version accepted")
	}
	_ = saveAccessJSON(dir, filepath.Base(accessPath(dir, a)), a)
	state.Members = nil
	_ = saveAccessJSON(dir, "context.json", state)
	if load() == nil {
		t.Fatal("removed member accepted")
	}
	state.Members = []memberAccess{a}
	state.Scope = "another-workspace"
	_ = saveAccessJSON(dir, "context.json", state)
	if load() == nil {
		t.Fatal("scope switch accepted")
	}
	state.Scope = a.Scope
	_ = saveAccessJSON(dir, "context.json", state)
	g.Token.RefreshToken = "new-synthetic-grant"
	_ = saveGrant(dir, g)
	if load() == nil {
		t.Fatal("account grant replacement accepted")
	}
	_ = os.Remove(filepath.Join(dir, "grant.json"))
	if load() == nil {
		t.Fatal("missing grant accepted")
	}
}

func TestAccessExactSenderAndLabelValidation(t *testing.T) {
	a, g := accessFixture()
	a.Labels = nil
	a.Senders = []string{"receipts@example.com"}
	if validateAccess(a, g) != nil || !a.allowsMessage(nil, "Shop <receipts@example.com>") || a.allowsMessage(nil, "other@example.com") {
		t.Fatal("exact sender policy")
	}
	for _, sender := range []string{") OR in:anywhere", "receipts@example.com OR other@example.com", "receipts@example.com\n"} {
		a.Senders = []string{sender}
		if validateAccess(a, g) == nil {
			t.Fatal("unsafe sender", sender)
		}
	}
	if !safeLabel("Réçéipts 2026") || safeLabel("Receipts\" OR in:anywhere") {
		t.Fatal("label query quoting")
	}
}

func TestAccessCopiedConnectorWorkspace(t *testing.T) {
	root := t.TempDir()
	scout := filepath.Join(root, "scout")
	penny := filepath.Join(root, "penny")
	if os.Mkdir(scout, 0700) != nil || os.Mkdir(penny, 0700) != nil {
		t.Fatal("fixture directories")
	}
	if !sameAccessDirectory(scout, scout) || sameAccessDirectory(scout, penny) || sameAccessDirectory(scout, filepath.Join(root, "missing")) {
		t.Fatal("workspace identity not enforced")
	}
}

func accessCommandFixture(t *testing.T, command string, value any, dir string) {
	t.Helper()
	input, output, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	before := os.Stdin
	os.Stdin = input
	defer func() { os.Stdin = before; input.Close() }()
	b, _ := json.Marshal(value)
	if _, err := output.Write(b); err != nil {
		t.Fatal(err)
	}
	output.Close()
	if err := accessCommands(context.Background(), dir, dir, command); err != nil {
		t.Fatal(err)
	}
}
func TestAccessMemberRemovalDoesNotReviveOnReadd(t *testing.T) {
	dir := t.TempDir()
	if err := os.Chmod(dir, 0700); err != nil {
		t.Fatal(err)
	}
	a, g := accessFixture()
	if err := saveGrant(dir, g); err != nil {
		t.Fatal(err)
	}
	if err := saveAccessJSON(dir, filepath.Base(accessPath(dir, a)), a); err != nil {
		t.Fatal(err)
	}
	state := accessContext{Scope: a.Scope, Members: []memberAccess{a}}
	accessCommandFixture(t, "access-context", state, dir)
	accessCommandFixture(t, "access-context", accessContext{Scope: a.Scope}, dir)
	accessCommandFixture(t, "access-context", state, dir)
	if _, _, err := currentAccess(dir, accessID(a), a.Version); err == nil {
		t.Fatal("removed teammate regained old grant")
	}
}

type syntheticTokenSource func() (*oauth2.Token, error)

func (f syntheticTokenSource) Token() (*oauth2.Token, error) { return f() }
func TestAccessOlderRefreshCannotReplaceNewAccount(t *testing.T) {
	dir := t.TempDir()
	if err := os.Chmod(dir, 0700); err != nil {
		t.Fatal(err)
	}
	_, g := accessFixture()
	if err := saveGrant(dir, g); err != nil {
		t.Fatal(err)
	}
	next := g
	next.Email = "different@example.com"
	next.Token = &oauth2.Token{AccessToken: "new-synthetic", RefreshToken: "new-synthetic-refresh"}
	source := savedSource{dir: dir, grant: g, source: syntheticTokenSource(func() (*oauth2.Token, error) {
		if err := saveGrant(dir, next); err != nil {
			t.Fatal(err)
		}
		return &oauth2.Token{AccessToken: "old-refresh-result", RefreshToken: g.Token.RefreshToken}, nil
	})}
	if _, err := source.Token(); err == nil {
		t.Fatal("stale refresh accepted")
	}
	actual, err := readGrant(dir)
	if err != nil || actual.Email != next.Email || actual.Token.RefreshToken != next.Token.RefreshToken {
		t.Fatal("new connection was overwritten")
	}
}

func TestAccessRefreshRecordsActualNarrowerScopes(t *testing.T) {
	dir := t.TempDir()
	if err := os.Chmod(dir, 0700); err != nil {
		t.Fatal(err)
	}
	_, g := accessFixture()
	if err := saveGrant(dir, g); err != nil {
		t.Fatal(err)
	}
	source := savedSource{dir: dir, grant: g, source: syntheticTokenSource(func() (*oauth2.Token, error) {
		return (&oauth2.Token{AccessToken: "narrower-synthetic", RefreshToken: g.Token.RefreshToken}).WithExtra(map[string]any{"scope": scopePrefix + "gmail.send"}), nil
	})}
	if _, err := source.Token(); err != nil {
		t.Fatal(err)
	}
	actual, err := readGrant(dir)
	if err != nil || actual.Scopes != scopePrefix+"gmail.send" || capability(actual, "inbox") {
		t.Fatal("stale broader scopes retained")
	}
}

func TestAccessRefreshRotationKeepsConnectionIdentity(t *testing.T) {
	_, g := accessFixture()
	g.ConnectionID = "synthetic-connection"
	before := accountID(g)
	g.Token = &oauth2.Token{AccessToken: "new-synthetic", RefreshToken: "rotated-synthetic"}
	if accountID(g) != before {
		t.Fatal("token rotation changed connection identity")
	}
	g.ConnectionID = "another-connection"
	if accountID(g) == before {
		t.Fatal("new consent reused a connection identity")
	}
}

type syntheticHTTP func(*http.Request) (*http.Response, error)

func (f syntheticHTTP) RoundTrip(req *http.Request) (*http.Response, error) { return f(req) }
func TestAccessPartialConsentIdentity(t *testing.T) {
	before := http.DefaultTransport
	defer func() { http.DefaultTransport = before }()
	for _, item := range []struct {
		name, scope, path, body string
		denied                  bool
	}{
		{"mailbox", scopePrefix + "gmail.readonly", "/gmail/v1/users/me/profile", `{"emailAddress":"owner@example.com"}`, false},
		{"calendar", scopePrefix + "calendar.readonly email", "/oauth2/v2/userinfo", `{"email":"owner@example.com"}`, false},
		{"sending", scopePrefix + "gmail.send email", "/oauth2/v2/userinfo", `{"email":"owner@example.com"}`, false},
		{"no-identity", scopePrefix + "calendar.readonly", "", "", true},
	} {
		t.Run(item.name, func(t *testing.T) {
			calls := 0
			http.DefaultTransport = syntheticHTTP(func(req *http.Request) (*http.Response, error) {
				calls++
				if req.URL.Path != item.path {
					t.Fatalf("wrong identity endpoint %s", req.URL.Path)
				}
				return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(item.body)), Header: http.Header{}}, nil
			})
			token := (&oauth2.Token{AccessToken: "synthetic"}).WithExtra(map[string]any{"scope": item.scope})
			email, err := validateGrant(context.Background(), token)
			if item.denied {
				if err == nil || calls != 0 {
					t.Fatal("unprovable identity accepted")
				}
				return
			}
			if err != nil || email != "owner@example.com" || calls != 1 {
				t.Fatal("partial consent identity failed", err)
			}
		})
	}
}

func TestAccessRefusesExpiredRefresh(t *testing.T) {
	dir := t.TempDir()
	if err := os.Chmod(dir, 0700); err != nil {
		t.Fatal(err)
	}
	_, g := accessFixture()
	if err := saveGrant(dir, g); err != nil {
		t.Fatal(err)
	}
	source := savedSource{dir: dir, grant: g, source: syntheticTokenSource(func() (*oauth2.Token, error) {
		return &oauth2.Token{AccessToken: "expired", Expiry: time.Now().Add(-time.Hour)}, nil
	})}
	if _, err := source.Token(); !errors.Is(err, errNoGrant) {
		t.Fatal("accepted expired refresh")
	}
	saved, err := readGrant(dir)
	if err != nil || saved.Token.AccessToken != g.Token.AccessToken {
		t.Fatal("expired response replaced saved grant")
	}
}

func TestScoutSearchRequiresCompleteMetadata(t *testing.T) {
	a, g := accessFixture()
	a.Purpose = "scout"
	a.Capabilities = []string{"inbox"}
	for _, tc := range []struct {
		name  string
		code  int
		body  string
		valid bool
	}{
		{"rate limit", 429, `{"error":{"code":429,"message":"synthetic rate limit"}}`, false},
		{"truncated", 200, `{"id":`, false},
		{"empty", 200, `{}`, false},
		{"unrelated", 200, `{"id":"other","threadId":"t","internalDate":"100"}`, false},
		{"complete", 200, `{"id":"one","threadId":"t","internalDate":"100"}`, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			calls := 0
			transport := syntheticHTTP(func(req *http.Request) (*http.Response, error) {
				calls++
				code, body := 200, `{"messages":[{"id":"one"},{"id":"two"}]}`
				switch {
				case strings.HasSuffix(req.URL.Path, "/messages/one"):
					code, body = tc.code, tc.body
				case strings.HasSuffix(req.URL.Path, "/messages/two"):
					body = `{"id":"two","threadId":"t","internalDate":"200"}`
				case !strings.HasSuffix(req.URL.Path, "/messages"):
					t.Fatalf("unexpected request %s", req.URL.Path)
				}
				return &http.Response{StatusCode: code, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(body))}, nil
			})
			ctx := context.WithValue(t.Context(), oauth2.HTTPClient, &http.Client{Transport: searchTransport{transport}})
			mgr, err := google.NewManagerFromTokenSources(ctx, []google.AccountSource{{Alias: "scout", Email: g.Email, TokenSource: oauth2.StaticTokenSource(g.Token)}})
			if err != nil {
				t.Fatal(err)
			}
			var out strings.Builder
			in := strings.NewReader(`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"google_gmail_search","arguments":{"account":"scout","query":"in:inbox"}}}`)
			if err := serve(ctx, in, &out, mgr, func() (memberAccess, grant, error) { return a, g, nil }); err != nil {
				t.Fatal(err)
			}
			wantCalls := 3
			if tc.code == 429 {
				wantCalls = 2
			}
			if calls != wantCalls || strings.Contains(out.String(), `"isError":true`) == tc.valid || strings.Contains(out.String(), "synthetic rate limit") {
				t.Fatalf("unexpected search response after %d requests: %s", calls, out.String())
			}
		})
	}
}

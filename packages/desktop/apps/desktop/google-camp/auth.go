package main

import (
	"bufio"
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"

	google "github.com/teslashibe/google-go"
	"golang.org/x/oauth2"
	goauth "golang.org/x/oauth2/google"
)

var (
	errNoClient   = errors.New("Google desktop client unavailable")
	errNoGrant    = errors.New("Google connection unavailable")
	errDenied     = errors.New("Google authorization denied")
	errAuthFailed = errors.New("Google connection failed")
)

const scopePrefix = "https://www.googleapis.com/auth/"

var scoutScopes = []string{
	scopePrefix + "gmail.modify", scopePrefix + "gmail.send",
	scopePrefix + "calendar", scopePrefix + "drive", scopePrefix + "documents",
	scopePrefix + "spreadsheets", scopePrefix + "contacts", "openid", "email",
}

var standardScopes = []string{
	scopePrefix + "gmail.readonly", scopePrefix + "gmail.send",
	scopePrefix + "calendar.readonly", scopePrefix + "drive.readonly", "openid", "email",
}

type grant struct {
	ConnectionID string        `json:"connection_id,omitempty"`
	Token        *oauth2.Token `json:"token"`
	Email        string        `json:"email"`
	ClientID     string        `json:"client_id"`
	Scopes       string        `json:"scopes"`
}

func privateFile(path string) ([]byte, error) {
	f, err := os.OpenFile(path, os.O_RDONLY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return nil, err
	}
	owner, ok := st.Sys().(*syscall.Stat_t)
	if !st.Mode().IsRegular() || st.Mode().Perm()&0077 != 0 || !ok || int(owner.Uid) != os.Getuid() || st.Size() > 65536 {
		return nil, errAuthFailed
	}
	return io.ReadAll(io.LimitReader(f, 65537))
}

func privateDir(dir string) error {
	if !filepath.IsAbs(dir) {
		return errAuthFailed
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		return errAuthFailed
	}
	st, err := os.Lstat(dir)
	if err != nil {
		return errAuthFailed
	}
	owner, ok := st.Sys().(*syscall.Stat_t)
	if !st.IsDir() || st.Mode().Perm()&0077 != 0 || !ok || int(owner.Uid) != os.Getuid() {
		return errAuthFailed
	}
	return nil
}

func saveGrant(dir string, g grant) error {
	if err := privateDir(dir); err != nil {
		return err
	}
	b, err := json.Marshal(g)
	if err != nil {
		return errAuthFailed
	}
	f, err := os.CreateTemp(dir, ".grant-")
	if err != nil {
		return errAuthFailed
	}
	name := f.Name()
	defer os.Remove(name)
	if err = f.Chmod(0600); err == nil {
		_, err = f.Write(b)
	}
	if err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err == nil {
		err = closeErr
	}
	if err == nil {
		err = os.Rename(name, filepath.Join(dir, "grant.json"))
	}
	if err != nil {
		return errAuthFailed
	}
	return nil
}

func desktopConfig() (*oauth2.Config, error) {
	path := os.Getenv("CAMP_GOOGLE_CLIENT_FILE")
	if !filepath.IsAbs(path) {
		return nil, errNoClient
	}
	b, err := privateFile(path)
	if err != nil {
		return nil, errNoClient
	}
	var v struct {
		Installed *struct {
			Project string `json:"project_id"`
			ID      string `json:"client_id"`
			Secret  string `json:"client_secret"`
		} `json:"installed"`
	}
	project := "makesmores-codex-mcp"
	if os.Getenv("CAMP_GOOGLE_REVIEW") == "1" {
		project = "makesmores-smore-agents"
	}
	if json.Unmarshal(b, &v) != nil || v.Installed == nil || v.Installed.Project != project || v.Installed.ID == "" || v.Installed.Secret == "" {
		return nil, errNoClient
	}
	scopes := standardScopes
	if os.Getenv("CAMP_GOOGLE_SCOUT") == "1" {
		scopes = scoutScopes
	}
	return &oauth2.Config{ClientID: v.Installed.ID, ClientSecret: v.Installed.Secret, Endpoint: goauth.Endpoint, Scopes: append([]string(nil), scopes...)}, nil
}

func randomString() (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", errAuthFailed
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

func connect(ctx context.Context, dir string) error {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Minute)
	defer cancel()
	cfg, err := desktopConfig()
	if err != nil {
		return err
	}
	if err = privateDir(dir); err != nil {
		return err
	}
	ln, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return errAuthFailed
	}
	defer ln.Close()
	cfg.RedirectURL = "http://" + ln.Addr().String() + "/oauth2callback"
	state, err := randomString()
	if err != nil {
		return err
	}
	verifier := oauth2.GenerateVerifier()
	type answer struct {
		code string
		err  error
	}
	ch := make(chan answer, 1)
	mux := http.NewServeMux()
	mux.HandleFunc("/oauth2callback", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" || subtle.ConstantTimeCompare([]byte(r.URL.Query().Get("state")), []byte(state)) != 1 {
			http.Error(w, "Invalid authorization response", 400)
			return
		}
		a := answer{code: r.URL.Query().Get("code")}
		if r.URL.Query().Get("error") == "access_denied" {
			a.err = errDenied
		} else if r.URL.Query().Get("error") != "" || a.code == "" {
			a.err = errAuthFailed
		}
		select {
		case ch <- a:
		default:
		}
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		_, _ = io.WriteString(w, "Authorization received. Return to S’more Camp for the result.")
	})
	authURL := cfg.AuthCodeURL(state, oauth2.AccessTypeOffline, oauth2.SetAuthURLParam("prompt", "select_account consent"), oauth2.SetAuthURLParam("include_granted_scopes", "false"), oauth2.S256ChallengeOption(verifier))
	if os.Getenv("CAMP_GOOGLE_REVIEW") == "1" {
		origin := "http://" + ln.Addr().String()
		googleURL := authURL
		access := "Camp requests permission to read Gmail, Calendar and Drive and send email."
		if os.Getenv("CAMP_GOOGLE_SCOUT") == "1" {
			access = "Camp requests read and write access to Gmail, Calendar, Drive, Docs, Sheets and Contacts, including permission to send email."
		}
		mux.HandleFunc("/connect", func(w http.ResponseWriter, r *http.Request) {
			if r.Host != ln.Addr().String() || r.Method != http.MethodGet {
				http.NotFound(w, r)
				return
			}
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			w.Header().Set("Cache-Control", "no-store")
			w.Header().Set("Referrer-Policy", "no-referrer")
			w.Header().Set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'")
			_, _ = io.WriteString(w, `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Connect Google to Scout</title>
<style>body{background:#f6f5ef;color:#273b2d;font:18px/1.5 system-ui;margin:12vh auto;padding:0 5%;max-width:550px}h1{font-size:32px;line-height:1.2}a{display:inline-block;border-radius:12px;background:#ff702e;color:#192c21;font-weight:600;padding:12px 20px;text-decoration:none}</style>
<main><b>S’more Camp • Mac verification</b><h1>Connect Google to Scout</h1>
<p>`+access+` Camp uses your Google email address to identify the account.</p>
<p>Scout’s proactive checks are read-only. You approve each email on your Mac before it’s sent.</p>
<p>Use the browser where you’re signed in to the account you want to connect. You can open this local page in another browser on this Mac.</p>
<a href="/start">Continue to Google</a></main></html>`)
		})
		mux.HandleFunc("/start", func(w http.ResponseWriter, r *http.Request) {
			if r.Host != ln.Addr().String() || r.Method != http.MethodGet {
				http.NotFound(w, r)
				return
			}
			w.Header().Set("Cache-Control", "no-store")
			w.Header().Set("Referrer-Policy", "no-referrer")
			http.Redirect(w, r, googleURL, http.StatusFound)
		})
		authURL = origin + "/connect"
	}
	srv := &http.Server{Handler: mux, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: 10 * time.Second}
	defer srv.Close()
	go func() { _ = srv.Serve(ln) }()
	if exec.CommandContext(ctx, "/usr/bin/open", authURL).Run() != nil {
		return errAuthFailed
	}
	reopen := make(chan struct{}, 1)
	go func() {
		scanner := bufio.NewScanner(os.Stdin)
		scanner.Buffer(make([]byte, 128), 4096)
		for scanner.Scan() {
			if scanner.Text() == "reopen" {
				select {
				case reopen <- struct{}{}:
				case <-ctx.Done():
					return
				default:
				}
			}
		}
	}()
	var a answer
waiting:
	for {
		select {
		case <-ctx.Done():
			return errAuthFailed
		case a = <-ch:
			break waiting
		case <-reopen:
			if exec.CommandContext(ctx, "/usr/bin/open", authURL).Run() != nil {
				return errAuthFailed
			}
		}
	}
	if a.err != nil {
		return a.err
	}
	tok, err := cfg.Exchange(ctx, a.code, oauth2.VerifierOption(verifier))
	if err != nil {
		return errAuthFailed
	}
	if tok.RefreshToken == "" {
		return errAuthFailed
	}
	scope, _ := tok.Extra("scope").(string)
	if os.Getenv("CAMP_GOOGLE_SCOUT") == "1" {
		if missing := missingScoutScopes(scope); len(missing) != 0 {
			_ = json.NewEncoder(os.Stdout).Encode(missing)
			return errDenied
		}
	}
	email, err := validateGrant(ctx, tok)
	if err != nil {
		return err
	}
	connectionID, err := randomString()
	if err != nil {
		return err
	}
	return saveGrant(dir, grant{ConnectionID: connectionID, Token: tok, Email: email, ClientID: cfg.ClientID, Scopes: scope})
}

func scopesOK(raw string) bool {
	service := false
	expanded := false
	for _, scope := range strings.Fields(raw) {
		switch scope {
		case scopePrefix + "gmail.readonly", scopePrefix + "gmail.send", scopePrefix + "calendar.readonly", scopePrefix + "drive.readonly":
			service = true
		case scopePrefix + "gmail.modify", scopePrefix + "calendar", scopePrefix + "drive",
			scopePrefix + "documents", scopePrefix + "spreadsheets", scopePrefix + "contacts":
			expanded = true
		case "openid", "email", scopePrefix + "userinfo.email":
		default:
			return false
		}
	}
	if expanded {
		return len(missingScoutScopes(raw)) == 0
	}
	return service
}

func validateGrant(ctx context.Context, tok *oauth2.Token) (string, error) {
	scope, ok := tok.Extra("scope").(string)
	if !ok || !scopesOK(scope) {
		return "", errDenied
	}
	h := &http.Client{Timeout: 20 * time.Second}
	hc := oauth2.NewClient(context.WithValue(ctx, oauth2.HTTPClient, h), oauth2.StaticTokenSource(tok))
	var identity struct {
		Email        string `json:"email"`
		EmailAddress string `json:"emailAddress"`
	}
	endpoint := "https://www.googleapis.com/oauth2/v2/userinfo"
	identityScope := false
	for _, granted := range strings.Fields(scope) {
		if granted == "email" || granted == scopePrefix+"userinfo.email" {
			identityScope = true
		}
	}
	if !identityScope {
		if !hasScope(grant{Scopes: scope}, "gmail.readonly") {
			return "", errDenied
		}
		endpoint = "https://gmail.googleapis.com/gmail/v1/users/me/profile?fields=emailAddress"
	}
	req, _ := http.NewRequestWithContext(ctx, "GET", endpoint, nil)
	if readResponse(hc, req, &identity) != nil {
		return "", errAuthFailed
	}
	if identity.Email == "" {
		identity.Email = identity.EmailAddress
	}
	if identity.Email == "" {
		return "", errAuthFailed
	}
	return identity.Email, nil
}

func readResponse(h *http.Client, req *http.Request, out any) error {
	r, err := h.Do(req)
	if err != nil {
		return errAuthFailed
	}
	defer r.Body.Close()
	if r.StatusCode != 200 {
		return errAuthFailed
	}
	if json.NewDecoder(io.LimitReader(r.Body, 65536)).Decode(out) != nil {
		return errAuthFailed
	}
	return nil
}

type savedSource struct {
	mu     sync.Mutex
	source oauth2.TokenSource
	dir    string
	grant  grant
}

func (s *savedSource) Token() (*oauth2.Token, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	lock, err := os.Open(s.dir)
	if err != nil {
		return nil, errNoGrant
	}
	defer lock.Close()
	if syscall.Flock(int(lock.Fd()), syscall.LOCK_EX|syscall.LOCK_NB) != nil {
		return nil, errNoGrant
	}
	defer syscall.Flock(int(lock.Fd()), syscall.LOCK_UN)
	current, err := readGrant(s.dir)
	if err != nil || accountID(current) != accountID(s.grant) {
		return nil, errNoGrant
	}
	t, err := s.source.Token()
	if err != nil || !t.Valid() {
		return nil, errNoGrant
	}
	scopes := s.grant.Scopes
	if actual, ok := t.Extra("scope").(string); ok {
		if !scopesOK(actual) {
			return nil, errNoGrant
		}
		scopes = actual
	}
	copy := *t
	if copy.RefreshToken == "" {
		copy.RefreshToken = s.grant.Token.RefreshToken
	}
	if copy.AccessToken != s.grant.Token.AccessToken || !copy.Expiry.Equal(s.grant.Token.Expiry) || copy.RefreshToken != s.grant.Token.RefreshToken || scopes != s.grant.Scopes {
		current, err := readGrant(s.dir)
		if err != nil || accountID(current) != accountID(s.grant) {
			return nil, errNoGrant
		}
		g := s.grant
		g.Token = &copy
		g.Scopes = scopes
		if saveGrant(s.dir, g) != nil {
			return nil, errNoGrant
		}
		s.grant = g
	}
	return &copy, nil
}

func client(ctx context.Context, dir string) (*google.Manager, error) {
	return clientWithAccess(ctx, dir, os.Getenv("CAMP_GOOGLE_ASSIGNMENT"), os.Getenv("CAMP_GOOGLE_ACCESS_VERSION"))
}

func clientWithAccess(ctx context.Context, dir, id, version string) (*google.Manager, error) {
	if privateDir(dir) != nil {
		return nil, errNoGrant
	}
	b, err := privateFile(filepath.Join(dir, "grant.json"))
	if err != nil {
		return nil, errNoGrant
	}
	var g grant
	if json.Unmarshal(b, &g) != nil || g.Token == nil || g.Token.AccessToken == "" || g.Token.RefreshToken == "" || g.Email == "" {
		return nil, errNoGrant
	}
	cfg, err := desktopConfig()
	if err != nil {
		return nil, err
	}
	if g.ClientID != cfg.ClientID || !scopesOK(g.Scopes) {
		return nil, errNoGrant
	}
	h := &http.Client{Timeout: 20 * time.Second}
	if id != "" {
		bound := &accessTransport{base: http.DefaultTransport, check: func() error {
			_, _, err := servingAccess(dir, id, version)
			return err
		}}
		h.Transport = searchTransport{bound}
	}
	ctx = context.WithValue(ctx, oauth2.HTTPClient, h)
	source := &savedSource{source: cfg.TokenSource(ctx, g.Token), dir: dir, grant: g}
	if _, err = source.Token(); err != nil {
		return nil, err
	}
	m, err := google.NewManagerFromTokenSources(ctx, []google.AccountSource{{Alias: "scout", Email: g.Email, TokenSource: source}})
	if err != nil {
		return nil, errAuthFailed
	}
	return m, nil
}

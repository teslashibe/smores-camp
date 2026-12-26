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

var readScopes = []string{"https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/calendar.readonly"}

type grant struct {
	Token *oauth2.Token `json:"token"`
	Email string        `json:"email"`
}

// privateFile refuses links, foreign owners, permissive modes and oversized input.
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

// An explicit developer override takes precedence. The signed app resource
// contains only installed-app client metadata. User grants stay in private files.
func desktopClient() ([]byte, error) {
	if path := os.Getenv("CAMP_GOOGLE_CLIENT_FILE"); path != "" {
		if !filepath.IsAbs(path) {
			return nil, errNoClient
		}
		return privateFile(path)
	}
	exe, err := os.Executable()
	if err != nil {
		return nil, errNoClient
	}
	resource := filepath.Join(filepath.Dir(exe), "..", "camp-google-desktop.json")
	if filepath.Base(filepath.Dir(exe)) == "openwork-bundled" {
		data, err := os.ReadFile(resource)
		if !os.IsNotExist(err) {
			return data, err
		}
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return nil, errNoClient
	}
	return privateFile(filepath.Join(home, ".google-mcp", "oauth-keys.json"))
}

func desktopConfig() (*oauth2.Config, error) {
	b, err := desktopClient()
	if err != nil {
		return nil, errNoClient
	}
	var v struct {
		Installed *struct {
			ID     string `json:"client_id"`
			Secret string `json:"client_secret"`
		} `json:"installed"`
	}
	if json.Unmarshal(b, &v) != nil || v.Installed == nil || v.Installed.ID == "" || v.Installed.Secret == "" {
		return nil, errNoClient
	}
	return &oauth2.Config{ClientID: v.Installed.ID, ClientSecret: v.Installed.Secret, Endpoint: goauth.Endpoint, Scopes: append([]string(nil), readScopes...)}, nil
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
		_, _ = io.WriteString(w, "Authorization received. Return to S'more Camp for the result.")
	})
	srv := &http.Server{Handler: mux, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: 10 * time.Second}
	defer srv.Close()
	go func() { _ = srv.Serve(ln) }()
	authURL := cfg.AuthCodeURL(state, oauth2.AccessTypeOffline, oauth2.SetAuthURLParam("prompt", "consent"), oauth2.S256ChallengeOption(verifier))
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
	email, err := validateGrant(ctx, tok)
	if err != nil {
		return err
	}
	return saveGrant(dir, grant{tok, email})
}

func scopesOK(raw string) bool {
	found := map[string]bool{}
	for _, s := range strings.Fields(raw) {
		found[s] = true
		if s != readScopes[0] && s != readScopes[1] && s != "openid" && s != "email" && s != "profile" && s != "https://www.googleapis.com/auth/userinfo.email" && s != "https://www.googleapis.com/auth/userinfo.profile" {
			return false
		}
	}
	return found[readScopes[0]] && found[readScopes[1]]
}

func validateGrant(ctx context.Context, tok *oauth2.Token) (string, error) {
	scope, ok := tok.Extra("scope").(string)
	if !ok || !scopesOK(scope) {
		return "", errDenied
	}
	h := &http.Client{Timeout: 20 * time.Second}
	hc := oauth2.NewClient(context.WithValue(ctx, oauth2.HTTPClient, h), oauth2.StaticTokenSource(tok))
	req, _ := http.NewRequestWithContext(ctx, "GET", "https://gmail.googleapis.com/gmail/v1/users/me/profile?fields=emailAddress", nil)
	var profile struct {
		Email string `json:"emailAddress"`
	}
	if readResponse(hc, req, &profile) != nil || profile.Email == "" {
		return "", errAuthFailed
	}
	req, _ = http.NewRequestWithContext(ctx, "GET", "https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=1&fields=kind", nil)
	var metadata map[string]any
	if readResponse(hc, req, &metadata) != nil {
		return "", errAuthFailed
	}
	return profile.Email, nil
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
	t, err := s.source.Token()
	if err != nil {
		return nil, errNoGrant
	}
	copy := *t
	if copy.RefreshToken == "" {
		copy.RefreshToken = s.grant.Token.RefreshToken
	}
	if copy.AccessToken != s.grant.Token.AccessToken || !copy.Expiry.Equal(s.grant.Token.Expiry) || copy.RefreshToken != s.grant.Token.RefreshToken {
		g := grant{&copy, s.grant.Email}
		if saveGrant(s.dir, g) != nil {
			return nil, errNoGrant
		}
		s.grant = g
	}
	return &copy, nil
}

func client(ctx context.Context, dir string) (*google.Manager, error) {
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
	h := &http.Client{Timeout: 20 * time.Second}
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

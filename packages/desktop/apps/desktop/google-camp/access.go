package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"net/mail"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

type receiptLabel struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}
type memberAccess struct {
	Scope        string         `json:"scope"`
	Member       string         `json:"member"`
	Directory    string         `json:"directory"`
	Purpose      string         `json:"purpose"`
	Account      string         `json:"account"`
	Version      string         `json:"version"`
	Capabilities []string       `json:"capabilities"`
	Labels       []receiptLabel `json:"labels,omitempty"`
	Senders      []string       `json:"senders,omitempty"`
	Folders      []string       `json:"folders,omitempty"`
}
type accessContext struct {
	Scope   string         `json:"scope"`
	Members []memberAccess `json:"members"`
}

var sourceID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,200}$`)
var assignmentID = regexp.MustCompile(`^[a-f0-9]{64}$`)

func safeLabel(name string) bool {
	return name != "" && len(name) < 240 && !strings.ContainsAny(name, "\"\\\r\n(){}")
}

var senderAddress = regexp.MustCompile(`^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$`)

func accessID(a memberAccess) string {
	sum := sha256.Sum256([]byte(a.Scope + "\x00" + a.Member + "\x00" + a.Directory))
	return hex.EncodeToString(sum[:])
}
func accountID(g grant) string {
	scopes := strings.Fields(g.Scopes)
	slices.Sort(scopes)
	connection := g.ConnectionID
	if connection == "" {
		connection = g.Token.RefreshToken
	}
	sum := sha256.Sum256([]byte(g.ClientID + "\x00" + strings.ToLower(g.Email) + "\x00" + connection + "\x00" + strings.Join(scopes, " ")))
	return hex.EncodeToString(sum[:])
}
func missingScoutScopes(raw string) []string {
	granted := strings.Fields(raw)
	var missing []string
	for _, scope := range scoutScopes {
		if scope == "email" && slices.Contains(granted, scopePrefix+"userinfo.email") {
			continue
		}
		if !slices.Contains(granted, scope) {
			missing = append(missing, strings.TrimPrefix(scope, scopePrefix))
		}
	}
	return missing
}

func hasScope(g grant, scope string) bool {
	return slices.Contains(strings.Fields(g.Scopes), scopePrefix+scope)
}
func capability(g grant, name string) bool {
	switch name {
	case "inbox", "gmail_receipts":
		return hasScope(g, "gmail.readonly") || hasScope(g, "gmail.modify")
	case "calendar":
		return hasScope(g, "calendar.readonly") || hasScope(g, "calendar")
	case "drive", "drive_receipts":
		return hasScope(g, "drive.readonly") || hasScope(g, "drive")
	case "send":
		return hasScope(g, "gmail.send")
	}
	return false
}
func readGrant(dir string) (grant, error) {
	b, err := privateFile(filepath.Join(dir, "grant.json"))
	var g grant
	if err != nil || json.Unmarshal(b, &g) != nil || g.Token == nil || g.Token.RefreshToken == "" || g.Email == "" || !scopesOK(g.Scopes) {
		return g, errNoGrant
	}
	return g, nil
}
func accessPath(dir string, a memberAccess) string {
	return filepath.Join(dir, "access-"+accessID(a)+".json")
}
func saveAccessJSON(dir, name string, value any) error {
	if privateDir(dir) != nil {
		return errNoGrant
	}
	b, err := json.Marshal(value)
	if err != nil {
		return errNoGrant
	}
	f, err := os.CreateTemp(dir, ".access-")
	if err != nil {
		return errNoGrant
	}
	temp := f.Name()
	defer os.Remove(temp)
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
		err = os.Rename(temp, filepath.Join(dir, name))
	}
	return err
}
func validMember(a memberAccess) bool {
	return a.Scope != "" && len(a.Scope) < 4096 && sourceID.MatchString(a.Member) && filepath.IsAbs(a.Directory) && filepath.Clean(a.Directory) == a.Directory && (a.Purpose == "scout" || a.Purpose == "receipts")
}
func currentAccess(dir, id, version string) (memberAccess, grant, error) {
	var a memberAccess
	var state accessContext
	if !assignmentID.MatchString(id) {
		return a, grant{}, errNoGrant
	}
	b, err := privateFile(filepath.Join(dir, "access-"+id+".json"))
	if err != nil || json.Unmarshal(b, &a) != nil || !validMember(a) || accessID(a) != id || a.Version != version || len(a.Capabilities) == 0 {
		return a, grant{}, errNoGrant
	}
	b, err = privateFile(filepath.Join(dir, "context.json"))
	if err != nil || json.Unmarshal(b, &state) != nil || state.Scope != a.Scope || !slices.ContainsFunc(state.Members, func(m memberAccess) bool {
		return m.Member == a.Member && m.Directory == a.Directory && m.Purpose == a.Purpose
	}) {
		return a, grant{}, errNoGrant
	}
	g, err := readGrant(dir)
	if err != nil || a.Account != accountID(g) {
		return a, g, errNoGrant
	}
	return a, g, nil
}
func validateAccess(a memberAccess, g grant) error {
	if !validMember(a) || a.Account != accountID(g) || len(a.Capabilities) > 4 || len(a.Labels) > 10 || len(a.Senders) > 10 || len(a.Folders) > 10 {
		return errDenied
	}
	for _, c := range a.Capabilities {
		if !capability(g, c) || (a.Purpose == "receipts" && c != "gmail_receipts" && c != "drive_receipts") || (a.Purpose == "scout" && (c == "gmail_receipts" || c == "drive_receipts")) {
			return errDenied
		}
	}
	for _, l := range a.Labels {
		if !sourceID.MatchString(l.ID) || !safeLabel(l.Name) {
			return errDenied
		}
	}
	for _, v := range a.Senders {
		if !senderAddress.MatchString(v) {
			return errDenied
		}
	}
	for _, v := range a.Folders {
		if !sourceID.MatchString(v) {
			return errDenied
		}
	}
	if slices.Contains(a.Capabilities, "gmail_receipts") && len(a.Labels)+len(a.Senders) == 0 {
		return errDenied
	}
	if slices.Contains(a.Capabilities, "drive_receipts") && len(a.Folders) == 0 {
		return errDenied
	}
	return nil
}
func (a memberAccess) permits(g grant, name string) bool {
	has := func(c string) bool { return slices.Contains(a.Capabilities, c) && capability(g, c) }
	if name == "google_gmail_list_accounts" {
		return len(a.Capabilities) > 0
	}
	if a.Purpose == "receipts" {
		switch name {
		case "google_gmail_search", "google_gmail_read":
			return has("gmail_receipts")
		case "google_drive_list", "google_drive_get_metadata", "google_drive_read":
			return has("drive_receipts")
		}
		return false
	}
	switch {
	case name == sendTool:
		return has("send")
	case strings.HasPrefix(name, "google_gmail_"):
		return has("inbox")
	case strings.HasPrefix(name, "google_calendar_"):
		return has("calendar")
	case strings.HasPrefix(name, "google_drive_"), strings.HasPrefix(name, "google_docs_"), strings.HasPrefix(name, "google_sheets_"):
		return has("drive")
	}
	return false
}
func (a memberAccess) receiptQuery(drive bool) string {
	var terms []string
	if drive {
		for _, id := range a.Folders {
			terms = append(terms, "'"+id+"' in parents")
		}
		return "trashed = false and (" + strings.Join(terms, " or ") + ")"
	}
	for _, label := range a.Labels {
		terms = append(terms, "label:\""+label.Name+"\"")
	}
	for _, sender := range a.Senders {
		terms = append(terms, "from:"+sender)
	}
	return "(" + strings.Join(terms, " OR ") + ")"
}
func (a memberAccess) allowsMessage(labels []string, from string) bool {
	for _, label := range a.Labels {
		if slices.Contains(labels, label.ID) {
			return true
		}
	}
	parsed, err := mail.ParseAddress(from)
	if err != nil {
		return false
	}
	return slices.ContainsFunc(a.Senders, func(sender string) bool { return strings.EqualFold(sender, parsed.Address) })
}
func (a memberAccess) allowsFile(parents []string) bool {
	return slices.ContainsFunc(parents, func(parent string) bool { return slices.Contains(a.Folders, parent) })
}

var errAccess = errors.New("Google access is unavailable for this teammate or source")

type accessTransport struct {
	base  http.RoundTripper
	check func() error
}

func (t *accessTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	if err := t.check(); err != nil {
		return nil, errAccess
	}
	return t.base.RoundTrip(req)
}

func servingAccess(dir, id, version string) (memberAccess, grant, error) {
	a, g, err := currentAccess(dir, id, version)
	cwd, cwdErr := os.Getwd()
	if err != nil || cwdErr != nil || !sameAccessDirectory(a.Directory, cwd) {
		return a, g, errNoGrant
	}
	return a, g, nil
}
func sameAccessDirectory(expected, actual string) bool {
	want, err := os.Stat(expected)
	if err != nil {
		return false
	}
	got, err := os.Stat(actual)
	return err == nil && want.IsDir() && got.IsDir() && os.SameFile(want, got)
}

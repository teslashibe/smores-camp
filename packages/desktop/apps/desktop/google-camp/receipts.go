package main

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"syscall"
	"time"

	google "github.com/teslashibe/google-go"
	"github.com/teslashibe/mcptool"
)

type receiptSpec struct {
	Action    string `json:"action"`
	Scope     string `json:"scope"`
	Member    string `json:"member"`
	Directory string `json:"directory"`
	Business  string `json:"business"`
	Folder    string `json:"folder"`
	Period    string `json:"period"`
	Lookback  int    `json:"lookback"`
	Account   string `json:"account,omitempty"`
	Version   string `json:"version,omitempty"`
	Receipt   string `json:"receipt,omitempty"`
	Reference int    `json:"reference,omitempty"`
	Offset    int    `json:"offset,omitempty"`
}
type receiptRef struct {
	Kind    string `json:"kind"`
	Index   int    `json:"index"`
	ID      string `json:"id"`
	Part    string `json:"part,omitempty"`
	Name    string `json:"name"`
	Account string `json:"account,omitempty"`
	Version string `json:"version,omitempty"`
}
type receiptRecord struct {
	ID         string        `json:"id"`
	Business   string        `json:"business"`
	Mime       string        `json:"mime"`
	Bytes      int           `json:"bytes"`
	Untrusted  bool          `json:"untrusted"`
	Fields     receiptFields `json:"fields"`
	References []receiptRef  `json:"references"`
}
type receiptEngine struct {
	root string
	// Google is loaded lazily so local collection works without a grant.
	google func(context.Context, receiptSpec) (*accessDispatch, error)
}

var receiptPeriod = regexp.MustCompile(`^\d{4}-(0[1-9]|1[0-2])$`)

func (s receiptSpec) memberAccess() memberAccess {
	return memberAccess{Scope: s.Scope, Member: s.Member, Directory: s.Directory, Purpose: "receipts"}
}
func (s receiptSpec) valid() bool {
	return s.Offset >= 0 && s.Offset <= 500 && len(s.Account) <= 320 && len(s.Version) <= 200 && len(s.Folder) <= 4096 && len(s.Directory) <= 4096 && validMember(s.memberAccess()) && sourceID.MatchString(s.Business) && receiptPeriod.MatchString(s.Period) && slices.Contains([]int{30, 90, 365}, s.Lookback) && (s.Folder == "" || filepath.IsAbs(s.Folder) && filepath.Clean(s.Folder) == s.Folder) && (s.Version == "" && s.Account == "" || s.Version != "" && s.Account != "")
}
func (s receiptSpec) key() string {
	sum := sha256.Sum256([]byte(s.Scope + "\x00" + s.Member + "\x00" + s.Directory + "\x00" + s.Business))
	return hex.EncodeToString(sum[:])
}
func (s receiptSpec) config() receiptSpec {
	s.Action = ""
	s.Receipt = ""
	s.Reference = 0
	s.Offset = 0
	return s
}
func (r *receiptEngine) dir(s receiptSpec) string { return filepath.Join(r.root, "receipts", s.key()) }
func (r *receiptEngine) run(ctx context.Context, s receiptSpec) (any, error) {
	if !s.valid() {
		return nil, errReceipt
	}
	dir := r.dir(s)
	if privateDir(dir) != nil {
		return nil, errReceipt
	}
	lock, err := os.OpenFile(filepath.Join(dir, ".lock"), os.O_CREATE|os.O_RDWR|syscall.O_NOFOLLOW, 0600)
	if err != nil {
		return nil, errReceipt
	}
	defer lock.Close()
	for {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		if err = syscall.Flock(int(lock.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err == nil {
			break
		}
		if err != syscall.EWOULDBLOCK {
			return nil, errReceipt
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(20 * time.Millisecond):
		}
	}
	if s.Action == "configure" {
		if s.Folder != "" {
			resolved, err := filepath.EvalSymlinks(s.Folder)
			if err != nil || resolved != s.Folder {
				return nil, errReceipt
			}
			root, err := os.OpenRoot(s.Folder)
			if err != nil {
				return nil, errReceipt
			}
			root.Close()
		}
		return map[string]bool{"configured": true}, saveAccessJSON(dir, "config.json", s.config())
	}
	b, err := privateFile(filepath.Join(dir, "config.json"))
	var saved receiptSpec
	if err != nil || json.Unmarshal(b, &saved) != nil || saved != s.config() {
		return nil, errReceipt
	}
	switch s.Action {
	case "status":
		caps := []string{}
		if s.Folder != "" {
			if root, err := os.OpenRoot(s.Folder); err == nil {
				root.Close()
				caps = append(caps, "local_receipts")
			}
		}
		if s.Version != "" {
			if a, g, err := currentAccess(r.root, accessID(s.memberAccess()), s.Version); err == nil && a.Purpose == "receipts" && strings.EqualFold(g.Email, s.Account) {
				for _, cap := range []string{"gmail_receipts", "drive_receipts"} {
					if slices.Contains(a.Capabilities, cap) && capability(g, cap) {
						caps = append(caps, cap)
					}
				}
			}
		}
		encoded, _ := json.Marshal(struct {
			Spec         receiptSpec
			Capabilities []string
		}{s.config(), caps})
		sum := sha256.Sum256(encoded)
		return map[string]any{"scope": s.Scope, "account": "business:" + s.Business, "version": hex.EncodeToString(sum[:]), "capabilities": caps, "ready": len(caps) > 0, "authorized": len(caps) > 0}, nil
	case "collect":
		return r.collect(ctx, s)
	case "list":
		return r.list(ctx, s)
	case "preview", "source":
		if !assignmentID.MatchString(s.Receipt) {
			return nil, errReceipt
		}
		row, err := r.record(s, s.Receipt)
		if err != nil {
			return nil, errReceipt
		}
		if s.Reference < 0 || s.Reference >= len(row.References) {
			return nil, errReceipt
		}
		ref := row.References[s.Reference]
		{
			if r.allowed(s, ref) && r.verify(ctx, s, row.ID, ref) {
				if s.Action == "source" {
					if ref.Kind == "local" {
						return map[string]string{"path": filepath.Join(s.Folder, ref.ID)}, nil
					}
					if !sourceID.MatchString(ref.ID) {
						return nil, errReceipt
					}
					url := "https://drive.google.com/file/d/" + ref.ID + "/view"
					if ref.Kind == "gmail" {
						url = "https://mail.google.com/mail/u/0/#all/" + ref.ID
					}
					return map[string]string{"url": url}, nil
				}
				return map[string]any{"id": row.ID, "business": s.Business, "untrusted": true, "text": row.Fields.Text, "fields": receiptPublicFields(row.Fields), "reference": ref}, nil
			}
		}
	}
	return nil, errReceipt
}
func receiptPublicFields(f receiptFields) receiptFields { f.Text = ""; return f }
func (r *receiptEngine) record(s receiptSpec, id string) (receiptRecord, error) {
	var row receiptRecord
	b, err := privateFile(filepath.Join(r.dir(s), id+".json"))
	if err != nil || json.Unmarshal(b, &row) != nil || row.ID != id || row.Business != s.Business {
		return row, errReceipt
	}
	return row, nil
}
func (r *receiptEngine) allowed(s receiptSpec, ref receiptRef) bool {
	if ref.Kind == "local" {
		return s.Folder != "" && ref.Account == s.Folder && filepath.Base(ref.ID) == ref.ID && ref.ID != "." && ref.ID != ".."
	}
	if ref.Account != s.Account || ref.Version != s.Version || s.Version == "" {
		return false
	}
	a, g, err := currentAccess(r.root, accessID(s.memberAccess()), s.Version)
	return err == nil && a.Purpose == "receipts" && a.Account == accountID(g) && strings.EqualFold(g.Email, s.Account) && (ref.Kind == "gmail" && a.permits(g, "google_gmail_read") || ref.Kind == "drive" && a.permits(g, "google_drive_read"))
}
func localReceiptDigest(s receiptSpec, ref receiptRef) string {
	root, err := os.OpenRoot(s.Folder)
	if err != nil {
		return ""
	}
	defer root.Close()
	file, err := root.OpenFile(ref.ID, os.O_RDONLY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0)
	if err != nil {
		return ""
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() || info.Size() > receiptMaxBytes {
		return ""
	}
	sum := sha256.New()
	n, err := io.Copy(sum, io.LimitReader(file, receiptMaxBytes+1))
	if err != nil || n != info.Size() {
		return ""
	}
	return hex.EncodeToString(sum.Sum(nil))
}

func (r *receiptEngine) verify(ctx context.Context, s receiptSpec, digest string, ref receiptRef) bool {
	if ref.Kind == "local" {
		return localReceiptDigest(s, ref) == digest
	}
	if r.google == nil {
		return false
	}
	d, err := r.google(ctx, s)
	if err != nil {
		return false
	}
	a, g, err := d.load()
	if err != nil {
		return false
	}
	if ref.Kind == "gmail" {
		if _, err := d.call(ctx, a, g, "google_gmail_search", map[string]any{}); err != nil {
			return false
		}
		_, err = d.call(ctx, a, g, "google_gmail_read", map[string]any{"message_id": ref.ID})
		return err == nil && d.unchanged(a, g)
	}
	if ref.Kind == "drive" {
		value, err := d.invoke(ctx, "google_drive_get_metadata", map[string]any{"account": "scout", "file_id": ref.ID})
		var file google.DriveFileSummary
		return err == nil && decodeAccessValue(value, &file) == nil && file.ID == ref.ID && file.MimeType != "application/vnd.google-apps.shortcut" && file.MimeType != "application/vnd.google-apps.folder" && a.allowsFile(file.Parents) && d.unchanged(a, g)
	}
	return false
}

func (r *receiptEngine) list(ctx context.Context, s receiptSpec) (any, error) {
	entries, err := os.ReadDir(r.dir(s))
	if err != nil {
		return nil, errReceipt
	}
	rows := []receiptRecord{}
	digests := make(map[string]string)
	visible := 0
	next := 0
	for _, entry := range entries {
		id := strings.TrimSuffix(entry.Name(), ".json")
		if !assignmentID.MatchString(id) {
			continue
		}
		row, err := r.record(s, id)
		if err != nil {
			continue
		}
		for i := range row.References {
			row.References[i].Index = i
		}
		// A local path may now contain different bytes. Keep the cached
		// history, but count only currently authorized, matching references.
		row.References = slices.DeleteFunc(row.References, func(ref receiptRef) bool {
			if !r.allowed(s, ref) {
				return true
			}
			if ref.Kind != "local" {
				return false
			}
			if _, ok := digests[ref.ID]; !ok && ctx.Err() == nil {
				digests[ref.ID] = localReceiptDigest(s, ref)
			}
			return digests[ref.ID] != row.ID
		})
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if len(row.References) == 0 {
			continue
		}
		position := visible
		visible++
		if position < s.Offset {
			continue
		}
		if len(rows) >= 20 {
			if next == 0 {
				next = position
			}
			continue
		}
		row.Fields = receiptPublicFields(row.Fields)
		rows = append(rows, row)
	}
	return map[string]any{"business": s.Business, "receipts": rows, "next_offset": next, "total_visible": visible}, nil
}

func (r *receiptEngine) add(s receiptSpec, data []byte, mime string, ref receiptRef) error {
	if len(data) == 0 || len(data) > receiptMaxBytes {
		return errReceipt
	}
	sum := sha256.Sum256(data)
	id := hex.EncodeToString(sum[:])
	row, err := r.record(s, id)
	if err != nil {
		entries, readErr := os.ReadDir(r.dir(s))
		if readErr != nil || len(entries) > 502 {
			return errReceipt
		}
		row = receiptRecord{ID: id, Untrusted: true, Business: s.Business}
	}
	// Fresh source bytes have already crossed the collection access checks.
	// Reparse them with current rules even when this hash was seen before;
	// old ambiguous metadata must not survive a corrected parser indefinitely.
	row.Fields = parseReceipt(data, mime)
	row.Mime = mime
	row.Bytes = len(data)
	if len(ref.Name) > 120 {
		ref.Name = ref.Name[:120]
	}
	if len(row.References) < 8 && !slices.Contains(row.References, ref) {
		row.References = append(row.References, ref)
	}
	encoded, marshalErr := json.Marshal(row)
	if marshalErr != nil || len(encoded) > 60000 {
		return errReceipt
	}
	return saveAccessJSON(r.dir(s), id+".json", row)
}
func receiptMIME(name string) string {
	switch strings.ToLower(filepath.Ext(name)) {
	case ".pdf":
		return "application/pdf"
	case ".txt":
		return "text/plain"
	}
	return "application/octet-stream"
}
func (r *receiptEngine) collect(ctx context.Context, s receiptSpec) (any, error) {
	count := 0
	exceptions := []string{}
	if s.Folder != "" {
		n, notices, err := r.collectLocal(ctx, s)
		count += n
		exceptions = append(exceptions, notices...)
		if err != nil {
			exceptions = append(exceptions, "local_source_unavailable")
		}
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
	}
	if s.Version != "" {
		if r.google == nil {
			exceptions = append(exceptions, "google_unavailable")
		} else if dispatch, err := r.google(ctx, s); err != nil {
			exceptions = append(exceptions, "google_reconnect_required")
		} else {
			n, err := r.collectGoogle(ctx, s, dispatch)
			count += n
			if err != nil {
				exceptions = append(exceptions, "google_source_unavailable")
			}
		}
	}
	listed, err := r.list(ctx, s)
	if err != nil {
		return nil, err
	}
	out := listed.(map[string]any)
	out["candidates_read"] = count
	out["coverage"] = "bounded_initial_batch"
	out["exceptions"] = exceptions
	return out, nil
}
func (r *receiptEngine) collectLocal(ctx context.Context, s receiptSpec) (int, []string, error) {
	count := 0
	exceptions := []string{}

	root, err := os.OpenRoot(s.Folder)
	if err != nil {
		return count, exceptions, errReceipt
	}
	defer root.Close()
	folder, err := root.Open(".")
	if err != nil {
		return count, exceptions, errReceipt
	}
	defer folder.Close()
	entries, err := folder.ReadDir(101)
	if err != nil && err != io.EOF {
		return count, exceptions, errReceipt
	}
	for _, entry := range entries {
		if ctx.Err() != nil {
			return count, exceptions, ctx.Err()
		}
		if count >= 32 {
			exceptions = append(exceptions, "local_batch_limit")
			break
		}
		if !entry.Type().IsRegular() {
			continue
		}
		info, err := entry.Info()
		if err != nil || info.Size() > receiptMaxBytes || info.ModTime().Before(time.Now().AddDate(0, 0, -s.Lookback)) {
			exceptions = append(exceptions, "local_size_or_lookback_limit")
			continue
		}
		file, err := root.OpenFile(entry.Name(), os.O_RDONLY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0)
		if err != nil {
			continue
		}
		current, statErr := file.Stat()
		if statErr != nil || !current.Mode().IsRegular() {
			file.Close()
			continue
		}
		data, readErr := io.ReadAll(io.LimitReader(file, receiptMaxBytes+1))
		file.Close()
		if readErr != nil || len(data) > receiptMaxBytes {
			exceptions = append(exceptions, "local_read_limit")
			continue
		}
		if err := r.add(s, data, receiptMIME(entry.Name()), receiptRef{Kind: "local", ID: entry.Name(), Name: entry.Name(), Account: s.Folder}); err != nil {
			return count, exceptions, err
		}
		count++
	}
	return count, exceptions, nil
}

func (r *receiptEngine) collectGoogle(ctx context.Context, s receiptSpec, d *accessDispatch) (int, error) {
	a, g, err := d.load()
	if err != nil || a.Purpose != "receipts" || a.Version != s.Version || !strings.EqualFold(g.Email, s.Account) {
		return 0, errReceipt
	}
	count := 0
	d.receiptAfter = time.Now().AddDate(0, 0, -s.Lookback).Unix()
	if a.permits(g, "google_gmail_search") {
		value, err := d.call(ctx, a, g, "google_gmail_search", map[string]any{})
		if err != nil {
			return count, err
		}
		var page mcptool.Page[google.EmailSummary]
		if decodeAccessValue(value, &page) != nil {
			return count, errReceipt
		}
		for _, email := range page.Items {
			if count >= 16 {
				break
			}
			if email.InternalDate != 0 && email.InternalDate < time.Now().AddDate(0, 0, -s.Lookback).UnixMilli() {
				continue
			}
			if _, err := d.call(ctx, a, g, "google_gmail_read", map[string]any{"message_id": email.ID}); err != nil {
				return count, err
			}
			value, err := d.invoke(ctx, "google_gmail_attachments_list", map[string]any{"account": "scout", "message_id": email.ID})
			if err != nil {
				return count, err
			}
			var attachments []struct {
				Name       string `json:"filename"`
				Mime       string `json:"mime_type"`
				Attachment string `json:"attachment_id"`
				Part       string `json:"part_id"`
				Size       int    `json:"size"`
			}
			if decodeAccessValue(value, &attachments) != nil {
				return count, errReceipt
			}
			for _, item := range attachments {
				if count >= 16 {
					break
				}
				if item.Size <= 0 || item.Size > receiptMaxBytes {
					return count, errReceipt
				}
				args := map[string]any{"account": "scout", "message_id": email.ID}
				part := item.Attachment
				if part != "" {
					args["attachment_id"] = part
				} else {
					part = item.Part
					args["part_id"] = part
				}
				// Re-fetch message metadata before every direct attachment ID.
				if _, err := d.call(ctx, a, g, "google_gmail_read", map[string]any{"message_id": email.ID}); err != nil {
					return count, err
				}
				value, err := d.invoke(ctx, "google_gmail_attachment_download", args)
				if err != nil {
					return count, err
				}
				data, err := receiptBytes(value)
				if err != nil {
					return count, err
				}
				if !d.unchanged(a, g) {
					return count, errAccess
				}
				if _, err := d.call(ctx, a, g, "google_gmail_read", map[string]any{"message_id": email.ID}); err != nil {
					return count, err
				}
				if err = r.add(s, data, item.Mime, receiptRef{Kind: "gmail", ID: email.ID, Part: part, Name: item.Name, Account: s.Account, Version: s.Version}); err != nil {
					return count, err
				}
				count++
			}
		}
	}
	if a.permits(g, "google_drive_list") {
		value, err := d.call(ctx, a, g, "google_drive_list", map[string]any{})
		if err != nil {
			return count, err
		}
		var page mcptool.Page[google.DriveFileSummary]
		if decodeAccessValue(value, &page) != nil {
			return count, errReceipt
		}
		for _, file := range page.Items {
			if count >= 32 {
				break
			}
			if file.Size <= 0 || file.Size > receiptMaxBytes {
				return count, errReceipt
			}
			if _, err := d.call(ctx, a, g, "google_drive_get_metadata", map[string]any{"file_id": file.ID}); err != nil {
				return count, err
			}
			value, err := d.invoke(ctx, "google_drive_download", map[string]any{"account": "scout", "file_id": file.ID, "offset": 0, "length": receiptMaxBytes})
			if err != nil {
				return count, err
			}
			data, err := receiptBytes(value)
			if err != nil {
				return count, err
			}
			if !d.unchanged(a, g) {
				return count, errAccess
			}
			if _, err := d.call(ctx, a, g, "google_drive_get_metadata", map[string]any{"file_id": file.ID}); err != nil {
				return count, err
			}
			if err = r.add(s, data, file.MimeType, receiptRef{Kind: "drive", ID: file.ID, Name: file.Name, Account: s.Account, Version: s.Version}); err != nil {
				return count, err
			}
			count++
		}
	}
	return count, nil
}
func receiptBytes(value any) ([]byte, error) {
	var body struct {
		Data string `json:"data_base64"`
		Next *int64 `json:"next_offset"`
	}
	if decodeAccessValue(value, &body) != nil || body.Next != nil || len(body.Data) > base64.StdEncoding.EncodedLen(receiptMaxBytes) {
		return nil, errReceipt
	}
	data, err := base64.StdEncoding.DecodeString(body.Data)
	if err != nil || len(data) > receiptMaxBytes {
		return nil, errReceipt
	}
	return data, nil
}
func receiptsCommand(ctx context.Context, dir string) error {
	var spec receiptSpec
	if readAccessInput(&spec) != nil {
		return errReceipt
	}
	ctx, cancel := context.WithTimeout(ctx, 40*time.Second)
	defer cancel()
	engine := receiptEngine{root: dir, google: func(ctx context.Context, s receiptSpec) (*accessDispatch, error) {
		load := func() (memberAccess, grant, error) { return currentAccess(dir, accessID(s.memberAccess()), s.Version) }
		a, g, err := load()
		if err != nil || !strings.EqualFold(g.Email, s.Account) || a.Purpose != "receipts" {
			return nil, errAccess
		}
		manager, err := clientWithAccess(ctx, dir, accessID(s.memberAccess()), s.Version)
		if err != nil {
			return nil, err
		}
		byName := map[string]mcptool.Tool{}
		tools, err := scoutTools()
		if err != nil {
			return nil, err
		}
		for _, tool := range tools {
			byName[tool.Name] = tool
		}
		return &accessDispatch{load: load, invoke: func(ctx context.Context, name string, args map[string]any) (any, error) {
			if _, _, err := load(); err != nil {
				return nil, errAccess
			}
			if tool, ok := byName[name]; ok {
				raw, _ := json.Marshal(args)
				return tool.Invoke(ctx, manager, raw)
			}
			switch name {
			case "google_gmail_attachments_list", "google_gmail_attachment_download", "google_drive_download":
				return manager.RunWorkspace(ctx, name, args)
			}
			return nil, errAccess
		}}, nil
	}}
	result, err := engine.run(ctx, spec)
	if err != nil {
		return err
	}
	return json.NewEncoder(os.Stdout).Encode(result)
}

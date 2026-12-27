package main

import (
	"context"
	"encoding/json"
	"strconv"
	"strings"
	"time"

	google "github.com/teslashibe/google-go"
	"github.com/teslashibe/mcptool"
)

type accessDispatch struct {
	load         func() (memberAccess, grant, error)
	invoke       func(context.Context, string, map[string]any) (any, error)
	messages     map[string]string
	files        map[string]bool
	receiptAfter int64
}

func (r *accessDispatch) receiptSearchQuery(a memberAccess) string {
	query := a.receiptQuery(false)
	if r.receiptAfter > 0 {
		query += " after:" + strconv.FormatInt(r.receiptAfter, 10)
	}
	return query
}

func decodeAccessValue(value any, out any) error {
	b, err := json.Marshal(value)
	if err != nil {
		return err
	}
	return json.Unmarshal(b, out)
}
func (r *accessDispatch) unchanged(a memberAccess, g grant) bool {
	now, actual, err := r.load()
	return err == nil && now.Version == a.Version && now.Member == a.Member && now.Scope == a.Scope && now.Directory == a.Directory && accountID(actual) == accountID(g)
}
func (r *accessDispatch) call(ctx context.Context, a memberAccess, g grant, name string, args map[string]any) (any, error) {
	if !a.permits(g, name) || !r.unchanged(a, g) {
		return nil, errAccess
	}
	if account, exists := args["account"]; exists {
		value, ok := account.(string)
		if !ok || value != "" && value != "scout" && !strings.EqualFold(value, g.Email) {
			return nil, errAccess
		}
	}
	if name != "google_gmail_list_accounts" {
		args["account"] = "scout"
	}
	var result any
	var err error
	if a.Purpose == "receipts" {
		result, err = r.receiptCall(ctx, a, name, args)
	} else {
		result, err = r.invoke(ctx, name, args)
	}
	if !r.unchanged(a, g) {
		return nil, errAccess
	}
	return result, err
}
func (r *accessDispatch) receiptCall(ctx context.Context, a memberAccess, name string, args map[string]any) (any, error) {
	cursor, _ := args["cursor"].(string)
	switch name {
	case "google_gmail_search":
		args["query"] = r.receiptSearchQuery(a)
		args["limit"] = 100
		value, err := r.invoke(ctx, name, args)
		if err != nil {
			return nil, err
		}
		var page mcptool.Page[google.EmailSummary]
		if decodeAccessValue(value, &page) != nil {
			return nil, errAccess
		}
		allowed := make([]google.EmailSummary, 0, len(page.Items))
		if r.messages == nil || len(r.messages) > 1000 {
			r.messages = map[string]string{}
		}
		for _, item := range page.Items {
			if a.allowsMessage(item.LabelIDs, item.From) {
				allowed = append(allowed, item)
				r.messages[item.ID] = cursor
			}
		}
		page.Items = allowed
		return page, nil
	case "google_gmail_read":
		id, _ := args["message_id"].(string)
		before, known := r.messages[id]
		if !known || id == "" {
			return nil, errAccess
		}
		value, err := r.invoke(ctx, "google_gmail_search", map[string]any{"account": "scout", "query": r.receiptSearchQuery(a), "cursor": before, "limit": 100})
		if err != nil {
			return nil, err
		}
		var page mcptool.Page[google.EmailSummary]
		if decodeAccessValue(value, &page) != nil {
			return nil, errAccess
		}
		found := false
		for _, item := range page.Items {
			if item.ID == id && a.allowsMessage(item.LabelIDs, item.From) {
				found = true
			}
		}
		if !found {
			delete(r.messages, id)
			return nil, errAccess
		}
		return r.invoke(ctx, name, args)
	case "google_drive_list":
		args["query"] = a.receiptQuery(true)
		if r.receiptAfter > 0 {
			args["query"] = args["query"].(string) + " and modifiedTime > '" + time.Unix(r.receiptAfter, 0).UTC().Format(time.RFC3339) + "'"
		}
		args["limit"] = 100
		value, err := r.invoke(ctx, name, args)
		if err != nil {
			return nil, err
		}
		var page mcptool.Page[google.DriveFileSummary]
		if decodeAccessValue(value, &page) != nil {
			return nil, errAccess
		}
		allowed := make([]google.DriveFileSummary, 0, len(page.Items))
		if r.files == nil || len(r.files) > 1000 {
			r.files = map[string]bool{}
		}
		for _, item := range page.Items {
			if item.MimeType != "application/vnd.google-apps.shortcut" && item.MimeType != "application/vnd.google-apps.folder" && a.allowsFile(item.Parents) {
				allowed = append(allowed, item)
				r.files[item.ID] = true
			}
		}
		page.Items = allowed
		return page, nil
	case "google_drive_get_metadata", "google_drive_read":
		id, _ := args["file_id"].(string)
		if id == "" || !r.files[id] {
			return nil, errAccess
		}
		value, err := r.invoke(ctx, "google_drive_get_metadata", map[string]any{"account": "scout", "file_id": id})
		if err != nil {
			return nil, err
		}
		var file google.DriveFileSummary
		if decodeAccessValue(value, &file) != nil || file.ID != id || file.MimeType == "application/vnd.google-apps.shortcut" || file.MimeType == "application/vnd.google-apps.folder" || !a.allowsFile(file.Parents) {
			delete(r.files, id)
			return nil, errAccess
		}
		if name == "google_drive_get_metadata" {
			return value, nil
		}
		// Bound downloads independently of model-supplied arguments.
		args["max_bytes"] = 5 * 1024 * 1024
		return r.invoke(ctx, name, args)
	}
	return nil, errAccess
}

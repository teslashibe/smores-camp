package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"path"

	google "github.com/teslashibe/google-go"
	googlemcp "github.com/teslashibe/google-go/mcp"
	"github.com/teslashibe/mcptool"
)

const sendTool = "google_gmail_send"

// Gmail search fetches metadata one message at a time. The SDK skips failed
// lookups, so stop the batch before a partial page can look like an empty inbox.
type searchKey struct{}
type searchCheck struct {
	cancel context.CancelFunc
	ids    []string
}

func (s *searchCheck) complete(value any) bool {
	page, ok := value.(mcptool.Page[google.EmailSummary])
	if !ok || page.Truncated || len(s.ids) != len(page.Items) {
		return false
	}
	for i, item := range page.Items {
		if item.ID != s.ids[i] || item.ID == "" || item.ThreadID == "" || item.InternalDate <= 0 {
			return false
		}
	}
	return true
}

type searchTransport struct{ http.RoundTripper }

func (t searchTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	check, ok := req.Context().Value(searchKey{}).(*searchCheck)
	if !ok {
		return t.RoundTripper.RoundTrip(req)
	}
	if req.Context().Err() != nil {
		return nil, req.Context().Err()
	}
	// The SDK also skips undecodable successful responses. Match its
	// sequential metadata lookups to the returned summaries before publishing.
	if req.URL.Query().Get("format") == "metadata" {
		check.ids = append(check.ids, path.Base(req.URL.Path))
	}
	resp, err := t.RoundTripper.RoundTrip(req)
	if err != nil || resp.StatusCode >= http.StatusBadRequest {
		check.cancel()
	}
	return resp, err
}

// Exact names keep new upstream tools unavailable by default.
var scoutToolNames = []string{
	"google_gmail_list_accounts", "google_gmail_search", "google_gmail_read", "google_gmail_list_threads",
	"google_calendar_list", "google_calendar_events", "google_calendar_get_event", "google_calendar_free_busy",
	"google_gmail_headers", "google_gmail_list_labels", sendTool,
	"google_drive_list", "google_drive_get_metadata", "google_drive_read", "google_drive_comments_list",
	"google_docs_get_metadata", "google_docs_list_threads", "google_sheets_tabs", "google_sheets_read",
}

type scoutRequest struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params"`
}
type scoutResponse struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Result  any             `json:"result,omitempty"`
	Error   *scoutRPCError  `json:"error,omitempty"`
}
type scoutRPCError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

func scoutTools() ([]mcptool.Tool, error) {
	available := make(map[string]mcptool.Tool)
	for _, tool := range (googlemcp.Provider{}).Tools() {
		available[tool.Name] = tool
	}
	tools := make([]mcptool.Tool, 0, len(scoutToolNames))
	for _, name := range scoutToolNames {
		tool, ok := available[name]
		if !ok {
			return nil, errors.New("required Google tool unavailable")
		}
		tools = append(tools, tool)
	}
	return tools, nil
}

// serve implements google-go's legacy MCP handshake for an assigned teammate.
// Its account, workspace, capabilities and receipt filters are checked on every call.
// An ambient or multi-account manager fails closed.
func serve(ctx context.Context, in io.Reader, out io.Writer, mgr *google.Manager, load func() (memberAccess, grant, error)) error {
	if mgr == nil {
		return errors.New("Scout Google account is required")
	}
	accounts := mgr.ListAccounts()
	if len(accounts) != 1 || accounts[0].Alias != "scout" {
		return errors.New("one app-local Scout Google account is required")
	}
	tools, err := scoutTools()
	if err != nil {
		return err
	}
	byName := make(map[string]mcptool.Tool, len(tools))
	for _, tool := range tools {
		byName[tool.Name] = tool
	}
	dispatch := &accessDispatch{load: load, invoke: func(ctx context.Context, name string, args map[string]any) (any, error) {
		raw, err := json.Marshal(args)
		if err != nil {
			return nil, err
		}
		if name == sendTool {
			var msg outgoing
			decoder := json.NewDecoder(bytes.NewReader(raw))
			decoder.DisallowUnknownFields()
			if decoder.Decode(&msg) != nil {
				return nil, errCancelled
			}
			_, g, err := load()
			if err != nil {
				return nil, errAccess
			}
			if err := sendReviewed(ctx, mgr, g.Email, msg); err != nil {
				return nil, err
			}
			return map[string]bool{"sent": true}, nil
		}
		return byName[name].Invoke(ctx, mgr, raw)
	}}
	decoder := json.NewDecoder(bufio.NewReader(in))
	encoder := json.NewEncoder(out)
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		var req scoutRequest
		if err := decoder.Decode(&req); err != nil {
			if errors.Is(err, io.EOF) {
				return nil
			}
			return errors.New("invalid MCP input")
		}
		if len(req.ID) == 0 || string(req.ID) == "null" {
			continue
		}
		if err := encoder.Encode(scoutHandle(ctx, req, dispatch, mgr, tools, byName)); err != nil {
			return errors.New("MCP output failed")
		}
	}
}

func scoutHandle(ctx context.Context, req scoutRequest, dispatch *accessDispatch, mgr *google.Manager, tools []mcptool.Tool, byName map[string]mcptool.Tool) scoutResponse {
	respond := func(value any) scoutResponse { return scoutResponse{JSONRPC: "2.0", ID: req.ID, Result: value} }
	fail := func(code int, message string) scoutResponse {
		return scoutResponse{JSONRPC: "2.0", ID: req.ID, Error: &scoutRPCError{Code: code, Message: message}}
	}
	if req.JSONRPC != "2.0" {
		return fail(-32600, "invalid request")
	}
	switch req.Method {
	case "initialize":
		return respond(map[string]any{"protocolVersion": "2025-03-26", "capabilities": map[string]any{"tools": map[string]any{}}, "serverInfo": map[string]string{"name": "camp-google", "version": "0.0.5-rc.5"}})
	case "ping":
		return respond(map[string]any{})
	case "tools/list":
		a, g, err := dispatch.load()
		if err != nil {
			return respond(map[string]any{"tools": []any{}})
		}
		listed := make([]map[string]any, 0, len(tools))
		for _, tool := range tools {
			if !a.permits(g, tool.Name) {
				continue
			}
			var schema any = tool.InputSchema
			description := tool.Description
			if tool.Name == sendTool {
				description = "Send plain text to one recipient after the user reviews and approves this exact message on their Mac. Never retry automatically."
				schema = map[string]any{"type": "object", "additionalProperties": false, "required": []string{"to", "subject", "body"}, "properties": map[string]any{
					"to":      map[string]any{"type": "array", "minItems": 1, "maxItems": 1, "items": map[string]string{"type": "string", "format": "email"}},
					"subject": map[string]any{"type": "string", "minLength": 1, "maxLength": 250},
					"body":    map[string]any{"type": "string", "minLength": 1, "maxLength": 12000},
				}}
			}
			listed = append(listed, map[string]any{"name": tool.Name, "description": description, "inputSchema": schema, "annotations": map[string]bool{"readOnlyHint": tool.Name != sendTool, "destructiveHint": tool.Name == sendTool}})
		}
		return respond(map[string]any{"tools": listed})
	case "tools/call":
		var params struct {
			Name      string         `json:"name"`
			Arguments map[string]any `json:"arguments"`
		}
		if json.Unmarshal(req.Params, &params) != nil || params.Name == "" {
			return fail(-32602, "invalid tool parameters")
		}
		_, ok := byName[params.Name]
		if !ok {
			return respond(scoutToolError("Tool is unavailable"))
		}
		a, g, err := dispatch.load()
		if err != nil || !a.permits(g, params.Name) {
			return respond(scoutToolError("Google access is unavailable for this teammate"))
		}
		if params.Arguments == nil {
			params.Arguments = map[string]any{}
		}
		var check *searchCheck
		if a.Purpose == "scout" && params.Name == "google_gmail_search" {
			search, cancel := context.WithCancel(ctx)
			defer cancel()
			check = &searchCheck{cancel: cancel}
			ctx = context.WithValue(search, searchKey{}, check)
		}
		value, err := dispatch.call(ctx, a, g, params.Name, params.Arguments)
		// Provider errors may contain response bodies or credential diagnostics.
		if err != nil || (check != nil && (ctx.Err() != nil || !check.complete(value))) {
			if params.Name == sendTool {
				if errors.Is(err, errCancelled) {
					return respond(scoutToolError("Email not sent. Do not retry without a new user request."))
				}
				return respond(scoutToolError("Delivery unconfirmed. Do not retry. Check Sent in Gmail."))
			}
			return respond(scoutToolError("Google read failed; check the connection and request"))
		}
		body, err := json.Marshal(value)
		if err != nil {
			return respond(scoutToolError("Google response unavailable"))
		}
		return respond(map[string]any{"content": []map[string]string{{"type": "text", "text": string(body)}}})
	default:
		return fail(-32601, "method not found")
	}
}

func scoutToolError(message string) map[string]any {
	return map[string]any{"content": []map[string]string{{"type": "text", "text": message}}, "isError": true}
}

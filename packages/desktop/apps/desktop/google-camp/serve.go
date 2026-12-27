package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"strings"

	google "github.com/teslashibe/google-go"
	googlemcp "github.com/teslashibe/google-go/mcp"
	"github.com/teslashibe/mcptool"
)

const sendTool = "google_gmail_send"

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

// serve implements google-go's legacy MCP handshake. Only the app-local Scout
// grant is accepted; an ambient or multi-account manager fails closed.
func serve(ctx context.Context, in io.Reader, out io.Writer, mgr *google.Manager) error {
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
		if err := encoder.Encode(scoutHandle(ctx, req, mgr, tools, byName)); err != nil {
			return errors.New("MCP output failed")
		}
	}
}

func scoutHandle(ctx context.Context, req scoutRequest, mgr *google.Manager, tools []mcptool.Tool, byName map[string]mcptool.Tool) scoutResponse {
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
		listed := make([]map[string]any, 0, len(tools))
		for _, tool := range tools {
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
		tool, ok := byName[params.Name]
		if !ok {
			return respond(scoutToolError("Tool is unavailable"))
		}
		accounts := mgr.ListAccounts()
		if len(accounts) != 1 || accounts[0].Alias != "scout" {
			return respond(scoutToolError("Google account is unavailable"))
		}
		if params.Arguments == nil {
			params.Arguments = map[string]any{}
		}
		if params.Name != "google_gmail_list_accounts" {
			if value, exists := params.Arguments["account"]; exists {
				account, valid := value.(string)
				if !valid || (account != "" && account != "scout" && !strings.EqualFold(account, accounts[0].Email)) {
					return respond(scoutToolError("Google account is unavailable"))
				}
			}
			params.Arguments["account"] = "scout"
		}
		raw, err := json.Marshal(params.Arguments)
		if err != nil {
			return fail(-32602, "invalid tool arguments")
		}
		if params.Name == sendTool {
			var msg outgoing
			decoder := json.NewDecoder(bytes.NewReader(raw))
			decoder.DisallowUnknownFields()
			if decoder.Decode(&msg) != nil {
				return fail(-32602, "Use one recipient and plain text only")
			}
			switch err := sendReviewed(ctx, mgr, accounts[0].Email, msg); {
			case errors.Is(err, errCancelled):
				return respond(scoutToolError("Email not sent. Do not retry without a new user request."))
			case err != nil:
				return respond(scoutToolError("Delivery unconfirmed. Do not retry. Check Sent in Gmail."))
			}
			return respond(map[string]any{"content": []map[string]string{{"type": "text", "text": "Gmail sent the approved email."}}})
		}
		value, err := tool.Invoke(ctx, mgr, raw)
		// Provider errors may contain response bodies or credential diagnostics.
		if err != nil {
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

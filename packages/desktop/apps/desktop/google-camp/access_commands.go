package main

import (
	"context"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"slices"
)

func readAccessInput(out any) error {
	d := json.NewDecoder(io.LimitReader(os.Stdin, 65536))
	d.DisallowUnknownFields()
	return d.Decode(out)
}
func accessCommands(ctx context.Context, dir, home, command string) error {
	emit := func(v any) error { return json.NewEncoder(os.Stdout).Encode(v) }
	switch command {
	case "accounts":
		g, err := readGrant(dir)
		if err != nil {
			return emit(map[string]any{"accounts": []any{}})
		}
		var caps []string
		for _, c := range []string{"inbox", "calendar", "drive", "send"} {
			if capability(g, c) {
				caps = append(caps, c)
			}
		}
		return emit(map[string]any{"accounts": []any{map[string]any{"id": accountID(g), "email": g.Email, "capabilities": caps}}})
	case "access-context":
		var state accessContext
		if readAccessInput(&state) != nil || state.Scope == "" || len(state.Members) > 100 {
			return errDenied
		}
		for _, m := range state.Members {
			m.Scope = state.Scope
			if !validMember(m) {
				return errDenied
			}
		}
		var previous accessContext
		if b, err := privateFile(filepath.Join(dir, "context.json")); err == nil && json.Unmarshal(b, &previous) == nil && previous.Scope == state.Scope {
			for _, member := range previous.Members {
				if slices.ContainsFunc(state.Members, func(next memberAccess) bool {
					return next.Member == member.Member && next.Directory == member.Directory && next.Purpose == member.Purpose
				}) {
					continue
				}
				member.Scope = previous.Scope
				if b, err := privateFile(accessPath(dir, member)); err == nil {
					var old memberAccess
					if json.Unmarshal(b, &old) == nil {
						old.Capabilities = nil
						version, err := randomString()
						if err != nil {
							return err
						}
						old.Version = version
						if err := saveAccessJSON(dir, filepath.Base(accessPath(dir, old)), old); err != nil {
							return err
						}
					}
				}
			}
		}
		return saveAccessJSON(dir, "context.json", state)
	case "labels", "folders":
		mgr, err := client(ctx, dir)
		if err != nil {
			return err
		}
		if command == "labels" {
			value, err := mgr.ListLabels(ctx, "scout")
			if err != nil {
				return err
			}
			return emit(value)
		}
		value, err := mgr.ListDriveFiles(ctx, "scout", "trashed = false and mimeType = 'application/vnd.google-apps.folder'", 100, "")
		if err != nil {
			return err
		}
		return emit(value.Items)
	case "grant-access", "status-access":
		var a memberAccess
		if readAccessInput(&a) != nil || !validMember(a) {
			return errDenied
		}
		if command == "grant-access" {
			if len(a.Capabilities) > 0 {
				g, err := readGrant(dir)
				if err != nil || validateAccess(a, g) != nil {
					return errDenied
				}
			}
			version, err := randomString()
			if err != nil {
				return err
			}
			a.Version = version
			if err := saveAccessJSON(dir, filepath.Base(accessPath(dir, a)), a); err != nil {
				return err
			}
			return emit(map[string]any{"version": a.Version, "capabilities": a.Capabilities})
		}
		b, err := privateFile(accessPath(dir, a))
		var saved memberAccess
		if err != nil || json.Unmarshal(b, &saved) != nil {
			return errNoGrant
		}
		a, g, err := currentAccess(dir, accessID(a), saved.Version)
		if err != nil {
			return err
		}
		// Confirm refresh readiness only after the assignment is authorized.
		if _, err := client(ctx, dir); err != nil {
			return err
		}
		a, g, err = currentAccess(dir, accessID(a), saved.Version)
		if err != nil {
			return err
		}
		path, err := os.Executable()
		if err != nil {
			return err
		}
		env := map[string]string{"HOME": home, "CAMP_GOOGLE_ASSIGNMENT": accessID(a), "CAMP_GOOGLE_ACCESS_VERSION": a.Version}
		if path := os.Getenv("CAMP_GOOGLE_CLIENT_FILE"); filepath.IsAbs(path) {
			env["CAMP_GOOGLE_CLIENT_FILE"] = path
		}
		if os.Getenv("CAMP_GOOGLE_REVIEW") == "1" {
			env["CAMP_GOOGLE_REVIEW"] = "1"
		}
		caps := slices.DeleteFunc(slices.Clone(a.Capabilities), func(c string) bool { return !capability(g, c) })
		return emit(map[string]any{"command": []string{path, "serve"}, "environment": env, "account": g.Email, "capabilities": caps, "version": a.Version})
	}
	return errDenied
}

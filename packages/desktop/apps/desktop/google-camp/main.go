// Camp's Mac helper. The desktop starts connect/status. Only Scout's local
// workspace gets a stdio server, and only after an explicit browser grant.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"syscall"
)

func main() {
	if len(os.Args) != 2 {
		os.Exit(1)
	}
	home, err := os.UserHomeDir()
	if err != nil || !filepath.IsAbs(home) {
		os.Exit(1)
	}
	dir := filepath.Join(home, "Library", "Application Support", "Smore Camp Staging", "Scout Google")
	ctx := context.Background()
	switch os.Args[1] {
	case "check-client":
		if _, err := desktopConfig(); err != nil {
			os.Exit(2)
		}
	case "connect":
		if privateDir(dir) != nil {
			os.Exit(1)
		}
		// All Camp windows share one grant. Avoid overlapping browser flows.
		lock, err := os.Open(dir)
		if err != nil {
			os.Exit(1)
		}
		defer lock.Close()
		if syscall.Flock(int(lock.Fd()), syscall.LOCK_EX|syscall.LOCK_NB) != nil {
			os.Exit(4)
		}
		err = connect(ctx, dir)
		switch {
		case errors.Is(err, errNoClient):
			os.Exit(2)
		case errors.Is(err, errDenied):
			os.Exit(3)
		case err != nil:
			os.Exit(1)
		}
	case "status":
		if _, err := os.Lstat(filepath.Join(dir, "grant.json")); os.IsNotExist(err) {
			os.Exit(5)
		}
		if _, err := client(ctx, dir); err != nil {
			os.Exit(5)
		}
		path, err := os.Executable()
		if err != nil || !filepath.IsAbs(path) {
			os.Exit(1)
		}
		// Return the installed command and paths only. Neither OAuth JSON
		// nor the account address travels through the GUI or MCP config.
		env := map[string]string{"HOME": home}
		if path := os.Getenv("CAMP_GOOGLE_CLIENT_FILE"); filepath.IsAbs(path) {
			env["CAMP_GOOGLE_CLIENT_FILE"] = path
			if os.Getenv("CAMP_GOOGLE_REVIEW") == "1" {
				env["CAMP_GOOGLE_REVIEW"] = "1"
			}
		}
		if json.NewEncoder(os.Stdout).Encode(map[string]any{"command": []string{path, "serve"}, "environment": env}) != nil {
			os.Exit(1)
		}
	case "check", "test-email":
		manager, err := client(ctx, dir)
		if err != nil {
			os.Exit(5)
		}
		if os.Args[1] == "check" {
			if checkGoogle(ctx, manager) != nil {
				os.Exit(1)
			}
			return
		}
		email := manager.ListAccounts()[0].Email
		msg := outgoing{To: []string{email}, Subject: "Camp Google connection check", Body: "You asked Camp to send this message to your own address to confirm Gmail sending works."}
		if err := sendReviewed(ctx, manager, email, msg); errors.Is(err, errCancelled) {
			os.Exit(6)
		} else if err != nil {
			os.Exit(1)
		}
	case "serve":
		manager, err := client(ctx, dir)
		if err != nil || serve(ctx, os.Stdin, os.Stdout, manager) != nil {
			os.Exit(1)
		}
	default:
		os.Exit(1)
	}
}

// Camp's Mac helper. Google sign-in and each teammate's access are separate.
// An assigned workspace gets a restricted stdio server after explicit authorization.
package main

import (
	"context"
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
	case "receipts":
		if receiptsCommand(ctx, dir) != nil {
			os.Exit(5)
		}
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
	case "accounts", "labels", "folders", "grant-access", "status-access", "access-context":
		if accessCommands(ctx, dir, home, os.Args[1]) != nil {
			os.Exit(5)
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
		load := func() (memberAccess, grant, error) {
			return servingAccess(dir, os.Getenv("CAMP_GOOGLE_ASSIGNMENT"), os.Getenv("CAMP_GOOGLE_ACCESS_VERSION"))
		}
		if _, _, err := load(); err != nil {
			os.Exit(5)
		}
		manager, err := client(ctx, dir)
		if err != nil || serve(ctx, os.Stdin, os.Stdout, manager, load) != nil {
			os.Exit(1)
		}
	default:
		os.Exit(1)
	}
}

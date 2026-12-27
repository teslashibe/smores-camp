package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/mail"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
	"unicode"

	google "github.com/teslashibe/google-go"
)

var errCancelled = errors.New("send cancelled")

// One plain-text recipient. Reject unsupported fields instead of displaying a
// subset of an outgoing message for approval.
type outgoing struct {
	Account string   `json:"account,omitempty"`
	To      []string `json:"to"`
	Subject string   `json:"subject"`
	Body    string   `json:"body"`
}

func sendReviewed(ctx context.Context, mgr *google.Manager, sender string, msg outgoing) error {
	if len(msg.To) != 1 || len(msg.Subject) > 250 || len(msg.Body) > 12000 || strings.TrimSpace(msg.Subject) == "" || strings.TrimSpace(msg.Body) == "" {
		return errCancelled
	}
	addr, err := mail.ParseAddress(msg.To[0])
	if err != nil || addr.Address != msg.To[0] || strings.ContainsAny(msg.To[0], "\r\n,;") || strings.ContainsAny(msg.Subject, "\r\n") {
		return errCancelled
	}
	for _, r := range msg.To[0] + msg.Subject + msg.Body {
		if (unicode.IsControl(r) && r != '\n') || unicode.Is(unicode.Bidi_Control, r) {
			return errCancelled
		}
	}
	prompt, err := json.Marshal(map[string]string{"from": sender, "to": addr.Address, "subject": msg.Subject, "body": msg.Body})
	if err != nil {
		return errCancelled
	}
	path, err := os.Executable()
	if err != nil {
		return errCancelled
	}
	// Only a local click in the independent review window can approve. The
	// agent cannot supply an approval flag or an address hidden from review.
	review, cancel := context.WithTimeout(ctx, 80*time.Second)
	defer cancel()
	cmd := exec.CommandContext(review, filepath.Join(filepath.Dir(path), "Camp Mail Review.app", "Contents", "MacOS", "openwork-google-review"))
	cmd.Stdin = bytes.NewReader(prompt)
	if cmd.Run() != nil || review.Err() != nil {
		return errCancelled
	}
	send, stop := context.WithTimeout(ctx, 25*time.Second)
	defer stop()
	_, err = mgr.SendEmail(send, "scout", google.SendEmailRequest{To: msg.To, Subject: msg.Subject, Body: msg.Body})
	return err
}

// Check real API access without printing subjects, calendar names or files.
func checkGoogle(ctx context.Context, mgr *google.Manager) error {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	_, err := mgr.SearchEmail(ctx, "scout", `in:inbox from:me subject:"Camp Google connection check"`, 1, "")
	if err != nil {
		return err
	}
	if _, err = mgr.ListEvents(ctx, "scout", "primary", nil, nil, 1, "", google.WithPrivateProperty("campDemo", "connection-check")); err != nil {
		return err
	}
	if _, err = mgr.ListDriveFiles(ctx, "scout", "trashed = false and name = 'Camp Google connection check'", 1, ""); err != nil {
		return err
	}
	fmt.Println("Connected to Gmail, Calendar and Drive")
	return nil
}

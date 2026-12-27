package main

import (
	"bytes"
	"compress/zlib"
	"errors"
	"io"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

const receiptMaxBytes = 2 << 20
const receiptMaxText = 8192

var errReceipt = errors.New("receipt source unavailable or unsupported")
var pdfPages = regexp.MustCompile(`/Type\s*/Page(?:\s|/|>>)`)
var pdfDanger = regexp.MustCompile(`(?i)/(JavaScript|JS|OpenAction|AA|Launch|EmbeddedFile|RichMedia|Encrypt|URI|ObjStm|XFA)\b`)
var pdfStreams = regexp.MustCompile(`(?s)(<<[^<>]{0,1000}>>)\s*stream\r?\n(.*?)\r?\nendstream`)
var pdfText = regexp.MustCompile(`(?s)BT\b(.*?)\bET`)
var pdfLiteral = regexp.MustCompile(`\(([^()\\]*(?:\\.[^()\\]*)*)\)`)
var receiptTotal = regexp.MustCompile(`(?mi)^\s*(?:grand total|total|amount paid)\s*:?\s*(USD|EUR|GBP|CAD|AUD)\s+([0-9]{1,9})[.]([0-9]{2})\s*$`)
var receiptDate = regexp.MustCompile(`(?mi)^\s*date\s*:\s*(\d{4}-\d{2}-\d{2})\s*$`)
var receiptVendor = regexp.MustCompile(`(?mi)^\s*(?:vendor|merchant)\s*:\s*([^\r\n]{1,120})\s*$`)

type receiptFields struct {
	Vendor    string `json:"vendor,omitempty"`
	Date      string `json:"date,omitempty"`
	Total     int64  `json:"total_minor,omitempty"`
	Currency  string `json:"currency,omitempty"`
	Exception string `json:"exception,omitempty"`
	Text      string `json:"text,omitempty"`
}

// This parser handles a small text-only PDF subset. It never renders, evaluates
// actions, opens links or sends a document to a model. Other PDFs need review.
func receiptText(data []byte, mime string) (string, error) {
	if len(data) == 0 || len(data) > receiptMaxBytes {
		return "", errReceipt
	}
	if mime == "text/plain" {
		if len(data) > receiptMaxText || !utf8.Valid(data) || bytes.IndexByte(data, 0) >= 0 {
			return "", errReceipt
		}
		return string(data), nil
	}
	if mime != "application/pdf" || !bytes.HasPrefix(data, []byte("%PDF-")) || pdfDanger.Match(data) {
		return "", errReceipt
	}
	pages := len(pdfPages.FindAll(data, 21))
	if pages == 0 || pages > 20 {
		return "", errReceipt
	}
	matches := pdfStreams.FindAllSubmatch(data, 65)
	if len(matches) == 0 || len(matches) > 64 {
		return "", errReceipt
	}
	var text strings.Builder
	for _, stream := range matches {
		part := stream[2]
		if bytes.Contains(stream[1], []byte("/Filter")) {
			if !bytes.Contains(stream[1], []byte("/FlateDecode")) || bytes.ContainsAny(stream[1], "[]") {
				return "", errReceipt
			}
			reader, err := zlib.NewReader(bytes.NewReader(part))
			if err != nil {
				return "", errReceipt
			}
			part, err = io.ReadAll(io.LimitReader(reader, receiptMaxText+1))
			reader.Close()
			if err != nil || len(part) > receiptMaxText {
				return "", errReceipt
			}
		}
		if len(part) > receiptMaxText {
			return "", errReceipt
		}
		for _, block := range pdfText.FindAllSubmatch(part, 128) {
			for _, literal := range pdfLiteral.FindAllSubmatch(block[1], 256) {
				value := strings.NewReplacer(`\(`, "(", `\)`, ")", `\\`, `\`, `\n`, " ", `\r`, " ").Replace(string(literal[1]))
				if text.Len()+len(value) > receiptMaxText {
					return "", errReceipt
				}
				text.WriteString(value)
				text.WriteByte('\n')
			}
		}
	}
	if text.Len() == 0 || !utf8.ValidString(text.String()) {
		return "", errReceipt
	}
	return text.String(), nil
}
func parseReceipt(data []byte, mime string) receiptFields {
	text, err := receiptText(data, mime)
	if err != nil {
		return receiptFields{Exception: "unsupported_or_unsafe_document"}
	}
	result := receiptFields{Text: text}
	total := receiptTotal.FindAllStringSubmatch(text, 2)
	if len(total) != 1 {
		result.Exception = "missing_or_ambiguous_amount"
		return result
	}
	whole, _ := strconv.ParseInt(total[0][2], 10, 64)
	fraction, _ := strconv.ParseInt(total[0][3], 10, 64)
	result.Total = whole*100 + fraction
	result.Currency = strings.ToUpper(total[0][1])
	date := receiptDate.FindStringSubmatch(text)
	vendor := receiptVendor.FindStringSubmatch(text)
	if len(date) != 2 || len(vendor) != 2 {
		result.Exception = "missing_vendor_or_date"
		return result
	}
	if _, err := time.Parse("2006-01-02", date[1]); err != nil {
		result.Exception = "invalid_date"
		return result
	}
	result.Date = date[1]
	result.Vendor = strings.TrimSpace(vendor[1])
	return result
}

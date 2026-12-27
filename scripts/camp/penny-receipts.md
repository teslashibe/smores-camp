# Penny receipt candidates

Books setup offers Collect receipt candidates and Review receipt candidates in Mac Staging. Collection is explicit and local. It starts no schedule, model call, OCR service or ledger write.

The helper reads only direct children of the designated local folder and Penny’s current S2 Gmail receipt filters or Drive folders. These are app filters layered over Google’s broader OAuth grant. Local files use a rooted filesystem handle, refuse symlinks and special files, and have their bytes checked again before a cached preview opens. Google source membership and grant version are checked before and after reads. Preview and original-source requests check authorization again. Removing Google access hides Google-only records and blocks cached previews, while the selected local folder remains usable.

Identical bytes have one SHA256 identity within a business and retain separate original references. Equal amounts do not merge distinct files. Raw files are not cached or sent to models. Private metadata and bounded text previews stay in owner-only helper storage, scoped by roster context, teammate, work directory and business. Collection and list responses omit document text. Every receipt and preview is marked untrusted. File content cannot select a tool, program or URL. Original links are constructed from validated source IDs, never document text or provider-supplied links, and opening requires a separate user action.

## API for matching, routines and review

Native callers use `camp.pennyReceipts.collect()`, `.list(offset)`, `.preview(receiptID, referenceIndex)` and `.open()`. Bindings come from `camp.pennyBooks.read()`. Async results are discarded if the business, source assignment or roster context changes. The user must confirm the period and lookback before collection.

The restricted process route is `openwork-google receipts`, with one JSON object on stdin and one JSON result on stdout. It supports:

```
{
  "action": "configure | collect | list | preview | source",
  "scope": "the current roster context",
  "member": "Penny's current member id",
  "directory": "/the/member/workspace",
  "business": "the selected local business id",
  "folder": "/the/explicitly/chosen/receipt/folder",
  "period": "2026-12",
  "lookback": 30,
  "account": "optional S2 Google account email",
  "version": "optional S2 assignment version",
  "receipt": "optional byte SHA256 for preview/source",
  "reference": 0,
  "offset": 0
}
```

Configure persists the exact binding and selected sources. Other actions must match it. The Google account and version must both be present or both absent. Local collection needs no Google grant. Generic native finance tokens are never used.

Collection returns `{ business, receipts, next_offset, total_visible, candidates_read, coverage, exceptions }`. List returns the first five fields, in pages of at most 20 receipts. Use `next_offset` until zero. A receipt has `id`, `business`, `mime`, `bytes`, `untrusted`, `fields` and `references`. Fields contain optional vendor, date, total in integer minor units, currency and an exception code. References have kind local/gmail/drive, id, name, original reference index, and the source account/version. Gmail references also carry the attachment or inline part ID.

Preview returns bounded plain text with `untrusted: true`, the receipt’s metadata and the selected reference. Source returns a canonical Google URL or the explicitly selected local path only after another authorization check. Never use a stored reference as authorization. Do not open private cache paths or bypass this route when a preview fails.

## Bounds and coverage

A document is at most 2 MiB. The conservative PDF parser accepts only a text subset with at most 20 visible page objects, 64 bounded streams and 8 KiB extracted text. Stream decompression is bounded. It does not render PDF, evaluate JavaScript, launch attachments or fetch URLs. Unsupported, encrypted, action-bearing, image-only or complex PDFs become review exceptions. Plain UTF-8 text receipts are also supported. Extraction requires an unambiguous currency-prefixed total plus a labeled vendor and ISO date. Missing or ambiguous fields need review.

Each collection command has a 40-second deadline. It examines at most 101 local entries and reads at most 32 local files, up to 16 Gmail attachments and up to 32 total Google candidates from the first filtered pages. Initial lookback constrains local modification times and Google candidate queries. There are at most eight original references per receipt and 500 stored receipts per business. Source failures are reported separately.

`coverage` is deliberately `bounded_initial_batch`. This API does not establish complete folder/mailbox coverage or provide durable upstream collection cursors. Scheduled work must not label a business fully scanned or caught up from this response. Broader collection needs an explicit pagination/checkpoint extension. Repeated collection may repeat provider reads; byte identity prevents duplicate receipt persistence, not duplicate external work. Lists are live pages, not frozen posting reviews.

## Offline verification

Run the scripts with the repository’s pinned Go toolchain:

```
CAMP_TEST_GO=/path/to/go1.26.12 scripts/camp/penny-receipts.test.sh
node --test scripts/camp/penny-receipts.test.cjs scripts/camp/penny-setup.test.cjs scripts/camp/google-access.test.cjs
```

The Go script copies the helper and tests to a disposable local fixture, disables dependency downloads and runs the race detector. All provider calls are synthetic in-memory functions. Tests cover Gmail/Drive deduplication, distinct equal-total purchases, source revocation and relocation, cross-business access, local symlink replacement, document and decompression bounds, malformed actions/IDs, lookback filters, paged metadata and original link construction. JS tests exercise the production native adapter with synthetic services, including business changes during dialogs and revocation after preview.

No real account, grant, receipt, user file or app launch was used. Native picker/rendering and actual Google attachment acceptance remain supervisor checks.

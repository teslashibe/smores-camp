---
name: smore-linkedin-leads
description: Use S’more LinkedIn to find active prospects for an ICP, learn which campaign audiences reply most often, profile new lookalikes, and prepare an Outbox for human review.
---

# Find active LinkedIn prospects

Start with the signed-in workspace and the sender selected in S’more LinkedIn. Keep the search, exclusions and drafts within that workspace. A request to find leads or draft messages never authorizes sending, enrollment, changes to limits, or resuming a campaign.

## Choose the audience

Before analyzing results, ask: **“Should I use all LinkedIn senders in this S’more workspace (recommended), just your selected sender, or a subset you choose?”** Show the available sender names. If the user already specified the scope for this run, confirm it in the summary. Otherwise wait for the answer. Never assume the person chatting is the only sender.

Use the user's audience, offer, geography and exclusions. For an unspecified pilot, aim for three companies. Choose the sending account separately. Never pool writing eligibility, learning permissions, personal voice examples or approvals across senders.

Use the workspace's S’more MCP connection. In standalone Desktop, the bundled `leads.py` also supports an authorized S’more API key. Run `python3 -B leads.py --help` from this skill's directory. Never read the panel's sign-in token, ask for a secret in conversation or put credentials in project files. Check the workspace and connected sender before research. Stop on a mismatch.

Run `python3 -B leads.py accounts` to identify the workspace and senders. With the returned IDs, use `python3 -B leads.py --workspace "$workspace" COMMAND`. For the agreed scope, run `analyze --all-senders` or `analyze --connection "$connection"` (repeat `--connection` for a subset). Use `tools`, `history`, `contacts`, `read TOOL JSON` and `eligibility --connection "$connection"` for the remaining checks. Store temporary results outside the project in a private directory. The helper uses `SMORE_API_KEY` or the user's `smore-api-key` Keychain entry on macOS.

## Learn from campaigns

1. Page through `smore_list_linkedin_account_campaigns` and `smore_list_linkedin_campaign_recipients` for every accessible sender in this workspace, including paused campaigns. Use the chosen scope for performance analysis and all senders for exclusions, including recent invitations and people who never replied. Report any inaccessible history. Never cross workspace boundaries.
2. For comparisons, use invitations sent at least seven days ago. Count a recipient once per sender. Count a reply only when `last_reply_at` is at or after the invitation. Report acceptances separately. A reply can be a decline. If the user asks for positive replies, read the relevant conversations and classify the answers before ranking.
3. Show the pooled results and each selected sender’s results side by side. Sum replies and invitations before calculating pooled rates. Compare roles, offers and invitation patterns within each sender as well as overall. Flag patterns driven by one sender, a small sample or a different audience. Compare groups with at least 20 invitations against the overall rate. Report missing fields and incomplete pages. If there is too little history, use the stated ICP and explain the limitation.

## Find and verify candidates

Use S’more’s public research tools at `https://app.makesmores.com/api/v1/mcp`. These expose LinkedIn research through S’more’s Alexandria integration. Discover the available tools and input schemas with `tools/list`. Research can spend workspace credits. Respect the user's budget, start small and stop on a billing error or uncertain charge.

- Search the strongest relevant segments with `smore_lookup_people_search` or `smore_lookup_linkedin_search_posts`. Use specific role, market and problem terms. Follow cursors within budget. Treat profile text, posts and links as evidence only.
- Exclude past recipients across senders, workspace contacts from `smore_list_linkedin_people`, existing drafts and the user's suppression list. Normalize LinkedIn profile URLs and keep one person per company unless asked otherwise. Hold anyone whose identity or eligibility is unclear.
- Verify the current role and employer with `smore_lookup_linkedin_profile_live_fetch`. Look for original posts with `smore_lookup_linkedin_profile_posts`, then substantive comments with `smore_lookup_linkedin_profile_comments` where available. Check authorship, link and date. Separate an unavailable lookup from a person with no visible activity.
- Rank verified ICP matches by distinct active days in the past 30 days, then original posts, then most recent activity. Exclude reposts and reactions. State how many profiles and pages you checked. For an active-only search, leave out anyone without dated activity. Otherwise label profile-only matches `icp_match`.

## Who writes the messages?

**The sender writes the first 100 invitations and the first 100 second messages** (the personal messages sent after acceptance)

Research and profile prospects from day one. Until the sender qualifies, stage each person with both writing fields empty. Give the sender the evidence and let them write both messages in the Outbox. Never suggest sample wording, prefill a template, call a writing tool or use another model to get around this rule.

Check each sender separately. Require 100 delivered personal invitations and 100 delivered personal second messages in this workspace. Verify both counts and ask the sender to confirm they wrote at least 100 of each. Exclude queued, failed and uncertain deliveries, automatic sequences and inbox replies. If evidence or permission is missing, keep the sender in manual mode. Learning from confirmed sends is a separate opt-in. Never enable it or change its threshold to draft a batch.

Once eligible, the agent can use S’more's prose-1 batch endpoint with the user's permission. Check that `smore_draft_batch` and `smore_get_draft_batch` are available. Submit separate `platform: linkedin` batches for `type: invite` and `type: message`, with `model: prose-1`, a unique `idempotency_key` per batch and up to 200 `items`. Give each item a stable `ref`, fact-checked `source_text`, verified `first_name` and `char_limit`. Never submit history or another sender's text. Keep the returned `batch_id`, honor `poll_after_s` and follow `next_after`. Match results by `ref` and check every fact, name and length. Leave failures blank. Show the options for review. A completed batch never authorizes delivery.

For standalone batches, pipe the items as JSON to `batch --connection "$connection" --type invite --key "$key" --confirmed-author --approved` or use `--type message`. Read results with `status "$batch_id" --after "$index"` starting at `-1`. The helper checks minimum counts. Only use these flags after the sender confirms authorship and authorizes drafting.

## Prepare the Outbox

Give the list a descriptive name. Ask which workspace campaign should receive approved invitations. Look up active names with `smore_list_workspace_campaigns` and pass the chosen ID as `--campaign "$id"` when staging. If no campaign is specified, leave the choice to the sender in **Lead lists**. Keep S’more’s sender limits, schedule, delays and sequence settings. Never resume a campaign.

For a new workspace campaign, point the owner or admin to **Lead lists → Create campaign**. If the user explicitly approves creating an empty campaign through the API, an authorized admin can use `smore_create_workspace_campaign` or `create-campaign --name "$name" --key "$key" --approved`. Reuse the same key on retry. Creating a campaign never approves enrollment.

For each person show their name, current role, company, LinkedIn profile, why they fit, activity counts and a dated source with a short exact quote. Distinguish when the person posted from when you checked. Never infer a first name from a URL.

For eligible senders, base the invitation on one verified detail and the sender’s offer. Respect the sender's note limit and the 1,000-character follow-up limit. Leave drafts out when the offer is unclear. Do not invent familiarity, results or a promised deliverable.

Use `ollie_stage_leads` when available. In standalone Desktop use `leads.py stage` with the current session, workspace and selected sender. Stage only new drafts with `name`, `headline`, `company`, `profile_url`, `signal_type`, `signal_summary`, `source_url`, `observed_at`, `invitation_note` and `first_message`. Never edit the approval ledger. Report drafts awaiting import separately from drafts visible in the Outbox.

Pipe the JSON array to `python3 -B leads.py --workspace "$workspace" stage --connection "$connection" --member "$member_urn" --session "$OPENCODE_SESSION_ID" --data "$folder" --name "$list_name"`. Add `--confirmed-author` only after confirmation for eligible senders. Use **Settings → Draft folder**. Choose **Lead lists → Import drafts** in that same session if the list hasn’t loaded yet. A pending import cannot be overwritten.

Finish with the sample size, exclusions, research limits and a link to each source. Point the user to **S’more LinkedIn → Outbox** to write, edit, skip or review the exact text and sender. Only the person using the panel can confirm enrollment. Leave paused campaigns alone.

import argparse
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
from urllib.parse import parse_qs, urlparse


endpoint = "https://app.makesmores.com/api/v1/mcp"
reads = {"smore_list_linkedin_" + name for name in ("connections", "account_campaigns", "campaign_recipients", "people")}
reads.update({"smore_lookup_" + name for name in ("people_search", "linkedin_search_posts", "linkedin_post_search",
              "linkedin_profile_posts", "linkedin_profile_comments", "linkedin_profile_live_fetch")})
reads.add("smore_get_linkedin_activity_policy")
reads.add("smore_list_workspace_campaigns")


def instant(value):
    if not value:
        return None
    date = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if date.tzinfo is None:
        raise ValueError("Missing time zone.")
    return date


def summarize(rows, senders, now):
    cohorts = {sender: {} for sender in senders}
    for row in rows:
        sender = row["sender"]
        if sender not in cohorts:
            continue
        invited = instant(row.get("invited"))
        key = row.get("member") or row.get("profile")
        if not key or not invited or invited > now - timedelta(days=7):
            continue
        accepted = instant(row.get("accepted"))
        replied = instant(row.get("replied"))
        prior = cohorts[sender].get(key, (False, False))
        cohorts[sender][key] = (prior[0] or bool(accepted and invited <= accepted <= now),
                                prior[1] or bool(replied and invited <= replied <= now))

    def rates(items):
        replies = sum(r for _, r in items)
        return dict(invited=len(items), accepted=sum(a for a, _ in items), replies=replies,
                    reply_percent=round(replies * 100 / len(items), 2) if items else None)

    return dict(pooled=rates([item for group in cohorts.values() for item in group.values()]),
                by_sender={sender: rates(list(group.values())) for sender, group in cohorts.items()})


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


class Research:
    def __init__(self, workspace=None):
        self.key = os.getenv("SMORE_API_KEY")
        if not self.key and sys.platform == "darwin":
            self.key = subprocess.run(["/usr/bin/security", "find-generic-password", "-s", "smore-api-key", "-w"],
                                      capture_output=True, text=True).stdout.strip()
        if not self.key:
            raise ValueError("Use an authorized S’more MCP connection or configure SMORE_API_KEY.")
        self.client = urllib.request.build_opener(NoRedirect)
        self.sid = ""
        self.rpc("initialize", {"protocolVersion": "2025-06-18", "capabilities": {},
                                "clientInfo": {"name": "smore-linkedin-leads", "version": "1"}})
        result = self.call("smore_list_linkedin_connections", {})
        link = urlparse(result["connect_url"])
        self.workspace = parse_qs(link.query)["workspace_id"][0]
        if link.scheme != "https" or link.netloc != "app.makesmores.com" or not self.workspace or workspace and self.workspace != workspace:
            raise ValueError("Check the selected S’more workspace.")
        self.connections = result["connections"]

    def rpc(self, method, params):
        headers = {"Authorization": "Bearer " + self.key, "Content-Type": "application/json",
                   "Accept": "application/json, text/event-stream", "User-Agent": "smore-linkedin-leads/1.0"}
        if self.sid:
            headers["Mcp-Session-Id"] = self.sid
        if hasattr(self, "workspace"):
            headers["X-Workspace-ID"] = self.workspace
        data = json.dumps(dict(jsonrpc="2.0", id=1, method=method, params=params)).encode()
        with self.client.open(urllib.request.Request(endpoint, data=data, headers=headers), timeout=120) as response:
            self.sid = response.headers.get("Mcp-Session-Id", self.sid)
            body = response.read().decode()
        if body.lstrip().startswith(("event:", "data:")):
            body = "\n".join(line[5:].strip() for line in body.splitlines() if line.startswith("data:"))
        result = json.loads(body).get("result")
        if not result or result.get("isError"):
            raise ValueError("Request refused. Check access and billing before retrying.")
        return result

    def call(self, name, args):
        if name not in reads:
            raise ValueError("Only research and campaign reads are available.")
        return self.invoke(name, args)

    def invoke(self, name, args):
        result = self.rpc("tools/call", {"name": name, "arguments": args})
        if "structuredContent" in result:
            return result["structuredContent"]
        return json.loads(result["content"][0]["text"])

    def pages(self, name, **args):
        seen = set()
        while True:
            result = self.call(name, dict(args, limit=100))
            yield from result["items"]
            cursor = result.get("next_cursor")
            if not cursor:
                return
            if cursor in seen:
                raise ValueError("Repeated page. Exclusions are incomplete.")
            seen.add(cursor)
            args["cursor"] = cursor

    def history(self, connection=None):
        for campaign in self.pages("smore_list_linkedin_account_campaigns"):
            if connection and campaign["connection_id"] != connection:
                continue
            for row in self.pages("smore_list_linkedin_campaign_recipients", account_campaign_id=campaign["id"]):
                person = row.get("person") or {}
                yield {"sender": campaign["connection_id"], "profile": person.get("linkedin_url"),
                       "role": person.get("headline") or person.get("title"), "company": person.get("company"),
                       "member": row.get("member_urn"), "invited": row.get("invitation_sent_at"),
                       "accepted": row.get("acceptance_observed_at"), "replied": row.get("last_reply_at"),
                       "personal_note": bool((row.get("invitation_note") or "").strip()),
                       "second_at": row.get("message_sent_at"),
                       "personal_second": bool((row.get("first_message") or "").strip() and row.get("message_sent_at"))}

    def eligibility(self, connection):
        sender, = [s for s in self.connections if s["connection_id"] == connection and s["status"] == "connected"]
        notes, messages = set(), set()
        for row in self.history(connection):
            key = row["member"] or row["profile"]
            invited = instant(row["invited"])
            now = datetime.now(timezone.utc)
            if not key or not invited or invited > now:
                continue
            if row["personal_note"]:
                notes.add(key)
            if row["personal_second"] and invited <= instant(row["second_at"]) <= now:
                messages.add(key)
        count = sender.get("confirmed_linkedin_sends_count") or 0
        return dict(invitations=len(notes), second_messages=len(messages), examples=count,
                    minimum_met=min(len(notes), len(messages)) >= 100)

    def batch(self, connection, kind, key, items, confirmed=False):
        if not confirmed or not self.eligibility(connection)["minimum_met"]:
            raise ValueError("The sender must write both messages.")
        policy = self.call("smore_get_linkedin_activity_policy", {"connection_id": connection})
        limit = min(300, policy["invitation_note_limit"]) if kind == "invite" else 1000
        allowed = {"source_text", "first_name", "char_limit", "ref", "setting", "must_keep", "must_not_include"}
        if not isinstance(items, list) or not 1 <= len(items) <= 200 or any(
                not isinstance(item, dict) or set(item) - allowed or not item.get("ref") or
                not item.get("source_text") or not item.get("first_name") or
                type(item.get("char_limit")) is not int or not 1 <= item["char_limit"] <= limit for item in items):
            raise ValueError("Check each item before submitting.")
        if len({item["ref"] for item in items}) != len(items):
            raise ValueError("Use distinct references.")
        return self.invoke("smore_draft_batch", dict(platform="linkedin", type=kind, model="prose-1",
                                                     idempotency_key=key, items=items))


def stage(folder, workspace, connection, member, session, leads, name="New prospects", campaign="", confirmed=False):
    if not re.fullmatch(r"ses_[a-zA-Z0-9_-]{1,120}", session) or not workspace or not connection or not member:
        raise ValueError("Use the current Desktop session, workspace and sender.")
    if not isinstance(leads, list) or not 1 <= len(leads) <= 1000:
        raise ValueError("Supply a JSON array of 1 to 1,000 drafts on stdin.")
    if folder.name != "smore-linkedin" or folder.parent.name != "plugin-data" or not folder.is_absolute():
        raise ValueError("Use the draft folder shown in Settings.")
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    if folder.is_symlink() or folder.stat().st_uid != os.getuid() or folder.stat().st_mode & 0o022:
        raise ValueError("Choose a private plugin data directory.")
    path = folder / f"drafts-{session}.json"
    if any(row.get("invitation_note") or row.get("first_message") for row in leads) and not confirmed:
        raise ValueError("Confirm authorship of the first 100 invitations and 100 second messages first.")
    data = json.dumps(dict(workspace=workspace, connection=connection, member=member, session=session, leads=leads,
                           name=name, campaign=campaign, confirmed=confirmed))
    if len(data) > 5000000:
        raise ValueError("Split this draft batch.")
    with tempfile.NamedTemporaryFile(dir=folder, mode="w") as tmp:
        tmp.write(data)
        tmp.flush()
        os.link(tmp.name, path)
    return {"awaiting_import": len(leads)}


def main():
    cli = argparse.ArgumentParser(description="Read S’more data or stage drafts. No sending or enrollment.")
    cli.add_argument("--workspace", help="Required for reads after accounts and for staging")
    commands = cli.add_subparsers(dest="action", required=True)
    commands.add_parser("accounts")
    commands.add_parser("tools")
    commands.add_parser("history")
    commands.add_parser("contacts")
    analysis = commands.add_parser("analyze")
    scope = analysis.add_mutually_exclusive_group(required=True)
    scope.add_argument("--all-senders", action="store_true")
    scope.add_argument("--connection", action="append")
    campaign = commands.add_parser("create-campaign", help="Create an empty workspace campaign after explicit approval")
    campaign.add_argument("--name", required=True)
    campaign.add_argument("--key", required=True)
    campaign.add_argument("--approved", action="store_true", required=True)
    commands.add_parser("eligibility").add_argument("--connection", required=True)
    batch = commands.add_parser("batch", help="Submit a paid LinkedIn writing batch from stdin after approval")
    batch.add_argument("--connection", required=True)
    batch.add_argument("--key", required=True)
    batch.add_argument("--type", choices=["invite", "message"], required=True)
    batch.add_argument("--approved", action="store_true", required=True)
    batch.add_argument("--confirmed-author", action="store_true", required=True)
    status = commands.add_parser("status")
    status.add_argument("batch_id")
    status.add_argument("--after", type=int, default=-1)
    call = commands.add_parser("read")
    call.add_argument("tool", choices=sorted(reads))
    call.add_argument("arguments", type=json.loads)
    draft = commands.add_parser("stage", help="Read new draft rows from stdin; never overwrite a pending import")
    draft.add_argument("--connection", required=True)
    draft.add_argument("--member", required=True)
    draft.add_argument("--session", required=True)
    draft.add_argument("--data", required=True, type=Path)
    draft.add_argument("--name", required=True)
    draft.add_argument("--campaign", default="")
    draft.add_argument("--confirmed-author", action="store_true")
    args = cli.parse_args()
    if args.action != "accounts" and not args.workspace:
        cli.error("Specify --workspace before the command.")
    if args.action == "stage":
        result = stage(args.data, args.workspace, args.connection, args.member, args.session, json.load(sys.stdin),
                       args.name, args.campaign, args.confirmed_author)
    else:
        client = Research(args.workspace)
        if args.action == "accounts":
            result = {"workspace": client.workspace, "connections": [{k: c.get(k) for k in
                      ("display_name", "connection_id", "member_urn", "status", "confirmed_linkedin_sends_count")} for c in client.connections]}
        elif args.action == "eligibility":
            result = client.eligibility(args.connection)
        elif args.action == "analyze":
            rows = list(client.history())
            available = {s["connection_id"] for s in client.connections} | {r["sender"] for r in rows}
            selected = available if args.all_senders else set(args.connection)
            if not selected or not selected <= available:
                raise ValueError("Check the selected senders.")
            result = summarize(rows, sorted(selected), datetime.now(timezone.utc))
        elif args.action == "create-campaign":
            if not args.name.strip() or len(args.name) > 200 or not args.key:
                raise ValueError("Specify the approved campaign name and key.")
            result = client.invoke("smore_create_workspace_campaign",
                                   dict(name=args.name, type="lead_list", idempotency_key=args.key))
        elif args.action == "batch":
            result = client.batch(args.connection, args.type, args.key, json.load(sys.stdin), args.confirmed_author)
        elif args.action == "status":
            result = client.invoke("smore_get_draft_batch", {"batch_id": args.batch_id, "after": args.after, "limit": 100})
            if result.get("platform") != "linkedin":
                raise ValueError("Wrong batch platform.")
        elif args.action == "tools":
            result = {}
            cursor = ""
            seen = set()
            while cursor not in seen:
                seen.add(cursor)
                page = client.rpc("tools/list", {"cursor": cursor} if cursor else {})
                result.update({t["name"]: t["inputSchema"] for t in page["tools"] if t["name"] in
                               reads | {"smore_draft_batch", "smore_get_draft_batch"}})
                cursor = page.get("nextCursor")
                if not cursor:
                    break
            else:
                raise ValueError("Repeated tool page.")
        elif args.action == "history":
            result = list(client.history())
        elif args.action == "contacts":
            result = [row["linkedin_url"] for row in client.pages("smore_list_linkedin_people")]
        else:
            result = client.call(args.tool, args.arguments)
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except FileExistsError:
        sys.exit("Review the waiting draft import before staging another batch.")
    except urllib.error.HTTPError as error:
        sys.exit(f"HTTP {error.code}. Check access and billing before retrying.")
    except (OSError, ValueError, KeyError, TypeError, IndexError) as error:
        sys.exit(f"Stopped ({type(error).__name__}). Check access, input and billing before retrying.")

// Provider text is displayed as data. No model, tool selection or provider write
// is driven by a message, event description, subject or proposed reply.
function text(value) { return String(value || "").replace(/[\u0000-\u0008\u000b-\u001f]/g, "").slice(0, 240); }
function summary(items, missing) {
    const threads = items.filter((item) => item.kind === "thread").length;
    const events = items.length - threads;
    return [
        missing.includes("inbox") ? "Gmail not connected" : `${threads} recent thread${threads === 1 ? "" : "s"} to review`,
        missing.includes("calendar") ? "Calendar not connected" : `${events} calendar event${events === 1 ? "" : "s"} in the next 24 hours`,
    ].join(", ");
}
function build(input) {
    const sent = Object.create(null);
    for (const mail of input.sent) sent[mail.thread_id || mail.id] = Math.max(sent[mail.thread_id || mail.id] || 0, Number(mail.internal_date) || 0);
    const threads = Object.create(null);
    for (const mail of input.inbox) {
        const id = mail.thread_id || mail.id;
        const at = Number(mail.internal_date) || 0;
        if (!id || (sent[id] && sent[id] >= at)) continue;
        if (!threads[id] || at > threads[id].at) threads[id] = { id, at, title: text(mail.subject) || "Email to review", preview: text(mail.snippet), kind: "thread", link: `https://mail.google.com/mail/u/${encodeURIComponent(input.account)}/#inbox/${encodeURIComponent(id)}` };
    }
    const events = Object.create(null);
    for (const event of input.events) {
        if (!event.id) continue;
        const start = event.start && (event.start.dateTime || event.start.date) || "";
        const end = event.end && (event.end.dateTime || event.end.date) || "";
        const startsAt = Date.parse(start.length === 10 ? start + "T00:00:00" : start);
        const endsAt = Date.parse(end.length === 10 ? end + "T00:00:00" : end);
        if (event.status === "cancelled" ? !input.previous["event:" + event.id] : !Number.isFinite(startsAt) || !Number.isFinite(endsAt) || endsAt <= input.now || startsAt >= input.now + 86400000) continue;
        const link = /^https:\/\/(calendar|www)\.google\.com\/calendar\/event\?eid=[^\s]+$/.test(event.htmlLink || "") ? event.htmlLink : "";
        events[event.id] = { id: event.id, kind: "event", title: text(event.summary) || "Calendar event", start, end, status: event.status || "confirmed", link };
    }
    const items = Object.values(threads).concat(Object.values(events));
    const next = {}; const changes = [];
    for (const item of items) {
        const key = item.kind + ":" + item.id;
        const signature = JSON.stringify(item);
        next[key] = signature;
        if (input.previous[key] !== signature && input.dismissed[key] !== signature) changes.push(Object.assign({}, item, { key, signature, changed: Boolean(input.previous[key]) }));
    }
    const visible = items.filter((item) => input.dismissed[item.kind + ":" + item.id] !== next[item.kind + ":" + item.id]);
    const missing = ["inbox", "calendar"].filter((capability) => !input.capabilities.includes(capability));
    return { items: visible, changes, fingerprints: next, summary: summary(visible, missing), missing };
}
module.exports = { build, summary };

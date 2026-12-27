// Provider text is displayed as data. No model, tool selection or provider write
// is driven by a message, event description, subject or proposed reply.
function text(value) { return String(value || "").replace(/[\u0000-\u0008\u000b-\u001f]/g, "").slice(0, 240); }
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
        events[event.id] = { id: event.id, kind: "event", title: text(event.summary) || "Calendar event", start, end, status: event.status || "confirmed", link: /^https:\/\/calendar\.google\.com\/calendar\//.test(event.htmlLink || "") ? event.htmlLink.slice(0, 2000) : "https://calendar.google.com/calendar/u/0/r" };
    }
    const items = Object.values(threads).concat(Object.values(events));
    const next = {}; const changes = [];
    for (const item of items) {
        const key = item.kind + ":" + item.id;
        const signature = JSON.stringify(item);
        next[key] = signature;
        if (input.previous[key] !== signature && input.dismissed[key] !== signature) changes.push(Object.assign({}, item, { key, signature, changed: Boolean(input.previous[key]) }));
    }
    return { items: items.filter((item) => input.dismissed[item.kind + ":" + item.id] !== next[item.kind + ":" + item.id]), changes, fingerprints: next, summary: `${Object.keys(threads).length} recent thread${Object.keys(threads).length === 1 ? "" : "s"} to review, ${Object.keys(events).length} calendar event${Object.keys(events).length === 1 ? "" : "s"} in the next 24 hours`, missing: ["inbox", "calendar"].filter((capability) => input.capabilities.indexOf(capability) < 0) };
}
module.exports = { build };

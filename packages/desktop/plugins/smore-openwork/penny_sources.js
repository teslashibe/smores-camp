// Business-local setup choices are not grants. Finance authorization remains in
// the first-party browser session until native finance consent is supported.
const PROVIDERS = Object.freeze([
    { id: "quickbooks", name: "QuickBooks MCP", purpose: "Read the books for this company", note: "Use your own eligible Intuit AI app with Only my organization. A browser company grant and verified read access are required." },
    { id: "brex", name: "Brex", purpose: "Read card and cash activity" },
    { id: "rho", name: "Rho", purpose: "Read banking and card activity" },
    { id: "ramp", name: "Ramp", purpose: "Read card activity and supporting documents" },
    { id: "mercury", name: "Mercury", purpose: "Read bank account activity" },
    { id: "google", name: "Google receipts", purpose: "Read only the Gmail receipt sources and Drive folders you choose" },
]);
const EMPTY = Object.freeze({ businesses: [], active: "" });

function normalize(value) {
    if (!value || !Array.isArray(value.businesses)) return { businesses: [], active: "" };
    const businesses = value.businesses.filter((b) => b && typeof b.id === "string" && typeof b.name === "string" && b.name.trim() && b.sources && typeof b.sources === "object").map((b) => ({
        id: b.id, name: b.name.slice(0, 120), folder: typeof b.folder === "string" ? b.folder : "", period: period(b.period) ? b.period : "",
        lookback: [30, 90, 365].includes(b.lookback) ? b.lookback : 0, paused: b.paused === true,
        sources: Object.fromEntries(PROVIDERS.map((p) => [p.id, choice(b.sources[p.id])])),
    }));
    return { businesses, active: businesses.some((b) => b.id === value.active) ? value.active : businesses[0]?.id || "" };
}
function choice(value) {
    if (!value || !["selected", "skipped"].includes(value.choice)) return { choice: "skipped" };
    return { choice: value.choice, account: typeof value.account === "string" ? value.account : "", version: typeof value.version === "string" ? value.version : "" };
}
function period(value) { return typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value); }
function create(id, name) {
    const clean = typeof name === "string" && name.trim();
    if (!id || !clean || clean.length > 120) return null;
    return { id, name: clean, folder: "", period: "", lookback: 0, paused: false, sources: Object.fromEntries(PROVIDERS.map((p) => [p.id, { choice: "skipped" }])) };
}
function source(provider, business, google) {
    const picked = business.sources[provider.id];
    if (provider.id !== "google") return { status: "Unavailable", canConnect: false, line: "Authenticated browser setup and verified provider reads are not available in this build" };
    if (!google) return { status: "Unavailable", canConnect: false, line: "Google receipt setup requires Camp Staging on this Mac" };
    if (picked.choice !== "selected") return { status: "Connect", canConnect: true, line: provider.purpose };
    if (!picked.version || picked.version !== google.version || picked.account !== google.account || !google.authorized) return { status: "Reconnect", canConnect: true, line: "Choose receipt access for this business again" };
    if (business.paused) return { status: "Paused", canConnect: true, line: "Saved receipt choices, automatic collection is paused" };
    return { status: "Limited", canConnect: true, line: google.ready ? "Receipt access is connected, receipt coverage must be checked separately" : "Receipt access is saved, the local Google connector is not ready" };
}
module.exports = { PROVIDERS, EMPTY, normalize, create, period, source };

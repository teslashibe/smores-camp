const ledger = require("./penny_ledger");
function install(camp, options) {
    if (camp.forced || !camp.pennyBooks) return;
    const opts = options || {};
    const ctx = camp.ctx;
    const System = ctx.GetService("System");
    const Dialog = ctx.GetService("Dialog");
    const now = opts.now || (() => Date.now());
    let disposed = false;
    function current() {
        const books = camp.pennyBooks.read();
        const member = camp.team.roster.read().members.find((m) => m.preset === "penny");
        return !disposed && books.business && member ? { scope: books.scope, business: books.business.id, period: books.business.period, member: member.id, directory: member.directory, ownerSessionId: member.sessionId } : null;
    }
    function same(binding) { const actual = current(); return actual && ["scope", "business", "period", "member", "directory", "ownerSessionId"].every((key) => actual[key] === binding[key]); }
    async function permission(binding) {
        const bridge = opts.bridge || camp.financeRead;
        if (!same(binding) || !bridge || typeof bridge.authorize !== "function" || typeof bridge.read !== "function") return null;
        const grant = await Promise.resolve().then(() => bridge.authorize(binding)).catch(() => null);
        if (!same(binding) || !grant || grant.kind !== "native-finance-read" || typeof grant.id !== "string" || !grant.id || typeof grant.version !== "string" || !grant.version || typeof grant.company !== "string" || !grant.company || !Number.isFinite(grant.expiresAt) || grant.expiresAt <= now() || !["scope", "business", "period"].every((key) => grant[key] === binding[key])) return null;
        return grant;
    }
    async function read() {
        const binding = current();
        if (!binding) return { available: false, reason: "Choose a business and period in Books setup" };
        const grant = await permission(binding);
        if (!grant) return { available: false, binding, reason: "Native finance read permission is unavailable, review receipts locally or use QuickBooks manually" };
        const bridge = opts.bridge || camp.financeRead;
        const data = await Promise.resolve().then(() => bridge.read({ ...binding, company: grant.company, permissionId: grant.id })).catch(() => null);
        const fresh = await permission(binding);
        if (!fresh || fresh.id !== grant.id || fresh.version !== grant.version || fresh.company !== grant.company || !data || typeof data.revision !== "string" || !data.revision || data.revision.length > 200) return { available: false, binding, reason: "Finance access or source evidence changed" };
        const expected = { scope: binding.scope, business: binding.business, company: grant.company, period: binding.period };
        let prepared;
        try { prepared = ledger.propose(data.input, expected); } catch (_) { return { available: false, binding, reason: "The finance snapshot does not match this company and period" }; }
        const categories = Array.isArray(data.categories) ? data.categories.slice(0, 1000).filter((a) => a && a.business === expected.business && a.company === expected.company && typeof a.id === "string" && a.id.length > 0 && a.id.length < 200 && typeof a.name === "string" && a.name.length <= 200 && /^[A-Z]{3}$/.test(a.currency)).map((a) => ({ id: a.id, name: a.name, currency: a.currency, active: a.active === true, kind: a.kind === "expense" ? "expense" : "unsupported" })) : [];
        return { available: true, binding: { ...binding, company: grant.company }, authority: { id: grant.id, version: grant.version, expiresAt: Math.min(grant.expiresAt, fresh.expiresAt) }, revision: data.revision, periodOpen: data.periodOpen === true, categories, prepared, posted: Array.isArray(data.posted) ? data.posted.slice(0, 500) : [], readAt: now() };
    }
    async function authorized(review) {
        if (!review?.binding || !review.authority || !same(review.binding)) return false;
        const grant = await permission(review.binding);
        return Boolean(grant && grant.id === review.authority.id && grant.version === review.authority.version && grant.company === review.binding.company);
    }
    async function receipt(review, id, index, source) {
        if (!await authorized(review) || !camp.pennyReceipts) return null;
        const known = review.prepared.evidence.receipts.find((r) => r.id === id);
        if (!known || !known.references.some((ref) => ref.index === index)) return null;
        const result = source ? await camp.pennyReceipts.source(id, index) : await camp.pennyReceipts.preview(id, index);
        return await authorized(review) ? result : null;
    }
    async function openOriginal(review, id, index) {
        const result = await receipt(review, id, index, true);
        if (!result) return false;
        if (result.path) { System.Reveal(result.path); return true; }
        if (typeof result.url === "string" && /^https:\/\/(mail|drive)\.google\.com\//.test(result.url)) { System.OpenExternal(result.url); return true; }
        return false;
    }
    async function manual() {
        const binding = current();
        if (!binding) return false;
        const name = camp.pennyBooks.read().business.name;
        const action = await Dialog.SelectAsync({ title: "Review in QuickBooks", body: "Choose the company matching “" + name + "” and period " + binding.period + " in QuickBooks\nReview inaccessible pending items there, then return to Camp and refresh the ledger\nYou can also use your existing Intuit QuickBooks connector in Claude and choose that company yourself\nCamp sends no data or commands to Claude, and returning here does not prove anything was posted", options: [{ value: "open", label: "Open QuickBooks" }, { value: "instructions", label: "Keep these instructions" }] });
        if (!same(binding)) return false;
        if (action === "open") System.OpenExternal("https://qbo.intuit.com/");
        return action === "open" || action === "instructions";
    }
    async function localReceipt(id) {
        const binding = current();if (!binding || !camp.pennyReceipts || !/^[a-f0-9]{64}$/.test(id)) return false;
        let found=null,offset=0;
        for(let page=0;page<25;page++){
            const listed=await camp.pennyReceipts.list(offset);if(!same(binding)||!listed||listed.business!==binding.business)return false;
            found=listed.receipts.find((r)=>r.id===id);if(found)break;offset=listed.next_offset;if(!offset)break;
        }
        if(!found){await Dialog.AlertAsync({title:"Receipt unavailable",body:"Check the current business and receipt source permission"});return false;}
        const choice=await Dialog.SelectAsync({title:"Choose the receipt original",options:found.references.map((r)=>({value:String(r.index),label:r.kind+" · "+r.name}))});
        if(choice===null||choice===undefined||!same(binding))return false;
        const index=Number(choice);if(!found.references.some((r)=>r.index===index))return false;
        const preview=await camp.pennyReceipts.preview(id,index);if(!preview||!same(binding))return false;
        const open=await Dialog.ConfirmAsync({title:"Receipt evidence",body:"Untrusted document text\n\n"+(preview.text||"No safe text was extracted"),confirmLabel:"Open original",cancelLabel:"Back"});
        if(!open||!same(binding))return true;
        const source=await camp.pennyReceipts.source(id,index);if(!source||!same(binding))return false;
        if(source.path){System.Reveal(source.path);return true;}
        if(typeof source.url==="string"&&/^https:\/\/(mail|drive)\.google\.com\//.test(source.url)){System.OpenExternal(source.url);return true;}
        return false;
    }
    const api = { current, read, authorized, receipt: (review, id, index) => receipt(review, id, index, false), openOriginal, manual, localReceipt };
    camp.pennyEvidence = api;
    ctx.Disposing.Connect(() => { disposed = true; });
    return api;
}
module.exports = { install };

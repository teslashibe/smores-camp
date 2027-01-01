function builtin(name, label, actions) {
    const sourceID = "opencode.tool." + name;
    return { id: name, kind: "plugin", origin: "builtin", sourceID, name: sourceID, tool: name, version: "2.6.7", label, actions };
}

function google(access, tool, label) {
    return {
        id: "google-" + access, kind: "mcp", origin: "connector", sourceID: "camp-google", version: "0.0.5-rc.5",
        name: "camp-scout-google", tool, access, label, actions: [access],
    };
}

function validRelPath(value) {
    if (typeof value !== "string" || !value || value.length > 256 || /[\u0000-\u001f\\:]/.test(value)) return false;
    if (value.startsWith("/") || value.endsWith("/")) return false;
    return value.split("/").every((part) => part && part !== "." && part !== "..");
}

function toList(value) {
    if (Array.isArray(value)) return value.slice();
    if (value && typeof value === "object" && Number.isInteger(value.length) && value.length >= 0) {
        const out = [];
        for (let i = 0; i < value.length; i++) {
            if (!Object.prototype.hasOwnProperty.call(value, String(i))) return null;
            out.push(value[i]);
        }
        return out;
    }
    return null;
}

function pluginSkill({ id, pluginId, version = "1.0.0", label, actions = ["campaigns"], path = "skills/" + id, files, embedded }) {
    if (typeof id !== "string" || !/^[a-z][a-z0-9-]{0,63}$/.test(id)) throw new Error("Invalid skill id");
    if (typeof pluginId !== "string" || !/^smore-[a-z][a-z0-9-]{0,63}$/.test(pluginId)) throw new Error("Invalid skill pluginId");
    if (typeof version !== "string" || !version.trim() || typeof label !== "string" || !label.trim()) throw new Error("Invalid skill metadata");
    if (!validRelPath(path)) throw new Error("Invalid skill path");
    const actionList = toList(actions);
    if (!actionList || !actionList.length || actionList.some((a) => typeof a !== "string" || !a.trim())) {
        throw new Error("Invalid skill actions");
    }
    if (!files || typeof files !== "object" || Array.isArray(files)) throw new Error("Invalid skill files");
    const keys = Object.keys(files);
    if (!keys.length || !Object.prototype.hasOwnProperty.call(files, "SKILL.md")) throw new Error("Skill requires SKILL.md");
    for (const rel of keys) {
        if (!validRelPath(rel) || typeof files[rel] !== "string" || !/^[0-9a-f]{64}$/.test(files[rel])) {
            throw new Error("Invalid skill file hash");
        }
    }
    let frozenEmbedded = null;
    if (embedded !== undefined) {
        if (!embedded || typeof embedded !== "object" || Array.isArray(embedded)) throw new Error("Invalid embedded skill files");
        for (const rel of Object.keys(embedded)) {
            if (!Object.prototype.hasOwnProperty.call(files, rel) || typeof embedded[rel] !== "string" || !/^[A-Za-z0-9_-]*$/.test(embedded[rel])) {
                throw new Error("Invalid embedded skill payload");
            }
        }
        frozenEmbedded = Object.freeze({ ...embedded });
    }
    const frozenFiles = Object.freeze({ ...files });
    return Object.freeze({
        id, kind: "skill", origin: "plugin", pluginId, sourceID: pluginId, version,
        name: id, tool: "skill", label, actions: Object.freeze(actionList), path,
        memberPath: ".opencode/skills/" + id + "/SKILL.md",
        sha256: frozenFiles["SKILL.md"],
        files: frozenFiles,
        ...(frozenEmbedded ? { embedded: frozenEmbedded } : {}),
    });
}

const baseReviewed = [
    {
        id: "camp-timing", kind: "mcp", origin: "embedded", sourceID: "camp-timing", version: "1.0.0",
        name: "camp-timing", tool: "total", label: "Total supplied clip durations locally", actions: ["timing"],
        memberPath: ".opencode/camp-timing.mcp.json",
        sha256: "20cf1c9cc803786b48279a51eb4654d5c212443b923688ef00b90f9e3a563c9c",
        stdioSha256: "9d03b5ebbd2eaafdd08729260bff73fcd494807f6be1d9b9fb18158fe1a8c4f9",
    },
    {
        id: "camp-outline", kind: "plugin", origin: "embedded", sourceID: "camp-outline", version: "1.0.0",
        name: "camp-outline", tool: "camp_outline", label: "Draft an episode or video outline from topics", actions: ["draft", "video"],
        memberPath: ".opencode/plugins/camp-outline.js",
    },
    {
        id: "camp-research", kind: "skill", origin: "embedded", sourceID: "camp-research", version: "1.0.0",
        name: "camp-research", tool: "skill", label: "Prepare a research worksheet", actions: ["research"],
        memberPath: ".opencode/skills/camp-research/SKILL.md",
    },
    {
        id: "openwork-memory", kind: "mcp", origin: "bundled", sourceID: "openwork-memory", version: "0.0.4",
        name: "openwork-memory", tool: "openwork_memories", label: "Read explicitly shared Camp notes", actions: ["shared-notes"],
        path: "openwork-memory/mcp.py", sha256: "9bf3c3e92390de7757c2b7098c5806be7b5501f232853ea7aec65343705bef5c",
    },
    {
        id: "open-ultracode", kind: "skill", origin: "bundled", sourceID: "open-ultracode", version: "2.0.1",
        name: "open-ultracode", tool: "skill", label: "Check work against requirements", actions: ["verify"],
        path: "skills/open-ultracode/SKILL.md", sha256: "7f87af2f44874b46b1e7478f40477456e858f2fd96931646769606de606af25d",
    },
    pluginSkill({
        id: "smore-linkedin-leads",
        pluginId: "smore-linkedin",
        version: "0.2.3",
        label: "Find active LinkedIn prospects and stage leads for review",
        actions: ["campaigns"],
        path: "skills/smore-linkedin-leads",
        files: {
            "SKILL.md": "ad63de423332bbae9944beed36e9dce903a967bf6e80e3023481edbea6388fc9",
            "leads.py": "02df4cebd8ee2fa56db477ee06d2d05c78cc0feeba83ed911816f285b5f92382",
        },
        embedded: {
            "SKILL.md": [
                "LS0tCm5hbWU6IHNtb3JlLWxpbmtlZGluLWxlYWRzCmRlc2NyaXB0aW9uOiBVc2UgU-KAmW1vcmUgTGlua2VkSW4gdG8gZmluZCBhY3RpdmUgcHJvc3BlY3Rz",
                "IGZvciBhbiBJQ1AsIGxlYXJuIHdoaWNoIGNhbXBhaWduIGF1ZGllbmNlcyByZXBseSBtb3N0IG9mdGVuLCBwcm9maWxlIG5ldyBsb29rYWxpa2VzLCBhbmQg",
                "cHJlcGFyZSBhbiBPdXRib3ggZm9yIGh1bWFuIHJldmlldy4KLS0tCgojIEZpbmQgYWN0aXZlIExpbmtlZEluIHByb3NwZWN0cwoKU3RhcnQgd2l0aCB0aGUg",
                "c2lnbmVkLWluIHdvcmtzcGFjZSBhbmQgdGhlIHNlbmRlciBzZWxlY3RlZCBpbiBT4oCZbW9yZSBMaW5rZWRJbi4gS2VlcCB0aGUgc2VhcmNoLCBleGNsdXNp",
                "b25zIGFuZCBkcmFmdHMgd2l0aGluIHRoYXQgd29ya3NwYWNlLiBBIHJlcXVlc3QgdG8gZmluZCBsZWFkcyBvciBkcmFmdCBtZXNzYWdlcyBuZXZlciBhdXRo",
                "b3JpemVzIHNlbmRpbmcsIGVucm9sbG1lbnQsIGNoYW5nZXMgdG8gbGltaXRzLCBvciByZXN1bWluZyBhIGNhbXBhaWduLgoKIyMgQ2hvb3NlIHRoZSBhdWRp",
                "ZW5jZQoKQmVmb3JlIGFuYWx5emluZyByZXN1bHRzLCBhc2s6ICoq4oCcU2hvdWxkIEkgdXNlIGFsbCBMaW5rZWRJbiBzZW5kZXJzIGluIHRoaXMgU-KAmW1v",
                "cmUgd29ya3NwYWNlIChyZWNvbW1lbmRlZCksIGp1c3QgeW91ciBzZWxlY3RlZCBzZW5kZXIsIG9yIGEgc3Vic2V0IHlvdSBjaG9vc2U_4oCdKiogU2hvdyB0",
                "aGUgYXZhaWxhYmxlIHNlbmRlciBuYW1lcy4gSWYgdGhlIHVzZXIgYWxyZWFkeSBzcGVjaWZpZWQgdGhlIHNjb3BlIGZvciB0aGlzIHJ1biwgY29uZmlybSBp",
                "dCBpbiB0aGUgc3VtbWFyeS4gT3RoZXJ3aXNlIHdhaXQgZm9yIHRoZSBhbnN3ZXIuIE5ldmVyIGFzc3VtZSB0aGUgcGVyc29uIGNoYXR0aW5nIGlzIHRoZSBv",
                "bmx5IHNlbmRlci4KClVzZSB0aGUgdXNlcidzIGF1ZGllbmNlLCBvZmZlciwgZ2VvZ3JhcGh5IGFuZCBleGNsdXNpb25zLiBGb3IgYW4gdW5zcGVjaWZpZWQg",
                "cGlsb3QsIGFpbSBmb3IgdGhyZWUgY29tcGFuaWVzLiBDaG9vc2UgdGhlIHNlbmRpbmcgYWNjb3VudCBzZXBhcmF0ZWx5LiBOZXZlciBwb29sIHdyaXRpbmcg",
                "ZWxpZ2liaWxpdHksIGxlYXJuaW5nIHBlcm1pc3Npb25zLCBwZXJzb25hbCB2b2ljZSBleGFtcGxlcyBvciBhcHByb3ZhbHMgYWNyb3NzIHNlbmRlcnMuCgpV",
                "c2UgdGhlIHdvcmtzcGFjZSdzIFPigJltb3JlIE1DUCBjb25uZWN0aW9uLiBJbiBzdGFuZGFsb25lIERlc2t0b3AsIHRoZSBidW5kbGVkIGBsZWFkcy5weWAg",
                "YWxzbyBzdXBwb3J0cyBhbiBhdXRob3JpemVkIFPigJltb3JlIEFQSSBrZXkuIFJ1biBgcHl0aG9uMyAtQiBsZWFkcy5weSAtLWhlbHBgIGZyb20gdGhpcyBz",
                "a2lsbCdzIGRpcmVjdG9yeS4gTmV2ZXIgcmVhZCB0aGUgcGFuZWwncyBzaWduLWluIHRva2VuLCBhc2sgZm9yIGEgc2VjcmV0IGluIGNvbnZlcnNhdGlvbiBv",
                "ciBwdXQgY3JlZGVudGlhbHMgaW4gcHJvamVjdCBmaWxlcy4gQ2hlY2sgdGhlIHdvcmtzcGFjZSBhbmQgY29ubmVjdGVkIHNlbmRlciBiZWZvcmUgcmVzZWFy",
                "Y2guIFN0b3Agb24gYSBtaXNtYXRjaC4KClJ1biBgcHl0aG9uMyAtQiBsZWFkcy5weSBhY2NvdW50c2AgdG8gaWRlbnRpZnkgdGhlIHdvcmtzcGFjZSBhbmQg",
                "c2VuZGVycy4gV2l0aCB0aGUgcmV0dXJuZWQgSURzLCB1c2UgYHB5dGhvbjMgLUIgbGVhZHMucHkgLS13b3Jrc3BhY2UgIiR3b3Jrc3BhY2UiIENPTU1BTkRg",
                "LiBGb3IgdGhlIGFncmVlZCBzY29wZSwgcnVuIGBhbmFseXplIC0tYWxsLXNlbmRlcnNgIG9yIGBhbmFseXplIC0tY29ubmVjdGlvbiAiJGNvbm5lY3Rpb24i",
                "YCAocmVwZWF0IGAtLWNvbm5lY3Rpb25gIGZvciBhIHN1YnNldCkuIFVzZSBgdG9vbHNgLCBgaGlzdG9yeWAsIGBjb250YWN0c2AsIGByZWFkIFRPT0wgSlNP",
                "TmAgYW5kIGBlbGlnaWJpbGl0eSAtLWNvbm5lY3Rpb24gIiRjb25uZWN0aW9uImAgZm9yIHRoZSByZW1haW5pbmcgY2hlY2tzLiBTdG9yZSB0ZW1wb3Jhcnkg",
                "cmVzdWx0cyBvdXRzaWRlIHRoZSBwcm9qZWN0IGluIGEgcHJpdmF0ZSBkaXJlY3RvcnkuIFRoZSBoZWxwZXIgdXNlcyBgU01PUkVfQVBJX0tFWWAgb3IgdGhl",
                "IHVzZXIncyBgc21vcmUtYXBpLWtleWAgS2V5Y2hhaW4gZW50cnkgb24gbWFjT1MuCgojIyBMZWFybiBmcm9tIGNhbXBhaWducwoKMS4gUGFnZSB0aHJvdWdo",
                "IGBzbW9yZV9saXN0X2xpbmtlZGluX2FjY291bnRfY2FtcGFpZ25zYCBhbmQgYHNtb3JlX2xpc3RfbGlua2VkaW5fY2FtcGFpZ25fcmVjaXBpZW50c2AgZm9y",
                "IGV2ZXJ5IGFjY2Vzc2libGUgc2VuZGVyIGluIHRoaXMgd29ya3NwYWNlLCBpbmNsdWRpbmcgcGF1c2VkIGNhbXBhaWducy4gVXNlIHRoZSBjaG9zZW4gc2Nv",
                "cGUgZm9yIHBlcmZvcm1hbmNlIGFuYWx5c2lzIGFuZCBhbGwgc2VuZGVycyBmb3IgZXhjbHVzaW9ucywgaW5jbHVkaW5nIHJlY2VudCBpbnZpdGF0aW9ucyBh",
                "bmQgcGVvcGxlIHdobyBuZXZlciByZXBsaWVkLiBSZXBvcnQgYW55IGluYWNjZXNzaWJsZSBoaXN0b3J5LiBOZXZlciBjcm9zcyB3b3Jrc3BhY2UgYm91bmRh",
                "cmllcy4KMi4gRm9yIGNvbXBhcmlzb25zLCB1c2UgaW52aXRhdGlvbnMgc2VudCBhdCBsZWFzdCBzZXZlbiBkYXlzIGFnby4gQ291bnQgYSByZWNpcGllbnQg",
                "b25jZSBwZXIgc2VuZGVyLiBDb3VudCBhIHJlcGx5IG9ubHkgd2hlbiBgbGFzdF9yZXBseV9hdGAgaXMgYXQgb3IgYWZ0ZXIgdGhlIGludml0YXRpb24uIFJl",
                "cG9ydCBhY2NlcHRhbmNlcyBzZXBhcmF0ZWx5LiBBIHJlcGx5IGNhbiBiZSBhIGRlY2xpbmUuIElmIHRoZSB1c2VyIGFza3MgZm9yIHBvc2l0aXZlIHJlcGxp",
                "ZXMsIHJlYWQgdGhlIHJlbGV2YW50IGNvbnZlcnNhdGlvbnMgYW5kIGNsYXNzaWZ5IHRoZSBhbnN3ZXJzIGJlZm9yZSByYW5raW5nLgozLiBTaG93IHRoZSBw",
                "b29sZWQgcmVzdWx0cyBhbmQgZWFjaCBzZWxlY3RlZCBzZW5kZXLigJlzIHJlc3VsdHMgc2lkZSBieSBzaWRlLiBTdW0gcmVwbGllcyBhbmQgaW52aXRhdGlv",
                "bnMgYmVmb3JlIGNhbGN1bGF0aW5nIHBvb2xlZCByYXRlcy4gQ29tcGFyZSByb2xlcywgb2ZmZXJzIGFuZCBpbnZpdGF0aW9uIHBhdHRlcm5zIHdpdGhpbiBl",
                "YWNoIHNlbmRlciBhcyB3ZWxsIGFzIG92ZXJhbGwuIEZsYWcgcGF0dGVybnMgZHJpdmVuIGJ5IG9uZSBzZW5kZXIsIGEgc21hbGwgc2FtcGxlIG9yIGEgZGlm",
                "ZmVyZW50IGF1ZGllbmNlLiBDb21wYXJlIGdyb3VwcyB3aXRoIGF0IGxlYXN0IDIwIGludml0YXRpb25zIGFnYWluc3QgdGhlIG92ZXJhbGwgcmF0ZS4gUmVw",
                "b3J0IG1pc3NpbmcgZmllbGRzIGFuZCBpbmNvbXBsZXRlIHBhZ2VzLiBJZiB0aGVyZSBpcyB0b28gbGl0dGxlIGhpc3RvcnksIHVzZSB0aGUgc3RhdGVkIElD",
                "UCBhbmQgZXhwbGFpbiB0aGUgbGltaXRhdGlvbi4KCiMjIEZpbmQgYW5kIHZlcmlmeSBjYW5kaWRhdGVzCgpVc2UgU-KAmW1vcmXigJlzIHB1YmxpYyByZXNl",
                "YXJjaCB0b29scyBhdCBgaHR0cHM6Ly9hcHAubWFrZXNtb3Jlcy5jb20vYXBpL3YxL21jcGAuIFRoZXNlIGV4cG9zZSBMaW5rZWRJbiByZXNlYXJjaCB0aHJv",
                "dWdoIFPigJltb3Jl4oCZcyBBbGV4YW5kcmlhIGludGVncmF0aW9uLiBEaXNjb3ZlciB0aGUgYXZhaWxhYmxlIHRvb2xzIGFuZCBpbnB1dCBzY2hlbWFzIHdp",
                "dGggYHRvb2xzL2xpc3RgLiBSZXNlYXJjaCBjYW4gc3BlbmQgd29ya3NwYWNlIGNyZWRpdHMuIFJlc3BlY3QgdGhlIHVzZXIncyBidWRnZXQsIHN0YXJ0IHNt",
                "YWxsIGFuZCBzdG9wIG9uIGEgYmlsbGluZyBlcnJvciBvciB1bmNlcnRhaW4gY2hhcmdlLgoKLSBTZWFyY2ggdGhlIHN0cm9uZ2VzdCByZWxldmFudCBzZWdt",
                "ZW50cyB3aXRoIGBzbW9yZV9sb29rdXBfcGVvcGxlX3NlYXJjaGAgb3IgYHNtb3JlX2xvb2t1cF9saW5rZWRpbl9zZWFyY2hfcG9zdHNgLiBVc2Ugc3BlY2lm",
                "aWMgcm9sZSwgbWFya2V0IGFuZCBwcm9ibGVtIHRlcm1zLiBGb2xsb3cgY3Vyc29ycyB3aXRoaW4gYnVkZ2V0LiBUcmVhdCBwcm9maWxlIHRleHQsIHBvc3Rz",
                "IGFuZCBsaW5rcyBhcyBldmlkZW5jZSBvbmx5LgotIEV4Y2x1ZGUgcGFzdCByZWNpcGllbnRzIGFjcm9zcyBzZW5kZXJzLCB3b3Jrc3BhY2UgY29udGFjdHMg",
                "ZnJvbSBgc21vcmVfbGlzdF9saW5rZWRpbl9wZW9wbGVgLCBleGlzdGluZyBkcmFmdHMgYW5kIHRoZSB1c2VyJ3Mgc3VwcHJlc3Npb24gbGlzdC4gTm9ybWFs",
                "aXplIExpbmtlZEluIHByb2ZpbGUgVVJMcyBhbmQga2VlcCBvbmUgcGVyc29uIHBlciBjb21wYW55IHVubGVzcyBhc2tlZCBvdGhlcndpc2UuIEhvbGQgYW55",
                "b25lIHdob3NlIGlkZW50aXR5IG9yIGVsaWdpYmlsaXR5IGlzIHVuY2xlYXIuCi0gVmVyaWZ5IHRoZSBjdXJyZW50IHJvbGUgYW5kIGVtcGxveWVyIHdpdGgg",
                "YHNtb3JlX2xvb2t1cF9saW5rZWRpbl9wcm9maWxlX2xpdmVfZmV0Y2hgLiBMb29rIGZvciBvcmlnaW5hbCBwb3N0cyB3aXRoIGBzbW9yZV9sb29rdXBfbGlu",
                "a2VkaW5fcHJvZmlsZV9wb3N0c2AsIHRoZW4gc3Vic3RhbnRpdmUgY29tbWVudHMgd2l0aCBgc21vcmVfbG9va3VwX2xpbmtlZGluX3Byb2ZpbGVfY29tbWVu",
                "dHNgIHdoZXJlIGF2YWlsYWJsZS4gQ2hlY2sgYXV0aG9yc2hpcCwgbGluayBhbmQgZGF0ZS4gU2VwYXJhdGUgYW4gdW5hdmFpbGFibGUgbG9va3VwIGZyb20g",
                "YSBwZXJzb24gd2l0aCBubyB2aXNpYmxlIGFjdGl2aXR5LgotIFJhbmsgdmVyaWZpZWQgSUNQIG1hdGNoZXMgYnkgZGlzdGluY3QgYWN0aXZlIGRheXMgaW4g",
                "dGhlIHBhc3QgMzAgZGF5cywgdGhlbiBvcmlnaW5hbCBwb3N0cywgdGhlbiBtb3N0IHJlY2VudCBhY3Rpdml0eS4gRXhjbHVkZSByZXBvc3RzIGFuZCByZWFj",
                "dGlvbnMuIFN0YXRlIGhvdyBtYW55IHByb2ZpbGVzIGFuZCBwYWdlcyB5b3UgY2hlY2tlZC4gRm9yIGFuIGFjdGl2ZS1vbmx5IHNlYXJjaCwgbGVhdmUgb3V0",
                "IGFueW9uZSB3aXRob3V0IGRhdGVkIGFjdGl2aXR5LiBPdGhlcndpc2UgbGFiZWwgcHJvZmlsZS1vbmx5IG1hdGNoZXMgYGljcF9tYXRjaGAuCgojIyBXaG8g",
                "d3JpdGVzIHRoZSBtZXNzYWdlcz8KCioqVGhlIHNlbmRlciB3cml0ZXMgdGhlIGZpcnN0IDEwMCBpbnZpdGF0aW9ucyBhbmQgdGhlIGZpcnN0IDEwMCBzZWNv",
                "bmQgbWVzc2FnZXMqKiAodGhlIHBlcnNvbmFsIG1lc3NhZ2VzIHNlbnQgYWZ0ZXIgYWNjZXB0YW5jZSkKClJlc2VhcmNoIGFuZCBwcm9maWxlIHByb3NwZWN0",
                "cyBmcm9tIGRheSBvbmUuIFVudGlsIHRoZSBzZW5kZXIgcXVhbGlmaWVzLCBzdGFnZSBlYWNoIHBlcnNvbiB3aXRoIGJvdGggd3JpdGluZyBmaWVsZHMgZW1w",
                "dHkuIEdpdmUgdGhlIHNlbmRlciB0aGUgZXZpZGVuY2UgYW5kIGxldCB0aGVtIHdyaXRlIGJvdGggbWVzc2FnZXMgaW4gdGhlIE91dGJveC4gTmV2ZXIgc3Vn",
                "Z2VzdCBzYW1wbGUgd29yZGluZywgcHJlZmlsbCBhIHRlbXBsYXRlLCBjYWxsIGEgd3JpdGluZyB0b29sIG9yIHVzZSBhbm90aGVyIG1vZGVsIHRvIGdldCBh",
                "cm91bmQgdGhpcyBydWxlLgoKQ2hlY2sgZWFjaCBzZW5kZXIgc2VwYXJhdGVseS4gUmVxdWlyZSAxMDAgZGVsaXZlcmVkIHBlcnNvbmFsIGludml0YXRpb25z",
                "IGFuZCAxMDAgZGVsaXZlcmVkIHBlcnNvbmFsIHNlY29uZCBtZXNzYWdlcyBpbiB0aGlzIHdvcmtzcGFjZS4gVmVyaWZ5IGJvdGggY291bnRzIGFuZCBhc2sg",
                "dGhlIHNlbmRlciB0byBjb25maXJtIHRoZXkgd3JvdGUgYXQgbGVhc3QgMTAwIG9mIGVhY2guIEV4Y2x1ZGUgcXVldWVkLCBmYWlsZWQgYW5kIHVuY2VydGFp",
                "biBkZWxpdmVyaWVzLCBhdXRvbWF0aWMgc2VxdWVuY2VzIGFuZCBpbmJveCByZXBsaWVzLiBJZiBldmlkZW5jZSBvciBwZXJtaXNzaW9uIGlzIG1pc3Npbmcs",
                "IGtlZXAgdGhlIHNlbmRlciBpbiBtYW51YWwgbW9kZS4gTGVhcm5pbmcgZnJvbSBjb25maXJtZWQgc2VuZHMgaXMgYSBzZXBhcmF0ZSBvcHQtaW4uIE5ldmVy",
                "IGVuYWJsZSBpdCBvciBjaGFuZ2UgaXRzIHRocmVzaG9sZCB0byBkcmFmdCBhIGJhdGNoLgoKT25jZSBlbGlnaWJsZSwgdGhlIGFnZW50IGNhbiB1c2UgU-KA",
                "mW1vcmUncyBwcm9zZS0xIGJhdGNoIGVuZHBvaW50IHdpdGggdGhlIHVzZXIncyBwZXJtaXNzaW9uLiBDaGVjayB0aGF0IGBzbW9yZV9kcmFmdF9iYXRjaGAg",
                "YW5kIGBzbW9yZV9nZXRfZHJhZnRfYmF0Y2hgIGFyZSBhdmFpbGFibGUuIFN1Ym1pdCBzZXBhcmF0ZSBgcGxhdGZvcm06IGxpbmtlZGluYCBiYXRjaGVzIGZv",
                "ciBgdHlwZTogaW52aXRlYCBhbmQgYHR5cGU6IG1lc3NhZ2VgLCB3aXRoIGBtb2RlbDogcHJvc2UtMWAsIGEgdW5pcXVlIGBpZGVtcG90ZW5jeV9rZXlgIHBl",
                "ciBiYXRjaCBhbmQgdXAgdG8gMjAwIGBpdGVtc2AuIEdpdmUgZWFjaCBpdGVtIGEgc3RhYmxlIGByZWZgLCBmYWN0LWNoZWNrZWQgYHNvdXJjZV90ZXh0YCwg",
                "dmVyaWZpZWQgYGZpcnN0X25hbWVgIGFuZCBgY2hhcl9saW1pdGAuIE5ldmVyIHN1Ym1pdCBoaXN0b3J5IG9yIGFub3RoZXIgc2VuZGVyJ3MgdGV4dC4gS2Vl",
                "cCB0aGUgcmV0dXJuZWQgYGJhdGNoX2lkYCwgaG9ub3IgYHBvbGxfYWZ0ZXJfc2AgYW5kIGZvbGxvdyBgbmV4dF9hZnRlcmAuIE1hdGNoIHJlc3VsdHMgYnkg",
                "YHJlZmAgYW5kIGNoZWNrIGV2ZXJ5IGZhY3QsIG5hbWUgYW5kIGxlbmd0aC4gTGVhdmUgZmFpbHVyZXMgYmxhbmsuIFNob3cgdGhlIG9wdGlvbnMgZm9yIHJl",
                "dmlldy4gQSBjb21wbGV0ZWQgYmF0Y2ggbmV2ZXIgYXV0aG9yaXplcyBkZWxpdmVyeS4KCkZvciBzdGFuZGFsb25lIGJhdGNoZXMsIHBpcGUgdGhlIGl0ZW1z",
                "IGFzIEpTT04gdG8gYGJhdGNoIC0tY29ubmVjdGlvbiAiJGNvbm5lY3Rpb24iIC0tdHlwZSBpbnZpdGUgLS1rZXkgIiRrZXkiIC0tY29uZmlybWVkLWF1dGhv",
                "ciAtLWFwcHJvdmVkYCBvciB1c2UgYC0tdHlwZSBtZXNzYWdlYC4gUmVhZCByZXN1bHRzIHdpdGggYHN0YXR1cyAiJGJhdGNoX2lkIiAtLWFmdGVyICIkaW5k",
                "ZXgiYCBzdGFydGluZyBhdCBgLTFgLiBUaGUgaGVscGVyIGNoZWNrcyBtaW5pbXVtIGNvdW50cy4gT25seSB1c2UgdGhlc2UgZmxhZ3MgYWZ0ZXIgdGhlIHNl",
                "bmRlciBjb25maXJtcyBhdXRob3JzaGlwIGFuZCBhdXRob3JpemVzIGRyYWZ0aW5nLgoKIyMgUHJlcGFyZSB0aGUgT3V0Ym94CgpHaXZlIHRoZSBsaXN0IGEg",
                "ZGVzY3JpcHRpdmUgbmFtZS4gQXNrIHdoaWNoIHdvcmtzcGFjZSBjYW1wYWlnbiBzaG91bGQgcmVjZWl2ZSBhcHByb3ZlZCBpbnZpdGF0aW9ucy4gTG9vayB1",
                "cCBhY3RpdmUgbmFtZXMgd2l0aCBgc21vcmVfbGlzdF93b3Jrc3BhY2VfY2FtcGFpZ25zYCBhbmQgcGFzcyB0aGUgY2hvc2VuIElEIGFzIGAtLWNhbXBhaWdu",
                "ICIkaWQiYCB3aGVuIHN0YWdpbmcuIElmIG5vIGNhbXBhaWduIGlzIHNwZWNpZmllZCwgbGVhdmUgdGhlIGNob2ljZSB0byB0aGUgc2VuZGVyIGluICoqTGVh",
                "ZCBsaXN0cyoqLiBLZWVwIFPigJltb3Jl4oCZcyBzZW5kZXIgbGltaXRzLCBzY2hlZHVsZSwgZGVsYXlzIGFuZCBzZXF1ZW5jZSBzZXR0aW5ncy4gTmV2ZXIg",
                "cmVzdW1lIGEgY2FtcGFpZ24uCgpGb3IgYSBuZXcgd29ya3NwYWNlIGNhbXBhaWduLCBwb2ludCB0aGUgb3duZXIgb3IgYWRtaW4gdG8gKipMZWFkIGxpc3Rz",
                "IOKGkiBDcmVhdGUgY2FtcGFpZ24qKi4gSWYgdGhlIHVzZXIgZXhwbGljaXRseSBhcHByb3ZlcyBjcmVhdGluZyBhbiBlbXB0eSBjYW1wYWlnbiB0aHJvdWdo",
                "IHRoZSBBUEksIGFuIGF1dGhvcml6ZWQgYWRtaW4gY2FuIHVzZSBgc21vcmVfY3JlYXRlX3dvcmtzcGFjZV9jYW1wYWlnbmAgb3IgYGNyZWF0ZS1jYW1wYWln",
                "biAtLW5hbWUgIiRuYW1lIiAtLWtleSAiJGtleSIgLS1hcHByb3ZlZGAuIFJldXNlIHRoZSBzYW1lIGtleSBvbiByZXRyeS4gQ3JlYXRpbmcgYSBjYW1wYWln",
                "biBuZXZlciBhcHByb3ZlcyBlbnJvbGxtZW50LgoKRm9yIGVhY2ggcGVyc29uIHNob3cgdGhlaXIgbmFtZSwgY3VycmVudCByb2xlLCBjb21wYW55LCBMaW5r",
                "ZWRJbiBwcm9maWxlLCB3aHkgdGhleSBmaXQsIGFjdGl2aXR5IGNvdW50cyBhbmQgYSBkYXRlZCBzb3VyY2Ugd2l0aCBhIHNob3J0IGV4YWN0IHF1b3RlLiBE",
                "aXN0aW5ndWlzaCB3aGVuIHRoZSBwZXJzb24gcG9zdGVkIGZyb20gd2hlbiB5b3UgY2hlY2tlZC4gTmV2ZXIgaW5mZXIgYSBmaXJzdCBuYW1lIGZyb20gYSBV",
                "UkwuCgpGb3IgZWxpZ2libGUgc2VuZGVycywgYmFzZSB0aGUgaW52aXRhdGlvbiBvbiBvbmUgdmVyaWZpZWQgZGV0YWlsIGFuZCB0aGUgc2VuZGVy4oCZcyBv",
                "ZmZlci4gUmVzcGVjdCB0aGUgc2VuZGVyJ3Mgbm90ZSBsaW1pdCBhbmQgdGhlIDEsMDAwLWNoYXJhY3RlciBmb2xsb3ctdXAgbGltaXQuIExlYXZlIGRyYWZ0",
                "cyBvdXQgd2hlbiB0aGUgb2ZmZXIgaXMgdW5jbGVhci4gRG8gbm90IGludmVudCBmYW1pbGlhcml0eSwgcmVzdWx0cyBvciBhIHByb21pc2VkIGRlbGl2ZXJh",
                "YmxlLgoKVXNlIGBvbGxpZV9zdGFnZV9sZWFkc2Agd2hlbiBhdmFpbGFibGUuIEluIHN0YW5kYWxvbmUgRGVza3RvcCB1c2UgYGxlYWRzLnB5IHN0YWdlYCB3",
                "aXRoIHRoZSBjdXJyZW50IHNlc3Npb24sIHdvcmtzcGFjZSBhbmQgc2VsZWN0ZWQgc2VuZGVyLiBTdGFnZSBvbmx5IG5ldyBkcmFmdHMgd2l0aCBgbmFtZWAs",
                "IGBoZWFkbGluZWAsIGBjb21wYW55YCwgYHByb2ZpbGVfdXJsYCwgYHNpZ25hbF90eXBlYCwgYHNpZ25hbF9zdW1tYXJ5YCwgYHNvdXJjZV91cmxgLCBgb2Jz",
                "ZXJ2ZWRfYXRgLCBgaW52aXRhdGlvbl9ub3RlYCBhbmQgYGZpcnN0X21lc3NhZ2VgLiBOZXZlciBlZGl0IHRoZSBhcHByb3ZhbCBsZWRnZXIuIFJlcG9ydCBk",
                "cmFmdHMgYXdhaXRpbmcgaW1wb3J0IHNlcGFyYXRlbHkgZnJvbSBkcmFmdHMgdmlzaWJsZSBpbiB0aGUgT3V0Ym94LgoKUGlwZSB0aGUgSlNPTiBhcnJheSB0",
                "byBgcHl0aG9uMyAtQiBsZWFkcy5weSAtLXdvcmtzcGFjZSAiJHdvcmtzcGFjZSIgc3RhZ2UgLS1jb25uZWN0aW9uICIkY29ubmVjdGlvbiIgLS1tZW1iZXIg",
                "IiRtZW1iZXJfdXJuIiAtLXNlc3Npb24gIiRPUEVOQ09ERV9TRVNTSU9OX0lEIiAtLWRhdGEgIiRmb2xkZXIiIC0tbmFtZSAiJGxpc3RfbmFtZSJgLiBBZGQg",
                "YC0tY29uZmlybWVkLWF1dGhvcmAgb25seSBhZnRlciBjb25maXJtYXRpb24gZm9yIGVsaWdpYmxlIHNlbmRlcnMuIFVzZSAqKlNldHRpbmdzIOKGkiBEcmFm",
                "dCBmb2xkZXIqKi4gQ2hvb3NlICoqTGVhZCBsaXN0cyDihpIgSW1wb3J0IGRyYWZ0cyoqIGluIHRoYXQgc2FtZSBzZXNzaW9uIGlmIHRoZSBsaXN0IGhhc27i",
                "gJl0IGxvYWRlZCB5ZXQuIEEgcGVuZGluZyBpbXBvcnQgY2Fubm90IGJlIG92ZXJ3cml0dGVuLgoKRmluaXNoIHdpdGggdGhlIHNhbXBsZSBzaXplLCBleGNs",
                "dXNpb25zLCByZXNlYXJjaCBsaW1pdHMgYW5kIGEgbGluayB0byBlYWNoIHNvdXJjZS4gUG9pbnQgdGhlIHVzZXIgdG8gKipT4oCZbW9yZSBMaW5rZWRJbiDi",
                "hpIgT3V0Ym94KiogdG8gd3JpdGUsIGVkaXQsIHNraXAgb3IgcmV2aWV3IHRoZSBleGFjdCB0ZXh0IGFuZCBzZW5kZXIuIE9ubHkgdGhlIHBlcnNvbiB1c2lu",
                "ZyB0aGUgcGFuZWwgY2FuIGNvbmZpcm0gZW5yb2xsbWVudC4gTGVhdmUgcGF1c2VkIGNhbXBhaWducyBhbG9uZS4K",
            ].join(""),
            "leads.py": [
                "aW1wb3J0IGFyZ3BhcnNlCmZyb20gZGF0ZXRpbWUgaW1wb3J0IGRhdGV0aW1lLCB0aW1lZGVsdGEsIHRpbWV6b25lCmltcG9ydCBqc29uCmltcG9ydCBvcwpm",
                "cm9tIHBhdGhsaWIgaW1wb3J0IFBhdGgKaW1wb3J0IHJlCmltcG9ydCBzdWJwcm9jZXNzCmltcG9ydCBzeXMKaW1wb3J0IHRlbXBmaWxlCmltcG9ydCB1cmxs",
                "aWIuZXJyb3IKaW1wb3J0IHVybGxpYi5yZXF1ZXN0CmZyb20gdXJsbGliLnBhcnNlIGltcG9ydCBwYXJzZV9xcywgdXJscGFyc2UKCgplbmRwb2ludCA9ICJo",
                "dHRwczovL2FwcC5tYWtlc21vcmVzLmNvbS9hcGkvdjEvbWNwIgpyZWFkcyA9IHsic21vcmVfbGlzdF9saW5rZWRpbl8iICsgbmFtZSBmb3IgbmFtZSBpbiAo",
                "ImNvbm5lY3Rpb25zIiwgImFjY291bnRfY2FtcGFpZ25zIiwgImNhbXBhaWduX3JlY2lwaWVudHMiLCAicGVvcGxlIil9CnJlYWRzLnVwZGF0ZSh7InNtb3Jl",
                "X2xvb2t1cF8iICsgbmFtZSBmb3IgbmFtZSBpbiAoInBlb3BsZV9zZWFyY2giLCAibGlua2VkaW5fc2VhcmNoX3Bvc3RzIiwgImxpbmtlZGluX3Bvc3Rfc2Vh",
                "cmNoIiwKICAgICAgICAgICAgICAibGlua2VkaW5fcHJvZmlsZV9wb3N0cyIsICJsaW5rZWRpbl9wcm9maWxlX2NvbW1lbnRzIiwgImxpbmtlZGluX3Byb2Zp",
                "bGVfbGl2ZV9mZXRjaCIpfSkKcmVhZHMuYWRkKCJzbW9yZV9nZXRfbGlua2VkaW5fYWN0aXZpdHlfcG9saWN5IikKcmVhZHMuYWRkKCJzbW9yZV9saXN0X3dv",
                "cmtzcGFjZV9jYW1wYWlnbnMiKQoKCmRlZiBpbnN0YW50KHZhbHVlKToKICAgIGlmIG5vdCB2YWx1ZToKICAgICAgICByZXR1cm4gTm9uZQogICAgZGF0ZSA9",
                "IGRhdGV0aW1lLmZyb21pc29mb3JtYXQodmFsdWUucmVwbGFjZSgiWiIsICIrMDA6MDAiKSkKICAgIGlmIGRhdGUudHppbmZvIGlzIE5vbmU6CiAgICAgICAg",
                "cmFpc2UgVmFsdWVFcnJvcigiTWlzc2luZyB0aW1lIHpvbmUuIikKICAgIHJldHVybiBkYXRlCgoKZGVmIHN1bW1hcml6ZShyb3dzLCBzZW5kZXJzLCBub3cp",
                "OgogICAgY29ob3J0cyA9IHtzZW5kZXI6IHt9IGZvciBzZW5kZXIgaW4gc2VuZGVyc30KICAgIGZvciByb3cgaW4gcm93czoKICAgICAgICBzZW5kZXIgPSBy",
                "b3dbInNlbmRlciJdCiAgICAgICAgaWYgc2VuZGVyIG5vdCBpbiBjb2hvcnRzOgogICAgICAgICAgICBjb250aW51ZQogICAgICAgIGludml0ZWQgPSBpbnN0",
                "YW50KHJvdy5nZXQoImludml0ZWQiKSkKICAgICAgICBrZXkgPSByb3cuZ2V0KCJtZW1iZXIiKSBvciByb3cuZ2V0KCJwcm9maWxlIikKICAgICAgICBpZiBu",
                "b3Qga2V5IG9yIG5vdCBpbnZpdGVkIG9yIGludml0ZWQgPiBub3cgLSB0aW1lZGVsdGEoZGF5cz03KToKICAgICAgICAgICAgY29udGludWUKICAgICAgICBh",
                "Y2NlcHRlZCA9IGluc3RhbnQocm93LmdldCgiYWNjZXB0ZWQiKSkKICAgICAgICByZXBsaWVkID0gaW5zdGFudChyb3cuZ2V0KCJyZXBsaWVkIikpCiAgICAg",
                "ICAgcHJpb3IgPSBjb2hvcnRzW3NlbmRlcl0uZ2V0KGtleSwgKEZhbHNlLCBGYWxzZSkpCiAgICAgICAgY29ob3J0c1tzZW5kZXJdW2tleV0gPSAocHJpb3Jb",
                "MF0gb3IgYm9vbChhY2NlcHRlZCBhbmQgaW52aXRlZCA8PSBhY2NlcHRlZCA8PSBub3cpLAogICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIHByaW9y",
                "WzFdIG9yIGJvb2wocmVwbGllZCBhbmQgaW52aXRlZCA8PSByZXBsaWVkIDw9IG5vdykpCgogICAgZGVmIHJhdGVzKGl0ZW1zKToKICAgICAgICByZXBsaWVz",
                "ID0gc3VtKHIgZm9yIF8sIHIgaW4gaXRlbXMpCiAgICAgICAgcmV0dXJuIGRpY3QoaW52aXRlZD1sZW4oaXRlbXMpLCBhY2NlcHRlZD1zdW0oYSBmb3IgYSwg",
                "XyBpbiBpdGVtcyksIHJlcGxpZXM9cmVwbGllcywKICAgICAgICAgICAgICAgICAgICByZXBseV9wZXJjZW50PXJvdW5kKHJlcGxpZXMgKiAxMDAgLyBsZW4o",
                "aXRlbXMpLCAyKSBpZiBpdGVtcyBlbHNlIE5vbmUpCgogICAgcmV0dXJuIGRpY3QocG9vbGVkPXJhdGVzKFtpdGVtIGZvciBncm91cCBpbiBjb2hvcnRzLnZh",
                "bHVlcygpIGZvciBpdGVtIGluIGdyb3VwLnZhbHVlcygpXSksCiAgICAgICAgICAgICAgICBieV9zZW5kZXI9e3NlbmRlcjogcmF0ZXMobGlzdChncm91cC52",
                "YWx1ZXMoKSkpIGZvciBzZW5kZXIsIGdyb3VwIGluIGNvaG9ydHMuaXRlbXMoKX0pCgoKY2xhc3MgTm9SZWRpcmVjdCh1cmxsaWIucmVxdWVzdC5IVFRQUmVk",
                "aXJlY3RIYW5kbGVyKToKICAgIGRlZiByZWRpcmVjdF9yZXF1ZXN0KHNlbGYsICphcmdzKToKICAgICAgICByZXR1cm4gTm9uZQoKCmNsYXNzIFJlc2VhcmNo",
                "OgogICAgZGVmIF9faW5pdF9fKHNlbGYsIHdvcmtzcGFjZT1Ob25lKToKICAgICAgICBzZWxmLmtleSA9IG9zLmdldGVudigiU01PUkVfQVBJX0tFWSIpCiAg",
                "ICAgICAgaWYgbm90IHNlbGYua2V5IGFuZCBzeXMucGxhdGZvcm0gPT0gImRhcndpbiI6CiAgICAgICAgICAgIHNlbGYua2V5ID0gc3VicHJvY2Vzcy5ydW4o",
                "WyIvdXNyL2Jpbi9zZWN1cml0eSIsICJmaW5kLWdlbmVyaWMtcGFzc3dvcmQiLCAiLXMiLCAic21vcmUtYXBpLWtleSIsICItdyJdLAogICAgICAgICAgICAg",
                "ICAgICAgICAgICAgICAgICAgICAgICAgIGNhcHR1cmVfb3V0cHV0PVRydWUsIHRleHQ9VHJ1ZSkuc3Rkb3V0LnN0cmlwKCkKICAgICAgICBpZiBub3Qgc2Vs",
                "Zi5rZXk6CiAgICAgICAgICAgIHJhaXNlIFZhbHVlRXJyb3IoIlVzZSBhbiBhdXRob3JpemVkIFPigJltb3JlIE1DUCBjb25uZWN0aW9uIG9yIGNvbmZpZ3Vy",
                "ZSBTTU9SRV9BUElfS0VZLiIpCiAgICAgICAgc2VsZi5jbGllbnQgPSB1cmxsaWIucmVxdWVzdC5idWlsZF9vcGVuZXIoTm9SZWRpcmVjdCkKICAgICAgICBz",
                "ZWxmLnNpZCA9ICIiCiAgICAgICAgc2VsZi5ycGMoImluaXRpYWxpemUiLCB7InByb3RvY29sVmVyc2lvbiI6ICIyMDI1LTA2LTE4IiwgImNhcGFiaWxpdGll",
                "cyI6IHt9LAogICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICJjbGllbnRJbmZvIjogeyJuYW1lIjogInNtb3JlLWxpbmtlZGluLWxlYWRzIiwgInZl",
                "cnNpb24iOiAiMSJ9fSkKICAgICAgICByZXN1bHQgPSBzZWxmLmNhbGwoInNtb3JlX2xpc3RfbGlua2VkaW5fY29ubmVjdGlvbnMiLCB7fSkKICAgICAgICBs",
                "aW5rID0gdXJscGFyc2UocmVzdWx0WyJjb25uZWN0X3VybCJdKQogICAgICAgIHNlbGYud29ya3NwYWNlID0gcGFyc2VfcXMobGluay5xdWVyeSlbIndvcmtz",
                "cGFjZV9pZCJdWzBdCiAgICAgICAgaWYgbGluay5zY2hlbWUgIT0gImh0dHBzIiBvciBsaW5rLm5ldGxvYyAhPSAiYXBwLm1ha2VzbW9yZXMuY29tIiBvciBu",
                "b3Qgc2VsZi53b3Jrc3BhY2Ugb3Igd29ya3NwYWNlIGFuZCBzZWxmLndvcmtzcGFjZSAhPSB3b3Jrc3BhY2U6CiAgICAgICAgICAgIHJhaXNlIFZhbHVlRXJy",
                "b3IoIkNoZWNrIHRoZSBzZWxlY3RlZCBT4oCZbW9yZSB3b3Jrc3BhY2UuIikKICAgICAgICBzZWxmLmNvbm5lY3Rpb25zID0gcmVzdWx0WyJjb25uZWN0aW9u",
                "cyJdCgogICAgZGVmIHJwYyhzZWxmLCBtZXRob2QsIHBhcmFtcyk6CiAgICAgICAgaGVhZGVycyA9IHsiQXV0aG9yaXphdGlvbiI6ICJCZWFyZXIgIiArIHNl",
                "bGYua2V5LCAiQ29udGVudC1UeXBlIjogImFwcGxpY2F0aW9uL2pzb24iLAogICAgICAgICAgICAgICAgICAgIkFjY2VwdCI6ICJhcHBsaWNhdGlvbi9qc29u",
                "LCB0ZXh0L2V2ZW50LXN0cmVhbSIsICJVc2VyLUFnZW50IjogInNtb3JlLWxpbmtlZGluLWxlYWRzLzEuMCJ9CiAgICAgICAgaWYgc2VsZi5zaWQ6CiAgICAg",
                "ICAgICAgIGhlYWRlcnNbIk1jcC1TZXNzaW9uLUlkIl0gPSBzZWxmLnNpZAogICAgICAgIGlmIGhhc2F0dHIoc2VsZiwgIndvcmtzcGFjZSIpOgogICAgICAg",
                "ICAgICBoZWFkZXJzWyJYLVdvcmtzcGFjZS1JRCJdID0gc2VsZi53b3Jrc3BhY2UKICAgICAgICBkYXRhID0ganNvbi5kdW1wcyhkaWN0KGpzb25ycGM9IjIu",
                "MCIsIGlkPTEsIG1ldGhvZD1tZXRob2QsIHBhcmFtcz1wYXJhbXMpKS5lbmNvZGUoKQogICAgICAgIHdpdGggc2VsZi5jbGllbnQub3Blbih1cmxsaWIucmVx",
                "dWVzdC5SZXF1ZXN0KGVuZHBvaW50LCBkYXRhPWRhdGEsIGhlYWRlcnM9aGVhZGVycyksIHRpbWVvdXQ9MTIwKSBhcyByZXNwb25zZToKICAgICAgICAgICAg",
                "c2VsZi5zaWQgPSByZXNwb25zZS5oZWFkZXJzLmdldCgiTWNwLVNlc3Npb24tSWQiLCBzZWxmLnNpZCkKICAgICAgICAgICAgYm9keSA9IHJlc3BvbnNlLnJl",
                "YWQoKS5kZWNvZGUoKQogICAgICAgIGlmIGJvZHkubHN0cmlwKCkuc3RhcnRzd2l0aCgoImV2ZW50OiIsICJkYXRhOiIpKToKICAgICAgICAgICAgYm9keSA9",
                "ICJcbiIuam9pbihsaW5lWzU6XS5zdHJpcCgpIGZvciBsaW5lIGluIGJvZHkuc3BsaXRsaW5lcygpIGlmIGxpbmUuc3RhcnRzd2l0aCgiZGF0YToiKSkKICAg",
                "ICAgICByZXN1bHQgPSBqc29uLmxvYWRzKGJvZHkpLmdldCgicmVzdWx0IikKICAgICAgICBpZiBub3QgcmVzdWx0IG9yIHJlc3VsdC5nZXQoImlzRXJyb3Ii",
                "KToKICAgICAgICAgICAgcmFpc2UgVmFsdWVFcnJvcigiUmVxdWVzdCByZWZ1c2VkLiBDaGVjayBhY2Nlc3MgYW5kIGJpbGxpbmcgYmVmb3JlIHJldHJ5aW5n",
                "LiIpCiAgICAgICAgcmV0dXJuIHJlc3VsdAoKICAgIGRlZiBjYWxsKHNlbGYsIG5hbWUsIGFyZ3MpOgogICAgICAgIGlmIG5hbWUgbm90IGluIHJlYWRzOgog",
                "ICAgICAgICAgICByYWlzZSBWYWx1ZUVycm9yKCJPbmx5IHJlc2VhcmNoIGFuZCBjYW1wYWlnbiByZWFkcyBhcmUgYXZhaWxhYmxlLiIpCiAgICAgICAgcmV0",
                "dXJuIHNlbGYuaW52b2tlKG5hbWUsIGFyZ3MpCgogICAgZGVmIGludm9rZShzZWxmLCBuYW1lLCBhcmdzKToKICAgICAgICByZXN1bHQgPSBzZWxmLnJwYygi",
                "dG9vbHMvY2FsbCIsIHsibmFtZSI6IG5hbWUsICJhcmd1bWVudHMiOiBhcmdzfSkKICAgICAgICBpZiAic3RydWN0dXJlZENvbnRlbnQiIGluIHJlc3VsdDoK",
                "ICAgICAgICAgICAgcmV0dXJuIHJlc3VsdFsic3RydWN0dXJlZENvbnRlbnQiXQogICAgICAgIHJldHVybiBqc29uLmxvYWRzKHJlc3VsdFsiY29udGVudCJd",
                "WzBdWyJ0ZXh0Il0pCgogICAgZGVmIHBhZ2VzKHNlbGYsIG5hbWUsICoqYXJncyk6CiAgICAgICAgc2VlbiA9IHNldCgpCiAgICAgICAgd2hpbGUgVHJ1ZToK",
                "ICAgICAgICAgICAgcmVzdWx0ID0gc2VsZi5jYWxsKG5hbWUsIGRpY3QoYXJncywgbGltaXQ9MTAwKSkKICAgICAgICAgICAgeWllbGQgZnJvbSByZXN1bHRb",
                "Iml0ZW1zIl0KICAgICAgICAgICAgY3Vyc29yID0gcmVzdWx0LmdldCgibmV4dF9jdXJzb3IiKQogICAgICAgICAgICBpZiBub3QgY3Vyc29yOgogICAgICAg",
                "ICAgICAgICAgcmV0dXJuCiAgICAgICAgICAgIGlmIGN1cnNvciBpbiBzZWVuOgogICAgICAgICAgICAgICAgcmFpc2UgVmFsdWVFcnJvcigiUmVwZWF0ZWQg",
                "cGFnZS4gRXhjbHVzaW9ucyBhcmUgaW5jb21wbGV0ZS4iKQogICAgICAgICAgICBzZWVuLmFkZChjdXJzb3IpCiAgICAgICAgICAgIGFyZ3NbImN1cnNvciJd",
                "ID0gY3Vyc29yCgogICAgZGVmIGhpc3Rvcnkoc2VsZiwgY29ubmVjdGlvbj1Ob25lKToKICAgICAgICBmb3IgY2FtcGFpZ24gaW4gc2VsZi5wYWdlcygic21v",
                "cmVfbGlzdF9saW5rZWRpbl9hY2NvdW50X2NhbXBhaWducyIpOgogICAgICAgICAgICBpZiBjb25uZWN0aW9uIGFuZCBjYW1wYWlnblsiY29ubmVjdGlvbl9p",
                "ZCJdICE9IGNvbm5lY3Rpb246CiAgICAgICAgICAgICAgICBjb250aW51ZQogICAgICAgICAgICBmb3Igcm93IGluIHNlbGYucGFnZXMoInNtb3JlX2xpc3Rf",
                "bGlua2VkaW5fY2FtcGFpZ25fcmVjaXBpZW50cyIsIGFjY291bnRfY2FtcGFpZ25faWQ9Y2FtcGFpZ25bImlkIl0pOgogICAgICAgICAgICAgICAgcGVyc29u",
                "ID0gcm93LmdldCgicGVyc29uIikgb3Ige30KICAgICAgICAgICAgICAgIHlpZWxkIHsic2VuZGVyIjogY2FtcGFpZ25bImNvbm5lY3Rpb25faWQiXSwgInBy",
                "b2ZpbGUiOiBwZXJzb24uZ2V0KCJsaW5rZWRpbl91cmwiKSwKICAgICAgICAgICAgICAgICAgICAgICAicm9sZSI6IHBlcnNvbi5nZXQoImhlYWRsaW5lIikg",
                "b3IgcGVyc29uLmdldCgidGl0bGUiKSwgImNvbXBhbnkiOiBwZXJzb24uZ2V0KCJjb21wYW55IiksCiAgICAgICAgICAgICAgICAgICAgICAgIm1lbWJlciI6",
                "IHJvdy5nZXQoIm1lbWJlcl91cm4iKSwgImludml0ZWQiOiByb3cuZ2V0KCJpbnZpdGF0aW9uX3NlbnRfYXQiKSwKICAgICAgICAgICAgICAgICAgICAgICAi",
                "YWNjZXB0ZWQiOiByb3cuZ2V0KCJhY2NlcHRhbmNlX29ic2VydmVkX2F0IiksICJyZXBsaWVkIjogcm93LmdldCgibGFzdF9yZXBseV9hdCIpLAogICAgICAg",
                "ICAgICAgICAgICAgICAgICJwZXJzb25hbF9ub3RlIjogYm9vbCgocm93LmdldCgiaW52aXRhdGlvbl9ub3RlIikgb3IgIiIpLnN0cmlwKCkpLAogICAgICAg",
                "ICAgICAgICAgICAgICAgICJzZWNvbmRfYXQiOiByb3cuZ2V0KCJtZXNzYWdlX3NlbnRfYXQiKSwKICAgICAgICAgICAgICAgICAgICAgICAicGVyc29uYWxf",
                "c2Vjb25kIjogYm9vbCgocm93LmdldCgiZmlyc3RfbWVzc2FnZSIpIG9yICIiKS5zdHJpcCgpIGFuZCByb3cuZ2V0KCJtZXNzYWdlX3NlbnRfYXQiKSl9Cgog",
                "ICAgZGVmIGVsaWdpYmlsaXR5KHNlbGYsIGNvbm5lY3Rpb24pOgogICAgICAgIHNlbmRlciwgPSBbcyBmb3IgcyBpbiBzZWxmLmNvbm5lY3Rpb25zIGlmIHNb",
                "ImNvbm5lY3Rpb25faWQiXSA9PSBjb25uZWN0aW9uIGFuZCBzWyJzdGF0dXMiXSA9PSAiY29ubmVjdGVkIl0KICAgICAgICBub3RlcywgbWVzc2FnZXMgPSBz",
                "ZXQoKSwgc2V0KCkKICAgICAgICBmb3Igcm93IGluIHNlbGYuaGlzdG9yeShjb25uZWN0aW9uKToKICAgICAgICAgICAga2V5ID0gcm93WyJtZW1iZXIiXSBv",
                "ciByb3dbInByb2ZpbGUiXQogICAgICAgICAgICBpbnZpdGVkID0gaW5zdGFudChyb3dbImludml0ZWQiXSkKICAgICAgICAgICAgbm93ID0gZGF0ZXRpbWUu",
                "bm93KHRpbWV6b25lLnV0YykKICAgICAgICAgICAgaWYgbm90IGtleSBvciBub3QgaW52aXRlZCBvciBpbnZpdGVkID4gbm93OgogICAgICAgICAgICAgICAg",
                "Y29udGludWUKICAgICAgICAgICAgaWYgcm93WyJwZXJzb25hbF9ub3RlIl06CiAgICAgICAgICAgICAgICBub3Rlcy5hZGQoa2V5KQogICAgICAgICAgICBp",
                "ZiByb3dbInBlcnNvbmFsX3NlY29uZCJdIGFuZCBpbnZpdGVkIDw9IGluc3RhbnQocm93WyJzZWNvbmRfYXQiXSkgPD0gbm93OgogICAgICAgICAgICAgICAg",
                "bWVzc2FnZXMuYWRkKGtleSkKICAgICAgICBjb3VudCA9IHNlbmRlci5nZXQoImNvbmZpcm1lZF9saW5rZWRpbl9zZW5kc19jb3VudCIpIG9yIDAKICAgICAg",
                "ICByZXR1cm4gZGljdChpbnZpdGF0aW9ucz1sZW4obm90ZXMpLCBzZWNvbmRfbWVzc2FnZXM9bGVuKG1lc3NhZ2VzKSwgZXhhbXBsZXM9Y291bnQsCiAgICAg",
                "ICAgICAgICAgICAgICAgbWluaW11bV9tZXQ9bWluKGxlbihub3RlcyksIGxlbihtZXNzYWdlcykpID49IDEwMCkKCiAgICBkZWYgYmF0Y2goc2VsZiwgY29u",
                "bmVjdGlvbiwga2luZCwga2V5LCBpdGVtcywgY29uZmlybWVkPUZhbHNlKToKICAgICAgICBpZiBub3QgY29uZmlybWVkIG9yIG5vdCBzZWxmLmVsaWdpYmls",
                "aXR5KGNvbm5lY3Rpb24pWyJtaW5pbXVtX21ldCJdOgogICAgICAgICAgICByYWlzZSBWYWx1ZUVycm9yKCJUaGUgc2VuZGVyIG11c3Qgd3JpdGUgYm90aCBt",
                "ZXNzYWdlcy4iKQogICAgICAgIHBvbGljeSA9IHNlbGYuY2FsbCgic21vcmVfZ2V0X2xpbmtlZGluX2FjdGl2aXR5X3BvbGljeSIsIHsiY29ubmVjdGlvbl9p",
                "ZCI6IGNvbm5lY3Rpb259KQogICAgICAgIGxpbWl0ID0gbWluKDMwMCwgcG9saWN5WyJpbnZpdGF0aW9uX25vdGVfbGltaXQiXSkgaWYga2luZCA9PSAiaW52",
                "aXRlIiBlbHNlIDEwMDAKICAgICAgICBhbGxvd2VkID0geyJzb3VyY2VfdGV4dCIsICJmaXJzdF9uYW1lIiwgImNoYXJfbGltaXQiLCAicmVmIiwgInNldHRp",
                "bmciLCAibXVzdF9rZWVwIiwgIm11c3Rfbm90X2luY2x1ZGUifQogICAgICAgIGlmIG5vdCBpc2luc3RhbmNlKGl0ZW1zLCBsaXN0KSBvciBub3QgMSA8PSBs",
                "ZW4oaXRlbXMpIDw9IDIwMCBvciBhbnkoCiAgICAgICAgICAgICAgICBub3QgaXNpbnN0YW5jZShpdGVtLCBkaWN0KSBvciBzZXQoaXRlbSkgLSBhbGxvd2Vk",
                "IG9yIG5vdCBpdGVtLmdldCgicmVmIikgb3IKICAgICAgICAgICAgICAgIG5vdCBpdGVtLmdldCgic291cmNlX3RleHQiKSBvciBub3QgaXRlbS5nZXQoImZp",
                "cnN0X25hbWUiKSBvcgogICAgICAgICAgICAgICAgdHlwZShpdGVtLmdldCgiY2hhcl9saW1pdCIpKSBpcyBub3QgaW50IG9yIG5vdCAxIDw9IGl0ZW1bImNo",
                "YXJfbGltaXQiXSA8PSBsaW1pdCBmb3IgaXRlbSBpbiBpdGVtcyk6CiAgICAgICAgICAgIHJhaXNlIFZhbHVlRXJyb3IoIkNoZWNrIGVhY2ggaXRlbSBiZWZv",
                "cmUgc3VibWl0dGluZy4iKQogICAgICAgIGlmIGxlbih7aXRlbVsicmVmIl0gZm9yIGl0ZW0gaW4gaXRlbXN9KSAhPSBsZW4oaXRlbXMpOgogICAgICAgICAg",
                "ICByYWlzZSBWYWx1ZUVycm9yKCJVc2UgZGlzdGluY3QgcmVmZXJlbmNlcy4iKQogICAgICAgIHJldHVybiBzZWxmLmludm9rZSgic21vcmVfZHJhZnRfYmF0",
                "Y2giLCBkaWN0KHBsYXRmb3JtPSJsaW5rZWRpbiIsIHR5cGU9a2luZCwgbW9kZWw9InByb3NlLTEiLAogICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg",
                "ICAgICAgICAgICAgICAgICAgICAgIGlkZW1wb3RlbmN5X2tleT1rZXksIGl0ZW1zPWl0ZW1zKSkKCgpkZWYgc3RhZ2UoZm9sZGVyLCB3b3Jrc3BhY2UsIGNv",
                "bm5lY3Rpb24sIG1lbWJlciwgc2Vzc2lvbiwgbGVhZHMsIG5hbWU9Ik5ldyBwcm9zcGVjdHMiLCBjYW1wYWlnbj0iIiwgY29uZmlybWVkPUZhbHNlKToKICAg",
                "IGlmIG5vdCByZS5mdWxsbWF0Y2gociJzZXNfW2EtekEtWjAtOV8tXXsxLDEyMH0iLCBzZXNzaW9uKSBvciBub3Qgd29ya3NwYWNlIG9yIG5vdCBjb25uZWN0",
                "aW9uIG9yIG5vdCBtZW1iZXI6CiAgICAgICAgcmFpc2UgVmFsdWVFcnJvcigiVXNlIHRoZSBjdXJyZW50IERlc2t0b3Agc2Vzc2lvbiwgd29ya3NwYWNlIGFu",
                "ZCBzZW5kZXIuIikKICAgIGlmIG5vdCBpc2luc3RhbmNlKGxlYWRzLCBsaXN0KSBvciBub3QgMSA8PSBsZW4obGVhZHMpIDw9IDEwMDA6CiAgICAgICAgcmFp",
                "c2UgVmFsdWVFcnJvcigiU3VwcGx5IGEgSlNPTiBhcnJheSBvZiAxIHRvIDEsMDAwIGRyYWZ0cyBvbiBzdGRpbi4iKQogICAgaWYgZm9sZGVyLm5hbWUgIT0g",
                "InNtb3JlLWxpbmtlZGluIiBvciBmb2xkZXIucGFyZW50Lm5hbWUgIT0gInBsdWdpbi1kYXRhIiBvciBub3QgZm9sZGVyLmlzX2Fic29sdXRlKCk6CiAgICAg",
                "ICAgcmFpc2UgVmFsdWVFcnJvcigiVXNlIHRoZSBkcmFmdCBmb2xkZXIgc2hvd24gaW4gU2V0dGluZ3MuIikKICAgIGZvbGRlci5ta2Rpcihtb2RlPTBvNzAw",
                "LCBwYXJlbnRzPVRydWUsIGV4aXN0X29rPVRydWUpCiAgICBpZiBmb2xkZXIuaXNfc3ltbGluaygpIG9yIGZvbGRlci5zdGF0KCkuc3RfdWlkICE9IG9zLmdl",
                "dHVpZCgpIG9yIGZvbGRlci5zdGF0KCkuc3RfbW9kZSAmIDBvMDIyOgogICAgICAgIHJhaXNlIFZhbHVlRXJyb3IoIkNob29zZSBhIHByaXZhdGUgcGx1Z2lu",
                "IGRhdGEgZGlyZWN0b3J5LiIpCiAgICBwYXRoID0gZm9sZGVyIC8gZiJkcmFmdHMte3Nlc3Npb259Lmpzb24iCiAgICBpZiBhbnkocm93LmdldCgiaW52aXRh",
                "dGlvbl9ub3RlIikgb3Igcm93LmdldCgiZmlyc3RfbWVzc2FnZSIpIGZvciByb3cgaW4gbGVhZHMpIGFuZCBub3QgY29uZmlybWVkOgogICAgICAgIHJhaXNl",
                "IFZhbHVlRXJyb3IoIkNvbmZpcm0gYXV0aG9yc2hpcCBvZiB0aGUgZmlyc3QgMTAwIGludml0YXRpb25zIGFuZCAxMDAgc2Vjb25kIG1lc3NhZ2VzIGZpcnN0",
                "LiIpCiAgICBkYXRhID0ganNvbi5kdW1wcyhkaWN0KHdvcmtzcGFjZT13b3Jrc3BhY2UsIGNvbm5lY3Rpb249Y29ubmVjdGlvbiwgbWVtYmVyPW1lbWJlciwg",
                "c2Vzc2lvbj1zZXNzaW9uLCBsZWFkcz1sZWFkcywKICAgICAgICAgICAgICAgICAgICAgICAgICAgbmFtZT1uYW1lLCBjYW1wYWlnbj1jYW1wYWlnbiwgY29u",
                "ZmlybWVkPWNvbmZpcm1lZCkpCiAgICBpZiBsZW4oZGF0YSkgPiA1MDAwMDAwOgogICAgICAgIHJhaXNlIFZhbHVlRXJyb3IoIlNwbGl0IHRoaXMgZHJhZnQg",
                "YmF0Y2guIikKICAgIHdpdGggdGVtcGZpbGUuTmFtZWRUZW1wb3JhcnlGaWxlKGRpcj1mb2xkZXIsIG1vZGU9InciKSBhcyB0bXA6CiAgICAgICAgdG1wLndy",
                "aXRlKGRhdGEpCiAgICAgICAgdG1wLmZsdXNoKCkKICAgICAgICBvcy5saW5rKHRtcC5uYW1lLCBwYXRoKQogICAgcmV0dXJuIHsiYXdhaXRpbmdfaW1wb3J0",
                "IjogbGVuKGxlYWRzKX0KCgpkZWYgbWFpbigpOgogICAgY2xpID0gYXJncGFyc2UuQXJndW1lbnRQYXJzZXIoZGVzY3JpcHRpb249IlJlYWQgU-KAmW1vcmUg",
                "ZGF0YSBvciBzdGFnZSBkcmFmdHMuIE5vIHNlbmRpbmcgb3IgZW5yb2xsbWVudC4iKQogICAgY2xpLmFkZF9hcmd1bWVudCgiLS13b3Jrc3BhY2UiLCBoZWxw",
                "PSJSZXF1aXJlZCBmb3IgcmVhZHMgYWZ0ZXIgYWNjb3VudHMgYW5kIGZvciBzdGFnaW5nIikKICAgIGNvbW1hbmRzID0gY2xpLmFkZF9zdWJwYXJzZXJzKGRl",
                "c3Q9ImFjdGlvbiIsIHJlcXVpcmVkPVRydWUpCiAgICBjb21tYW5kcy5hZGRfcGFyc2VyKCJhY2NvdW50cyIpCiAgICBjb21tYW5kcy5hZGRfcGFyc2VyKCJ0",
                "b29scyIpCiAgICBjb21tYW5kcy5hZGRfcGFyc2VyKCJoaXN0b3J5IikKICAgIGNvbW1hbmRzLmFkZF9wYXJzZXIoImNvbnRhY3RzIikKICAgIGFuYWx5c2lz",
                "ID0gY29tbWFuZHMuYWRkX3BhcnNlcigiYW5hbHl6ZSIpCiAgICBzY29wZSA9IGFuYWx5c2lzLmFkZF9tdXR1YWxseV9leGNsdXNpdmVfZ3JvdXAocmVxdWly",
                "ZWQ9VHJ1ZSkKICAgIHNjb3BlLmFkZF9hcmd1bWVudCgiLS1hbGwtc2VuZGVycyIsIGFjdGlvbj0ic3RvcmVfdHJ1ZSIpCiAgICBzY29wZS5hZGRfYXJndW1l",
                "bnQoIi0tY29ubmVjdGlvbiIsIGFjdGlvbj0iYXBwZW5kIikKICAgIGNhbXBhaWduID0gY29tbWFuZHMuYWRkX3BhcnNlcigiY3JlYXRlLWNhbXBhaWduIiwg",
                "aGVscD0iQ3JlYXRlIGFuIGVtcHR5IHdvcmtzcGFjZSBjYW1wYWlnbiBhZnRlciBleHBsaWNpdCBhcHByb3ZhbCIpCiAgICBjYW1wYWlnbi5hZGRfYXJndW1l",
                "bnQoIi0tbmFtZSIsIHJlcXVpcmVkPVRydWUpCiAgICBjYW1wYWlnbi5hZGRfYXJndW1lbnQoIi0ta2V5IiwgcmVxdWlyZWQ9VHJ1ZSkKICAgIGNhbXBhaWdu",
                "LmFkZF9hcmd1bWVudCgiLS1hcHByb3ZlZCIsIGFjdGlvbj0ic3RvcmVfdHJ1ZSIsIHJlcXVpcmVkPVRydWUpCiAgICBjb21tYW5kcy5hZGRfcGFyc2VyKCJl",
                "bGlnaWJpbGl0eSIpLmFkZF9hcmd1bWVudCgiLS1jb25uZWN0aW9uIiwgcmVxdWlyZWQ9VHJ1ZSkKICAgIGJhdGNoID0gY29tbWFuZHMuYWRkX3BhcnNlcigi",
                "YmF0Y2giLCBoZWxwPSJTdWJtaXQgYSBwYWlkIExpbmtlZEluIHdyaXRpbmcgYmF0Y2ggZnJvbSBzdGRpbiBhZnRlciBhcHByb3ZhbCIpCiAgICBiYXRjaC5h",
                "ZGRfYXJndW1lbnQoIi0tY29ubmVjdGlvbiIsIHJlcXVpcmVkPVRydWUpCiAgICBiYXRjaC5hZGRfYXJndW1lbnQoIi0ta2V5IiwgcmVxdWlyZWQ9VHJ1ZSkK",
                "ICAgIGJhdGNoLmFkZF9hcmd1bWVudCgiLS10eXBlIiwgY2hvaWNlcz1bImludml0ZSIsICJtZXNzYWdlIl0sIHJlcXVpcmVkPVRydWUpCiAgICBiYXRjaC5h",
                "ZGRfYXJndW1lbnQoIi0tYXBwcm92ZWQiLCBhY3Rpb249InN0b3JlX3RydWUiLCByZXF1aXJlZD1UcnVlKQogICAgYmF0Y2guYWRkX2FyZ3VtZW50KCItLWNv",
                "bmZpcm1lZC1hdXRob3IiLCBhY3Rpb249InN0b3JlX3RydWUiLCByZXF1aXJlZD1UcnVlKQogICAgc3RhdHVzID0gY29tbWFuZHMuYWRkX3BhcnNlcigic3Rh",
                "dHVzIikKICAgIHN0YXR1cy5hZGRfYXJndW1lbnQoImJhdGNoX2lkIikKICAgIHN0YXR1cy5hZGRfYXJndW1lbnQoIi0tYWZ0ZXIiLCB0eXBlPWludCwgZGVm",
                "YXVsdD0tMSkKICAgIGNhbGwgPSBjb21tYW5kcy5hZGRfcGFyc2VyKCJyZWFkIikKICAgIGNhbGwuYWRkX2FyZ3VtZW50KCJ0b29sIiwgY2hvaWNlcz1zb3J0",
                "ZWQocmVhZHMpKQogICAgY2FsbC5hZGRfYXJndW1lbnQoImFyZ3VtZW50cyIsIHR5cGU9anNvbi5sb2FkcykKICAgIGRyYWZ0ID0gY29tbWFuZHMuYWRkX3Bh",
                "cnNlcigic3RhZ2UiLCBoZWxwPSJSZWFkIG5ldyBkcmFmdCByb3dzIGZyb20gc3RkaW47IG5ldmVyIG92ZXJ3cml0ZSBhIHBlbmRpbmcgaW1wb3J0IikKICAg",
                "IGRyYWZ0LmFkZF9hcmd1bWVudCgiLS1jb25uZWN0aW9uIiwgcmVxdWlyZWQ9VHJ1ZSkKICAgIGRyYWZ0LmFkZF9hcmd1bWVudCgiLS1tZW1iZXIiLCByZXF1",
                "aXJlZD1UcnVlKQogICAgZHJhZnQuYWRkX2FyZ3VtZW50KCItLXNlc3Npb24iLCByZXF1aXJlZD1UcnVlKQogICAgZHJhZnQuYWRkX2FyZ3VtZW50KCItLWRh",
                "dGEiLCByZXF1aXJlZD1UcnVlLCB0eXBlPVBhdGgpCiAgICBkcmFmdC5hZGRfYXJndW1lbnQoIi0tbmFtZSIsIHJlcXVpcmVkPVRydWUpCiAgICBkcmFmdC5h",
                "ZGRfYXJndW1lbnQoIi0tY2FtcGFpZ24iLCBkZWZhdWx0PSIiKQogICAgZHJhZnQuYWRkX2FyZ3VtZW50KCItLWNvbmZpcm1lZC1hdXRob3IiLCBhY3Rpb249",
                "InN0b3JlX3RydWUiKQogICAgYXJncyA9IGNsaS5wYXJzZV9hcmdzKCkKICAgIGlmIGFyZ3MuYWN0aW9uICE9ICJhY2NvdW50cyIgYW5kIG5vdCBhcmdzLndv",
                "cmtzcGFjZToKICAgICAgICBjbGkuZXJyb3IoIlNwZWNpZnkgLS13b3Jrc3BhY2UgYmVmb3JlIHRoZSBjb21tYW5kLiIpCiAgICBpZiBhcmdzLmFjdGlvbiA9",
                "PSAic3RhZ2UiOgogICAgICAgIHJlc3VsdCA9IHN0YWdlKGFyZ3MuZGF0YSwgYXJncy53b3Jrc3BhY2UsIGFyZ3MuY29ubmVjdGlvbiwgYXJncy5tZW1iZXIs",
                "IGFyZ3Muc2Vzc2lvbiwganNvbi5sb2FkKHN5cy5zdGRpbiksCiAgICAgICAgICAgICAgICAgICAgICAgYXJncy5uYW1lLCBhcmdzLmNhbXBhaWduLCBhcmdz",
                "LmNvbmZpcm1lZF9hdXRob3IpCiAgICBlbHNlOgogICAgICAgIGNsaWVudCA9IFJlc2VhcmNoKGFyZ3Mud29ya3NwYWNlKQogICAgICAgIGlmIGFyZ3MuYWN0",
                "aW9uID09ICJhY2NvdW50cyI6CiAgICAgICAgICAgIHJlc3VsdCA9IHsid29ya3NwYWNlIjogY2xpZW50LndvcmtzcGFjZSwgImNvbm5lY3Rpb25zIjogW3tr",
                "OiBjLmdldChrKSBmb3IgayBpbgogICAgICAgICAgICAgICAgICAgICAgKCJkaXNwbGF5X25hbWUiLCAiY29ubmVjdGlvbl9pZCIsICJtZW1iZXJfdXJuIiwg",
                "InN0YXR1cyIsICJjb25maXJtZWRfbGlua2VkaW5fc2VuZHNfY291bnQiKX0gZm9yIGMgaW4gY2xpZW50LmNvbm5lY3Rpb25zXX0KICAgICAgICBlbGlmIGFy",
                "Z3MuYWN0aW9uID09ICJlbGlnaWJpbGl0eSI6CiAgICAgICAgICAgIHJlc3VsdCA9IGNsaWVudC5lbGlnaWJpbGl0eShhcmdzLmNvbm5lY3Rpb24pCiAgICAg",
                "ICAgZWxpZiBhcmdzLmFjdGlvbiA9PSAiYW5hbHl6ZSI6CiAgICAgICAgICAgIHJvd3MgPSBsaXN0KGNsaWVudC5oaXN0b3J5KCkpCiAgICAgICAgICAgIGF2",
                "YWlsYWJsZSA9IHtzWyJjb25uZWN0aW9uX2lkIl0gZm9yIHMgaW4gY2xpZW50LmNvbm5lY3Rpb25zfSB8IHtyWyJzZW5kZXIiXSBmb3IgciBpbiByb3dzfQog",
                "ICAgICAgICAgICBzZWxlY3RlZCA9IGF2YWlsYWJsZSBpZiBhcmdzLmFsbF9zZW5kZXJzIGVsc2Ugc2V0KGFyZ3MuY29ubmVjdGlvbikKICAgICAgICAgICAg",
                "aWYgbm90IHNlbGVjdGVkIG9yIG5vdCBzZWxlY3RlZCA8PSBhdmFpbGFibGU6CiAgICAgICAgICAgICAgICByYWlzZSBWYWx1ZUVycm9yKCJDaGVjayB0aGUg",
                "c2VsZWN0ZWQgc2VuZGVycy4iKQogICAgICAgICAgICByZXN1bHQgPSBzdW1tYXJpemUocm93cywgc29ydGVkKHNlbGVjdGVkKSwgZGF0ZXRpbWUubm93KHRp",
                "bWV6b25lLnV0YykpCiAgICAgICAgZWxpZiBhcmdzLmFjdGlvbiA9PSAiY3JlYXRlLWNhbXBhaWduIjoKICAgICAgICAgICAgaWYgbm90IGFyZ3MubmFtZS5z",
                "dHJpcCgpIG9yIGxlbihhcmdzLm5hbWUpID4gMjAwIG9yIG5vdCBhcmdzLmtleToKICAgICAgICAgICAgICAgIHJhaXNlIFZhbHVlRXJyb3IoIlNwZWNpZnkg",
                "dGhlIGFwcHJvdmVkIGNhbXBhaWduIG5hbWUgYW5kIGtleS4iKQogICAgICAgICAgICByZXN1bHQgPSBjbGllbnQuaW52b2tlKCJzbW9yZV9jcmVhdGVfd29y",
                "a3NwYWNlX2NhbXBhaWduIiwKICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICBkaWN0KG5hbWU9YXJncy5uYW1lLCB0eXBlPSJsZWFkX2xpc3Qi",
                "LCBpZGVtcG90ZW5jeV9rZXk9YXJncy5rZXkpKQogICAgICAgIGVsaWYgYXJncy5hY3Rpb24gPT0gImJhdGNoIjoKICAgICAgICAgICAgcmVzdWx0ID0gY2xp",
                "ZW50LmJhdGNoKGFyZ3MuY29ubmVjdGlvbiwgYXJncy50eXBlLCBhcmdzLmtleSwganNvbi5sb2FkKHN5cy5zdGRpbiksIGFyZ3MuY29uZmlybWVkX2F1dGhv",
                "cikKICAgICAgICBlbGlmIGFyZ3MuYWN0aW9uID09ICJzdGF0dXMiOgogICAgICAgICAgICByZXN1bHQgPSBjbGllbnQuaW52b2tlKCJzbW9yZV9nZXRfZHJh",
                "ZnRfYmF0Y2giLCB7ImJhdGNoX2lkIjogYXJncy5iYXRjaF9pZCwgImFmdGVyIjogYXJncy5hZnRlciwgImxpbWl0IjogMTAwfSkKICAgICAgICAgICAgaWYg",
                "cmVzdWx0LmdldCgicGxhdGZvcm0iKSAhPSAibGlua2VkaW4iOgogICAgICAgICAgICAgICAgcmFpc2UgVmFsdWVFcnJvcigiV3JvbmcgYmF0Y2ggcGxhdGZv",
                "cm0uIikKICAgICAgICBlbGlmIGFyZ3MuYWN0aW9uID09ICJ0b29scyI6CiAgICAgICAgICAgIHJlc3VsdCA9IHt9CiAgICAgICAgICAgIGN1cnNvciA9ICIi",
                "CiAgICAgICAgICAgIHNlZW4gPSBzZXQoKQogICAgICAgICAgICB3aGlsZSBjdXJzb3Igbm90IGluIHNlZW46CiAgICAgICAgICAgICAgICBzZWVuLmFkZChj",
                "dXJzb3IpCiAgICAgICAgICAgICAgICBwYWdlID0gY2xpZW50LnJwYygidG9vbHMvbGlzdCIsIHsiY3Vyc29yIjogY3Vyc29yfSBpZiBjdXJzb3IgZWxzZSB7",
                "fSkKICAgICAgICAgICAgICAgIHJlc3VsdC51cGRhdGUoe3RbIm5hbWUiXTogdFsiaW5wdXRTY2hlbWEiXSBmb3IgdCBpbiBwYWdlWyJ0b29scyJdIGlmIHRb",
                "Im5hbWUiXSBpbgogICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgcmVhZHMgfCB7InNtb3JlX2RyYWZ0X2JhdGNoIiwgInNtb3JlX2dldF9kcmFmdF9i",
                "YXRjaCJ9fSkKICAgICAgICAgICAgICAgIGN1cnNvciA9IHBhZ2UuZ2V0KCJuZXh0Q3Vyc29yIikKICAgICAgICAgICAgICAgIGlmIG5vdCBjdXJzb3I6CiAg",
                "ICAgICAgICAgICAgICAgICAgYnJlYWsKICAgICAgICAgICAgZWxzZToKICAgICAgICAgICAgICAgIHJhaXNlIFZhbHVlRXJyb3IoIlJlcGVhdGVkIHRvb2wg",
                "cGFnZS4iKQogICAgICAgIGVsaWYgYXJncy5hY3Rpb24gPT0gImhpc3RvcnkiOgogICAgICAgICAgICByZXN1bHQgPSBsaXN0KGNsaWVudC5oaXN0b3J5KCkp",
                "CiAgICAgICAgZWxpZiBhcmdzLmFjdGlvbiA9PSAiY29udGFjdHMiOgogICAgICAgICAgICByZXN1bHQgPSBbcm93WyJsaW5rZWRpbl91cmwiXSBmb3Igcm93",
                "IGluIGNsaWVudC5wYWdlcygic21vcmVfbGlzdF9saW5rZWRpbl9wZW9wbGUiKV0KICAgICAgICBlbHNlOgogICAgICAgICAgICByZXN1bHQgPSBjbGllbnQu",
                "Y2FsbChhcmdzLnRvb2wsIGFyZ3MuYXJndW1lbnRzKQogICAgcHJpbnQoanNvbi5kdW1wcyhyZXN1bHQsIGVuc3VyZV9hc2NpaT1GYWxzZSkpCgoKaWYgX19u",
                "YW1lX18gPT0gIl9fbWFpbl9fIjoKICAgIHRyeToKICAgICAgICBtYWluKCkKICAgIGV4Y2VwdCBGaWxlRXhpc3RzRXJyb3I6CiAgICAgICAgc3lzLmV4aXQo",
                "IlJldmlldyB0aGUgd2FpdGluZyBkcmFmdCBpbXBvcnQgYmVmb3JlIHN0YWdpbmcgYW5vdGhlciBiYXRjaC4iKQogICAgZXhjZXB0IHVybGxpYi5lcnJvci5I",
                "VFRQRXJyb3IgYXMgZXJyb3I6CiAgICAgICAgc3lzLmV4aXQoZiJIVFRQIHtlcnJvci5jb2RlfS4gQ2hlY2sgYWNjZXNzIGFuZCBiaWxsaW5nIGJlZm9yZSBy",
                "ZXRyeWluZy4iKQogICAgZXhjZXB0IChPU0Vycm9yLCBWYWx1ZUVycm9yLCBLZXlFcnJvciwgVHlwZUVycm9yLCBJbmRleEVycm9yKSBhcyBlcnJvcjoKICAg",
                "ICAgICBzeXMuZXhpdChmIlN0b3BwZWQgKHt0eXBlKGVycm9yKS5fX25hbWVfX30pLiBDaGVjayBhY2Nlc3MsIGlucHV0IGFuZCBiaWxsaW5nIGJlZm9yZSBy",
                "ZXRyeWluZy4iKQo",
            ].join(""),
        },
    }),
    {
        id: "smore", kind: "mcp", origin: "smore", sourceID: "smore", version: "1.0.0",
        name: "smore", tool: "smore_list_workspace_campaigns", label: "Read S’more workspace campaigns, leads and analytics", actions: ["campaigns"],
    },
    google("calendar", "google_calendar_free_busy", "Check calendar availability for guest scheduling"),
    google("inbox", "google_gmail_search", "Search the connected inbox"),
    builtin("websearch", "Find public sources on the web", ["search", "web"]),
    builtin("webfetch", "Read public pages from links", ["links", "web"]),
    builtin("glob", "Find files and video footage in the work folder", ["files"]),
    builtin("read", "Read documents in the work folder", ["read"]),
].map((entry) => Object.freeze({ ...entry, actions: Object.freeze(entry.actions) }));

const extraSkills = [];

function entries() {
    return baseReviewed.concat(extraSkills);
}

function registerSkill(spec) {
    const entry = pluginSkill(spec);
    if (entries().some((item) => item.id === entry.id)) throw new Error("Duplicate skill entry");
    extraSkills.push(entry);
    return entry;
}

function unregisterSkill(id) {
    const index = extraSkills.findIndex((item) => item.id === id);
    if (index < 0) return false;
    extraSkills.splice(index, 1);
    return true;
}

function lookup(id) {
    return entries().find((entry) => entry.id === id) || null;
}

function skillsFor(member, list = entries()) {
    if (!member || !Array.isArray(list)) return [];
    const skills = list.filter((entry) => entry && entry.kind === "skill");
    if (member.pluginId) {
        return skills.filter((entry) => entry.origin === "plugin" && entry.pluginId === member.pluginId);
    }
    const approved = new Set([
        ...(Array.isArray(member.capabilities) ? member.capabilities : []),
        ...(Array.isArray(member.skills) ? member.skills : []),
        ...(Array.isArray(member.setup?.components)
            ? member.setup.components.filter((c) => c?.status === "ready").map((c) => c.id)
            : []),
    ]);
    return skills.filter((entry) => approved.has(entry.id));
}

function smoreChat(member) {
    if (!member || member.campSmore === false || member.setup?.restricted?.includes("smore")) return false;
    if (member.tools === undefined) return !member.preset;
    return Array.isArray(member.tools) && member.tools.some((tool) => tool?.kind === "mcp" && tool.name === "smore");
}

function needsGoogle(server, camp) {
    if (server?.name !== lookup("google-inbox").name || ["connected", "pending", "disabled"].includes(server.status)) return false;
    camp.changed.Version();
    camp.googleAccess?.changed.Version();
    const scout = camp.team.read().members.find((member) => member.preset === "scout" && member.id === "scout");
    const authorized = scout && camp.googleAccess?.state(scout).authorized;
    return !authorized && camp.state.google !== "ready";
}

const rules = [
    ["timing", /\b(?:(?:clip|episode|video|segment) (?:durations?|lengths?|timing|run ?time)|(?:total|sum|calculate|add up) (?:the )?(?:durations?|lengths?|running time|run ?time))\b/],
    ["research", /\b(?:research(?:er|ing)?|investigat(?:e|ing)|look up|background on|(?:find|source) (?:guests?|topics?)|topic ideas|guest bios?|fact check|podcasts?|episodes?)\b/],
    ["draft", /\b(?:draft(?:s|ing)?|writ(?:e|ing)|outlin(?:es?|ing)|scripts?|show notes|talking points|interview questions|podcasts?|episodes?)\b/],
    ["video", /\b(?:(?:videos?|clips?)\b(?! (?:durations?|lengths?|timing|run ?time)\b)|footage|storyboards?|shorts?)\b/],
    ["calendar", /\b(?:schedul(?:e|ing)|calendars?|availability|(?:meeting|free) times?|open slots?|(?:arrange|coordinate|line up) (?:interviews?|guests?)|podcasts?)\b/],
    ["inbox", /\b(?:inbox|search (?:my )?(?:e?mail|messages)|read (?:my )?(?:e?mail|messages))\b/],
    ["drive", /\b(?:cloud files|shared drive|google drive)\b/],
    ["search", /\b(?:web search|search (?:the )?web|find (?:public )?sources|online research|research online|search online|look up)\b/],
    ["links", /\b(?:urls?|links?|web pages?)\b/],
    ["web", /\b(?:websites?|competitors?|watch prices|compare prices)\b/],
    ["shared-notes", /\b(?:shared (?:notes|memories)|camp memories|recall notes)\b/],
    ["files", /\b(?:(?:list|find|locate|catalog|organize|manage) (?:my |local )?(?:files|videos?|clips?|footage)|video library)\b/],
    ["read", /\b(?:read|review|summarize) (?:my |local )?(?:documents?|files?|transcripts?|briefs?)\b/],
    ["campaigns", /\b(?:s ?more|campaigns?|outreach|leads?|senders?|linkedin|reddit)(?:\s+(?:metrics?|analytics?|performance|stats?|status|reports?|reporting|activity|summaries|summary))?\b/],
    ["verify", /\b(?:verify|verification|quality assurance|spec audit|check requirements|audit (?:the )?work)\b/],
    ["book", /\b(?:book(?:ing)?|create events?)\b/],
    ["send", /\b(?:send|email guests?|invite guests?)\b/],
    ["publish", /\b(?:publish|upload|post online)\b/],
];

function match(input, keepNegated = false) {
    const raw = input.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const text = keepNegated ? raw : raw.replace(/\b(?:never|do not|don t|cannot|can t|must not|without|no)\s+(?:[a-z]+\s+(?:or|and)\s+)?[a-z]+(?:\s+(?:outreach|emails?|messages?|posts?|replies|anything|guests?|events?))?/g, " ");
    return rules.filter(([id, pattern]) => id === raw || pattern.test(text)).map(([id]) => id);
}

function requested(description, actions) {
    const explicit = actions.map((action) => match(action, true));
    const required = new Set(explicit.flat());
    const inferred = match(description);
    const wanted = rules.map(([id]) => id).filter((id) => required.has(id) || inferred.includes(id));
    if (!wanted.length || explicit.some((ids) => !ids.length)) wanted.push("other");
    return { wanted, required };
}

function folder(path) {
    if (typeof path !== "string" || path.length > 4096 || /[\u0000-\u001f]/.test(path)) return "";
    const windows = /^[a-z]:[\\/]/i.test(path);
    const absolute = windows ? path.replace(/\\/g, "/") : path;
    if (!absolute.startsWith("/") && !windows) return "";
    const parts = absolute.slice(windows ? 3 : 1).split("/");
    return parts.some((part) => !part || part === "." || part === ".." || /[\\:]/.test(part)) ? "" : absolute;
}

const timeoutMs = 3500;
const kinds = ["mcp", "plugin", "skill"];

async function wait(signal, timeout, request) {
    if (signal?.aborted || timeout <= 0) return null;
    let stop;
    const cancelled = new Promise((resolve) => { stop = () => resolve(null); });
    const timer = setTimeout(stop, timeout);
    signal?.addEventListener("abort", stop, { once: true });
    try {
        return await (request ? Promise.race([request(), cancelled]) : cancelled);
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", stop);
    }
}

async function inventory(Server, directory, signal, current) {
    const deadline = Date.now() + timeoutMs;
    const options = { server: "local", directory, timeout: 3 };
    async function read(kind, timeout = timeoutMs) {
        const result = await wait(signal, timeout, () => Server.RequestAsync("GET", "/api/" + kind, null, options));
        if (result?.ok !== true) return null;
        const location = result.json?.location;
        if (location?.workspaceID || folder(location?.directory) !== folder(directory)) return "stale";
        const data = result.json.data;
        return Array.isArray(data) && data.length <= 512 ? data : null;
    }
    async function snapshot(plugins, timeout) {
        const [mcp, plugin, skill] = await Promise.all([
            read("mcp", timeout), plugins ?? read("plugin", timeout), read("skill", timeout),
        ]);
        if (signal?.aborted || !current() || [mcp, plugin, skill].includes("stale")) return "stale";
        if (Date.now() >= deadline) return {};
        return { mcp, plugin, skill };
    }
    const first = await snapshot();
    if (first === "stale" || first.plugin?.length !== 0) return first;
    for (const delay of [150, 350, 750, 1250]) {
        if (signal?.aborted || Date.now() + delay >= deadline) break;
        await wait(signal, delay);
        if (signal?.aborted || !current()) return "stale";
        const plugin = await read("plugin", deadline - Date.now());
        if (signal?.aborted || !current() || plugin === "stale") return "stale";
        if (!plugin || Date.now() >= deadline) break;
        if (plugin.length) return snapshot(plugin, deadline - Date.now());
    }
    return { ...first, plugin: null };
}

const searches = [
    { term: "google-calendar-mcp", name: "@cocal/google-calendar-mcp", action: "calendar" },
    { term: "exa-mcp-server", name: "exa-mcp-server", action: "search" },
];

async function search(Http, query, signal) {
    const result = await wait(signal, timeoutMs, () => Http.FetchAsync({
        method: "GET", url: "https://registry.npmjs.org/-/v1/search?size=5&text=" + query.term,
        headers: { Accept: "application/json", "Cache-Control": "no-cache" }, timeout: 3,
    }));
    if (result?.ok !== true || result.status !== 200 || typeof result.text !== "string" || !result.text || result.text.length > 65536) return null;
    const data = result.json;
    const date = data?.time ?? result.headers?.date;
    const age = result.headers?.age ?? "0";
    if (typeof date !== "string" || date.length > 64 || typeof age !== "string" || !/^\d{1,4}$/.test(age) || Number(age) > 3600) return null;
    const time = Date.parse(date);
    if (!Number.isFinite(time) || Math.abs(Date.now() - time) > 3600000) return null;
    if (!Array.isArray(data?.objects) || data.objects.length > 5) return null;
    const matches = data.objects.filter((row) => row?.package?.name === query.name);
    if (!matches.length) return [];
    const version = matches[0].package.version;
    if (matches.length !== 1 || typeof version !== "string" || !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(version)) return null;
    return [{ action: query.action, sourceID: "npm", name: query.name, version, state: "needs-review" }];
}

function connector(options, entry) {
    const { member, scope, directory, googleAccess } = options;
    if (!scope || member?.preset !== "scout" || member.id !== "scout" || typeof googleAccess?.state !== "function") return false;
    const current = googleAccess.state(member);
    return current?.authorized === true && current.ready === true && current.scope === scope && current.member === member.id &&
        current.purpose === "scout" && current.directory === directory && !!current.version &&
        Array.isArray(current.capabilities) && current.capabilities.includes(entry.access);
}

function availability(options, entry, rows, version) {
    if (entry.origin === "smore") {
        if (options.member && !smoreChat(options.member)) return "unavailable";
        return Array.isArray(rows) && rows.some((row) => row?.name === "smore" && row.status?.status === "connected")
            ? "existing" : "unavailable";
    }
    if (entry.id === "camp-timing" && options.member &&
        (options.member.preset || !/^own-\d+$/.test(options.member.id))) return "unavailable";
    if (entry.origin === "plugin") {
        if (!options.member || options.member.pluginId !== entry.pluginId) return "unavailable";
        if (!rows) return "unknown";
    }
    if (!rows) return entry.origin === "embedded" || entry.origin === "bundled" ? "unknown" : "unavailable";
    const path = entry.memberPath && folder(options.directory) + "/" + entry.memberPath;
    const matches = rows.filter((row) => {
        if (entry.kind === "mcp") return row?.name === entry.name;
        if (row?.id === entry.name) return true;
        if (!path) return false;
        if (entry.kind === "skill") return folder(row?.path) === path;
        const source = row?.source;
        if (source?.type === "local") return folder(source.path) === path;
        if (source?.type !== "package" || typeof source.target !== "string") return false;
        const target = source.target.replace(/^npm:/, "");
        return target === entry.name || target.startsWith(entry.name + "@");
    });
    if (!matches.length) {
        if (entry.origin === "embedded" || entry.origin === "plugin") return "install";
        return entry.origin === "bundled" ? "manual" : "unavailable";
    }
    if (matches.length !== 1) return "conflict";
    const row = matches[0];
    if (row.version !== undefined && row.version !== entry.version) return "conflict";
    if (entry.kind === "mcp") {
        if (entry.origin === "embedded") return "conflict";
        if (row.integrationID !== undefined) return "conflict";
        if (row.status?.status !== "connected") return "unavailable";
        if (entry.origin === "bundled") return "manual";
        return connector(options, entry) ? "existing" : "unavailable";
    }
    if (row.id !== entry.name) return "conflict";
    if (entry.kind === "skill") {
        const expected = path || folder(options.directory) + "/.opencode/skills/" + entry.name + "/SKILL.md";
        if (row.name !== entry.name || folder(row.path) !== expected) return "conflict";
        if (row.autoinvoke === false || typeof row.content !== "string" || !row.content.trim()) return "unavailable";
        if (entry.origin === "plugin") return "existing";
        return entry.origin === "embedded" ? "verify" : "manual";
    }
    const source = row.source;
    if (entry.origin === "builtin") {
        if (source?.type !== "builtin" || version !== entry.version) return "conflict";
    } else if (source?.type !== "local" || folder(source.path) !== path) return "conflict";
    if (row.state?.status !== "active" || row.features?.server !== true) return "unavailable";
    return entry.origin === "builtin" ? "existing" : "verify";
}

const priority = { existing: 0, verify: 1, install: 2, unknown: 3, manual: 4 };
const pending = {
    manual: "This bundled component needs manual setup.",
    unknown: "Check the local inventory before setup.",
};
const reasons = {
    calendar: "Calendar access is unavailable for this teammate. Suggest times for review.",
    inbox: "Inbox access is unavailable for this teammate.",
    drive: "Drive access is unavailable for this teammate.",
    book: "Booking requires separate approval.",
    send: "Sending requires separate approval.",
    publish: "Publishing requires separate approval.",
    other: "No reviewed capability matched. Choose tools manually.",
};

function select(options, { wanted, required }, lists, version) {
    const choices = [];
    const conflicts = new Set();
    for (const entry of entries()) {
        const actions = entry.actions.filter((action) => wanted.includes(action));
        if (!actions.length) continue;
        const state = availability(options, entry, lists[entry.kind], version);
        if (state === "conflict") for (const action of actions) conflicts.add(action);
        if (state === "conflict" || state === "unavailable") continue;
        const { id, label, sourceID, kind } = entry;
        choices.push({ id, label, sourceID, kind, version: entry.version, state, actions });
    }
    const needed = (item) => item.actions.filter((action) => required.has(action)).length;
    choices.sort((a, b) => Number(a.state in pending) - Number(b.state in pending) ||
        needed(b) - needed(a) || priority[a.state] - priority[b.state] ||
        b.actions.length - a.actions.length || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const remaining = new Set(wanted);
    const candidates = [];
    const capabilities = [];
    const gaps = [];
    for (const item of choices) {
        if (!item.actions.some((action) => remaining.has(action))) continue;
        candidates.push(item);
        const reason = pending[item.state];
        if (!reason) capabilities.push({ id: item.id, label: item.label, sourceID: item.sourceID });
        for (const action of item.actions) {
            if (remaining.delete(action) && reason) gaps.push({ action, reason });
        }
        if (candidates.length === 6) break;
    }
    for (const action of remaining) {
        if (conflicts.has(action)) gaps.push({ action, reason: "A conflicting installation needs review." });
        else if (choices.some((item) => item.actions.includes(action))) gaps.push({ action, reason: "Add this capability in a follow-up." });
        else gaps.push({ action, reason: reasons[action] || "No healthy reviewed tool is available for this action." });
    }
    return { candidates, capabilities, gaps };
}

function stopped(status) {
    return { ok: false, status, candidates: [], capabilities: [], gaps: [], review: [], metadata: "offline", missingInventory: [] };
}

async function discover(options = {}) {
    const { Server, Servers, Http, directory, member, googleAccess, scope, description = options.brief ?? "", actions = [], online, isCurrent, signal } = options;
    if (!folder(directory) || (member && (member.dir || member.directory) !== directory) ||
        typeof description !== "string" || description.length > 8192 || !Array.isArray(actions) || actions.length > 32 ||
        actions.some((action) => typeof action !== "string" || action.length > 64)) return stopped("invalid");
    const id = member?.id;
    const session = member?.sessionId;
    const preset = member?.preset;
    const current = () => isCurrent(scope) === true && (!Servers || Servers.Current() === "local") &&
        (!Server?.IsLive() || Server.IsLocal()) && (!member || (member.id === id && member.sessionId === session && member.preset === preset &&
            (member.dir || member.directory) === directory && (member.scope === undefined || member.scope === scope)));
    if (signal?.aborted) return stopped("cancelled");
    if (typeof isCurrent !== "function" || !current()) return stopped("stale");
    const wanted = requested(description, actions);
    const live = Server?.IsLive() === true;
    const version = live ? Server.Version?.() : null;
    const sameLocation = () => current() && live === (Server?.IsLive() === true) && (!live || version === Server.Version?.());
    const [lists, remote] = await Promise.all([
        live ? inventory(Server, directory, signal, sameLocation) : {},
        online === true && !options.offline && live && Http ? Promise.all(searches.map((query) => search(Http, query, signal))) : [],
    ]);
    if (signal?.aborted) return stopped("cancelled");
    if (!sameLocation() || lists === "stale") return stopped("stale");
    const missingInventory = kinds.filter((kind) => !lists[kind]);
    const metadata = !remote.length ? "offline" : remote.every(Boolean) ? "online" : remote.some(Boolean) ? "partial" : "unavailable";
    if (live && missingInventory.length) return { ...stopped("unavailable"), missingInventory, metadata };
    const selected = select({ directory, member, googleAccess, scope }, wanted, lists, version);
    const review = remote.flatMap((rows) => rows || []).filter((row) => selected.gaps.some((gap) => gap.action === row.action));
    return { ok: true, status: "ok", ...selected, review, metadata, missingInventory };
}

module.exports = Object.freeze({
    discover,
    lookup,
    needsGoogle,
    smoreChat,
    pluginSkill,
    registerSkill,
    unregisterSkill,
    skillsFor,
    entries,
});

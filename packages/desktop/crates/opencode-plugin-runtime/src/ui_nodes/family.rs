//! `family` on `ui.text`, `ui.rich` and a rich segment (contract 1.23), split from `ui_nodes.rs`.
//!
//! `ui.text` and `ui.rich` are Rune's own nodes and have no `family` prop, so [`install`] puts a
//! thin wrapper over each on `@opencode/ui`. A call that names no family goes straight to Rune's
//! node. One that does has `family` taken out of its props and segments, builds the node as
//! before, and hands it to the [`NODE`] host node, which sets the family on the built text.

use opencode_plugin_spec::TextFamily;
use rune::{El, Family};
use rune_psychoscript::{Data, Host, JsResult, NodeArgs, Val};

/// The host node the wrappers hand a built text to. `install` takes it off `@opencode/ui`, so a
/// plugin never sees it.
pub(super) const NODE: &str = "__textFamily";

/// The font a contract `family` name draws in. The two mono faces fall back to the bundled code
/// font, so a face a browser has not fetched yet keeps a fixed cell width. An unknown name is the
/// interface font.
pub fn text_family(name: &str) -> Family {
    match TextFamily::parse(name) {
        Some(TextFamily::Inter) => Family::Named("Inter"),
        Some(TextFamily::Geist) => Family::Named("Geist"),
        Some(TextFamily::FunnelDisplay) => Family::Named("Funnel Display"),
        Some(TextFamily::GeistMono) => Family::Named("Geist Mono, OpenMono"),
        Some(TextFamily::IbmPlexMono) => Family::Named("IBM Plex Mono, OpenMono"),
        None => Family::Sans,
    }
}

/// [`NODE`]: `family` restyles the whole text, and `spans` (`start, end, family` triples over the
/// text's UTF-8 bytes) restyles a rich text's segments.
pub(super) fn apply(a: &mut NodeArgs) -> Result<El, String> {
    let mut el = a.children.pop().ok_or("needs the text it restyles")?;
    if let Some(name) = a.string("family")
        && let Some(style) = el.text.as_deref().map(|t| t.style)
    {
        let style = style.family(text_family(name));
        // Explicit Inter uses its text cut (opsz 14), as the Camp type scale does.
        // Leaving the family unset keeps the interface font's automatic optical sizing.
        el = el.font(if name == "Inter" { style.optical_sizing(rune::OpticalSize::FontDefault) } else { style });
    }
    if let Some(Data::List(spans)) = a.data("spans") {
        for span in spans.chunks_exact(3) {
            if let (Some(start), Some(end), Some(name)) = (span[0].as_f64(), span[1].as_f64(), span[2].as_str()) {
                el = el.span_family(start as usize..end as usize, text_family(name));
            }
        }
    }
    Ok(el)
}

/// `(ui, node) -> boolean`: wraps `ui.text` and `ui.rich`. Rune's nodes read their arguments by
/// position and count, so a wrapper passes on exactly the arguments it was given.
pub(crate) const TEXT_FAMILY_JS: &str = r#"
return (function(ui, node) {
  const apply = ui[node];
  delete ui[node];
  const text = ui.text;
  const rich = ui.rich;
  if (typeof apply !== "function" || typeof text !== "function" || typeof rich !== "function") {
    return false;
  }
  function names(v) {
    return v !== null && typeof v === "object" && "family" in v;
  }
  // The family two layers name: the props layer's over the style layer's, as Rune layers the rest.
  function familyOf(a, ha, b, hb) {
    return hb && b.family != null ? b.family : ha ? a.family : undefined;
  }
  function without(props) {
    const out = {};
    const keys = Object.keys(props);
    for (let i = 0; i < keys.length; i++) {
      if (keys[i] !== "family") out[keys[i]] = props[keys[i]];
    }
    return out;
  }
  function utf8(s) {
    let n = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c < 0x80) n += 1;
      else if (c < 0x800) n += 2;
      else if (c >= 0xd800 && c < 0xdc00 && s.charCodeAt(i + 1) >= 0xdc00 && s.charCodeAt(i + 1) < 0xe000) {
        n += 4;
        i++;
      } else n += 3;
    }
    return n;
  }
  // The call's arguments with `family` out of its style and props.
  function layers(args, ha, hb) {
    const out = [];
    for (let i = 0; i < args.length; i++) out.push(args[i]);
    if (ha) out[1] = without(args[1]);
    if (hb) out[2] = without(args[2]);
    return out;
  }
  ui.text = function(content, a, b) {
    const ha = names(a);
    const hb = names(b);
    if (!ha && !hb) {
      const n = arguments.length;
      if (n === 1) return text(content);
      if (n === 2) return text(content, a);
      if (n === 3) return text(content, a, b);
      return text.apply(undefined, arguments);
    }
    const built = text.apply(undefined, layers(arguments, ha, hb));
    const family = familyOf(a, ha, b, hb);
    return typeof family === "string" ? apply({ family: family }, built) : built;
  };
  ui.rich = function(items, a, b) {
    const ha = names(a);
    const hb = names(b);
    let segments = false;
    if (Array.isArray(items)) {
      for (let i = 0; i < items.length; i++) {
        if (names(items[i])) {
          segments = true;
          break;
        }
      }
    }
    if (!ha && !hb && !segments) {
      const n = arguments.length;
      if (n === 1) return rich(items);
      if (n === 2) return rich(items, a);
      if (n === 3) return rich(items, a, b);
      return rich.apply(undefined, arguments);
    }
    const args = layers(arguments, ha, hb);
    const props = {};
    const family = familyOf(a, ha, b, hb);
    if (typeof family === "string") props.family = family;
    if (segments) {
      // Each segment keeps its place in the list, so an error still names the right one. Numbers
      // become strings here so the byte offsets below are the ones Rune lays out.
      const list = [];
      const spans = [];
      let at = 0;
      for (let i = 0; i < items.length; i++) {
        let item = items[i];
        if (typeof item === "number") item = String(item);
        if (typeof item === "string") {
          at += utf8(item);
        } else if (item !== null && typeof item === "object" && !Array.isArray(item)) {
          const named = item.family;
          item = without(item);
          if (typeof item.text === "number") item.text = String(item.text);
          const start = at;
          if (typeof item.text === "string") at += utf8(item.text);
          if (typeof named === "string" && at > start) spans.push(start, at, named);
        }
        list.push(item);
      }
      args[0] = list;
      if (spans.length > 0) props.spans = spans;
    }
    const built = rich.apply(undefined, args);
    return props.family !== undefined || props.spans !== undefined ? apply(props, built) : built;
  };
  return true;
});
"#;

/// Wraps `ui`'s `text` and `rich` so they take `family`. Without the [`NODE`] host node (a VM
/// built without the contract's nodes) it leaves `ui` as it was.
pub(crate) fn install(host: &mut Host<'_>, ui: Val) -> JsResult<()> {
    let ctx = host.ctx();
    let node = ctx.new_str(NODE);
    crate::chunk::eval_call(ctx, "=@opencode/ui.family", TEXT_FAMILY_JS, &[ui, node])
        .map(drop)
}

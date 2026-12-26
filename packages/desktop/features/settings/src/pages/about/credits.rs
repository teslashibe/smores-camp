//! OpenCode's credits and licence, at the head of the Third-party notices (`settings/about/about.tsx`
//! drew them on the page itself): the wordmark, the licence line and its text, the writers with the
//! count of other contributors, the illustrators, where it was first published and illustrated,
//! the site, the trademark, the typefaces, the tagline, the MIT and globe marks and the copyright
//! over Anomaly's brush mark, centred.

use std::collections::BTreeSet;

use opencode_i18n::t;
use opencode_ui::palette::Pal;
use rune::{El, Icon, Link, LinkPaint, TextStyle, Tx, col, el, icon, text};

use crate::host::SettingsHost;

/// `.settings-about-content`: 13 on 20 at 440, -0.04 tracking.
const BODY: TextStyle = TextStyle::new(13.0, 400.0).lh(20.0);

pub(super) const WRITERS: [&str; 16] = [
    "thdxr", "adamdotdev", "rekram1-node", "kitlangton", "iamdavidhill", "jayair", "fwang", "brendonovich", "nexxeln", "hona", "kommander", "jlongster", "vimtor", "r44vcorp", "simonklee", "arvsrn",
];
const ILLUSTRATORS: [&str; 4] = ["usrnk1", "ludvigrask_", "arvsrn", "iamdavidhill"];

/// OpenCode's own MIT licence, which the notices list beside the software it includes.
const LICENSE: &str = include_str!("../../../../../LICENSE");
/// The licence text's disclosure id, apart from the notices' own (counted from 0).
const LICENSE_ID: usize = usize::MAX;

static LEGAL: Icon = Icon { name: "about-legal", view: 91.0, body: include_str!("../../../assets/legal.svg.body") };
#[cfg(not(target_arch = "wasm32"))]
static BRUSH: Icon = Icon { name: "about-anomaly-brush", view: 110.0, body: include_str!("../../../assets/anomaly-brush.svg.body") };

fn profile(name: &str) -> String {
    match name {
        "r44vcorp" => "https://github.com/R44VC0RP".to_owned(),
        "ludvigrask_" => "https://x.com/ludvigrask_".to_owned(),
        _ => format!("https://github.com/{name}"),
    }
}

fn credit_line<H: SettingsHost + 'static>(p: &Pal, key: &str, words: String, entries: &[(String, String)]) -> El {
    let hover = LinkPaint::new().color(p.text).underline(p.text);
    let mut el = text(words.clone()).key(key.to_owned()).font(BODY).color(p.faint).wrap().align(rune::Align::Center);
    let mut cursor = 0usize;
    for (label, url) in entries {
        if let Some(rel) = words[cursor..].find(label.as_str()) {
            let start = cursor + rel;
            let end = start + label.len();
            el = el.link(Link::new(start..end, url.clone()).role("link").label(label.clone()).hover(hover));
            cursor = end;
        }
    }
    el.on_link(|s: &mut H, url: &str, tx: &mut Tx| crate::open_external(s, url, tx))
}

/// The credits, the licence text folded under them while `expanded` lacks it.
pub(super) fn view<H: SettingsHost + 'static>(s: &H, p: &Pal, expanded: &BTreeSet<usize>) -> El {
    let line = |key: &str, words: &str| text(words.to_owned()).key(key.to_owned()).font(BODY).color(p.muted).wrap().align(rune::Align::Center);
    let others = s.about_info().other_contributors;
    let others_label = opencode_i18n::plural!("settings.about.otherContributor", others);
    let mut writers: Vec<String> = WRITERS.iter().map(|w| (*w).to_owned()).collect();
    writers.push(others_label.clone());
    let mut writer_links: Vec<(String, String)> = WRITERS.iter().map(|w| ((*w).to_owned(), profile(w))).collect();
    writer_links.push((others_label, "https://github.com/anomalyco/opencode/graphs/contributors".to_owned()));
    let illustrator_links: Vec<(String, String)> = ILLUSTRATORS.iter().map(|w| ((*w).to_owned(), profile(w))).collect();
    let ink = p.muted;
    let (stem, weak) = (ink.alpha(ink.a * 0.2), ink.alpha(ink.a * 0.2 * 0.3));
    let wordmark = super::wordmark(&s.settings_pages().wordmark.letters, 178.0 / 234.0, stem, weak).key("settings-about-wordmark");
    let clipped = |key: &str, glyph: rune::IconSource, w: f32, h: f32| el().key(key.to_owned()).size(w, h).clip_soft(0.0).child(icon(glyph, w));
    #[cfg(not(target_arch = "wasm32"))]
    let brush = Some(clipped("settings-about-anomaly-brush", (&BRUSH).into(), 126.72, 48.384));
    #[cfg(target_arch = "wasm32")]
    let brush = super::brush_web::icon_for(s.waker()).map(|ic| clipped("settings-about-anomaly-brush", ic.into(), 126.72, 48.384));
    let site_words = t!("settings.about.website");
    let site = text(site_words)
        .key("settings-about-site")
        .dir(rune::Direction::Ltr)
        .font(BODY)
        .color(p.faint)
        .link(Link::new(0..site_words.len(), "https://opencode.ai").role("link").label(site_words).hover(LinkPaint::new().color(p.text).underline(p.text)))
        .on_link(|s: &mut H, url: &str, tx: &mut Tx| crate::open_external(s, url, tx));
    // The toggle sits centred under its line, as every credit does; the licence it opens keeps the
    // full width, its text to the start.
    let toggle = super::notices::render_disclosure::<H>(p, LICENSE_ID, t!("settings.about.notices.license"), LICENSE.trim(), expanded.contains(&LICENSE_ID)).items_center();
    let license = col().w_full().items_center().gap(8.0).child(line("license", t!("settings.about.license"))).child(toggle);
    col()
        .key("settings-about-credits")
        .w_full()
        .pt(8.0)
        .gap(24.0)
        .items_center()
        .child(wordmark)
        .child(license)
        .child(
            col()
                .w_full()
                .items_center()
                .gap(16.0)
                .child(credit_line::<H>(p, "writers", t!("settings.about.writtenByNames", names = opencode_i18n::list(&writers)), &writer_links))
                .child(credit_line::<H>(p, "illustrators", t!("settings.about.illustratedByNames", names = opencode_i18n::list(&ILLUSTRATORS)), &illustrator_links)),
        )
        .child(col().w_full().items_center().gap(16.0).child(line("published", t!("settings.about.firstPublished"))).child(line("illustrated", t!("settings.about.firstIllustrated"))))
        .child(site)
        .child(
            col()
                .w_full()
                .items_center()
                .gap(16.0)
                .child(line("description", t!("settings.about.description")))
                .child(line("trademark", t!("settings.about.trademark")))
                .child(line("typeset", t!("settings.about.typeset"))),
        )
        .child(line("tagline", t!("settings.about.tagline")))
        .child(clipped("settings-about-legal", (&LEGAL).into(), 109.2, 19.2))
        .child(col().key("settings-about-copyright").w_full().items_center().gap(12.0).child(line("copyright", t!("settings.about.copyright"))).children(brush))
}

// The link at the end of the top row: `Log in` signed out (`DesktopFirstAsk`), `S’mores cloud` with
// its arrow signed in (`DesktopHome`), and nothing while the welcome page or set-up is open
// (`DesktopBring`).
// Exports `draw(view, screen, camp)` (`screen.hook` is "link") and `install(camp)`.
// From `camp` (init.js lists all of it where `shared` is built): `link()` says which it is, "none",
// "login" or "cloud", and `actions.link.press` opens the S’mores cloud page signed in and the Sign in
// dialog signed out. The words are the catalog's `titlebar.cloud` and `titlebar.signIn`.

const kit = require("./kit");

// The saved onboarding value, read only for its version: a sign-in in another window changes the link here.
let onboarding = null;

function install(camp) {
    kit.init(camp.ctx);
    onboarding = camp.ctx.GetService("Store").Value("onboarding", {});
}

function draw(view, screen, camp) {
    camp.changed.Version();
    if (onboarding) onboarding.Version();
    const kind = camp.link();
    if (kind !== "login" && kind !== "cloud") return null;
    kit.begin(view);
    const I18n = camp.ctx.GetService("I18n");
    const onPress = view.Handler(() => camp.actions.link.press());
    // `.oc-btn.ghost` (`DesktopHome.dc.html`, `header.oc-bar`): 32 high, 13/20 medium in the muted ink
    // and, signed in, the 16 arrow 8 after the words.
    if (kind === "cloud") return kit.topLink({ key: "smore-titlebar-cloud", text: I18n.T("titlebar.cloud"), onPress });
    return kit.button({ key: "smore-titlebar-signin", variant: "ghost", text: I18n.T("titlebar.signIn"), onPress });
}

module.exports = { draw, install };

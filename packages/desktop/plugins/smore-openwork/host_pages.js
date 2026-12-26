// The one place the plugin asks the app for main-pane pages: a page in the pane beside the
// sidebar, and hiding the sidebar. Every screen module reaches it as `camp.pages`.
//
// The app's own names (plugin contract 1.24, which plugin.toml declares):
//   slot `main.page`               a page in the main pane; the slot's id is the page's id
//   Layout.OpenPage(pageId, param) shows it; `param` is a string, the render's `props.param`
//   Layout.ClosePage()             closes it, and the window lands on its last tab, the landing
//                                  page or a new session
//   Layout.HideSidebar()           closes the sidebar and holds it closed
//   Layout.ReleaseSidebar()        ends that hold
//   App.Route()                    `{ kind: "page", page, pagePlugin, pageParam }` while one shows.
//                                  Settings covers a page without closing it: the route then reads
//                                  `{ kind: "settings", settingsPage }` and names no page
// The page a window lands on and the page that stands for Home are not calls: `landing_page` and
// `home_page` in plugin.toml name them, each the id of a page registered here.

// `create(ctx)` answers:
//   hasPages()                 true: the app has the page slot and its calls
//   addPage({ id, render })    registers a page; `render(view, props)` returns its node or null.
//                              `props`: page (its id), param (a string, when opened with one),
//                              data (what openPage was given), width and height of the page,
//                              server and directory
//   openPage(id, data)         shows a page in the main pane. A string is also the app's `param`;
//                              anything else stays in this window's memory
//   closePage()                goes back to what the pane showed
//   currentPage()              the id of this plugin's open page, "" for none. It keeps the id
//                              while Settings covers the page. Reading it in a render draws again
//                              when the page changes
//   pageData()                 what openPage was given
//   hideSidebar(hidden)        hides the sidebar, or gives it back
//   sidebarHidden()            what hideSidebar was last told
//   changed                    a signal that fires when any of these change
function create(ctx) {
    const Layout = ctx.GetService("Layout");
    const App = ctx.GetService("App");
    const changed = ctx.CreateSignal();
    let data = null;
    let hidden = false;
    // This plugin's open page as the route last named it, kept while Settings covers the page.
    let openId = "";

    function hasPages() {
        return true;
    }

    function currentPage() {
        const route = App.Route();
        if (!route) return "";
        // Under Settings the route names no page, and the page is still open: answer the last one.
        if (route.kind !== "settings") openId = route.kind === "page" && route.pagePlugin === ctx.id ? route.page || "" : "";
        return openId;
    }

    function addPage(spec) {
        ctx.AddSlot({
            id: spec.id,
            at: "main.page",
            render: (view, props) => spec.render(view, Object.assign({ page: spec.id, data: currentPage() === spec.id ? data : null }, props)),
        });
    }

    function openPage(id, pageData) {
        data = pageData === undefined ? null : pageData;
        if (typeof data === "string") Layout.OpenPage(id, data);
        else Layout.OpenPage(id);
        changed.Fire();
    }

    function closePage() {
        data = null;
        openId = "";
        Layout.ClosePage();
        changed.Fire();
    }

    function hideSidebar(value) {
        if (Boolean(value) === hidden) return;
        hidden = Boolean(value);
        if (hidden) Layout.HideSidebar();
        else Layout.ReleaseSidebar();
        changed.Fire();
    }

    // Each route is read as it arrives, so the page is known when Settings opens over it.
    App.RouteChanged.Connect(() => {
        currentPage();
        changed.Fire();
    });
    currentPage();

    return {
        hasPages,
        addPage,
        openPage,
        closePage,
        currentPage,
        pageData: () => data,
        hideSidebar,
        sidebarHidden: () => hidden,
        changed,
    };
}

module.exports = { create };

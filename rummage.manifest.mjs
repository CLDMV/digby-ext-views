/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: rummage.manifest.mjs
 *	@Date: 2026-10-31T21:58:51-07:00 (1793509131)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-20T15:09:28-08:00 (1797808168)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/*
 * THE manifest — rummage discovers this package by this file's PRESENCE and reads
 * its default export. Almost everything is derived, so this stays small:
 *
 *   id / slug     from the package name        version   from package.json
 *   main          from package.json `main`     browser   the "./view" exports subpath
 *   activationEvents  defaults to ["onStartup"]
 *   contributes   auto-loaded from rummage.manifest.jsonv when that file exists
 *   displayName / description  from <i18n.prefix>.displayName / .description
 *
 * THE SECTIONAL LAYOUT (every extension, and any separable core section, uses it):
 *   src/api/views/   node slothlet leaves — the ext-host mounts them at
 *                       ext.<app>.views.*; siblings reach each other via `self`
 *   src/view/views/  composed RENDERER leaves — the folder's presence opts the
 *                       package into view composition (same mount, renderer instance)
 *   src/lib/            internal shared code + framework-called hooks (server-attach)
 *   sql/                declarative schema + settings (drizzle; `rummage generate`)
 *
 * Declare only what rummage cannot know:
 *   protocol.version   which extension protocol this targets (absent FAILS CLOSED)
 *   i18n.prefix        your app's i18n namespace; {slug} is expanded
 *   required           true if the user must not be able to disable it
 *   platforms          ["desktop"] etc. — omit to activate everywhere
 *   server.attach      an exports subpath exporting attachServer(app, host), for web
 */

export default {
	protocol: { version: "1.0" },
	i18n: { prefix: "views" },
	// The push target (§8.2): `self.server.snapshot.set` must exist at activate. The server does not list views,
	// which avoids a cycle — the push direction is one-way.
	requires: ["@cldmv/digby-ext-server"],
	// The record types (§2.3). Scope `org` matches zones. `unique` sits on `name` itself, because names are
	// canonical by construction (lowercase only, never folded); the default singleton's `unique` sits on its
	// constant `key` (§2.2 — exactly one live row by construction). `mergeable` lets a second change apply on top of
	// the first while that one is still unanswered (two quick moves of a row, two picks offline); without it the store
	// refuses the second as a conflict. Two devices changing the same field still conflict.
	records: {
		view: { scope: "org", title: "{name}", unique: ["name"], mergeable: ["order"] },
		"view-default": { scope: "org", title: "default view", unique: ["key"], mergeable: ["view"] }
	},
	// THE LIVE STATE (§8.2, rummage's data-facade "Live server state"): the compile status and the check answer are
	// not records — no history, nobody writes them from a device, they move on the server whenever the work does.
	// Each read answers ONE object, the scope's one row, with the row id "status" / "check"; the owner announces
	// with self.host.state.changed(type, { scopeId: "" }) — content-free — when the status moves and after a dirty
	// pass or a fault, and the devices holding the types re-read (§8.3: the page queries before it watches, never polls).
	state: {
		"view-status": { scope: "org", read: "views.status" },
		"view-check": { scope: "org", read: "views.check" }
	},
	// The record writes announce content-free on the framework bus (§6.1 step 6); the ext-host bus carries them to
	// this listener. The own-settings event needs no entry here (§8.2 — a package's own settings event is allowed).
	subscribes: ["data:changed"],
	// Which view names have been removed (CLDMV/digby#76): zones alone may ask, from its save's own action, so a record
	// that names a removed view is refused. The entry is relative to this package's own mount (the slug), so "removed"
	// opens views.removed. Not in `public`: every other caller is refused PERMISSION_DENIED by the host.
	// `views.classify` (CLDMV/digby#19): the leaf is opened to `networks` alone, which asks which view an address belongs to
	// (is the router in an inside view, is a second DNS server outside). The same way as `removed`, and not in `public`.
	// The grant covers the leaf only: the command of the same name (activate) answers the client and any extension.
	// `views.findings` (CLDMV/digby#18): the leaf is opened to `health`, which asks every 10 s what is wrong with views. Not
	// in `public`, and there is no command of it.
	// `views.list` (CLDMV/digby#22): the leaf is opened to `machines`, which writes device names into views and has to know
	// which views exist and which one is the default. It gets the whole answer. Not in `public`.
	callers: { removed: ["@cldmv/digby-ext-zones"], classify: ["@cldmv/digby-ext-networks"], list: ["@cldmv/digby-ext-machines"], findings: ["@cldmv/digby-ext-health"] },
	// THE ONLINE OPERATIONS (§8.2): their answers only exist on the server, so a device calls them through
	// ctx.data.online — an offline call rejects at once with the standard offline state the action button renders.
	online: {
		"views.classify": { reason: "Answers from the classifier compiled on the server" },
		"views.leaving": { reason: "Asks the server which addresses are busy now" }
	}
};

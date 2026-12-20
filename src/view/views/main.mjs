/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: src/view/views/main.mjs
 *	@Date: 2026-10-31T21:58:51-07:00 (1793509131)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-20T15:09:29-08:00 (1797808169)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/*
 * The main view's render leaf — composed at ext.<app>.views.main.render.
 *
 * THE HOUSE IDIOM: `ctx.ui.*` primitives for every CONTROL (check rummage
 * docs/ui-primitives.md before hand-rolling one), and lit-html tagged templates
 * (re-exported by @cldmv/rummage/browser) for the STRUCTURE between them.
 * `ctx.ext.invoke` reaches this extension's node commands; `self.*` reaches
 * sibling leaves — inside this call's extent only; capture for anything stored.
 */

import { html, render as litRender } from "@cldmv/rummage/browser";

/**
 * @param {HTMLElement} host — the shell-provided mount element
 * @param {object} ctx — the scoped renderer context
 */
export function render(host, ctx) {
	litRender(
		html`
			<div class="views-view">
				${ctx.ui.emptyState({
					icon: "🧩",
					title: { i18n: { key: "views.displayName" } },
					body: "Scaffolded view — build me."
				})}
			</div>
		`,
		host
	);
}

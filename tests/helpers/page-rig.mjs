/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/helpers/page-rig.mjs
 */

/**
 * @fileoverview The page rig of the round-4 rows: the real packages composed on sqlite, one renderer with the views
 * page mounted (rummage allows ONE renderer per process, so each scenario that needs its own stubbed reads is its
 * own test file), and the small helpers the rows share. `failing` makes the named bus commands throw, from the first
 * read on.
 */

import { composeTestHost, composeTestRenderer, installTestDom } from "@cldmv/rummage/testing";
import { UUID } from "@cldmv/rummage/uuid";
import { createRequire } from "node:module";
import path from "node:path";
import { ANN, ACTIONS, serverDir, zonesDir, FIXTURE } from "./compose.mjs";

const req = createRequire(import.meta.url);
const rummageDir = path.dirname(req.resolve("@cldmv/rummage/package.json"));
const storeDir = path.join(rummageDir, "packages", "rummage-ext-store");
const sqliteDir = path.join(rummageDir, "packages", "rummage-ext-store-driver-sqlite");

/** Wait for a condition; null when it never held. */
export async function until(fn, ms = 8000) {
	const end = Date.now() + ms;
	for (;;) {
		const v = await fn();
		if (v) return v;
		if (Date.now() > end) return null;
		await new Promise((ok) => setTimeout(ok, 25));
	}
}

/** Is a notice on screen (the primitive hides it with the `hidden` attribute)? */
export const shown = (el) => !!el && !el.hasAttribute("hidden");

/** The names of the rows the page lists, in DOM order. */
export const names = (page) => [...page.querySelectorAll(".views-row__name")].map((n) => n.textContent.trim());

/** The page's notices and slots, by test id. */
export const part = (page, id) => page.querySelector(`[data-testid='${id}']`);

/**
 * Compose the host and the renderer and mount the page.
 * @param {{ failing?: string[] }} [options] — bus commands that throw
 * @returns {Promise<{ t: object, r: object, page: HTMLElement, rowsOf(type: string): object[], hostApply(mutation: object): Promise<unknown>, close(): Promise<void> }>}
 */
export async function createRig({ failing = [] } = {}) {
	const dom = await installTestDom({ url: "http://digby.test/" });
	const t = await composeTestHost({ ext: new URL("../..", import.meta.url), packages: [storeDir, sqliteDir, serverDir, zonesDir], store: "sqlite", app: "digby", actions: ACTIONS, overrides: { "@cldmv/digby-ext-views": { settings: { privateRanges: { default: FIXTURE } } } } });
	await t.scheduler.run("digby-ext-views.compile.boot"); // seeds the views and the singleton, and pushes
	await t.storage.settings.set("digby.views", "publicRecursion", true);
	const stub = Object.fromEntries(failing.map((command) => [command, () => { throw new Error(`${command} refused`); }]));
	const r = await composeTestRenderer(t, { identity: ANN, session: "x", stub });
	const page = await r.render("views.main");
	const rowsOf = (type) => {
		const out = [];
		for (const row of t.storage.raw.prepare(`SELECT id, row_version, data, deleted_at FROM store__records WHERE record_type = ?`).all(type)) {
			if (row.deleted_at !== null) continue;
			out.push({ id: row.id, rowVersion: row.row_version, ...JSON.parse(row.data) });
		}
		return out;
	};
	const hostApply = (mutation) => t.as(ANN).invoke("records.apply", { opId: UUID.TB().toString(), ...mutation });
	return {
		t,
		r,
		page,
		rowsOf,
		hostApply,
		async close() {
			await r?.dispose();
			await t?.close();
			await dom?.uninstall();
		}
	};
}

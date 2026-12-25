/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views-page-create.test.vitest.mjs
 */

/**
 * @fileoverview The views page's default-picker CREATE path (CLDMV/digby#15 §16, DR-2): its own file, because a
 * renderer is one per process and this case needs a host with NO singleton — the boot job seeds one, and DR-3
 * refuses to delete it. Two views are created by hand, the pass is compiled through the compile leaf, and the
 * first pick CREATES the singleton.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { composeTestHost, composeTestRenderer, installTestDom } from "@cldmv/rummage/testing";
import { UUID } from "@cldmv/rummage/uuid";
import { ANN, ACTIONS, serverDir, zonesDir, FIXTURE } from "./helpers/compose.mjs";
import { createRequire } from "node:module";
import path from "node:path";

const req = createRequire(import.meta.url);
const rummageDir = path.dirname(req.resolve("@cldmv/rummage/package.json"));
const storeDir = path.join(rummageDir, "packages", "rummage-ext-store");
const sqliteDir = path.join(rummageDir, "packages", "rummage-ext-store-driver-sqlite");

const rows = async (type) => {
	const out = [];
	for (const row of t.storage.raw.prepare(`SELECT id, row_version, data, deleted_at FROM store__records WHERE record_type = ?`).all(type)) {
		if (row.deleted_at !== null) continue;
		out.push({ id: row.id, rowVersion: row.row_version, ...JSON.parse(row.data) });
	}
	return out;
};

const hostApply = async (mutation) => t.as(ANN).invoke("records.apply", { opId: UUID.TB().toString(), ...mutation });

async function until(fn, ms = 8000) {
	const end = Date.now() + ms;
	for (;;) {
		const v = await fn();
		if (v) return v;
		if (Date.now() > end) throw new Error(`timed out waiting for ${fn}`);
		await new Promise((ok) => setTimeout(ok, 25));
	}
}

let dom;
let t;
let r;
let page;

beforeAll(async () => {
	dom = await installTestDom({ url: "http://digby.test/" });
	t = await composeTestHost({ ext: new URL("..", import.meta.url), packages: [storeDir, sqliteDir, serverDir, zonesDir], store: "sqlite", app: "digby", actions: ACTIONS, overrides: { "@cldmv/digby-ext-views": { settings: { privateRanges: { default: FIXTURE } } } } });
	// NO boot job: the views are created by hand and no singleton exists.
	for (const [name, sources] of [["alpha", ["192.0.2.0/25"]], ["bravo", ["192.0.2.64/26"]]]) {
		const res = await hostApply({ recordType: "view", op: "create", id: UUID.TB().toString(), fields: { name, order: 10, match: { sources, listeners: [], networks: [] }, recursion: false, internal: false, description: null } });
		expect(res.status).toBe("applied");
	}
	await t.api.views.compile(); // the first pass compiles and pushes (no singleton: NO_DEFAULT warns)
	r = await composeTestRenderer(t, { identity: ANN, session: "x" });
	page = await r.render("views.main");
	await until(() => page.textContent.includes("alpha") && page.textContent.includes("bravo"));
}, 300_000);

afterAll(async () => {
	await r?.dispose();
	await t?.close();
	await dom?.uninstall();
});

describe("the views page's default picker with no singleton (DR-2)", () => {
	it("the first pick CREATES the singleton; the next pick updates it", async () => {
		expect((await rows("view-default"))).toHaveLength(0);
		// The picker is built on the view-default watch (after the rows watch) — wait for it.
		const select = await until(() => page.querySelector("[data-testid='views-default-picker'] .hui-select__control, [data-testid='views-default-picker'] [role='combobox']"));
		expect(select, "the default picker").toBeTruthy();
		select.click();
		const option = await until(() => [...document.querySelectorAll("[role='option']")].find((n) => n.textContent.trim() === "alpha"));
		option.click();
		await until(async () => (await rows("view-default")).length === 1);
		expect((await rows("view-default"))[0].view).toBe("alpha");
		// The picker is locked until the server has answered the create.
		await until(() => !page.querySelector("[data-testid='views-default-picker'] .hui-select--disabled"));
		// The singleton exists now (the watch confirmed it): the next pick updates it, never a second create.
		select.click();
		const second = await until(() => [...document.querySelectorAll("[role='option']")].find((n) => n.textContent.trim() === "bravo"));
		second.click();
		await until(async () => (await rows("view-default"))[0]?.view === "bravo");
		expect((await rows("view-default"))).toHaveLength(1);
	});
});

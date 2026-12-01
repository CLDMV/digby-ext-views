/**
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/compose-data.test.vitest.mjs
 *	@Date: 2026-12-01T00:00:00-08:00
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-01T00:00:00-08:00
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview A client device through the real data facade (CLDMV/digby#15 §17.6 compose-data): a refused update
 * reverts with its field and is never parked; and a `view-default` update through `ctx.data` moves the default.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { composeTestHost } from "@cldmv/rummage/testing";
import { UUID } from "@cldmv/rummage/uuid";
import { storeDir, sqliteDir, serverDir, seedFixture, ANN, ACTIONS } from "./helpers/compose.mjs";

let t;
let c;
beforeAll(async () => {
	t = await composeTestHost({
		ext: new URL("..", import.meta.url),
		packages: [storeDir, sqliteDir, serverDir],
		store: "sqlite",
		app: "digby",
		// The journal (actions.queue) stays on for THIS suite: the refused write's revert outcome is classified and
		// delivered to the row through it (zones' compose-actions revert test runs the same shape). §17.6's shape
		// without the queue holds for the other suites.
		actions: { ...ACTIONS, queue: true },
		overrides: { "digby.views": { settings: { privateRanges: { default: await seedFixture() } } } }
	});
	await t.scheduler.run("digby-ext-views.compile.boot");
	c = await t.data({ identity: ANN, catchUp: true });
	// The client's read sources for views' types: a declared type needs its read source; its writes are the
	// framework's. The sources pull through views' own list leaf (records.query is the declaring extension's
	// alone — actions.md), so the rows arrive shaped as the list answers them.
	c.data.register("view", { source: async () => (await t.api.views.list()).views });
	c.data.register("view-default", { source: async () => {
		const row = (await t.api.views.list()).defaultRow;
		return row ? [row] : [];
	} });
}, 300_000);
afterAll(() => t?.close());

describe("the read commands (§8.3, the r2 review's read path)", () => {
	it("activate registers views.list/status/check/classify, and views.list answers the FULL rows", async () => {
		const list = await t.as(ANN).invoke("views.list");
		expect(list.views.length).toBeGreaterThan(0);
		for (const row of list.views) {
			expect(row.id).toBeTypeOf("string");
			expect(row.rowVersion).toBeTypeOf("number"); // the full rows: the CAS version rides
		}
		expect(list.defaultRow).toMatchObject({ view: "public", id: expect.any(String), rowVersion: expect.any(Number) });
		const status = await t.as(ANN).invoke("views.status");
		expect(status.version).toBeTypeOf("number");
		const check = await t.as(ANN).invoke("views.check");
		expect(Array.isArray(check.warnings)).toBe(true);
	});

});

describe("a client device through t.data (§17.6)", () => {
	it("a refused update reverts with its field and is never parked", async () => {
		const rows = await c.data.query("view");
		const lan = rows.find((row) => row.name === "lan");
		// The facade resolves on the LOCAL write; the server's refusal lands later as the row's $action outcome.
		await c.data.records("view").update(lan.id, { name: "LAN" });
		await expect.poll(async () => (await c.data.query("view")).find((row) => row.id === lan.id)?.$action?.state, { timeout: 10_000, interval: 100 }).toBe("reverted");
		const reverted = (await c.data.query("view")).find((row) => row.id === lan.id);
		expect(reverted.$action.field).toBe("name");
		// Not parked: the stored row is unchanged.
		expect(reverted.name).toBe("lan");
	});

	it("a view-default update through ctx.data moves the default", async () => {
		// A non-recursive target: naming a public-recursive view the default is refused with the switch off (DR-4).
		await t.as(ANN).invoke("records.apply", { recordType: "view", op: "create", id: UUID.TB().toString(), fields: { name: "guest", order: 480, match: { sources: ["203.0.113.0/24"], listeners: [], networks: [] }, recursion: false, internal: false, transfers: false, blocking: null, description: null } });
		const singletons = await c.data.query("view-default");
		await c.data.records("view-default").update(singletons[0].id, { view: "guest" });
		const moved = (await c.data.query("view-default"))[0];
		expect(moved.view).toBe("guest");
		// The compile tick follows on its own (the record write announced) — the snapshot's default moves.
		await expect.poll(async () => (await t.api.views.snapshot()).default, { timeout: 10_000, interval: 100 }).toBe("guest");
		// Back to public for the later suites.
		await c.data.records("view-default").update(moved.id, { view: "public" });
		await expect.poll(async () => (await t.api.views.snapshot()).default, { timeout: 10_000, interval: 100 }).toBe("public");
	});
});

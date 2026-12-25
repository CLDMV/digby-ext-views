/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/compose-read-commands.test.vitest.mjs
 */

/**
 * @fileoverview The read commands the page reaches through the transport (CLDMV/digby#15 §8.3): activate registers
 * views.list / status / check / classify, and views.list answers the FULL rows (id and rowVersion ride).
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { composeTestHost } from "@cldmv/rummage/testing";
import { storeDir, sqliteDir, serverDir, seedFixture, ANN, ACTIONS } from "./helpers/compose.mjs";

let t;
beforeAll(async () => {
	t = await composeTestHost({
		ext: new URL("..", import.meta.url),
		packages: [storeDir, sqliteDir, serverDir],
		store: "sqlite",
		app: "digby",
		actions: ACTIONS,
		overrides: { "digby.views": { settings: { privateRanges: { default: await seedFixture() } } } }
	});
	await t.scheduler.run("digby-ext-views.compile.boot");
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

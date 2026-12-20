/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/compose-settings.test.vitest.mjs
 *	@Date: 2026-12-01T05:20:08-08:00 (1796131208)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-20T15:09:30-08:00 (1797808170)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview The settings' read paths at host standing (CLDMV/digby#15 §17.6 compose-settings): the fixture
 * override makes a private address LAN in `public`; no override warns NO_PRIVATE_RANGES and nothing is LAN; an
 * outside caller cannot WRITE `privateRanges` (access: "readable"); and a non-array stored value surfaces as
 * BAD_PRIVATE_RANGE NOT_A_LIST. Two hosts, because the override is compose-time.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { composeTestHost } from "@cldmv/rummage/testing";
import { self } from "@cldmv/rummage/runtime";
import { storeDir, sqliteDir, serverDir, seedFixture, ACTIONS } from "./helpers/compose.mjs";

describe("with the fixture override (§17.6)", () => {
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

	it("isLan true for 192.0.2.7 in public — the table drives the LAN test", async () => {
		const out = await t.api.views.classify({ client: "192.0.2.7", listener: null });
		expect(out.view).toBe("public");
		expect(out.isLan).toBe(true);
	});

	it("an outside caller writing privateRanges through the set leaf is refused (access: readable)", async () => {
		// The settings leaves are views' own and unpublished: another extent's call is refused before the access
		// policy would even see it — only the owner writes (§7.1).
		await expect(t.run(() => self.views.settings.set("privateRanges", ["203.0.113.0/24"]))).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
	});

	it("a non-array stored value gives BAD_PRIVATE_RANGE NOT_A_LIST", async () => {
		await t.storage.settings.set("digby.views", "privateRanges", "192.0.2.0/24");
		await t.scheduler.run("digby-ext-views.compile.changed");
		const status = await t.api.views.status();
		expect(status.warnings.some((warning) => warning.code === "BAD_PRIVATE_RANGE" && warning.reason === "NOT_A_LIST")).toBe(true);
		// Restore the table for the later suites.
		await t.storage.settings.set("digby.views", "privateRanges", await seedFixture());
	});
});

describe("with no override (§17.6)", () => {
	let t;
	beforeAll(async () => {
		t = await composeTestHost({
			ext: new URL("..", import.meta.url),
			packages: [storeDir, sqliteDir, serverDir],
			store: "sqlite",
			app: "digby",
			actions: ACTIONS
		});
	}, 300_000);
	afterAll(() => t?.close());

	it("classify refuses NOT_COMPILED before the first swap (§8.1)", async () => {
		await expect(t.api.views.classify({ client: "192.0.2.7", listener: null })).rejects.toMatchObject({ code: "NOT_COMPILED" });
	});

	it("NO_PRIVATE_RANGES and isLan false — the declared default ([]) is an empty table", async () => {
		await t.scheduler.run("digby-ext-views.compile.boot");
		const status = await t.api.views.status();
		expect(status.warnings.some((warning) => warning.code === "NO_PRIVATE_RANGES")).toBe(true);
		const out = await t.api.views.classify({ client: "192.0.2.7", listener: null });
		expect(out.view).toBe("public");
		expect(out.isLan).toBe(false);
	});

	it("classify refuses BAD_ADDRESS and BAD_LISTENER, shaped as answers (§8.1)", async () => {
		await expect(t.api.views.classify({ client: "not-an-address", listener: null })).rejects.toMatchObject({ code: "BAD_ADDRESS" });
		await expect(t.api.views.classify({ client: "192.0.2.7", listener: 5 })).rejects.toMatchObject({ code: "BAD_LISTENER" });
	});
});

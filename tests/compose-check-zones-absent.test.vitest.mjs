/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/compose-check-zones-absent.test.vitest.mjs
 *	@Date: 2026-12-23T19:58:26-08:00 (1798084706)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-23T19:58:26-08:00 (1798084706)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview `check()` in an app without zones (CLDMV/digby#96): there is nothing to ask, so there is no warning
 * about zones.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { composeTestHost } from "@cldmv/rummage/testing";
import { storeDir, sqliteDir, serverDir, seedFixture, ACTIONS } from "./helpers/compose.mjs";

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

describe("check() without zones (CLDMV/digby#96)", () => {
	it("row 6: zones not installed — no ZONES_UNAVAILABLE", async () => {
		const out = await t.api.views.check();
		expect(out.ok).toBe(true);
		expect(out.warnings.map((warning) => warning.code)).not.toContain("ZONES_UNAVAILABLE");
	}, 60_000);
});

/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views-page-r4-check.test.vitest.mjs
 */

/**
 * @fileoverview The page when its `views.check` read fails (CLDMV/digby#15, the views-v5a r3 review's F2): each state type reads and paints on its own, so the rows, the picker, the tester and the status stay drawn and only the check's own part says it failed.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRig, until, shown, names, part } from "./helpers/page-rig.mjs";

let rig;
beforeAll(async () => {
	rig = await createRig({ failing: ["views.check"] });
}, 300_000);
afterAll(() => rig?.close());

describe("a failed views.check read (F2)", () => {
	it("leaves the rows, the picker, the tester and the status drawn, and only the check says it failed", async () => {
		const { page } = rig;
		expect(await until(() => names(page).length >= 3), "the rows are drawn").toBeTruthy();
		expect(await until(() => shown(part(page, "views-notice-check"))), "the check's own part says it failed").toBeTruthy();
		expect(part(page, "views-default-picker").children.length, "the default picker is drawn").toBeGreaterThan(0);
		expect(part(page, "views-tester-address"), "the tester is drawn").toBeTruthy();
		expect(await until(() => part(page, "views-status").children.length > 0), "the status chips are drawn").toBeTruthy();
		expect(shown(part(page, "views-notice-status")), "the status read did not fail").toBe(false);
		expect(shown(part(page, "views-notice-local")), "no page notice for a part that read fine").toBe(false);
	});
});

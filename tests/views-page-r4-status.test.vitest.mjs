/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views-page-r4-status.test.vitest.mjs
 */

/**
 * @fileoverview The page when its `views.status` read fails (the views-v5a r3 review's F2, F3): only the status says it failed, and the notice clears once a later announcement's read succeeds.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRig, until, shown, names, part } from "./helpers/page-rig.mjs";

let rig;
beforeAll(async () => {
	rig = await createRig({ failing: ["views.status"] });
}, 300_000);
afterAll(() => rig?.close());

describe("a failed views.status read", () => {
	it("leaves the rows and the tester drawn, and only the status says it failed (F2)", async () => {
		const { page } = rig;
		expect(await until(() => names(page).length >= 3), "the rows are drawn").toBeTruthy();
		expect(await until(() => shown(part(page, "views-notice-status"))), "the status part says it failed").toBeTruthy();
		expect(shown(part(page, "views-notice-check")), "the check read fine").toBe(false);
		expect(part(page, "views-tester-address"), "the tester is drawn").toBeTruthy();
	});

	it("the status notice clears when a later announcement's read succeeds (F3)", async () => {
		const { page, r, t, rowsOf, hostApply } = rig;
		expect(await until(() => shown(part(page, "views-notice-status")))).toBeTruthy();
		r.stub("views.status", null); // the read works again
		const lan = rowsOf("view").find((row) => row.name === "lan");
		await hostApply({ recordType: "view", op: "update", id: lan.id, ifRevision: lan.rowVersion, fields: { description: "the office lan" } });
		await t.scheduler.run("digby-ext-views.compile.changed");
		await r.catchUp();
		expect(await until(() => !shown(part(page, "views-notice-status"))), "the status notice is gone").toBeTruthy();
	});
});

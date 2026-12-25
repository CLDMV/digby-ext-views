/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views-page-r4-list.test.vitest.mjs
 */

/**
 * @fileoverview The page when its `views.list` read fails (the views-v5a r3 review's F2, F3): the tester and the picker are still drawn, the page notice names what failed in words, and it clears once the rows and the default read again.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRig, until, shown, names, part } from "./helpers/page-rig.mjs";

let rig;
beforeAll(async () => {
	rig = await createRig({ failing: ["views.list"] });
}, 300_000);
afterAll(() => rig?.close());

describe("a failed views.list read", () => {
	it("still draws the tester and the picker, and the page notice names what failed (F2)", async () => {
		const { page } = rig;
		expect(await until(() => shown(part(page, "views-notice-local"))), "a page notice shows").toBeTruthy();
		const text = part(page, "views-notice-local").textContent;
		expect(text).not.toMatch(/views\.[A-Za-z]/);
		expect(text.length).toBeGreaterThan(5);
		expect(part(page, "views-tester-address"), "the tester is drawn with no rows").toBeTruthy();
		expect(part(page, "views-default-picker").children.length, "the picker is drawn with no rows").toBeGreaterThan(0);
		expect(shown(part(page, "views-notice-status")), "the status read did not fail").toBe(false);
	});

	it("the page notice clears once the rows and the default read again (F3)", async () => {
		const { page, r, rowsOf, hostApply } = rig;
		expect(await until(() => shown(part(page, "views-notice-local")))).toBeTruthy();
		r.stub("views.list", null);
		const view = rowsOf("view").find((row) => row.name === "tailnet");
		await hostApply({ recordType: "view", op: "update", id: view.id, ifRevision: view.rowVersion, fields: { description: "the tailnet" } });
		const singleton = rowsOf("view-default")[0];
		const other = singleton.view === "lan" ? "tailnet" : "lan";
		await hostApply({ recordType: "view-default", op: "update", id: singleton.id, ifRevision: singleton.rowVersion, fields: { view: other } });
		await r.catchUp();
		expect(await until(() => !shown(part(page, "views-notice-local"))), "the page notice is gone").toBeTruthy();
	});
});

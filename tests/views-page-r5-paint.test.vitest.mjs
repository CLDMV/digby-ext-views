/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views-page-r5-paint.test.vitest.mjs
 */

/**
 * @fileoverview A paint that throws on the first read (CLDMV/digby#15 §16): the page says so instead of rejecting
 * unhandled, and the notice goes once the list draws. A check answer with a `null` warning is what makes it throw.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createViewsRig, until, names, notices } from "./helpers/views-rig.mjs";

const unhandled = [];
const collect = (reason) => unhandled.push(String(reason));
let others;
let rig;
beforeAll(async () => {
	others = process.listeners("unhandledRejection");
	process.removeAllListeners("unhandledRejection");
	process.on("unhandledRejection", collect);
	rig = await createViewsRig({ stub: { "views.check": () => ({ id: "check", ok: true, warnings: [null] }) } });
}, 300_000);
afterAll(async () => {
	await rig?.close();
	process.removeListener("unhandledRejection", collect);
	for (const listener of others) process.on("unhandledRejection", listener);
});

describe("a paint that throws", () => {
	it("shows a notice instead of rejecting unhandled, and the notice goes once the list draws again", async () => {
		await until(() => unhandled.length > 0 || /could not be drawn/.test(notices(rig.page).join(" ")));
		expect(unhandled).toEqual([]);
		expect(notices(rig.page).join(" ")).toContain("Part of this page could not be drawn.");
		rig.r.stub("views.check", null);
		await rig.t.storage.settings.set("digby.views", "privateRanges", ["10.0.0.0/8"]);
		await rig.t.scheduler.run("digby-ext-views.compile.changed");
		await rig.r.catchUp();
		await until(() => names(rig.page).length === 3 && notices(rig.page).length === 0);
		expect(names(rig.page)).toHaveLength(3);
		expect(notices(rig.page)).toEqual([]);
	});
});

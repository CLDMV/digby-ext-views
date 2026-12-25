/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views-page-r5-lock-refused.test.vitest.mjs
 */

/**
 * @fileoverview A first default the server refuses (CLDMV/digby#15 §16): the picker unlocks empty, says why, and the
 * next pick is stored.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createViewsRig, fourViews, until, names, rowOf, buttonOf, pick, pickerText, pickerOff, makeDefaultButtons, bannerText } from "./helpers/views-rig.mjs";

let rig;
beforeAll(async () => {
	rig = await createViewsRig({ boot: false, before: fourViews });
	await until(() => names(rig.page).length === 4);
}, 300_000);
afterAll(() => rig?.close());

const stored = () => rig.rows("view-default").map((row) => row.view);

describe("a refused first default", () => {
	it("is locked until the refusal arrives, and a good pick made after that is stored", async () => {
		rig.r.setOnline(false);
		await pick(rig.page, "bravo"); // recursion is on there and publicRecursion is off: the server refuses it
		await until(() => pickerOff(rig.page));
		expect(pickerOff(rig.page)).toBe(true);
		buttonOf(rowOf(rig.page, "alpha"), "Make default").click();
		expect(pickerText(rig.page), "the second pick is not taken").toBe("bravo");
		rig.r.setOnline(true);
		await until(() => !pickerOff(rig.page) && /Not saved/.test(bannerText(rig.page)));
		expect(stored()).toEqual([]);
		expect(pickerOff(rig.page)).toBe(false);
		expect(pickerText(rig.page)).not.toBe("bravo");
		expect(bannerText(rig.page)).toMatch(/Not saved/);
		expect(makeDefaultButtons(rig.page).map((button) => button.disabled)).toEqual([false, false, false, false]);
		await pick(rig.page, "alpha");
		await until(() => stored()[0] === "alpha" && rig.outbox().length === 0);
		expect(stored()).toEqual(["alpha"]);
		expect(pickerText(rig.page)).toBe("alpha");
	});
});

/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views-page-r5-default-twice.test.vitest.mjs
 */

/**
 * @fileoverview Two picks of the default made offline, when a default already exists (CLDMV/digby#15 §16): both are
 * changes of the same stored row, and the last one is the one stored.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createViewsRig, fourViews, until, names, pick, pickerText, pickerOff } from "./helpers/views-rig.mjs";

let rig;
beforeAll(async () => {
	rig = await createViewsRig({ boot: false, before: fourViews });
	await until(() => names(rig.page).length === 4);
}, 300_000);
afterAll(() => rig?.close());

const stored = () => rig.rows("view-default").map((row) => row.view);

describe("an existing default", () => {
	it("two picks made offline store the second once the connection returns", async () => {
		await pick(rig.page, "alpha");
		await until(() => stored()[0] === "alpha" && rig.outbox().length === 0 && !pickerOff(rig.page));
		expect(stored()).toEqual(["alpha"]);
		rig.r.setOnline(false);
		await pick(rig.page, "carol");
		expect(pickerOff(rig.page), "a stored default can be changed while offline").toBe(false);
		await pick(rig.page, "delta");
		rig.r.setOnline(true);
		await until(() => stored()[0] === "delta" && rig.outbox().length === 0);
		expect(stored()).toEqual(["delta"]);
		expect(pickerText(rig.page)).toBe("delta");
	});
});

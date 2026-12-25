/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views-page-r5-lock-other.test.vitest.mjs
 */

/**
 * @fileoverview Another device sets the default while this one's first pick waits (CLDMV/digby#15 §16): theirs stands,
 * and this page shows it and unlocks.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { UUID } from "@cldmv/rummage/uuid";
import { createViewsRig, fourViews, until, names, rowOf, buttonOf, pick, pickerText, pickerOff } from "./helpers/views-rig.mjs";

let rig;
beforeAll(async () => {
	rig = await createViewsRig({ boot: false, before: fourViews });
	await until(() => names(rig.page).length === 4);
}, 300_000);
afterAll(() => rig?.close());

const stored = () => rig.rows("view-default").map((row) => row.view);

describe("another device's default, set while this one waits", () => {
	it("is not overwritten by a second pick made here", async () => {
		rig.r.setOnline(false);
		await pick(rig.page, "alpha");
		await until(() => pickerOff(rig.page));
		expect(pickerOff(rig.page)).toBe(true);
		await until(() => rig.outbox().length > 0);
		const queued = rig.outbox().length;
		buttonOf(rowOf(rig.page, "carol"), "Make default").click();
		await new Promise((ok) => setImmediate(ok)); // a write is queued after an await, not in the click's own tick
		expect(rig.outbox().length, "a second pick writes nothing").toBe(queued);
		const answer = await rig.apply({ recordType: "view-default", op: "create", id: UUID.TB().toString(), fields: { view: "delta" } });
		expect(answer.status).toBe("applied");
		rig.r.setOnline(true);
		await until(() => pickerText(rig.page) === "delta" && !pickerOff(rig.page));
		expect(stored()).toEqual(["delta"]);
		expect(pickerText(rig.page)).toBe("delta");
		expect(pickerOff(rig.page)).toBe(false);
	});
});

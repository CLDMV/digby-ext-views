/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views-page-r5-lock-aside.test.vitest.mjs
 */

/**
 * @fileoverview A first default the server sets aside for an administrator (CLDMV/digby#15 §16): nothing else can be
 * saved on it until then, so the picker stays locked, and the notice says that it is set aside.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createViewsRig, fourViews, until, names, rowOf, buttonOf, pick, pickerText, pickerOff, makeDefaultButtons, notices, bannerText } from "./helpers/views-rig.mjs";

let rig;
beforeAll(async () => {
	rig = await createViewsRig({ boot: false, before: fourViews });
	await until(() => names(rig.page).length === 4);
}, 300_000);
afterAll(() => rig?.close());

describe("a first default set aside for an administrator", () => {
	it("stays locked, and takes no second pick", async () => {
		const sent = globalThis.host.ext.invoke;
		const error = { code: "code-fault", message: "a code fault" };
		globalThis.host.ext.invoke = (id, ...args) => (id === "records.apply" ? Promise.reject(Object.assign(new Error(error.message), { code: error.code, outcome: { state: "parked", actionId: "x", error } })) : sent(id, ...args));
		await pick(rig.page, "alpha");
		await until(() => /administrator/i.test(bannerText(rig.page)));
		await until(() => notices(rig.page).join(" ").includes("set aside"));
		globalThis.host.ext.invoke = sent;
		expect(bannerText(rig.page)).toMatch(/administrator/i);
		expect(pickerOff(rig.page)).toBe(true);
		expect(makeDefaultButtons(rig.page).map((button) => button.disabled)).toEqual([true, true, true, true]);
		expect(notices(rig.page).join(" "), "the notice says why").toContain("This default is set aside for an administrator");
		expect(notices(rig.page).join(" ")).not.toContain("Waiting for the server");
		buttonOf(rowOf(rig.page, "carol"), "Make default").click();
		expect(pickerText(rig.page)).toBe("alpha");
		expect(rig.rows("view-default")).toEqual([]);
	});
});

/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views-page-r5-settings.test.vitest.mjs
 */

/**
 * @fileoverview The editor judges its draft by the stored settings (CLDMV/digby#15 §16): the ones stored when the page
 * opened, and the ones changed while the editor is open.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createViewsRig, until, names, part, rowOf, buttonOf } from "./helpers/views-rig.mjs";

let rig;
beforeAll(async () => {
	rig = await createViewsRig({ publicRecursion: true });
	await until(() => names(rig.page).length >= 3);
}, 300_000);
afterAll(() => rig?.close());

const warnings = () => part(document, "views-editor-warnings")?.textContent ?? "";

describe("the settings in the editor", () => {
	it("uses the settings stored before the page opened", async () => {
		buttonOf(rowOf(rig.page, "public"), "Edit").click();
		const toggle = await until(() => part(document, "views-editor-recursion")?.querySelector("input"));
		toggle.click();
		await until(() => /every client|suppress/.test(warnings()));
		expect(warnings()).toMatch(/every client/);
		expect(warnings()).not.toMatch(/suppress/);
	});

	it("judges the open draft again when a setting changes", async () => {
		expect(warnings()).toMatch(/every client/);
		await rig.t.storage.settings.set("digby.views", "publicRecursion", false);
		await rig.r.catchUp();
		await until(() => /suppress/.test(warnings()));
		expect(warnings()).toMatch(/suppress/);
	});
});

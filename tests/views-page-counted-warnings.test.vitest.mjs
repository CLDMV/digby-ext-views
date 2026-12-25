/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views-page-counted-warnings.test.vitest.mjs
 */

/**
 * @fileoverview What zones says about a view is in that view's editor, not only in its row's count (CLDMV/digby#145).
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createViewsRig, until, names, part, rowOf, buttonOf } from "./helpers/views-rig.mjs";

const TEXT = "Zone \"example.net.\" forwards for this view";
let warnings = [];
let rig;
beforeAll(async () => {
	rig = await createViewsRig({ stub: { "views.check": () => ({ id: "check", ok: true, warnings }) } });
	await until(() => names(rig.page).length >= 3);
}, 300_000);
afterAll(() => rig?.close());

const shown = () => part(document, "views-editor-warnings")?.textContent ?? "";
const open = () => buttonOf(rowOf(rig.page, "public"), "Edit").click();

describe("a forward zone of a view with recursion off", () => {
	it("is shown in the open editor once the check reports it", async () => {
		open();
		await until(() => part(document, "views-editor-recursion"));
		expect(shown()).not.toContain(TEXT);
		warnings = [{ code: "FORWARD_VIEW_NO_RECURSION", view: "public", zone: "example.net.", message: "of the server" }];
		// a view write and not a setting: the editor judges its draft again for a setting anyway
		const lan = rig.rows("view").find((row) => row.name === "lan");
		await rig.apply({ recordType: "view", op: "update", id: lan.id, fields: { description: "the office lan" } });
		await rig.t.scheduler.run("digby-ext-views.compile.changed");
		await rig.r.catchUp();
		await until(() => shown().includes(TEXT));
		expect(shown()).toContain(TEXT);
	});

	it("goes once the draft turns recursion on", async () => {
		part(document, "views-editor-recursion").querySelector("input").click();
		await until(() => !shown().includes(TEXT));
		expect(shown()).not.toContain(TEXT);
	});

	it("is shown when the editor is opened again", async () => {
		document.querySelector(".hui-sheet--open").close?.("api");
		await until(() => !document.querySelector(".hui-sheet--open"));
		open();
		await until(() => shown().includes(TEXT));
		expect(shown()).toContain(TEXT);
	});
});

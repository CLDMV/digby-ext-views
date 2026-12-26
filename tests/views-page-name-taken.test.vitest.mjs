/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views-page-name-taken.test.vitest.mjs
 */

/**
 * @fileoverview The page's two callers of "is the name taken" (CLDMV/digby#124): the editor's warning while the draft
 * changes, and Save.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buttonOf, createViewsRig, keydown, names, part, typeInto, until } from "./helpers/views-rig.mjs";

let rig;
beforeAll(async () => {
	rig = await createViewsRig();
	await until(() => names(rig.page).length >= 3);
}, 300_000);
afterAll(() => rig?.close());

const TAKEN = 'a view named "public" already exists';

describe("a new view with a name another view holds", () => {
	it("is said in the editor and refused by Save", async () => {
		buttonOf(rig.page, "Add view").click();
		const sheet = await until(() => document.querySelector(".hui-sheet--open"));
		const host = part(document, "views-editor-name");
		typeInto(host.querySelector("input") ?? host, "public");
		// The name alone rebuilds no warning; a change of the sources does.
		const sources = await until(() => part(document, "views-editor-sources")?.querySelector("input"));
		sources.focus();
		typeInto(sources, "10.0.10.0/24");
		keydown(sources, "Enter");
		const warning = () => part(document, "views-editor-warnings")?.textContent ?? "";
		await until(() => warning().includes(TAKEN));
		expect(warning()).toContain(TAKEN);
		const before = rig.rows("view").length;
		sheet.querySelector(".hui-sheet__save").click();
		await until(() => sheet.textContent.split(TAKEN).length === 3);
		expect(sheet.textContent.split(TAKEN).length - 1, "the warning and Save's refusal").toBe(2);
		expect(rig.rows("view")).toHaveLength(before);
	});
});

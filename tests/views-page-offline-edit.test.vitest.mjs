/**
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views-page-offline-edit.test.vitest.mjs
 */

/**
 * @fileoverview An edit made offline shows in the list at once (CLDMV/digby#149), only the edited row is drawn
 * again, and a refused edit gives the old content back. The rows are one story on one offline device.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buttonOf, createViewsRig, fourViews, keydown, names, part, rowOf, typeInto, until } from "./helpers/views-rig.mjs";

let rig;
beforeAll(async () => {
	rig = await createViewsRig({ boot: false, before: fourViews });
	await until(() => names(rig.page).length === 4);
	// The check's answer comes by itself, and draws bravo again: a row must not start before it.
	if (!(await until(() => said("bravo").includes("recursion suppressed")))) throw new Error("the check has not answered");
	rig.r.setOnline(false);
}, 300_000);
afterAll(() => rig?.close());

const sheetOpen = () => document.querySelector(".hui-sheet--open");
const content = (name) => rowOf(rig.page, name).querySelector(".views-row__content");
const said = (name) => content(name).textContent;
const drawn = () => names(rig.page).map((name) => content(name));
/** Change a view in the editor and save it. */
const edit = async (name, change) => {
	await until(() => !sheetOpen());
	buttonOf(rowOf(rig.page, name), "Edit").click();
	const sheet = await until(sheetOpen);
	await until(() => part(document, "views-editor-name"));
	await change(sheet);
	sheet.querySelector(".hui-sheet__save").click();
	await until(() => !sheetOpen());
};
const enter = async (input, value) => {
	input.focus();
	typeInto(input, value);
	keydown(input, "Enter");
};
const addSource = (value) => async () => {
	await enter(await until(() => part(document, "views-editor-sources")?.querySelector("input")), value);
	await until(() => part(document, "views-editor-sources").textContent.includes(value));
};
const addListener = (value) => async (sheet) => {
	await enter([...sheet.querySelectorAll("input:not([type='checkbox'])")].at(-1), value);
};
const toggle = (id) => async () => (await until(() => part(document, id)?.querySelector("input"))).click();
/** Only this row is drawn again. */
const onlyRedrawn = (before, name) => {
	const after = drawn();
	expect(after.filter((node, i) => node !== before[i])).toEqual([content(name)]);
};

describe("a view edited offline", () => {
	it.each([
		["a source", "alpha", addSource("10.0.20.0/24"), "10.0.20.0/24"],
		["a listener", "alpha", addListener("udp-new"), "udp-new"],
		["internal", "carol", toggle("views-editor-internal"), "internal"],
		["recursion", "carol", toggle("views-editor-recursion"), null]
	])("shows %s in the list before the server answers", async (_what, name, change, text) => {
		const before = drawn();
		const had = said(name);
		await edit(name, change);
		await until(() => said(name) !== had);
		expect(rig.outbox().length).toBeGreaterThan(0);
		if (text) expect(said(name)).toContain(text);
		else expect(said(name)).not.toContain("recursion off");
		onlyRedrawn(before, name);
	});

	it("draws nothing again for what the list does not show", async () => {
		const before = drawn();
		await edit("delta", async () => typeInto((await until(() => part(document, "views-editor-description"))).querySelector("input") ?? part(document, "views-editor-description"), "quiet"));
		// A later edit that shows: once it is listed, the one before it has been taken in too.
		await edit("bravo", addSource("10.0.21.0/24"));
		await until(() => said("bravo").includes("10.0.21.0/24"));
		onlyRedrawn(before, "bravo");
	});

	it("shows a new default at once, though no view changed", async () => {
		const before = drawn();
		buttonOf(rowOf(rig.page, "alpha"), "Make default").click();
		await until(() => said("alpha").includes("default"));
		expect(said("alpha")).toContain("default");
		onlyRedrawn(before, "alpha");
	});

	it("gets its old content back when the server refuses the edit", async () => {
		rig.r.setOnline(true);
		await until(() => rig.outbox().length === 0);
		await rig.r.catchUp();
		await until(() => said("bravo").includes("10.0.21.0/24"));
		rig.r.setOnline(false);
		// bravo recurses and public recursion is off: every source is one the server refuses.
		await edit("bravo", async () => part(document, "views-editor-any").click());
		await until(() => said("bravo").includes("*"));
		expect(said("bravo")).toContain("*");
		rig.r.setOnline(true);
		await until(() => !said("bravo").includes("*"));
		expect(said("bravo")).not.toContain("*");
		expect(said("bravo")).toContain("10.0.10.64/26");
	});
});

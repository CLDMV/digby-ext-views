/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views-page-new-view-order.test.vitest.mjs
 */

/**
 * @fileoverview A new view is previewed where saving puts it (CLDMV/digby#144): the editor warns about a view that
 * already has its source. A view somebody else adds before the save counts, and the check says so afterwards.
 */

import { UUID } from "@cldmv/rummage/uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buttonOf, createViewsRig, keydown, names, part, rowOf, typeInto, until } from "./helpers/views-rig.mjs";

const FIRST = "10.0.77.0/24";
const SECOND = "10.0.78.0/24";

let rig;
const create = (name, order, source) => rig.apply({ recordType: "view", op: "create", id: UUID.TB().toString(), fields: { name, order, match: { sources: [source], listeners: [], networks: [] }, recursion: false, internal: false } });
const compile = async () => {
	await rig.t.scheduler.run("digby-ext-views.compile.changed");
	await rig.r.catchUp();
};
beforeAll(async () => {
	rig = await createViewsRig();
	await until(() => names(rig.page).length >= 3);
	await create("office", 50, FIRST);
	await compile();
	await until(() => names(rig.page).includes("office"));
}, 300_000);
afterAll(() => rig?.close());

const shown = () => part(document, "views-editor-warnings")?.textContent ?? "";
/** Open the editor for a new view, with a name and one source. */
const add = async (name, source) => {
	await until(() => !document.querySelector(".hui-sheet--open"));
	buttonOf(rig.page, "Add view").click();
	const sheet = await until(() => document.querySelector(".hui-sheet--open"));
	const host = await until(() => part(document, "views-editor-name"));
	typeInto(host.querySelector("input") ?? host, name);
	const sources = await until(() => part(document, "views-editor-sources")?.querySelector("input"));
	sources.focus();
	typeInto(sources, source);
	keydown(sources, "Enter");
	await until(() => part(document, "views-editor-sources").textContent.includes(source));
	return sheet;
};
const save = async (sheet, name) => {
	sheet.querySelector(".hui-sheet__save").click();
	await until(() => rig.rows("view").some((row) => row.name === name));
	await compile();
};
const orderOf = (name) => rig.rows("view").find((row) => row.name === name)?.order;
/** Has the row of this view a count of warnings? */
const counted = (name) => [...(rowOf(rig.page, name)?.querySelectorAll("*") ?? [])].some((node) => /^[1-9]$/.test(node.textContent));

describe("a new view", () => {
	it("is said to lose to the view that has its source", async () => {
		const sheet = await add("fresh", FIRST);
		await until(() => shown().includes("loses an exact tie"));
		expect(shown()).toContain(`"${FIRST}" in this view loses an exact tie to "office"`);
		sheet.close?.("api");
	});

	it("is saved after it, and its row says so", async () => {
		document.querySelector(".hui-sheet--open")?.close?.("api");
		const highest = Math.max(...rig.rows("view").map((row) => row.order));
		await save(await add("second", FIRST), "second");
		expect(orderOf("second")).toBe(highest + 10);
		await until(() => counted("second"));
		expect(counted("second")).toBe(true);
	});

	it("comes after a view added between the preview and the save", async () => {
		const sheet = await add("late", SECOND);
		await create("other", orderOf("second") + 10, SECOND);
		await save(sheet, "late");
		expect(orderOf("late")).toBeGreaterThan(orderOf("other"));
		await until(() => counted("late"));
		expect(counted("late")).toBe(true);
		expect(counted("other")).toBe(false);
	});

	it("is warned about with the name typed last, the field left as it is", async () => {
		await until(() => !document.querySelector(".hui-sheet--open"));
		buttonOf(rig.page, "Add view").click();
		const sources = await until(() => part(document, "views-editor-sources")?.querySelector("input"));
		sources.focus();
		typeInto(sources, FIRST);
		keydown(sources, "Enter");
		await until(() => part(document, "views-editor-sources").textContent.includes(FIRST));
		await until(() => shown().includes("needs a name"));
		expect(shown()).toContain("needs a name");
		const host = part(document, "views-editor-name");
		const input = host.querySelector("input") ?? host;
		input.focus();
		// The source's own refresh is still waiting and would pick this name up: let it pass, then take the name away.
		typeInto(input, "named-first");
		await until(() => shown().includes("loses an exact tie"));
		typeInto(input, "");
		await until(() => shown().includes("needs a name"));
		expect(shown()).toContain("needs a name");
		typeInto(input, "named-last");
		input.setSelectionRange(2, 2);
		await until(() => shown().includes("loses an exact tie"));
		expect(shown()).toContain(`"${FIRST}" in this view loses an exact tie to "office"`);
		expect(shown()).not.toContain("needs a name");
		expect(part(document, "views-editor-name").querySelector("input") ?? part(document, "views-editor-name")).toBe(input);
		expect(document.activeElement).toBe(input);
		expect([input.value, input.selectionStart, input.selectionEnd]).toEqual(["named-last", 2, 2]);
		document.querySelector(".hui-sheet--open").close?.("api");
	});
});

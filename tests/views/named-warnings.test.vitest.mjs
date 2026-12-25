/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views/named-warnings.test.vitest.mjs
 */

/**
 * @fileoverview A warning about a damaged or surplus view says which one (CLDMV/digby#145): its name, or that it has
 * none, and its place in the list as the page orders it. Both passes that write these warnings are asked.
 */

import { describe, expect, it } from "vitest";
import { checkViews } from "../../src/lib/check.mjs";
import { compileViews } from "../../src/lib/compile-run.mjs";
import { keptViews } from "../../src/lib/view-set.mjs";
import { skippedOf } from "../../src/lib/findings.mjs";
import { orderedRows } from "../../src/view/views/page.mjs";

const view = (name, over = {}) => ({
	id: over.id ?? `id-${name}`,
	name,
	order: over.order ?? 10,
	match: { sources: over.sources ?? [], listeners: over.listeners ?? [], networks: [] },
	recursion: false,
	internal: false,
	transfers: false,
	blocking: null,
	description: null
});

/** A row that breaks a shape rule whatever it is called. */
const damaged = (name, id, order = 10) => ({ ...view("x", { id, order }), name, recursion: "no" });

const PASSES = [
	["check", async (rows) => checkViews({ rows, defaultRow: null, publicRecursion: false, privateRanges: [], references: null }).warnings],
	["the compile", async (rows) => (await compileViews({ query: async (type) => (type === "view" ? rows : []), readSetting: async (name) => (name === "privateRanges" ? [] : false) })).warnings]
];

const said = (warnings, code) => warnings.filter((warning) => warning.code === code).map((warning) => warning.message);

describe.each(PASSES)("%s: a damaged view is named", (_pass, run) => {
	const stored = async (rows) => said(await run(rows), "BAD_STORED_VIEW");

	it("by its name and its place in the list", async () => {
		expect(await stored([view("lan", { order: 1 }), damaged("LAN", "a", 2)])).toEqual(['view "LAN" (number 2 in the list) fails rule BAD_NAME and is skipped']);
	});

	it.each([
		["a number", 7],
		["nothing", undefined],
		["empty", ""],
		["only control characters and spaces", " \u0000\t\u009f "],
		["only characters nobody sees", "\u200b\u202e\ufeff\u3164"]
	])("as having no name when its name is %s", async (_title, name) => {
		expect(await stored([view("lan", { order: 1 }), damaged(name, "a", 2)])).toEqual(['the view with no name (number 2 in the list, id a) fails rule BAD_NAME and is skipped']);
	});

	it("without control characters from its name", async () => {
		const [message] = await stored([damaged("Bad\u0000\n\t\u001b\u007f\u0085Name", "a")]);
		expect(message).toBe('view "BadName" (number 1 in the list) fails rule BAD_NAME and is skipped');
	});

	it("without the characters nobody sees", async () => {
		const [message] = await stored([damaged("Bad\u200b\u202e\u2066\u00ad\u2028Name", "a")]);
		expect(message).toBe('view "BadName" (number 1 in the list) fails rule BAD_NAME and is skipped');
	});

	it.each([
		["40 characters stay whole", "A".repeat(40), "A".repeat(40)],
		["41 are cut, the mark inside the 40", "A".repeat(41), `${"A".repeat(39)}…`],
		["a pair of surrogates is not split", `${"A".repeat(38)}\u{1f600}BB`, `${"A".repeat(38)}…`]
	])("with its name cut: %s", async (_title, name, shown) => {
		const [message] = await stored([damaged(name, "a")]);
		expect(message).toBe(`view "${shown}" (number 1 in the list) fails rule BAD_NAME and is skipped`);
	});

	it.each([
		["the same name", "LAN", "LAN"],
		["no name", undefined, undefined],
		["names alike after cutting", `${"A".repeat(40)}B`, `${"A".repeat(40)}C`]
	])("two with %s read differently", async (_title, first, second) => {
		const messages = await stored([damaged(first, "a"), damaged(second, "b")]);
		expect(messages).toHaveLength(2);
		expect(new Set(messages).size).toBe(2);
	});

	it("the place is the page's, however the rows were read, with damaged orders and names among them", async () => {
		const rows = [damaged("Zed", "a", "first"), damaged("Abe", "b", 5), damaged(7, "c", 5), damaged("Mid", "d", {}), view("lan", { order: 3 }), damaged("LAN", "e", 5), damaged("LAN", "f", 5)];
		const places = async (read) => Object.fromEntries((await run(read)).filter((warning) => warning.code === "BAD_STORED_VIEW").map((warning) => [warning.id, Number(/number (\d+) in the list/.exec(warning.message)?.[1])]));
		const page = Object.fromEntries(orderedRows([...rows].reverse()).map((row, i) => [row.id, i + 1]));
		delete page["id-lan"];
		expect(await places(rows)).toEqual(page);
		expect(await places([...rows].reverse())).toEqual(page);
		expect(page).toEqual({ d: 1, a: 2, c: 4, b: 5, e: 6, f: 7 });
	});

	it("the place is the one the page's list gives", async () => {
		const rows = [damaged("Zed", "a", 30), view("lan", { order: 20 }), damaged("Abe", "b", 30), damaged("Mid", "c", 5)];
		const listed = orderedRows(rows).map((row) => row.name);
		const messages = await stored(rows);
		expect(messages).toHaveLength(3);
		for (const name of ["Zed", "Abe", "Mid"]) {
			expect(messages).toContain(`view "${name}" (number ${listed.indexOf(name) + 1} in the list) fails rule BAD_NAME and is skipped`);
		}
	});
});

describe.each(PASSES)("%s: a view over a budget is named", (_pass, run) => {
	const surplus = async (rows) => said(await run(rows), "TOO_MANY");

	it("over the 64-view budget, each by its own name and place", async () => {
		const rows = Array.from({ length: 66 }, (_, i) => view(`v${String(i).padStart(2, "0")}`, { order: i }));
		expect(await surplus(rows)).toEqual(['view "v64" (number 65 in the list) is outside the 64-view budget and is skipped', 'view "v65" (number 66 in the list) is outside the 64-view budget and is skipped']);
	});

	it("over the entry budget, counting the damaged rows of the list", async () => {
		const sources = Array.from({ length: 1024 }, (_, i) => `10.0.${i >> 8}.${i & 255}/32`);
		const listeners = Array.from({ length: 32 }, (_, i) => `l${i}`);
		const rows = [damaged("Bad", "a", 0), view("aaa", { order: 1, sources, listeners }), view("bbb", { order: 2, sources, listeners }), view("ccc", { order: 3, sources, listeners }), view("ddd", { order: 4, sources, listeners })];
		expect(await surplus(rows)).toEqual(['view "ddd" (number 5 in the list) is outside the 65,536-entry budget and is skipped', 'view "ccc" (number 4 in the list) is outside the 65,536-entry budget and is skipped']);
	});
});

describe("the set that is compiled, asked without the stored rows", () => {
	it("takes the place among the views it is given", () => {
		const views = Array.from({ length: 65 }, (_, i) => view(`v${String(i).padStart(2, "0")}`, { order: i }));
		const out = keptViews({ views, defaultRow: null, publicRecursion: false, privateTable: [] });
		expect(said(out.warnings, "TOO_MANY")).toEqual(['view "v64" (number 65 in the list) is outside the 64-view budget and is skipped']);
	});
});

describe("the health finding's name, by the same function", () => {
	const named = (name) => skippedOf([], [{ code: "BAD_STORED_VIEW", id: "a", rule: "BAD_NAME" }], [{ id: "a", name }], "at")[0].name;

	it.each([
		["without control characters", "Bad\u0000\n\tName", "BadName"],
		["the id when nothing is left", " \u0000 ", "a"],
		["cut to what health takes, the mark inside", "n".repeat(501), `${"n".repeat(499)}…`]
	])("%s", (_title, name, shown) => {
		expect(named(name)).toBe(shown);
	});
});

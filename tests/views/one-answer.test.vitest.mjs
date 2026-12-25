/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views/one-answer.test.vitest.mjs
 */

/**
 * @fileoverview One function for each question about views (CLDMV/digby#124): the order of the views, "does this match
 * any address", "is the name taken" and "is this the default view". A table for each function, then a row for every
 * caller. The set that is compiled has its own file, view-set.test.vitest.mjs.
 */

import { describe, expect, it, vi } from "vitest";
import * as limits from "../../src/lib/limits.mjs";
import * as names from "../../src/lib/names.mjs";
import { buildClassifier, entryCount } from "../../src/lib/classifier.mjs";
import { checkViews } from "../../src/lib/check.mjs";
import { compileViews } from "../../src/lib/compile-run.mjs";
import { validateDefaultWrite, validateViewWrite } from "../../src/lib/rules.mjs";
import { badgeCodes, orderedRows } from "../../src/view/views/page.mjs";
import { liveWarnings, validateDraft } from "../../src/view/views/warnings.mjs";
import list from "../../src/api/views/list.mjs";

const stored = vi.hoisted(() => ({ view: [], "view-default": [] }));
vi.mock("@cldmv/rummage/runtime", () => ({ self: { host: { records: { query: async (type) => stored[type] } } } }));

const view = (name, over = {}) => ({
	id: `id-${name}`,
	name,
	order: over.order ?? 10,
	match: { sources: over.sources ?? [], listeners: over.listeners ?? [], networks: [] },
	recursion: over.recursion ?? false,
	internal: over.internal ?? false,
	transfers: false,
	blocking: null,
	description: null
});

const codeOf = (run) => {
	try {
		run();
	} catch (err) {
		return err.code;
	}
	return null;
};

const MIXED = ["*", "10.0.0.0/8"];

describe("compareViews: order, then name", () => {
	const table = [
		["a lower order first", { name: "zed", order: 1 }, { name: "abe", order: 2 }, -1],
		["a higher order last", { name: "abe", order: 2 }, { name: "zed", order: 1 }, 1],
		["equal orders go by name", { name: "abe", order: 2 }, { name: "bee", order: 2 }, -1],
		["names by code unit, so an uppercase one is first", { name: "Zed", order: 2 }, { name: "abe", order: 2 }, -1],
		["a missing order counts as 0", { name: "zed" }, { name: "abe", order: 1 }, -1],
		["two equal rows", { name: "abe", order: 2 }, { name: "abe", order: 2 }, 0],
		["a row with no name does not move", { order: 2 }, { name: "abe", order: 2 }, 0]
	];
	it.each(table)("%s", (_title, a, b, sign) => {
		expect(Math.sign(limits.compareViews(a, b))).toBe(sign);
	});
});

describe("compareViews: every caller", () => {
	const three = () => [view("bee", { order: 2 }), view("abe", { order: 2 }), view("zed", { order: 1 })];
	const EXPECTED = ["zed", "abe", "bee"];
	/** 63 views ahead of the two named ones, so that the 64-view budget drops the later of the two. */
	const crowd = (first, last) => [...Array.from({ length: 63 }, (_, i) => view(`f${String(i).padStart(2, "0")}`, { order: 5 })), view(last[0], { order: last[1] }), view(first[0], { order: first[1] })];
	const CASES = [
		["by order", ["zed", 10], ["abe", 20]],
		["by name", ["bee", 10], ["cat", 10]]
	];

	it("the list leaf", async () => {
		stored.view = three();
		expect((await list()).views.map((row) => row.name)).toEqual(EXPECTED);
	});

	it("the page's list and picker", () => {
		expect(orderedRows(three()).map((row) => row.name)).toEqual(EXPECTED);
	});

	it.each(CASES)("check: the budget drops the last, %s", (_title, first, last) => {
		const out = checkViews({ rows: crowd(first, last), defaultRow: null, publicRecursion: false, privateRanges: [], references: null });
		expect(out.warnings.filter((w) => w.code === "TOO_MANY").map((w) => w.id)).toEqual([`id-${last[0]}`]);
	});

	it.each(CASES)("the compile: the budget drops the last, %s", async (_title, first, last) => {
		const rows = crowd(first, last);
		const out = await compileViews({ query: async (type) => (type === "view" ? rows : []), readSetting: async (name) => (name === "privateRanges" ? [] : false) });
		expect(out.warnings.filter((w) => w.code === "TOO_MANY").map((w) => w.id)).toEqual([`id-${last[0]}`]);
	});

	it("the classifier: the first in order answers a shared source", () => {
		const sources = ["10.0.10.0/24"];
		const answer = (views) => buildClassifier({ views, defaultName: null, privateTable: [] }).classify("10.0.10.5").view;
		expect(answer([view("abe", { order: 2, sources }), view("zed", { order: 1, sources })])).toBe("zed");
		expect(answer([view("bee", { order: 2, sources }), view("abe", { order: 2, sources })])).toBe("abe");
	});
});

describe("isAnyAddress and matchesAnyAddress", () => {
	it.each([
		["*", true],
		["0.0.0.0/0", true],
		["::/0", true],
		["0.0.0.0/1", false],
		["10.0.0.0/8", false],
		["", false],
		[undefined, false]
	])("the source %s", (source, any) => {
		expect(limits.isAnyAddress(source)).toBe(any);
	});

	it.each([
		["*", ["*"], true],
		["the pair of /0s", ["0.0.0.0/0", "::/0"], true],
		["one /0 among others", ["10.0.0.0/8", "::/0"], true],
		["* beside another source", MIXED, true],
		["an ordinary source", ["10.0.0.0/8"], false],
		["an empty list", [], false]
	])("%s", (_title, sources, any) => {
		expect(limits.matchesAnyAddress(sources)).toBe(any);
	});
});

describe("matchesAnyAddress: every caller", () => {
	const at = { defaultName: null, privateTable: [] };
	const internal = (sources) => view("lan", { sources, recursion: true, internal: true });

	it.each([[["0.0.0.0/0"]], [["::/0"]], [["*"]], [MIXED]])("public recursion, for %j", (sources) => {
		expect(limits.isPublicRecursive(internal(sources), at)).toBe(true);
	});

	it("check: an internal view with a /0 is reported as open to every client", () => {
		const out = checkViews({ rows: [view("lan", { sources: ["::/0"], internal: true })], defaultRow: null, publicRecursion: false, privateRanges: [], references: null });
		expect(out.warnings.filter((w) => w.code === "INTERNAL_PUBLIC_RANGE").map((w) => w.reason)).toEqual(["ANY"]);
	});

	it("check: a stored * beside another source is skipped before the question", () => {
		const out = checkViews({ rows: [internal(MIXED)], defaultRow: null, publicRecursion: false, privateRanges: [], references: null });
		expect(out.warnings.filter((w) => w.code === "BAD_STORED_VIEW").map((w) => w.rule)).toEqual(["BAD_SOURCES"]);
	});

	const write = (sources) => () =>
		validateViewWrite({ op: "update", fields: { match: { sources } } }, internal(["10.0.10.0/24"]), null, { rows: [internal(["10.0.10.0/24"])], defaultRow: null, publicRecursion: false, privateRanges: [] });

	it.each([["0.0.0.0/0"], ["::/0"], ["*"]])("the write rules: adding %s with the switch off is refused", (source) => {
		expect(codeOf(write([source]))).toBe("PUBLIC_RECURSION_OFF");
	});

	it("the write rules: * beside another source is refused before the question", () => {
		expect(codeOf(write(MIXED))).toBe("BAD_SOURCES");
	});

	it("the write rules: a damaged view whose sources are no list is refused as the default, not a fault", () => {
		const damaged = { ...internal([]), match: { sources: "10.0.10.0/24", listeners: [], networks: [] } };
		expect(codeOf(() => validateDefaultWrite({ op: "update", fields: { view: "lan" } }, null, null, { rows: [damaged], defaultRow: null, publicRecursion: false, privateRanges: [] }))).toBe("PUBLIC_RECURSION_OFF");
	});

	it.each([[["*"]], [["0.0.0.0/0", "::/0"]], [MIXED]])("the editor takes %j as valid entries", (sources) => {
		expect(validateDraft({ name: "lan", sources, listeners: [] }).sources).toEqual([]);
	});
});

describe("the * token on its own (isAnySources): the classifier's entry count", () => {
	it("counts two entries for it", () => {
		expect(entryCount(view("lan", { sources: ["*"] }))).toBe(2);
		expect(entryCount(view("lan", { sources: ["10.0.0.0/8"] }))).toBe(1);
	});
});

describe("isNameTaken: a create asks for a name a view holds", () => {
	const rows = [view("lan"), view("guest")];
	it.each([
		["a create with a held name", rows, "lan", true, true],
		["a create with a free name", rows, "lab", true, false],
		["another spelling is another name", rows, "LAN", true, false],
		["an update of the row that holds it", rows, "lan", false, false],
		["no rows", [], "lan", true, false],
		["rows that are not a list", null, "lan", true, false],
		["a damaged row among them", [null, view("lan")], "lan", true, true]
	])("%s", (_title, among, name, create, taken) => {
		expect(names.isNameTaken(among, name, create)).toBe(taken);
	});
});

describe("isNameTaken: the library's callers (the page's two are in views-page-name-taken)", () => {
	const rows = [view("lan", { sources: ["10.0.10.0/24"] })];

	it("the write rules", () => {
		expect(codeOf(() => validateViewWrite({ op: "create", fields: { name: "lan" } }, null, null, { rows, publicRecursion: false, privateRanges: [] }))).toBe("NAME_TAKEN");
	});

	it("the editor's live warnings: a new draft with a held name has none", () => {
		const draft = { name: "lan", sources: [], listeners: [], recursion: false, internal: false };
		expect(liveWarnings({ draft, rows, defaultRow: null, publicRecursion: false, privateRanges: [], existing: false })).toEqual([]);
	});
});

describe("isDefaultView: the default row names this view", () => {
	it.each([
		["the named view", { view: "lan" }, "lan", true],
		["another view", { view: "lan" }, "guest", false],
		["no default row", null, "lan", false],
		["no default row and a view with no name", null, undefined, false],
		["a default row with no view, and a view with no name", {}, undefined, false]
	])("%s", (_title, defaultRow, name, is) => {
		expect(names.isDefaultView(defaultRow, name)).toBe(is);
	});

	it("the page badges the default", () => {
		expect(badgeCodes(view("lan", { recursion: true }), { view: "lan" }, [])).toEqual(["default"]);
	});

	it("the page badges no damaged row with no name", () => {
		expect(badgeCodes({ recursion: true }, null, [])).toEqual([]);
	});

	it("the write rules refuse to delete it", () => {
		expect(codeOf(() => validateViewWrite({ op: "delete" }, view("lan"), null, { defaultRow: { view: "lan" }, references: new Set() }))).toBe("DEFAULT_DELETE");
	});
});

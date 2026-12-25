/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views/view-set.test.vitest.mjs
 */

/**
 * @fileoverview One function from the readable stored views to the set that is compiled (CLDMV/digby#124 and
 * CLDMV/digby#141 point 2): which view is the default, what the two budgets leave out, what recursion each view serves,
 * and the warnings that say so. A table for the function, then check and the compile on the same stores.
 */

import { describe, expect, it } from "vitest";
import { keptViews, readStoredViews } from "../../src/lib/view-set.mjs";
import { checkViews } from "../../src/lib/check.mjs";
import { compileViews } from "../../src/lib/compile-run.mjs";

const view = (name, over = {}) => ({
	id: `id-${name}`,
	name,
	order: over.order ?? 10,
	match: { sources: over.sources ?? [], listeners: over.listeners ?? [], networks: [] },
	recursion: over.recursion ?? false,
	internal: false,
	transfers: false,
	blocking: null,
	description: null
});

/** `count` views with orders 1..count. */
const many = (count) => Array.from({ length: count }, (_, i) => view(`v${String(i).padStart(2, "0")}`, { order: i + 1 }));

/** One view of 32,768 entries: 1,024 sources on 32 listeners. */
const heavy = (name, order) => view(name, { order, sources: Array.from({ length: 1024 }, (_, i) => `10.0.${Math.floor(i / 256)}.${i % 256}/32`), listeners: Array.from({ length: 32 }, (_, i) => `l${i}`) });

const short = (w) => [w.code, w.view ?? w.id ?? null];

/** Each store, and what comes of it: the kept names, the default, and the warnings in order. */
const STORES = [
	["no views", [], null, false, [], null, [["NO_DEFAULT", null], ["NO_VIEWS", null]]],
	["a default row that names no view", [view("lan")], { view: "gone" }, false, ["lan"], null, [["NO_DEFAULT", null]]],
	["the default goes first", [view("lan", { order: 1 }), view("public", { order: 9 })], { view: "public" }, false, ["public", "lan"], "public", []],
	["the 65th view is left out", many(65), { view: "v00" }, false, many(64).map((v) => v.name), "v00", [["TOO_MANY", "id-v64"]]],
	["the default is kept although it is last in order", many(65), { view: "v64" }, false, ["v64", ...many(63).map((v) => v.name)], "v64", [["TOO_MANY", "id-v63"]]],
	["the entry budget drops from the end", [heavy("aaa", 1), heavy("bbb", 2), heavy("ccc", 3)], { view: "ccc" }, false, ["ccc", "aaa"], "ccc", [["TOO_MANY", "id-bbb"]]],
	["recursion the switch suppresses", [view("wan", { recursion: true })], { view: "wan" }, false, ["wan"], "wan", [["RECURSION_SUPPRESSED", "wan"]]],
	["only true turns the switch on", [view("wan", { recursion: true })], { view: "wan" }, "true", ["wan"], "wan", [["RECURSION_SUPPRESSED", "wan"]]]
];

describe("readStoredViews", () => {
	it("keeps the readable rows and names each damaged one", () => {
		const out = readStoredViews([view("lan"), { id: "id-bad", name: "Bad" }, view("guest")]);
		expect(out.views.map((v) => v.name)).toEqual(["lan", "guest"]);
		expect(out.warnings.map((w) => [w.code, w.id, w.rule])).toEqual([["BAD_STORED_VIEW", "id-bad", "BAD_NAME"]]);
	});

	it("takes what is not a list as no rows", () => {
		expect(readStoredViews(null)).toEqual({ views: [], warnings: [] });
	});

	const damaged = [view("lan"), { id: "id-bad", name: "Bad" }];
	const skipped = (warnings) => warnings.filter((w) => w.code === "BAD_STORED_VIEW").map((w) => w.id);

	it("check says so", () => {
		expect(skipped(checkViews({ rows: damaged, defaultRow: null, publicRecursion: false, privateRanges: [], references: null }).warnings)).toEqual(["id-bad"]);
	});

	it("the compile says so", async () => {
		const out = await compileViews({ query: async (type) => (type === "view" ? damaged : []), readSetting: async (name) => (name === "privateRanges" ? [] : false) });
		expect(skipped(out.warnings)).toEqual(["id-bad"]);
	});
});

describe("keptViews", () => {
	it.each(STORES)("%s", (_title, rows, defaultRow, publicRecursion, kept, defaultName, warnings) => {
		const out = keptViews({ views: rows, defaultRow, publicRecursion, privateTable: [] });
		expect(out.views.map((v) => v.name)).toEqual(kept);
		expect(out.defaultName).toBe(defaultName);
		expect(out.warnings.map(short)).toEqual(warnings);
	});

	it("gives each kept view the recursion it serves", () => {
		const rows = [view("wan", { recursion: true })];
		expect(keptViews({ views: rows, defaultRow: null, publicRecursion: false, privateTable: [] }).views[0].effectiveRecursion).toBe(false);
		expect(keptViews({ views: rows, defaultRow: null, publicRecursion: true, privateTable: [] }).views[0].effectiveRecursion).toBe(true);
	});
});

const SET_CODES = new Set(["NO_DEFAULT", "NO_VIEWS", "TOO_MANY", "RECURSION_SUPPRESSED"]);

describe("check and the compile say the same about the set", () => {
	it.each(STORES)("%s: check", (_title, rows, defaultRow, publicRecursion, _kept, _default, warnings) => {
		const out = checkViews({ rows, defaultRow, publicRecursion, privateRanges: [], references: null });
		expect(out.warnings.filter((w) => SET_CODES.has(w.code)).map(short)).toEqual(warnings);
	});

	it.each(STORES)("%s: the compile", async (_title, rows, defaultRow, publicRecursion, _kept, _default, warnings) => {
		const out = await compileViews({
			query: async (type) => (type === "view" ? rows : defaultRow ? [defaultRow] : []),
			readSetting: async (name) => (name === "privateRanges" ? [] : publicRecursion)
		});
		expect(out.warnings.filter((w) => SET_CODES.has(w.code)).map(short)).toEqual(warnings);
	});
});

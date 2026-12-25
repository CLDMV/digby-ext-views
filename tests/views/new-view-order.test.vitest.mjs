/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views/new-view-order.test.vitest.mjs
 */

/**
 * @fileoverview A new view's order, and a view's source list, each come from one function (CLDMV/digby#144): the
 * editor previews a new view where saving puts it, and a stored list is cleaned up as a written one is.
 */

import { describe, expect, it } from "vitest";
import * as limits from "../../src/lib/limits.mjs";
import { checkViews } from "../../src/lib/check.mjs";
import { validateViewWrite } from "../../src/lib/rules.mjs";
import { liveWarnings } from "../../src/view/views/warnings.mjs";

const view = (name, over = {}) => ({
	id: `id-${name}`,
	name,
	order: over.order ?? 10,
	match: { sources: over.sources ?? [], listeners: [], networks: [] },
	recursion: false,
	internal: false,
	transfers: false,
	blocking: null,
	description: null
});

const deps = (rows) => ({ rows, defaultRow: null, publicRecursion: false, privateRanges: ["10.0.0.0/8"], references: null });
const write = (rows, sources) => validateViewWrite({ op: "create", fields: { name: "fresh", match: { sources, listeners: [], networks: [] } } }, null, null, deps(rows));
const lost = (warnings) => warnings.filter((w) => w.code === "SHADOWED_SOURCE").map((w) => [w.view, w.winner]);

describe("a new view's order", () => {
	it.each([
		["10 with no views", [], 10],
		["10 after the highest", [{ order: 20 }, { order: 5 }], 30],
		["counting only whole numbers", [{ order: 70.5 }, { order: "90" }, {}, null, { order: 7 }], 17],
		["never over the highest there is", [{ order: limits.ORDER_MAX - 3 }], limits.ORDER_MAX]
	])("is %s", (_title, rows, order) => {
		expect(limits.nextOrder(rows)).toBe(order);
	});

	it("is what saving gives it", () => {
		expect(write([view("old", { order: 20 })], []).order).toBe(30);
	});

	const rows = [view("old", { order: 20, sources: ["10.0.77.0/24"] })];
	const preview = () => liveWarnings({ draft: { name: "fresh", sources: ["10.0.77.0/24"], listeners: [], recursion: false, internal: false }, rows, defaultRow: null, publicRecursion: false, privateRanges: ["10.0.0.0/8"], existing: false });

	it("is what the editor previews it with: an existing view with the same source wins", () => {
		expect(lost(preview())).toEqual([["fresh", "old"]]);
	});

	it("warns in the preview as the check does once it is saved", () => {
		const saved = { ...write(rows, ["10.0.77.0/24"]), id: "id-fresh" };
		expect(lost(checkViews(deps([...rows, saved])).warnings)).toEqual(lost(preview()));
	});

	it.each([
		["at the highest order, before a later name", [view("old", { order: limits.ORDER_MAX, sources: ["10.0.77.0/24"] })], ["old", "fresh"]],
		["at the highest order, after an earlier name", [view("alpha", { order: limits.ORDER_MAX, sources: ["10.0.77.0/24"] })], ["fresh", "alpha"]],
		["after a damaged view too", [...rows, { ...view("broken", { order: 90 }), recursion: "yes" }], ["fresh", "old"]]
	])("is previewed as it is saved: %s", (_title, stored, loses) => {
		const fresh = { name: "fresh", sources: ["10.0.77.0/24"], listeners: [], recursion: false, internal: false };
		const saved = { ...write(stored, fresh.sources), id: "id-fresh" };
		expect(lost(liveWarnings({ draft: fresh, rows: stored, defaultRow: null, publicRecursion: false, privateRanges: ["10.0.0.0/8"], existing: false }))).toEqual([loses]);
		expect(lost(checkViews(deps([...stored, saved])).warnings)).toEqual([loses]);
	});

	it("leaves a stored view's own order alone", () => {
		const out = liveWarnings({ draft: { name: "old", sources: ["10.0.77.0/24"], listeners: [], recursion: false, internal: false }, rows: [...rows, view("later", { order: 30, sources: ["10.0.77.0/24"] })], defaultRow: null, publicRecursion: false, privateRanges: ["10.0.0.0/8"] });
		expect(lost(out)).toEqual([["later", "old"]]);
	});
});

const codeOf = (run) => {
	try {
		return { sources: run() };
	} catch (err) {
		return { code: err.code };
	}
};

/** Each list as it is written, and what is stored or why none is. */
const LISTS = [
	["the token", ["*"], { sources: ["*"] }],
	["both /0s", ["0.0.0.0/0", "::/0"], { sources: ["*"] }],
	["a bare address", ["10.0.10.5"], { sources: ["10.0.10.5/32"] }],
	["nothing", [], { sources: [] }],
	["the token beside a range", ["*", "10.0.0.0/8"], { code: "BAD_SOURCES" }],
	["the token twice", ["*", "*"], { code: "BAD_SOURCES" }],
	["one /0 twice", ["::/0", "::/0"], { code: "DUPLICATE_SOURCE" }],
	["the mapped /96 beside the IPv4 /0", ["0.0.0.0/0", "::ffff:0:0/96"], { code: "DUPLICATE_SOURCE" }],
	["one address spelled twice", ["10.0.10.1", "10.0.10.1/32"], { code: "DUPLICATE_SOURCE" }],
	["a hole, which holds no address", new Array(1), { code: "BAD_CIDR" }]
];

describe("a view's source list", () => {
	it.each(LISTS)("is cleaned up by one function: %s", (_title, raw, result) => {
		expect(codeOf(() => limits.storedSources(raw))).toEqual(result);
	});

	it.each([...LISTS, ["not an address", ["nope"]]])("is the same stored and written: %s", (_title, raw) => {
		const stored = codeOf(() => limits.normalizeStored({ ...view("lan"), match: { sources: raw, listeners: [], networks: [] } }).match.sources);
		expect(codeOf(() => write([], raw).match.sources)).toEqual(stored);
	});
});

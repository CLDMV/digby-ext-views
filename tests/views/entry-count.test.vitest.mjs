/**
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/views/entry-count.test.vitest.mjs
 */

/**
 * @fileoverview A stored view whose sources or listeners are not a list does not switch off the entry budget of a write
 * (CLDMV/digby#154).
 */

import { describe, expect, it } from "vitest";
import { entryCount } from "../../src/lib/classifier.mjs";
import { validateViewWrite } from "../../src/lib/rules.mjs";

/** `count` distinct sources. */
const many = (count) => Array.from({ length: count }, (_, i) => `10.0.${Math.floor(i / 256)}.${i % 256}/32`);
const row = (name, order, sources, listeners = ["pods"]) => ({ id: name, rowVersion: 1, name, order, match: { sources, listeners, networks: [] }, recursion: false, internal: false, transfers: false, blocking: null, description: null });
const full = Array.from({ length: 62 }, (_, i) => row(`v${i}`, i, many(1024)));
const target = row("target", 100, many(1));
/** 62 full views hold 63,488 entries; the write below takes `target` to 2,048, which is the limit to the entry. */
const write = (others) => {
	const rows = [...full, ...others, target];
	const deps = { rows, defaultRow: null, publicRecursion: false, privateRanges: [], references: null };
	return () => validateViewWrite({ op: "update", id: "target", fields: { match: { sources: many(1024), listeners: ["pods", "pods2"], networks: [] } } }, target, null, deps);
};
const overBudget = expect.objectContaining({ code: "TOO_MANY", field: "match" });

const BAD = [
	["missing", undefined],
	["text", "10.0.10.0/24"],
	["a number", 7],
	["an object", { length: "x" }]
];

describe("entryCount of a list that is not one", () => {
	it.each(BAD)("sources %s: no entries", (_what, value) => {
		expect(entryCount({ match: { sources: value, listeners: ["pods", "pods2"] } })).toBe(0);
	});

	it.each(BAD)("listeners %s: the sources count once", (_what, value) => {
		expect(entryCount({ match: { sources: ["10.0.10.0/24", "10.0.20.0/24"], listeners: value } })).toBe(2);
		expect(entryCount({ match: { sources: ["*"], listeners: value } })).toBe(2);
	});
});

describe("the budget of a write with such a view stored", () => {
	it.each(BAD)("sources %s: accepted at the limit, refused one above it", (_what, value) => {
		const damaged = { ...row("bad", 90, []), match: { sources: value, listeners: ["pods"], networks: [] } };
		expect(write([damaged])).not.toThrow();
		expect(write([damaged, row("one", 91, many(1))])).toThrow(overBudget);
	});

	it.each(BAD)("listeners %s: accepted at the limit, refused one above it", (_what, value) => {
		const damaged = (sources) => ({ ...row("bad", 90, []), match: { sources, listeners: value, networks: [] } });
		expect(write([damaged([])])).not.toThrow();
		expect(write([damaged(many(1))])).toThrow(overBudget);
	});
});

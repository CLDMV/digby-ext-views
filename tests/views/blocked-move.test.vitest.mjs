/**
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/views/blocked-move.test.vitest.mjs
 */

/**
 * @fileoverview A move that would write a view the server refuses is not made, and the view is named
 * (CLDMV/digby#156).
 */

import { describe, expect, it } from "vitest";
import { orderWriteFault } from "../../src/lib/limits.mjs";
import { moveBlocker, reorderWrites } from "../../src/view/views/page.mjs";

const row = (name, order, over = {}) => ({ id: `v-${name}`, rowVersion: 1, name, order, match: { sources: [], listeners: [], networks: [] }, recursion: false, internal: false, transfers: false, blocking: null, description: null, ...over });
const BROKEN = { match: { sources: "10.0.10.0/24", listeners: [], networks: [] } };
const rows = [row("alpha", 10), row("bravo", 20, BROKEN), row("carol", 30), row("delta", 40)];
const blocked = (listed, name, to) => moveBlocker(listed, reorderWrites(listed, `v-${name}`, to))?.view ?? null;

describe("what a write of a view's place is refused for", () => {
	it.each([
		["a match that is no object", { match: "x" }],
		["sources that are no list", BROKEN],
		["a source that can't be read", { match: { sources: ["x"], listeners: [], networks: [] } }],
		["too many listeners", { match: { sources: [], listeners: Array.from({ length: 33 }, (_, i) => `l${i}`), networks: [] } }],
		["a name outside the grammar", { name: "Not A Name" }],
		["the reserved name", { name: "all" }]
	])("%s", (_what, over) => {
		expect(orderWriteFault(row("bravo", 20, over))).not.toBeNull();
	});

	it("nothing else: the server takes a new place for a view with another setting damaged", () => {
		expect(orderWriteFault(row("bravo", 20, { recursion: "no", internal: 7, description: 5, order: "first" }))).toBeNull();
		expect(orderWriteFault(row("bravo", 20))).toBeNull();
	});
});

describe("a move", () => {
	it("that passes the damaged view names it", () => {
		expect(blocked(rows, "carol", 0)).toBe('view "bravo" (number 2 in the list)');
	});

	it("of the damaged view names it", () => {
		expect(blocked(rows, "bravo", 0)).toBe('view "bravo" (number 2 in the list)');
	});

	it("that does not write it is made", () => {
		expect(blocked(rows, "delta", 2)).toBeNull();
	});

	it("over two damaged views names the first listed one", () => {
		const two = [row("alpha", 10), row("bravo", 20, BROKEN), row("carol", 30, BROKEN), row("delta", 40)];
		expect(blocked(two, "delta", 0)).toBe('view "bravo" (number 2 in the list)');
		expect(blocked(two, "alpha", 3)).toBe('view "bravo" (number 2 in the list)');
	});

	it("that renumbers the list is stopped by a damaged view it does not pass", () => {
		const unusable = [row("alpha", 10), row("bravo", 20, BROKEN), row("carol", "x"), row("delta", 40)];
		// carol, without a number, lists first: alpha up writes carol and bravo, and passes carol alone
		expect(blocked(unusable, "alpha", 0)).toContain('view "bravo"');
	});

	it("names a view without a usable name by its place", () => {
		const nameless = [row("alpha", 10), { ...row("x", 20), name: "" }, row("carol", 30)];
		expect(blocked(nameless, "carol", 0)).toContain("the view with no name (number 2 in the list");
	});
});

/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views/offline-order.test.vitest.mjs
 */

/**
 * @fileoverview The number of a view the server has not numbered yet (CLDMV/digby#128): the one it will be given, so
 * the view is listed last, and a move of other rows writes nothing to it.
 */

import { describe, expect, it } from "vitest";
import * as limits from "../../src/lib/limits.mjs";
import { orderedRows, reorderWrites } from "../../src/view/views/page.mjs";

/** A row; with no order it is one made offline. */
const row = (id, order, name = id) => ({ id, name, ...(order === undefined ? {} : { order }) });
const listOf = (rows) => orderedRows(limits.numberedViews(rows)).map((r) => r.name);
const orders = (rows) => Object.fromEntries(limits.numberedViews(rows).map((r) => [r.name, r.order]));
/** Move `key` to `to` on the page: the writes, and the device's rows once they are on them. */
const move = (rows, key, to) => {
	const writes = Object.fromEntries(reorderWrites(limits.numberedViews(rows), key, to).map((w) => [w.id, w.order]));
	return { writes, after: rows.map((r) => (r.id in writes ? { ...r, order: writes[r.id] } : r)) };
};

describe("a view with no number yet", () => {
	// The names sort against the order of creation, which the ids carry.
	const two = [row("n2", undefined, "amber"), row("a", 10), row("b", 20), row("n1", undefined, "zinc")];

	it("is numbered as the server will number it, one after the other in the order of creation", () => {
		expect(orders(two)).toEqual({ a: 10, b: 20, zinc: 30, amber: 40 });
		expect(listOf(two)).toEqual(["a", "b", "zinc", "amber"]);
		expect(two[0]).toEqual({ id: "n2", name: "amber" });
		expect(limits.numberedViews(null)).toEqual([]);
	});

	it("keeps its place when a move numbers views made after it", () => {
		const three = [row("a", 10), row("n1"), row("n2"), row("n3")];
		const { writes, after } = move(three, "n3", 2);
		expect(writes).toEqual({ n3: 30, n2: 40 });
		expect(orders(after)).toEqual({ a: 10, n1: 20, n2: 40, n3: 30 });
		expect(listOf(after)).toEqual(["a", "n1", "n3", "n2"]);
	});

	it("comes after a stored view made later elsewhere", () => {
		expect(orders([row("a", 10), { ...row("z", 50), rowVersion: 1 }, row("n1")])).toEqual({ a: 10, z: 50, n1: 60 });
	});

	it("is the only kind numbered: a damaged order stays, and stays first", () => {
		for (const damaged of [Number.NaN, "7", null]) {
			const rows = [row("a", 10), row("broken", damaged), row("new")];
			expect(orders(rows), String(damaged)).toEqual({ a: 10, broken: damaged, new: 20 });
			expect(listOf(rows), String(damaged)).toEqual(["broken", "a", "new"]);
		}
	});

	const rows = [row("a", 10), row("b", 20), row("c", 30), row("n1"), row("n2")];

	it("is not written by a move that does not pass it", () => {
		expect(move(rows, "b", 0).writes).toEqual({ b: 10, a: 20 });
	});

	it("is written, with exactly the rows passed, by a move of it", () => {
		const { writes, after } = move(rows, "n1", 1);
		expect(writes).toEqual({ n1: 20, b: 30, c: 40 });
		expect(listOf(after)).toEqual(["a", "n1", "b", "c", "n2"]);
	});

	const twins = [row("a", 10), row("b", 10), row("n1"), row("n2")];

	it("is not written when the list has to be renumbered, and keeps the number shown", () => {
		const { writes, after } = move(twins, "b", 0);
		expect(writes).toEqual({ b: 5 });
		expect(listOf(after)).toEqual(["b", "a", "n1", "n2"]);
		expect(orders(after)).toEqual({ b: 5, a: 10, n1: 20, n2: 30 });
	});

	it("is moved in a list that has to be renumbered, the one not passed left alone", () => {
		const { writes, after } = move(twins, "n1", 0);
		expect(writes).toEqual({ n1: 8, a: 14, b: 20 });
		expect(listOf(after)).toEqual(["n1", "a", "b", "n2"]);
	});

	it("is not written when two rows further down share a number too", () => {
		const { writes, after } = move([row("a", 10), row("b", 10), row("c", 30), row("d", 30), row("n1")], "b", 0);
		expect(writes).toEqual({ b: 9, a: 16, c: 23 });
		expect(listOf(after)).toEqual(["b", "a", "c", "d", "n1"]);
	});

	it("never gets the rows before it numbered above the highest there is", () => {
		const { writes } = move([row("a", 2_000_000), row("b", 2_000_000), row("c", 3_000_000)], "b", 0);
		expect(writes).toEqual({ b: 999_990, a: 1_000_000 });
	});

	it("is not written when the stored numbers leave no room under the highest", () => {
		const zeros = [row("a", 0), row("b", 0), row("c", 0), row("n1")];
		const { writes, after } = move(zeros, "b", 0);
		expect(writes).toEqual({ b: 1, a: 2, c: 3 });
		expect(listOf(after)).toEqual(["b", "a", "c", "n1"]);
	});
});

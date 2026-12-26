/**
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/views/order-number.test.vitest.mjs
 */

/**
 * @fileoverview A stored order that can't be used doesn't block moves (CLDMV/digby#150): the list is renumbered as
 * one with a missing or doubled number is, every write is one the rules accept, and a new view gets a number that can
 * be used.
 */

import { describe, expect, it } from "vitest";
import * as limits from "../../src/lib/limits.mjs";
import { validateViewWrite } from "../../src/lib/rules.mjs";
import { orderedRows, reorderWrites } from "../../src/view/views/page.mjs";

/** A stored row; with no order it is one made offline. */
const row = (id, order) => ({ id, name: id, ...(order === undefined ? {} : { order, rowVersion: 1 }), match: { sources: [], listeners: [], networks: [] }, recursion: false, internal: false });
const namesOf = (rows) => orderedRows(limits.numberedViews(rows)).map((r) => r.name);
const raised = (list, from, to) => {
	const out = [...list];
	out.splice(to, 0, ...out.splice(from, 1));
	return out;
};
/** The server takes the creates of the waiting rows, then each write through the rules. */
const send = (rows, writes) => {
	let server = rows.filter((r) => r.order !== undefined);
	for (const fresh of rows.filter((r) => r.order === undefined)) server = [...server, { ...fresh, order: limits.nextOrder(server), rowVersion: 1 }];
	for (const { id, order } of writes) {
		const current = server.find((r) => r.id === id);
		const fields = validateViewWrite({ op: "update", id, fields: { order } }, current, null, { rows: server, defaultRow: null, publicRecursion: true, privateRanges: ["10.0.0.0/8"], references: null });
		server = server.map((r) => (r === current ? { ...r, order: fields.order } : r));
	}
	return server;
};
/** Every move there is in this list: afterwards the server lists it as moved, each view with a number of its own. */
const everyMove = (rows) => {
	const shown = namesOf(rows);
	for (let from = 0; from < shown.length; from++) {
		for (let to = 0; to < shown.length; to++) {
			if (from === to) continue;
			const server = send(rows, reorderWrites(limits.numberedViews(rows), shown[from], to));
			const which = `${shown[from]} from ${from} to ${to}`;
			expect(namesOf(server), which).toEqual(raised(shown, from, to));
			expect(server.every(limits.hasOrder), `${which}: every number can be used`).toBe(true);
			expect(new Set(server.map((r) => r.order)).size, which).toBe(server.length);
		}
	}
};

describe.each([70.5, 1_000_001, -1, "70"])("a view whose order is %j", (bad) => {
	it("can be moved and moved past", () => {
		everyMove([row("a", 10), row("bad", bad), row("c", 30), row("d", 40)]);
	});

	it("doesn't block moves among views that wait for their number", () => {
		everyMove([row("a", 10), row("bad", bad), row("n1"), row("n2")]);
	});

	it("doesn't decide a new view's number", () => {
		expect(limits.nextOrder([row("a", 10), row("bad", bad)])).toBe(20);
		expect(limits.hasOrder(row("bad", bad))).toBe(false);
	});
});

describe("a stored row with no order", () => {
	it("is renumbered with the list by a move", () => {
		const rows = [row("a", 10), { ...row("bare"), rowVersion: 1 }, row("c", 30)];
		expect(reorderWrites(limits.numberedViews(rows), "c", 1)).toEqual([
			{ id: "bare", order: 10 },
			{ id: "c", order: 20 },
			{ id: "a", order: 30 }
		]);
	});
});

describe("the highest order there is", () => {
	it("is what a new view beside it gets too, and a move renumbers the list", () => {
		const rows = [row("a", 10), row("top", limits.ORDER_MAX), { ...row("too", limits.ORDER_MAX) }];
		expect(limits.nextOrder(rows)).toBe(limits.ORDER_MAX);
		everyMove(rows);
	});
});

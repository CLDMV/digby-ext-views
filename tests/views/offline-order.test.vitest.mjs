/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views/offline-order.test.vitest.mjs
 */

/**
 * @fileoverview The number of a view the server has not numbered yet (CLDMV/digby#128): the one it will be given, so
 * the view is listed last. A move of other rows writes nothing to it while the stored numbers are distinct; a list that
 * has to be renumbered is written as shown, waiting views included.
 */

import { describe, expect, it } from "vitest";
import * as limits from "../../src/lib/limits.mjs";
import { draftFromRow, orderedRows, reorderWrites } from "../../src/view/views/page.mjs";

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
		expect(limits.numberedViews(two).map((r) => r.waiting)).toEqual([true, undefined, undefined, true]);
		expect(draftFromRow(limits.numberedViews(two)[0])).not.toHaveProperty("waiting");
		expect(limits.numberedViews(null)).toEqual([]);
	});

	it("keeps its place when a move numbers views made after it", () => {
		const three = [row("a", 10), row("n1"), row("n2"), row("n3")];
		const { writes, after } = move(three, "n3", 2);
		expect(writes).toEqual({ n1: 20, n3: 30, n2: 40 });
		expect(orders(after)).toEqual({ a: 10, n1: 20, n2: 40, n3: 30 });
		expect(listOf(after)).toEqual(["a", "n1", "n3", "n2"]);
		expect(orders([row("a", 10), row("n1"), row("n2", 40), row("n3", 30)])).toEqual({ a: 10, n1: 20, n2: 40, n3: 30 });
	});

	it("stays before the ones moved behind it when another device added a view meanwhile", () => {
		const device = [row("a", 10), row("n1", undefined, "zinc"), row("n2", undefined, "mica"), row("n3", undefined, "amber")];
		const { writes } = move(device, "n3", 2);
		// The server has the other device's view when these arrive, so its numbers are higher than the ones shown.
		let server = [row("a", 10), row("other", 20)];
		for (const fresh of device.slice(1)) server = [...server, { ...fresh, order: limits.nextOrder(server) }];
		server = server.map((r) => (r.id in writes ? { ...r, order: writes[r.id] } : r));
		expect(orderedRows(server).map((r) => r.id).filter((id) => id !== "other")).toEqual(["a", "n1", "n3", "n2"]);
	});

	it("comes after a stored view made later elsewhere", () => {
		expect(orders([row("a", 10), { ...row("z", 50), rowVersion: 1 }, row("n1")])).toEqual({ a: 10, z: 50, n1: 60 });
	});

	it("is not a stored row with no order, which stays where the server has it", () => {
		const stored = [row("a", 10), row("c", 20), row("b")].map((r) => ({ ...r, rowVersion: 1 }));
		expect(limits.numberedViews(stored)).toEqual(stored);
		const { writes, after } = move(stored, "c", 1);
		expect(writes).toEqual({ b: 10, a: 30 });
		expect(listOf(after)).toEqual(["b", "c", "a"]);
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

	it("writes every waiting row of a list it renumbers, and stores it as shown", () => {
		const { writes, after } = move(twins, "b", 0);
		expect(writes).toEqual({ a: 20, n1: 30, n2: 40 });
		expect(listOf(after)).toEqual(["b", "a", "n1", "n2"]);
		for (const write of reorderWrites(limits.numberedViews(twins), "b", 0)) expect(Object.keys(write)).toEqual(["id", "order"]);
	});

	it("moves the last of three waiting rows up in a list it renumbers", () => {
		const { writes, after } = move([...twins, row("n3")], "n3", 3);
		expect(writes).toEqual({ b: 20, n1: 30, n3: 40, n2: 50 });
		expect(listOf(after)).toEqual(["a", "b", "n1", "n3", "n2"]);
	});

	it("moves one of four waiting rows up in a list it renumbers", () => {
		const { writes, after } = move([...twins, row("n3"), row("n4")], "n3", 3);
		expect(writes).toEqual({ b: 20, n1: 30, n3: 40, n2: 50, n4: 60 });
		expect(listOf(after)).toEqual(["a", "b", "n1", "n3", "n2", "n4"]);
	});

	it("shows what the server will store, for any list and any move", () => {
		const walk = (plan) => {
			let seed = 128;
			let draws = 0;
			const states = new Set();
			const random = () => {
				seed = (seed + 0x6d2b79f5) | 0;
				states.add(seed);
				draws += 1;
				let t = Math.imul(seed ^ (seed >>> 15), seed | 1);
				t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
				return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
			};
			const upTo = (n) => Math.floor(random() * n);
			const named = (id) => row(id, undefined, `${"abcdefgh"[upTo(8)]}-${id}`);
			const listed = (rows) => orderedRows(rows).map((r) => r.name);
			const cases = new Set();
			const wrong = [];
			let renumbered = 0;
			for (let run = 0; run < 3000; run++) {
				// What the server holds: numbers that may be shared, now and then a damaged one.
				const start = Array.from({ length: upTo(4) }, (_, i) => ({ ...named(`a${i}`), order: random() < 0.1 ? [null, undefined][upTo(2)] : 10 * (1 + upTo(4)), rowVersion: 1 }));
				let device = start;
				let server = start;
				const story = [start.map((r) => r.order)];
				let made = 0;
				for (let step = 0; step < 7; step++) {
					const shown = orderedRows(limits.numberedViews(device));
					if (shown.length < 2 || random() < 0.4) {
						const fresh = named(`n${made++}`);
						device = [...device, fresh];
						// The server numbers a create when it arrives, after every write queued before it.
						server = [...server, { ...fresh, order: limits.nextOrder(server) }];
						story.push(fresh.name);
					} else {
						const key = shown[upTo(shown.length)].id;
						const to = upTo(shown.length);
						const asked = shown.map((r) => r.id).filter((id) => id !== key);
						asked.splice(to, 0, key);
						const writes = new Map(plan(limits.numberedViews(device), key, to).map((w) => [w.id, w.order]));
						const written = (rows) => rows.map((r) => (writes.has(r.id) ? { ...r, order: writes.get(r.id) } : r));
						if (writes.size > 0 && shown.some((r) => r.waiting) && new Set(shown.map((r) => r.order)).size < shown.length) renumbered += 1;
						device = written(device);
						server = written(server);
						story.push([key, to]);
						const now = orderedRows(limits.numberedViews(device)).map((r) => r.id);
						if (JSON.stringify(now) !== JSON.stringify(asked)) wrong.push({ run, step, story, asked, now });
					}
					const page = listed(limits.numberedViews(device));
					if (JSON.stringify(page) !== JSON.stringify(listed(server))) wrong.push({ run, step, story, page, server: listed(server) });
				}
				cases.add(JSON.stringify(story));
			}
			expect(states.size, "the generator did not repeat").toBe(draws);
			return { cases: cases.size, renumbered, wrong };
		};

		const real = walk(reorderWrites);
		console.log(`offline lists and moves: ${real.cases} different cases, ${real.renumbered} moves renumbering a list with a waiting row`);
		expect(real.wrong.slice(0, 3)).toEqual([]);
		expect(real.cases, "the run covers many cases").toBeGreaterThan(2000);
		expect(real.renumbered, "the run renumbers lists with waiting rows").toBeGreaterThan(100);
		// The fault the run has to find: a waiting row left out because its shown number already fits.
		const unmarked = (rows, key, to) => reorderWrites(rows.map(({ waiting: _waiting, ...r }) => r), key, to);
		expect(walk(unmarked).wrong.length, "the run finds a waiting row left out").toBeGreaterThan(0);
	});
});

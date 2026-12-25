/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views/tick-announce.test.vitest.mjs
 */

/**
 * @fileoverview The tick's announcements (CLDMV/digby#15 §8.2, the views-v5a r3 review's F1): the scheduler runs the
 * tick every 250 ms, so an idle tick must announce NOTHING — view-status only when the written status differs from
 * the one before it, view-check only after a dirty pass or a fault. The rig runs the tick by hand with spy
 * announcers, which is what a composed test cannot see.
 */

import { describe, expect, it } from "vitest";
import { createTick } from "../../src/lib/tick.mjs";
import { clearState, statusNow } from "../../src/lib/state.mjs";

const SETTINGS = { privateRanges: ["192.0.2.0/24"], publicRecursion: false };

/** A record store that applies creates and answers queries — enough for the seed and the pass. */
function fakeStore() {
	const tables = new Map();
	return {
		query: (type) => Promise.resolve([...(tables.get(type) ?? [])]),
		apply: async (mutation) => {
			const items = mutation.op === "batch" ? mutation.items.map((item) => ({ ...item, recordType: mutation.recordType })) : [mutation];
			for (const item of items) {
				const table = tables.get(item.recordType) ?? [];
				if (item.op === "create") table.push({ ...item.fields, id: item.id, rowVersion: 1 });
				tables.set(item.recordType, table);
			}
			return { status: "applied" };
		}
	};
}

/** A tick with spy announcers, settled: the boot run and the run that clears seedPending are done. */
async function settledTick({ push } = {}) {
	clearState();
	const store = fakeStore();
	const calls = { status: 0, check: 0 };
	const control = { breakRead: false, clock: 0 };
	const tick = createTick({
		query: (type) => (control.breakRead ? Promise.reject(new Error("the store read failed")) : store.query(type)),
		apply: store.apply,
		push: push ?? (async (_kind, snapshot) => ({ ok: true, version: snapshot.version })),
		readSetting: async (name) => SETTINGS[name],
		announceStatus: () => void (calls.status += 1),
		announceCheck: () => void (calls.check += 1),
		log: () => {},
		now: () => control.clock
	});
	await tick.run(); // the boot: seeds, compiles, pushes
	await tick.run(); // finds nothing to seed — seedPending clears
	return { tick, calls, control, store };
}

describe("an idle tick announces nothing (the r3 review's F1)", () => {
	it("a clean run() after the tick settled announces neither type", async () => {
		const { tick, calls } = await settledTick();
		const before = { ...calls };
		for (let i = 0; i < 5; i++) await tick.run();
		expect(calls, "five idle ticks").toEqual(before);
	});

	it("a dirty pass announces the check, and the status that moved", async () => {
		const { tick, calls } = await settledTick();
		const before = { ...calls };
		tick.markDirty();
		await tick.run();
		expect(calls.check - before.check, "the dirty pass announces the check once").toBe(1);
		expect(calls.status, "the status moved (dirty set, then cleared)").toBeGreaterThan(before.status);
	});

	it("markDirty on an already dirty tick, and a second compile mark, announce nothing more", async () => {
		const { tick, calls } = await settledTick();
		tick.markDirty();
		const afterFirst = { ...calls };
		tick.markDirty();
		tick.markDirty();
		expect(calls, "the status did not change — no announcement").toEqual(afterFirst);
		const pending = tick.compile();
		expect(calls, "compile on a dirty tick writes the same status").toEqual(afterFirst);
		await tick.run();
		await pending;
	});

	it("stop() on a settled tick announces nothing", async () => {
		const { tick, calls } = await settledTick();
		const before = { ...calls };
		tick.stop();
		expect(calls).toEqual(before);
	});

	it("a failed read announces the status and the check", async () => {
		const { tick, calls, control } = await settledTick();
		const before = { ...calls };
		control.breakRead = true;
		tick.markDirty();
		const afterMark = { ...calls };
		await tick.run();
		expect(calls.status, "the fault moved the status").toBeGreaterThan(afterMark.status);
		expect(calls.check - before.check, "the failed pass announces the check").toBe(1);
		expect(statusNow().dirty, "the status says the retry is owed, for the whole backoff").toBe(true);
	});

	it("a push-only retry that fails (no dirty pass) still announces the check", async () => {
		let fail = false;
		const { tick, calls, control, store } = await settledTick({
			push: async (_kind, snapshot) => {
				if (fail) throw new Error("the server is down");
				return { ok: true, version: snapshot.version };
			}
		});
		// A change that swaps, pushed while the server is down: the pass is dirty and the push faults.
		fail = true;
		await store.apply({ recordType: "view", op: "create", id: "r4-view", fields: { name: "r4", order: 90, match: { sources: ["192.0.2.0/24"], listeners: [], networks: [] }, recursion: false, internal: false, transfers: false, blocking: null, description: null } });
		tick.markDirty();
		await tick.run();
		expect(tick.flags().pushPending, "the push is still owed").toBe(true);
		// The retry: nothing is dirty, so the pass does not run; the push fails again.
		control.clock += 6000;
		const before = { ...calls };
		await tick.run();
		expect(tick.flags().dirty).toBe(false);
		expect(calls.check - before.check, "a fault with no dirty pass announces the check").toBe(1);
	});
});

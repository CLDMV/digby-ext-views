/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/views/tick.test.vitest.mjs
 *	@Date: 2026-12-01T05:20:08-08:00 (1796131208)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-20T15:09:31-08:00 (1797808171)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview `createTick` and `compileViews` over stubs (CLDMV/digby#15 §17.5, §6.3–§6.6): the run steps, single
 * flight, sequence numbers, the fingerprint gate, the push retries, the seed's two independent applies, and the
 * stored-data warning paths. The store is an in-memory stub keyed by type; `now` is pinned and moved by hand.
 */

import { describe, expect, it } from "vitest";
import { createTick, BACKOFF_MS } from "../../src/lib/tick.mjs";
import { compileViews } from "../../src/lib/compile-run.mjs";
import { clearState, snapshot, statusNow } from "../../src/lib/state.mjs";
import { UUID } from "@cldmv/rummage/uuid";

/** A tiny record store: types keyed by id, apply runs no rules (the tick is the unit under test, not the rules). */
function fakeStore(rows = {}) {
	const tables = new Map(Object.entries(rows));
	const applied = [];
	const applyMutation = async (mutation) => {
		if (mutation.op === "batch") {
			for (const item of mutation.items) await applyMutation({ ...item, recordType: mutation.recordType });
			return { status: "applied" };
		}
			applied.push(mutation);
			const table = tables.get(mutation.recordType) ?? [];
			if (mutation.op === "create") {
				table.push({ ...mutation.fields, id: mutation.id, rowVersion: 1 });
			} else if (mutation.op === "update") {
				const row = table.find((candidate) => candidate.id === mutation.id);
				Object.assign(row, mutation.fields);
			} else if (mutation.op === "delete") {
				const row = table.find((candidate) => candidate.id === mutation.id);
				row.deletedAt = 1;
			}
		tables.set(mutation.recordType, table);
		return { status: "applied" };
	};
	return {
		applied,
		query: (type) => Promise.resolve([...(tables.get(type) ?? [])].filter((row) => row.deletedAt == null)),
		apply: applyMutation
	};
}

/** The settings the passes read, with the fixture table (§17.2). */
const SETTINGS = { privateRanges: ["192.0.2.0/24", "2001:db8:1::/48"], publicRecursion: false };

function readSettingOf(settings = SETTINGS) {
	return (name) => Promise.resolve(settings[name]);
}

/** A pushed-counting push that answers { ok: true, version }. */
function fakePush() {
	const pushed = [];
	return {
		pushed,
		push: async (kind, snapshotArg) => {
			pushed.push({ kind, snapshot: snapshotArg });
			return { ok: true, version: snapshotArg.version };
		}
	};
}

/** One seeded host: createTick over an empty store, one run (the boot). */
function seededTick({ store, settings, push, now } = {}) {
	const s = store ?? fakeStore();
	const p = push ?? fakePush();
	const tick = createTick({ query: s.query, apply: s.apply, push: p.push, readSetting: readSettingOf(settings), now: now ?? (() => 0) });
	return { tick, store: s, ...p };
}

describe("the run steps (§6.3)", () => {
	it("the initial state is dirty and seed-pending; a run seeds, compiles and pushes", async () => {
		clearState();
		const { tick, pushed } = seededTick();
		expect(tick.flags()).toMatchObject({ dirty: true, seedPending: true, pushPending: false });
		await tick.run();
		// The run that WROTE keeps seedPending set (§6.6: it clears once neither apply has anything to write — the
		// next run's fresh reads find the rows and clear it).
		expect(tick.flags()).toMatchObject({ dirty: false, seedPending: true, pushPending: false });
		expect(snapshot()).not.toBeNull();
		expect(pushed).toHaveLength(1);
		expect(pushed[0].kind).toBe("views");
		await tick.run();
		expect(tick.flags()).toMatchObject({ dirty: false, seedPending: false, pushPending: false });
	});

	it("a pass over existing rows with no write still compiles at boot: the snapshot exists after the first run", async () => {
		clearState();
		const store = fakeStore({
			view: [{ id: "v1", rowVersion: 1, name: "public", order: 10, match: { sources: [], listeners: [], networks: [] }, recursion: false, internal: false, transfers: false, blocking: null, description: null }],
			"view-default": [{ id: "d1", rowVersion: 1, key: "default", view: "public" }]
		});
		const { tick, store: s, pushed } = seededTick({ store });
		await tick.run();
		expect(s.applied).toHaveLength(0); // the seed wrote nothing
		expect(snapshot()?.default).toBe("public");
		expect(pushed).toHaveLength(1);
	});

	it("dirty → pass → clean: a mark is served once", async () => {
		clearState();
		const { tick } = seededTick();
		await tick.run();
		tick.markDirty();
		expect(tick.flags().dirty).toBe(true);
		await tick.run();
		expect(tick.flags().dirty).toBe(false);
	});

	it("a clean tick runs no pass: the dirty gate (the V4a review's must-fix 1)", async () => {
		clearState();
		let reads = 0;
		const store = fakeStore();
		const countingQuery = async (type) => {
			reads += 1;
			return store.query(type);
		};
		const tick = createTick({ query: countingQuery, apply: store.apply, push: fakePush().push, readSetting: readSettingOf(), now: () => 0 });
		await tick.run(); // the boot: seeds and compiles
		await tick.run(); // the run that finds nothing to seed — seedPending clears
		const settled = reads;
		await tick.run();
		await tick.run();
		expect(reads).toBe(settled); // nothing dirty, nothing to seed — the pass never ran again
	});

	it("a clean tick with pushPending set re-pushes the current snapshot without a pass (§6.3 step 4)", async () => {
		clearState();
		let reads = 0;
		let clock = 0;
		const store = fakeStore();
		const countingQuery = async (type) => {
			reads += 1;
			return store.query(type);
		};
		const pushed = [];
		let failPush = true;
		const push = async (kind, snap) => {
			if (failPush) throw Object.assign(new Error("the server refused"), { code: "BAD_SNAPSHOT" });
			pushed.push({ kind, snapshot: snap });
			return { ok: true, version: snap.version };
		};
		const tick = createTick({ query: countingQuery, apply: store.apply, push, readSetting: readSettingOf(), now: () => clock });
		await tick.run(); // the boot compiles; the push fails
		expect(tick.flags().pushPending).toBe(true);
		expect(tick.flags().dirty).toBe(false); // a push failure does not dirty the tick — only the push retries
		expect(statusNow().lastFault?.message).toContain("the server refused"); // §9.1: a failed push is a fault
		const current = snapshot(); // the snapshot the failed push was carrying
		clock = 6_000; // past the 5 s backoff
		failPush = false;
		await tick.run(); // clean: no pass (nothing dirty), the seed settles, then the re-push
		expect(pushed).toHaveLength(1);
		expect(pushed[0].snapshot).toBe(current); // the CURRENT snapshot re-pushed, not a rebuild
		expect(tick.flags().pushPending).toBe(false);
		const settled = reads; // the seed has settled — further clean runs read nothing
		await tick.run();
		await tick.run();
		expect(reads).toBe(settled);
	});

	it("single flight (probe P2): five concurrent runs make exactly one pass", async () => {
		clearState();
		let release;
		const gate = new Promise((resolve) => {
			release = resolve;
		});
		const store = fakeStore();
		const p = fakePush();
		let settingReads = 0;
		const countingRead = async (name) => {
			settingReads += 1; // one pass reads the two settings exactly once each (the seed reads none)
			return readSettingOf()(name);
		};
		// The first pass hangs in the query until the test releases it; every later run() must return at once.
		const tick = createTick({
			query: async (type) => {
				if (type === "view") await gate;
				return store.query(type);
			},
			apply: store.apply,
			push: p.push,
			readSetting: countingRead,
			now: () => 0
		});
		const runs = [tick.run(), tick.run(), tick.run(), tick.run(), tick.run()];
		release();
		const outs = await Promise.all(runs);
		// Exactly one pass ran (the reviewer's P2): the pass count is the direct probe — the fingerprint gate would
		// absorb duplicate passes, and a duplicate that raced the seed's apply would fault into lastFault.
		expect(tick.flags().passes).toBe(1);
		expect(settingReads).toBe(2);
		expect(p.pushed).toHaveLength(1);
		expect(statusNow().lastFault).toBeNull();
		const carried = outs.filter((out) => out && out.snapshot);
		expect(carried).toHaveLength(1);
	});

	it("the entry budget is reachable from stored data: three 1,024×32 rows give one TOO_MANY and the default is never dropped (the r2 review's must-fix 1)", async () => {
		clearState();
		// entryCount is sources × max(1, listeners) and normalizeStored caps the two SEPARATELY: one stored row can
		// hold 1,024 × 32 = 32,768 entries, so three such rows (98,304) exceed ENTRY_LIMIT (65,536).
		const sources = Array.from({ length: 1024 }, (_, i) => `2001:db8:${(i + 1).toString(16)}::/128`);
		const listeners = Array.from({ length: 32 }, (_, i) => `listener${i}`);
		const row = (name, order) => ({ id: name, rowVersion: 1, name, order, match: { sources: [...sources], listeners: [...listeners], networks: [] }, recursion: false, internal: false, transfers: false, blocking: null, description: null });
		const store = fakeStore({
			view: [row("alpha", 10), row("bravo", 20), row("charlie", 30)],
			"view-default": [{ id: "d1", rowVersion: 1, key: "default", view: "alpha" }]
		});
		const out = await compileViews({ query: store.query, readSetting: readSettingOf(), now: () => new Date(0) });
		const budget = out.warnings.filter((warning) => warning.code === "TOO_MANY" && warning.message.includes("65,536"));
		expect(budget).toHaveLength(1); // the drop stops as soon as the total is back inside the budget
		expect(budget[0].id).toBe("charlie"); // the drop starts from the end and never takes the default
		expect(Object.keys(snapshot().views)).toEqual(["alpha", "bravo"]); // the default kept first, the order kept
		expect(snapshot().default).toBe("alpha");
	});

	it("compileViews defaults its clock (the tick always passes one; a direct caller need not)", async () => {
		clearState();
		const store = fakeStore({
			view: [{ id: "v1", rowVersion: 1, name: "public", order: 10, match: { sources: [], listeners: [], networks: [] }, recursion: false, internal: false, transfers: false, blocking: null, description: null }],
			"view-default": [{ id: "d1", rowVersion: 1, key: "default", view: "public" }]
		});
		const out = await compileViews({ query: store.query, readSetting: readSettingOf() }); // no `now`
		expect(out.swapped).toBe(true);
		expect(snapshot()?.compiledAt).toBeTruthy();
	});

	it("an older sequence number never swaps: a stale pass leaves the newer snapshot in place", async () => {
		clearState();
		const store = fakeStore({
			view: [{ id: "v1", rowVersion: 1, name: "public", order: 10, match: { sources: [], listeners: [], networks: [] }, recursion: false, internal: false, transfers: false, blocking: null, description: null }]
		});
		// A direct pass with a high sequence number (as a newer pass would have), then a stale one over a store the
		// newer pass's data already superseded — the fingerprint moved, but the pass is stale, so it neither swaps
		// nor pushes.
		await compileViews({ query: store.query, readSetting: readSettingOf(), now: () => new Date(0), seq: 9, staleFrom: 9 });
		const after = snapshot();
		expect(after?.version).toBe(1);
		await store.apply({ recordType: "view", op: "create", id: "v2", fields: { name: "guest", order: 200, match: { sources: ["203.0.113.0/24"], listeners: [], networks: [] }, recursion: false, internal: false, transfers: false, blocking: null, description: null } });
		const stale = await compileViews({ query: store.query, readSetting: readSettingOf(), now: () => new Date(0), seq: 3, staleFrom: 9 });
		expect(stale.swapped).toBe(false);
		expect(snapshot()).toBe(after); // the pointer did not move
	});

	it("compile awaits a pass that starts after its call and answers the pass result (the leaf wraps it as { ok, version })", async () => {
		clearState();
		const { tick } = seededTick();
		const pending = tick.compile();
		await tick.run(); // the pass that starts after the call
		const out = await pending;
		expect(out.swapped).toBe(true);
		expect(out.snapshot?.version).toBe(1);
	});

	it("a waiter whose want is not below the pending pass's sequence waits for a later one", async () => {
		clearState();
		let release;
		const gate = new Promise((resolve) => {
			release = resolve;
		});
		const store = fakeStore();
		const tick = createTick({
			query: async (type) => {
				if (type === "view") await gate;
				return store.query(type);
			},
			apply: store.apply,
			push: fakePush().push,
			readSetting: readSettingOf(),
			now: () => 0
		});
		const first = tick.run(); // takes sequence 1
		const late = tick.compile(); // want = 1 — the in-flight pass does not satisfy it
		release();
		await first;
		let settled = false;
		const probe = late.then(() => {
			settled = true;
		});
		await Promise.race([probe, new Promise((resolve) => setTimeout(resolve, 20))]);
		expect(settled).toBe(false); // not resolved by the pass that was already in flight
		await tick.run(); // sequence 2 > want — settles it
		await late;
	});

	it("stop() ends the tick: a gated in-flight pass neither seeds, swaps nor pushes, and a pending waiter rejects (the V4a review's must-fix 3)", async () => {
		clearState();
		let release;
		const gate = new Promise((resolve) => {
			release = resolve;
		});
		const store = fakeStore();
		const p = fakePush();
		const tick = createTick({
			query: async (type) => {
				if (type === "view") await gate;
				return store.query(type);
			},
			apply: store.apply,
			push: p.push,
			readSetting: readSettingOf(),
			now: () => 0
		});
		const pendingCompile = tick.compile();
		const run = tick.run();
		tick.stop(); // deactivate, mid-pass
		await expect(pendingCompile).rejects.toThrow(/stopped/);
		release();
		await run; // the pass resolves (or faults) — nothing it does may land
		expect(p.pushed).toHaveLength(0); // no push after stop
		expect(store.applied).toHaveLength(0); // and no seed apply either — the pass checked stop before writing
		expect(snapshot()).toBeNull(); // and no swap: the pass checked stop immediately before setSnapshot
	});

	it("a pass still in flight at stop writes nothing into a NEW activation's state (the r2 review's must-fix 2)", async () => {
		clearState();
		let release;
		const gate = new Promise((resolve) => {
			release = resolve;
		});
		const store = fakeStore();
		const oldPush = fakePush();
		const tick1 = createTick({
			query: async (type) => {
				if (type === "view") await gate;
				return store.query(type);
			},
			apply: store.apply,
			push: oldPush.push,
			readSetting: readSettingOf(),
			now: () => 0
		});
		const run = tick1.run(); // the pass hangs at the seed's first read
		tick1.stop();
		clearState(); // what re-activate does: the shared state is cleared for the new activation
		const newPush = fakePush();
		const tick2 = createTick({ query: store.query, apply: store.apply, push: newPush.push, readSetting: readSettingOf(), now: () => 0 });
		release();
		await run; // the old pass finishes — its swap, flags and push belong to no activation
		expect(snapshot()).toBeNull(); // the old pass's swap never landed in the new state
		await tick2.run(); // the new tick's first pass: seeds, compiles and pushes
		expect(snapshot()).not.toBeNull();
		expect(newPush.pushed).toHaveLength(1); // the new activation pushes even over unchanged data
		expect(oldPush.pushed).toHaveLength(0);
	});

	it("compile() on a stopped tick rejects at once instead of hanging (the r2 review's should-fix)", async () => {
		clearState();
		const { tick } = seededTick();
		await tick.run();
		tick.stop();
		await expect(tick.compile()).rejects.toThrow(/stopped/);
	});

	it("a push rejecting with a frozen Error, a string or null keeps dirty false and records the real cause (the r2 review's should-fix)", async () => {
		for (const [name, thrown] of [
			["a frozen Error", Object.freeze(new Error("the server refused"))],
			["a string", "the server refused"],
			["null", null]
		]) {
			clearState();
			let clock = 0;
			const store = fakeStore();
			const tick = createTick({
				query: store.query,
				apply: store.apply,
				push: async () => {
					throw thrown;
				},
				readSetting: readSettingOf(),
				now: () => clock
			});
			await tick.run(); // the boot compiles; the push fails
			expect(tick.flags().dirty, name).toBe(false); // the wrapper, never a mutation of the rejection
			expect(statusNow().lastFault?.message, name).toContain(name === "null" ? "null" : "the server refused");
			expect(statusNow().lastFault?.message, name).not.toContain("Cannot"); // no TypeError from mutating the rejection
		}
	});
});

describe("faults and backoff (§6.3 step 5)", () => {
	it("a rejected query stays dirty and retries only after 5 s", async () => {
		clearState();
		let now = 0;
		let fail = true;
		const tick = createTick({
			query: async (type) => {
				if (fail && type === "view") throw new Error("the store is not ready");
				return type === "view" ? [] : [];
			},
			apply: fakeStore().apply,
			push: fakePush().push,
			readSetting: readSettingOf(),
			now: () => now
		});
		await tick.run();
		expect(tick.flags().dirty).toBe(true);
		expect(statusNow().lastFault?.message).toContain("not ready");
		now = BACKOFF_MS / 2;
		await tick.run(); // still backing off
		expect(tick.flags().dirty).toBe(true);
		now = BACKOFF_MS + 1;
		fail = false;
		await tick.run();
		expect(tick.flags().dirty).toBe(false);
	});

	it("a refused seed apply keeps seedPending under the backoff", async () => {
		clearState();
		let now = 0;
		const refusal = Object.assign(new Error("NAME_TAKEN"), { code: "NAME_TAKEN" });
		const tick = createTick({
			query: async (type) => (type === "view" ? [] : []),
			apply: async () => {
				throw refusal;
			},
			push: fakePush().push,
			readSetting: readSettingOf(),
			now: () => now
		});
		await tick.run();
		expect(tick.flags().seedPending).toBe(true);
		expect(statusNow().lastFault?.message).toContain("NAME_TAKEN");
		now = BACKOFF_MS + 1;
		await tick.run();
		expect(tick.flags().seedPending).toBe(true);
	});
});

describe("the fingerprint gate and the push (§6.4 step 9, §6.5)", () => {
	it("an unchanged fingerprint makes no swap and no push", async () => {
		clearState();
		const { tick, pushed } = seededTick();
		await tick.run();
		const first = pushed.length;
		tick.markDirty(); // nothing changed in the store
		await tick.run();
		expect(pushed.length).toBe(first); // no push
		expect(snapshot()?.version).toBe(1);
	});

	it("a changed fingerprint bumps the version and pushes once", async () => {
		clearState();
		const store = fakeStore();
		const { tick, pushed } = seededTick({ store });
		await tick.run();
		await store.apply({ recordType: "view", op: "create", id: UUID.TB().toString(), fields: { name: "guest", order: 200, match: { sources: ["203.0.113.0/24"], listeners: [], networks: [] }, recursion: false, internal: false, transfers: false, blocking: null, description: null } });
		tick.markDirty();
		await tick.run();
		expect(snapshot()?.version).toBe(2);
		expect(pushed.at(-1).snapshot.version).toBe(2);
	});

	it("a description-only edit makes no swap (the fingerprint leaves description out)", async () => {
		clearState();
		const store = fakeStore();
		const { tick, pushed } = seededTick({ store });
		await tick.run();
		const version = snapshot().version;
		const row = (await store.query("view")).find((candidate) => candidate.name === "public");
		await store.apply({ recordType: "view", op: "update", id: row.id, fields: { description: "edited" } });
		tick.markDirty();
		await tick.run();
		expect(snapshot().version).toBe(version);
		expect(pushed).toHaveLength(1);
	});

	it("a default move, a private-table change and a publicRecursion flip that changes effective recursion each push version + 1 (M1)", async () => {
		clearState();
		const settings = { ...SETTINGS };
		const store = fakeStore();
		const { tick, pushed } = seededTick({ store, settings });
		await tick.run();
		// The default move (M1): a second view and a default update — the fingerprint carries the default's name.
		await store.apply({ recordType: "view", op: "create", id: "v-guest", fields: { name: "guest", order: 200, match: { sources: ["203.0.113.0/24"], listeners: [], networks: [] }, recursion: false, internal: false, transfers: false, blocking: null, description: null } });
		const def = (await store.query("view-default"))[0];
		await store.apply({ recordType: "view-default", op: "update", id: def.id, fields: { view: "guest" } });
		tick.markDirty();
		await tick.run();
		const afterDefault = snapshot().version;
		expect(pushed.at(-1).snapshot.default).toBe("guest");
		// A private-table change recompiles (the fingerprint carries the entries) even with no record write.
		settings.privateRanges = ["192.0.2.0/24"];
		tick.markDirty();
		await tick.run();
		expect(snapshot().version).toBe(afterDefault + 1);
		const afterTable = snapshot().version;
		// A publicRecursion flip that changes a view's effective recursion pushes too (§3.5): with the switch on an
		// open view may be written; flipping the switch off suppresses it and moves the fingerprint.
		settings.publicRecursion = true;
		tick.markDirty();
		await tick.run();
		await store.apply({ recordType: "view", op: "create", id: "v-open", fields: { name: "open", order: 300, match: { sources: ["*"], listeners: [], networks: [] }, recursion: true, internal: false, transfers: false, blocking: null, description: null } });
		tick.markDirty();
		await tick.run();
		const withOpen = snapshot().version;
		settings.publicRecursion = false;
		tick.markDirty();
		await tick.run();
		expect(snapshot().version).toBe(withOpen + 1);
		expect(statusNow().warnings.some((warning) => warning.code === "RECURSION_SUPPRESSED" && warning.view === "open")).toBe(true);
	});

	it("a failed push keeps pushPending, and after the backoff re-pushes the current snapshot with no record write", async () => {
		clearState();
		let now = 0;
		let fail = true;
		const pushed = [];
		const store = fakeStore();
		const tick = createTick({
			query: store.query,
			apply: store.apply,
			push: async (kind, snapshotArg) => {
				if (fail) throw Object.assign(new Error("the server is down"), { code: "BAD_SNAPSHOT" });
				pushed.push({ kind, snapshot: snapshotArg });
				return { ok: true, version: snapshotArg.version };
			},
			readSetting: readSettingOf(),
			now: () => now
		});
		await tick.run();
		expect(statusNow().push.ok).toBe(false);
		expect(statusNow().push.code).toBe("BAD_SNAPSHOT");
		expect(tick.flags().pushPending).toBe(true);
		const version = snapshot().version;
		now = BACKOFF_MS + 1;
		fail = false;
		await tick.run(); // nothing dirty — only the push retries
		expect(pushed).toHaveLength(1);
		expect(pushed[0].snapshot.version).toBe(version);
		expect(statusNow().push.ok).toBe(true);
		expect(tick.flags().pushPending).toBe(false);
	});
});

describe("the seed's two independent applies (§6.6)", () => {
	it("with views present and no singleton, only the singleton is created", async () => {
		clearState();
		const store = fakeStore({
			view: [{ id: "v1", rowVersion: 1, name: "public", order: 10, match: { sources: [], listeners: [], networks: [] }, recursion: false, internal: false, transfers: false, blocking: null, description: null }]
		});
		const { tick, store: s } = seededTick({ store });
		await tick.run();
		const singletons = s.applied.filter((mutation) => mutation.recordType === "view-default");
		expect(singletons).toHaveLength(1);
		expect(singletons[0].fields.view).toBe("public");
		expect(s.applied.filter((mutation) => mutation.recordType === "view")).toHaveLength(0);
	});

	it("with public absent and no singleton, nothing is written and the pass warns NO_DEFAULT", async () => {
		clearState();
		const store = fakeStore({
			view: [{ id: "v1", rowVersion: 1, name: "lan", order: 10, match: { sources: [], listeners: [], networks: [] }, recursion: false, internal: false, transfers: false, blocking: null, description: null }]
		});
		const { tick } = seededTick({ store });
		await tick.run();
		expect(statusNow().warnings.some((warning) => warning.code === "NO_DEFAULT")).toBe(true);
		expect(snapshot()?.default).toBeNull();
	});
});

describe("the stored-data paths (§6.4)", () => {
	it("a row that fails its shape rules is skipped with BAD_STORED_VIEW and the others classify", async () => {
		clearState();
		const store = fakeStore({
			view: [
				{ id: "bad", rowVersion: 1, name: "Bad Name", order: 10, match: { sources: [], listeners: [], networks: [] }, recursion: false, internal: false, transfers: false, blocking: null, description: null },
				{ id: "v2", rowVersion: 1, name: "public", order: 20, match: { sources: [], listeners: [], networks: [] }, recursion: false, internal: false, transfers: false, blocking: null, description: null }
			],
			"view-default": [{ id: "d1", rowVersion: 1, key: "default", view: "public" }]
		});
		const { tick } = seededTick({ store });
		await tick.run();
		const warnings = statusNow().warnings;
		expect(warnings.find((warning) => warning.code === "BAD_STORED_VIEW")).toMatchObject({ id: "bad", rule: "BAD_NAME" });
		expect(snapshot().classify("203.0.113.5", null).view).toBe("public");
	});

	it("65 valid rows keep 64 with the default kept first even with the highest order", async () => {
		clearState();
		const views = [];
		for (let i = 0; i < 65; i++) {
			views.push({ id: `v${i}`, rowVersion: 1, name: `view${String(i).padStart(2, "0")}`, order: i, match: { sources: [], listeners: [], networks: [] }, recursion: false, internal: false, transfers: false, blocking: null, description: null });
		}
		views[0].name = "default-view";
		views[0].order = 1_000_000;
		const store = fakeStore({
			view: views,
			"view-default": [{ id: "d1", rowVersion: 1, key: "default", view: "default-view" }]
		});
		const { tick } = seededTick({ store });
		await tick.run();
		const warnings = statusNow().warnings.filter((warning) => warning.code === "TOO_MANY");
		expect(warnings).toHaveLength(1);
		expect(snapshot().views["default-view"]).toBeDefined(); // the default kept first despite the highest order
		expect(Object.keys(snapshot().views)).toHaveLength(64);
	});

	it("NO_VIEWS when every row is bad; the fallback serves", async () => {
		clearState();
		const store = fakeStore({
			view: [{ id: "bad", rowVersion: 1, name: "Bad Name", order: 10, match: { sources: [], listeners: [], networks: [] }, recursion: false, internal: false, transfers: false, blocking: null, description: null }]
		});
		const { tick } = seededTick({ store });
		await tick.run();
		expect(statusNow().warnings.some((warning) => warning.code === "NO_VIEWS")).toBe(true);
		const out = snapshot().classify("203.0.113.5", null);
		expect(out.view).toBe("(fallback)");
	});

	it("the fingerprint input list is pinned exactly (§5)", async () => {
		clearState();
		const store = fakeStore({
			view: [{ id: "v1", rowVersion: 1, name: "lan", order: 10, match: { sources: ["192.0.2.0/24"], listeners: [], networks: [] }, recursion: false, internal: true, transfers: false, blocking: null, description: "shown nowhere" }],
			"view-default": [{ id: "d1", rowVersion: 1, key: "default", view: "lan" }]
		});
		const { tick } = seededTick({ store });
		await tick.run();
		const first = snapshot().fingerprint;
		// A description edit does not change it; a listener add does.
		const row = (await store.query("view")).find((candidate) => candidate.name === "lan");
		await store.apply({ recordType: "view", op: "update", id: row.id, fields: { description: "still nowhere" } });
		tick.markDirty();
		await tick.run();
		expect(snapshot().fingerprint).toBe(first);
		await store.apply({ recordType: "view", op: "update", id: row.id, fields: { match: { listeners: ["udp-lan"] } } });
		tick.markDirty();
		await tick.run();
		expect(snapshot().fingerprint).not.toBe(first);
	});
});

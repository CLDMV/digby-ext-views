/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/compose-view-removed.test.vitest.mjs
 *	@Date: 2026-12-01T05:20:08-08:00 (1796131208)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-20T15:09:30-08:00 (1797808170)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**

/**
 * @fileoverview A record saved while its view is being removed (CLDMV/digby#76). The real zones is composed with the
 * real server, sqlite and transactions, and the removal is the plain delete of a view no zone uses. Two orders are
 * driven with held store calls and no sleeps: the removal commits first while the save waits at the write gate (rows 1,
 * 4, 5a), and the removal commits after the save has read but before its first write, so the save starts again (rows 2,
 * 3, 5b). Either way a save that adds the removed view must be refused `VIEW_REMOVED` and store nothing.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { composeTestHost } from "@cldmv/rummage/testing";
import { UUID } from "@cldmv/rummage/uuid";
import { storeDir, sqliteDir, serverDir, zonesDir, seedFixture, SOA, ANN, ACTIONS } from "./helpers/compose.mjs";

const NS = 2;
const A = 1;
const uuid = () => UUID.TB().toString();

let t;
let counter = 0;
/** Undo steps run after each row: every hold is let go and every spy removed. */
const cleanups = [];
/** The hold/release calls zones made to the server, counted. */
const server = { placed: 0, released: 0 };

beforeAll(async () => {
	t = await composeTestHost({
		ext: new URL("..", import.meta.url),
		packages: [storeDir, sqliteDir, serverDir, zonesDir],
		store: "sqlite",
		app: "digby",
		actions: ACTIONS,
		overrides: {
			"digby.views": { settings: { privateRanges: { default: await seedFixture() } } },
			"digby.zones": { settings: { privateRanges: { default: await seedFixture() } } }
		}
	});
	await t.scheduler.run("digby-ext-views.compile.boot");
	for (const [path, key] of [["server.snapshot.zones.hold", "placed"], ["server.snapshot.zones.release", "released"]]) {
		t.fault(path, {
			when: () => {
				server[key]++;
				return false;
			},
			answer: (value) => value
		});
	}
	for (const zone of ["example.com.", "private.example.com."]) {
		expect((await t.api.zones.record.set({ name: zone, kind: "primary", soa: SOA, defaultTtl: 3600 })).status).toBe("applied");
		expect((await t.api.zones.record.set({ zone, name: zone, type: NS, records: [{ target: "ns1.example.com." }] })).status).toBe("applied");
	}
}, 300_000);
afterEach(() => {
	for (const undo of cleanups.splice(0)) undo();
});
afterAll(() => t?.close());

const live = (type) =>
	t.storage.raw
		.prepare(`SELECT id, row_version, data FROM store__records WHERE record_type = ? AND deleted_at IS NULL`)
		.all(type)
		.map((row) => ({ ...JSON.parse(row.data), id: row.id, rowVersion: row.row_version }));
const apply = (mutation) => t.as(ANN).invoke("records.apply", { opId: uuid(), ...mutation });
/** The run's outcome: its status, or the refusal's code and field. */
const outcome = (run) =>
	run.then(
		(value) => ({ is: value.status, field: null }),
		(err) => ({ is: err?.code ?? String(err), field: err?.field ?? null })
	);
const restarts = async () => (await t.actions.stats()).tx.restarts;

/** A view nothing uses yet. */
async function makeView(prefix) {
	const name = `${prefix}-${++counter}`;
	const id = uuid();
	const fields = { name, order: 400 + counter, match: { sources: [], listeners: [], networks: [] }, recursion: false, internal: false, transfers: false, blocking: null, description: null };
	await apply({ recordType: "view", op: "create", id, fields });
	return { name, id };
}
const removeView = (view) => apply({ recordType: "view", op: "delete", id: view.id });
const viewNames = async () => (await t.api.views.list()).views.map((row) => row.name);

/**
 * Hold the store write of record `id` on its partition's repository. `at: "before"` waits before the write runs (the save
 * has read everything it will read, and has written nothing); `at: "after"` waits once the write has finished (the action's
 * transaction stays open). `reached` settles when the hold is in place, `go()` lets it through; `attempts` counts how often
 * the write was called.
 */
function holdWrite(id, at) {
	const hold = { attempts: 0, held: false, reached: Promise.withResolvers(), go: Promise.withResolvers() };
	const off = t.fault("store.partition", {
		answer: (partition) => ({
			...partition,
			repository: new Proxy(partition.repository, {
				get(target, key) {
					const member = Reflect.get(target, key, target);
					if (typeof member !== "function" || key !== "applyMutation") return member;
					return async (...args) => {
						if (args[0]?.id !== id) return member.apply(target, args);
						hold.attempts++;
						if (hold.held) return member.apply(target, args);
						if (at === "before") {
							hold.held = true;
							hold.reached.resolve("held");
							await hold.go.promise;
							return member.apply(target, args);
						}
						// An attempt that the gate sends back (data changed since its first read) throws here and is not the held one.
						const value = await member.apply(target, args);
						hold.held = true;
						hold.reached.resolve("held");
						await hold.go.promise;
						return value;
					};
				}
			})
		})
	});
	cleanups.push(() => {
		hold.go.resolve();
		off();
	});
	return hold;
}

/** Wait until `count` is at least `want`, with a deadline that names what was waited for. */
async function until(count, want, what, ms = 20_000) {
	const deadline = Date.now() + ms;
	while (count() < want) {
		if (Date.now() > deadline) throw new Error(`waited ${ms} ms for ${what}; the count was ${count()}`);
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
}
/** Race a promise against the save's own outcome, so a save that ends early says so instead of timing the row out. */
const reachedOr = async (hold, run, what) => {
	const first = await Promise.race([hold.reached.promise, run]);
	expect(first, what).toBe("held");
};

/**
 * Order 1, the save waits: the removal's delete is written and held with its transaction open, the save starts and
 * queues at the write gate, then the removal commits.
 */
async function waited(view, save) {
	const removal = holdWrite(view.id, "after");
	const removed = outcome(removeView(view));
	await reachedOr(removal, removed, "the removal reached its held write");
	const queuedBefore = t.storage.actionTags().gate.queued;
	const saved = outcome(save());
	await until(() => t.storage.actionTags().gate.queued - queuedBefore, 1, "the save to queue at the write gate");
	removal.go.resolve();
	const [removal_, save_] = await Promise.all([removed, saved]);
	return { removal: removal_, save: save_ };
}
/**
 * Order 2, the save starts again: the save has read and not written (its write is held), the removal runs to its end,
 * then the save's write goes on and meets the commit.
 */
async function restarted(view, save, saveId) {
	const hold = holdWrite(saveId, "before");
	const before = await restarts();
	const saved = outcome(save());
	await reachedOr(hold, saved, "the save reached its held write");
	const removal = await outcome(removeView(view));
	hold.go.resolve();
	const save_ = await saved;
	return { removal, save: save_, attempts: hold.attempts, restarted: (await restarts()) - before >= 1 };
}

const rrsetCreate = (zone, host, view, address = "10.0.10.5") => {
	const id = uuid();
	return { id, mutation: { recordType: "rrset", op: "create", id, fields: { zone, name: `${host}.${zone}`, type: A, view, records: [{ address }] } } };
};
const zoneCreate = (kind, view) => {
	const id = uuid();
	const name = `${kind}-${++counter}.example.net.`;
	const fields = kind === "forward" ? { name, kind, forward: { to: ["10.0.10.53:5353"], views: [view] } } : { name, kind, secondary: { primaries: ["10.0.10.53"], views: [view] } };
	return { id, name, mutation: { recordType: "zone", op: "create", id, fields } };
};
const rrsetOf = (id) => live("rrset").find((row) => row.id === id) ?? null;
const zoneNamed = (name) => live("zone").find((row) => row.name === name) ?? null;

describe("a record saved while its view is removed is refused VIEW_REMOVED (CLDMV/digby#76)", () => {
	it("row 1: the removal commits first and the save was waiting — refused, nothing stored", async () => {
		const view = await makeView("gone");
		const { id, mutation } = rrsetCreate("example.com.", "r1", view.name);
		const out = await waited(view, () => apply(mutation));
		expect({ gone: !(await viewNames()).includes(view.name), is: out.save.is, field: out.save.field, stored: rrsetOf(id) !== null }).toEqual({ gone: true, is: "VIEW_REMOVED", field: "view", stored: false });
	}, 60_000);

	it("row 2: the removal commits after the save has read — the save starts again and is refused, nothing stored", async () => {
		const view = await makeView("gone");
		const { id, mutation } = rrsetCreate("example.com.", "r2", view.name);
		const out = await restarted(view, () => apply(mutation), id);
		expect({ gone: !(await viewNames()).includes(view.name), is: out.save.is, field: out.save.field, stored: rrsetOf(id) !== null, restarted: out.restarted, attempts: out.attempts }).toEqual({
			gone: true,
			is: "VIEW_REMOVED",
			field: "view",
			stored: false,
			restarted: true,
			attempts: 1
		});
	}, 60_000);

	it("row 3: the first attempt placed a privacy hold and the save is refused after starting again — the hold is released, none is left", async () => {
		const view = await makeView("gone");
		// The zone has no address yet, so a first private address turns it private and the save places a hold.
		const { id, mutation } = rrsetCreate("private.example.com.", "r3", view.name, "10.0.10.7");
		const placed = server.placed;
		const released = server.released;
		const out = await restarted(view, () => apply(mutation), id);
		await until(() => server.released - released, 1, "the first attempt's hold to be released");
		expect({ is: out.save.is, stored: rrsetOf(id) !== null, restarted: out.restarted, placed: server.placed - placed, released: server.released - released }).toEqual({
			is: "VIEW_REMOVED",
			stored: false,
			restarted: true,
			placed: 1,
			released: 1
		});
	}, 60_000);

	it("row 4: an existing record moved to the removed view is refused and keeps its old view", async () => {
		const stay = await makeView("stay");
		const view = await makeView("gone");
		const { id, mutation } = rrsetCreate("example.com.", "r4", stay.name);
		await apply(mutation);
		const move = () => apply({ recordType: "rrset", op: "update", id, fields: { view: view.name } });
		const out = await waited(view, move);
		expect({ is: out.save.is, field: out.save.field, view: rrsetOf(id)?.view }).toEqual({ is: "VIEW_REMOVED", field: "view", view: stay.name });
		const again = await (async () => {
			const second = await makeView("gone");
			const hold = await restarted(second, () => apply({ recordType: "rrset", op: "update", id, fields: { view: second.name } }), id);
			return { is: hold.save.is, view: rrsetOf(id)?.view };
		})();
		expect(again).toEqual({ is: "VIEW_REMOVED", view: stay.name });
	}, 60_000);

	for (const [kind, list] of [["forward", "forward.views"], ["stub", "secondary.views"]]) {
		it(`row 5: a ${kind} zone adding the removed view, the save waited — refused with the list's field, nothing stored`, async () => {
			const view = await makeView("gone");
			const zone = zoneCreate(kind, view.name);
			const out = await waited(view, () => apply(zone.mutation));
			expect({ is: out.save.is, field: out.save.field, stored: zoneNamed(zone.name) !== null }).toEqual({ is: "VIEW_REMOVED", field: list, stored: false });
		}, 60_000);

		it(`row 5: a ${kind} zone adding the removed view, the save started again — refused with the list's field, nothing stored`, async () => {
			const view = await makeView("gone");
			const zone = zoneCreate(kind, view.name);
			const out = await restarted(view, () => apply(zone.mutation), zone.id);
			expect({ is: out.save.is, field: out.save.field, stored: zoneNamed(zone.name) !== null, restarted: out.restarted }).toEqual({ is: "VIEW_REMOVED", field: list, stored: false, restarted: true });
		}, 60_000);
	}
});

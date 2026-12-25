/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/views/findings.test.vitest.mjs
 *	@Date: 2026-12-25T12:09:08-08:00 (1798229348)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-25T12:09:08-08:00 (1798229348)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview What views tells health is wrong with it (CLDMV/digby#18): the two pure functions, and the findings over
 * `createTick` with a store and a push that fail on demand. `now` is moved by hand, and a run is held on its way by a
 * gate the row opens.
 */

import { describe, expect, it } from "vitest";
import { readdirSync } from "node:fs";
import { loadJsonv } from "@cldmv/rummage/jsonv";
import { createTick, BACKOFF_MS } from "../../src/lib/tick.mjs";
import { clearState, snapshot, statusNow } from "../../src/lib/state.mjs";

// Loaded inside the rows, by a name that isn't resolved ahead: on a tree without them each row fails by itself.
const LIB = "../../src/lib/findings.mjs";
const LEAF = "../../src/api/views/findings.mjs";
const lib = () => import(/* @vite-ignore */ LIB);
const findings = async () => (await import(/* @vite-ignore */ LEAF)).default();

const T = Date.UTC(2026, 0, 1);
const iso = (ms) => new Date(ms).toISOString();

const row = (id, name, extra) => ({ id, rowVersion: 1, name, order: 10, match: { sources: [], listeners: [], networks: [] }, recursion: false, internal: false, transfers: false, blocking: null, description: null, ...extra });
const sound = (n) => row(`v-${n}`, `net${n}`, { order: 10 + n, match: { sources: [`10.0.${n}.0/24`], listeners: [], networks: [] } });
/** A stored view whose name fails the grammar: the compile skips it with BAD_NAME. */
const damaged = () => row("v-damaged", "Not A Name");
const PUBLIC = row("v-public", "public", { order: 100 });
const DEFAULT = { id: "d-1", rowVersion: 1, key: "default", view: "public" };

/** A gate: `wait` hangs until `open` is called. */
function gate() {
	let open;
	const wait = new Promise((resolve) => {
		open = resolve;
	});
	return { wait, open };
}

/** A fresh state and a tick over an in-memory store, with every fault under the row's hand. */
function rig({ views = [PUBLIC], defaults = [DEFAULT] } = {}) {
	clearState();
	const tables = { view: [...views], "view-default": [...defaults] };
	const control = { clock: T, failRead: null, failPush: null, readGate: null, pushGate: null, pushCalled: gate() };
	const announced = [];
	const tick = createTick({
		query: async (type) => {
			await control.readGate?.wait;
			if (control.failRead) throw new Error(control.failRead);
			return [...tables[type]];
		},
		apply: async () => {
			throw new Error("the seed was refused");
		},
		push: async (_kind, pushed) => {
			control.pushCalled.open();
			await control.pushGate?.wait;
			if (control.failPush) throw new Error(control.failPush);
			return { ok: true, version: pushed.version };
		},
		readSetting: async (name) => ({ privateRanges: ["10.0.0.0/8"], publicRecursion: false })[name],
		announceStatus: () => announced.push(statusNow()),
		log: () => {},
		now: () => control.clock
	});
	/** A change in the store, and the run it causes. */
	const change = async () => {
		tick.markDirty();
		await tick.run();
	};
	return { tick, tables, control, announced, change };
}

const pushFinding = (weight, reason, since, error) => ({ code: "views.push", subject: "views", weight, since: iso(since), reason, values: { error: expect.stringContaining(error) }, link: "views" });
const skippedFinding = (since, extra = {}) => ({ code: "views.skipped", subject: "v-damaged", weight: "risk", since: iso(since), reason: "damaged", values: { id: "v-damaged", name: "Not A Name", rule: "BAD_NAME" }, link: "views", ...extra });

describe("views.push (CLDMV/digby#18)", () => {
	it("row 1: nothing has failed: no finding, fresh, marked dirty, or with a run on its way", async () => {
		const { tick, control } = rig();
		expect(await findings()).toEqual([]);
		tick.markDirty();
		expect(await findings()).toEqual([]);
		control.readGate = gate();
		const run = tick.run();
		expect(await findings()).toEqual([]);
		control.readGate.open();
		await run;
		expect(await findings()).toEqual([]);
	});

	it("row 2: the server has taken nothing yet: an outage, whether the push or the read failed", async () => {
		const push = rig();
		push.control.failPush = "the server refused the views";
		await push.tick.run();
		expect(await findings()).toEqual([pushFinding("outage", "start", T, "the server refused the views")]);
		const read = rig();
		read.control.failRead = "the store is not ready";
		await read.tick.run();
		expect(await findings()).toEqual([pushFinding("outage", "start", T, "the store is not ready")]);
		// Nothing was serving yet, so the text must not say that something still is.
		expect((await findings())[0].values.error).not.toContain("keeps serving");
	});

	it("row 2b: a long text is cut to what health accepts", async () => {
		const { tick, control } = rig();
		control.failPush = "x".repeat(2000);
		await tick.run();
		const [found] = await findings();
		expect(found.values.error).toHaveLength(500);
		const { skippedOf } = await lib();
		const id = "i".repeat(300);
		const [entry] = skippedOf([], [{ code: "BAD_STORED_VIEW", id, rule: "BAD_NAME" }], [{ id, name: "n".repeat(2000) }], iso(T));
		expect(entry.id).toHaveLength(200);
		expect(entry.name).toHaveLength(500);
	});

	it("row 3: after the server has views, a failure is a risk: compile, then push", async () => {
		const { tick, tables, control, change } = rig();
		await tick.run();
		expect(await findings()).toEqual([]);
		control.failRead = "the store is not ready";
		await change();
		expect(await findings()).toEqual([pushFinding("risk", "compile", T, "the store is not ready")]);
		control.failRead = null;
		control.failPush = "the server refused the views";
		tables.view.push(sound(3));
		control.clock += BACKOFF_MS;
		await tick.run();
		expect(await findings()).toEqual([pushFinding("risk", "push", T, "the server refused the views")]);
		expect(statusNow().served).toBe(1);
	});

	it("row 4: five failures in a row keep the first one's time", async () => {
		const { tick, tables, control, change } = rig();
		await tick.run();
		control.clock = T + 1000;
		control.failRead = "the store is not ready";
		await change();
		control.failRead = null;
		control.failPush = "the server refused the views";
		tables.view.push(sound(3));
		for (let i = 0; i < 4; i++) {
			control.clock += BACKOFF_MS;
			await tick.run();
		}
		expect(statusNow().lastFault.at).toBe(iso(T + 1000 + 4 * BACKOFF_MS));
		expect(await findings()).toEqual([pushFinding("risk", "push", T + 1000, "the server refused the views")]);
	});

	it("row 4b: the finding stays while the retry is marked and on its way", async () => {
		const { tick, control } = rig();
		control.failPush = "the server refused the views";
		await tick.run();
		const before = await findings();
		expect(before).toHaveLength(1);
		tick.markDirty();
		expect(await findings()).toEqual(before);
		control.clock += BACKOFF_MS;
		control.readGate = gate();
		const run = tick.run();
		expect(await findings()).toEqual(before);
		control.failPush = null;
		control.readGate.open();
		await run;
		expect(await findings()).toEqual([]);
	});

	it("row 5: a run that succeeds ends it, and the next failure has a new time", async () => {
		const { control, tick, change } = rig();
		await tick.run();
		control.clock = T + 1000;
		control.failRead = "the store is not ready";
		await change();
		expect(await findings()).toHaveLength(1);
		control.failRead = null;
		control.clock = T + 7000;
		await tick.run();
		expect(await findings()).toEqual([]);
		control.clock = T + 20000;
		control.failRead = "the store is gone";
		await change();
		expect(await findings()).toEqual([pushFinding("risk", "compile", T + 20000, "the store is gone")]);
	});

	it("row 6: a refused seed on an empty store is an outage", async () => {
		const { tick } = rig({ views: [], defaults: [] });
		await tick.run();
		expect(await findings()).toEqual([pushFinding("outage", "start", T, "the seed was refused")]);
	});
});

describe("views.skipped (CLDMV/digby#18)", () => {
	it("row 7: one damaged view of three is reported with its id and rule, and the run has not failed", async () => {
		const { tick } = rig({ views: [PUBLIC, sound(1), damaged()] });
		await tick.run();
		expect(await findings()).toEqual([skippedFinding(T)]);
	});

	it("row 8: the time stays while the view is left out; repaired it goes, broken again it is new", async () => {
		const { tick, tables, control, change } = rig({ views: [PUBLIC, sound(1), damaged()] });
		await tick.run();
		for (let i = 0; i < 10; i++) {
			control.clock += 1000;
			if (i % 2 === 0) tables.view.push(sound(10 + i));
			await change();
		}
		expect(await findings()).toEqual([skippedFinding(T)]);
		const at = tables.view.findIndex((view) => view.id === "v-damaged");
		control.clock += 1000;
		tables.view[at] = row("v-damaged", "mended", { order: 30 });
		await change();
		expect(await findings()).toEqual([]);
		control.clock += 1000;
		tables.view[at] = damaged();
		await change();
		expect(await findings()).toEqual([skippedFinding(control.clock)]);
	});

	it("row 9: a view that was never in the snapshot is reported, and goes, though the snapshot stays", async () => {
		const { tick, tables, control, change } = rig({ views: [PUBLIC, sound(1)] });
		await tick.run();
		tables.view.push(damaged());
		control.clock = T + 7000;
		await change();
		expect(statusNow().version).toBe(1);
		expect(await findings()).toEqual([skippedFinding(T + 7000)]);
		tables.view.pop();
		await change();
		expect(statusNow().version).toBe(1);
		expect(await findings()).toEqual([]);
	});

	it("row 10: the 65th view is over the limit", async () => {
		const many = Array.from({ length: 64 }, (_, i) => sound(i + 1));
		const { tick } = rig({ views: [PUBLIC, ...many] });
		await tick.run();
		expect(await findings()).toEqual([{ code: "views.skipped", subject: "v-64", weight: "risk", since: iso(T), reason: "limit", values: { id: "v-64", name: "net64", rule: "TOO_MANY" }, link: "views" }]);
	});

	it("row 10b: a stored view that fails a rule of its own is damaged, also when the rule is TOO_MANY", async () => {
		const listeners = Array.from({ length: 33 }, (_, i) => `l${i}`);
		const { tick } = rig({ views: [PUBLIC, row("v-wide", "wide", { match: { sources: ["10.0.1.0/24"], listeners, networks: [] } })] });
		await tick.run();
		expect(await findings()).toEqual([{ code: "views.skipped", subject: "v-wide", weight: "risk", since: iso(T), reason: "damaged", values: { id: "v-wide", name: "wide", rule: "TOO_MANY" }, link: "views" }]);
	});

	it("row 10c: rows without an id are one entry, and the other warnings are none", async () => {
		const { skippedOf } = await lib();
		const warnings = [{ code: "BAD_STORED_VIEW", rule: "BAD_NAME" }, { code: "BAD_STORED_VIEW", rule: "BAD_VIEW" }];
		expect(skippedOf([], warnings, [null, { name: "a" }], "at")).toEqual([{ id: "unknown", name: "unknown", rule: "BAD_NAME", reason: "damaged", since: "at" }]);
		const others = ["NO_DEFAULT", "NO_VIEWS", "BAD_PRIVATE_RANGE", "RECURSION_SUPPRESSED"].map((code) => ({ code, view: "public" }));
		expect(skippedOf([], others, [], "at")).toEqual([]);
		const nameless = [{ code: "BAD_STORED_VIEW", id: "v-1", rule: "BAD_NAME" }];
		expect(skippedOf([], nameless, [{ id: "v-1", name: 7 }], "at")).toEqual([{ id: "v-1", name: "v-1", rule: "BAD_NAME", reason: "damaged", since: "at" }]);
	});

	it("row 11: a run that fails while a view is left out reports both", async () => {
		const { tick, control, change } = rig({ views: [PUBLIC, damaged()] });
		await tick.run();
		control.clock = T + 1000;
		control.failRead = "the store is not ready";
		await change();
		expect(await findings()).toEqual([pushFinding("risk", "compile", T + 1000, "the store is not ready"), skippedFinding(T)]);
	});

	it("row 11a: ticks with nothing to do leave it as it is", async () => {
		const { tick, control } = rig({ views: [PUBLIC, damaged()] });
		await tick.run();
		for (let i = 0; i < 20; i++) {
			control.clock += 250;
			await tick.run();
		}
		expect(await findings()).toEqual([skippedFinding(T)]);
	});

	it("row 11b: a refused push doesn't hold it back, when the view comes or when it goes", async () => {
		const { tick, tables, control, change } = rig({ views: [PUBLIC, damaged()] });
		control.failPush = "the server refused the views";
		await tick.run();
		expect(await findings()).toEqual([pushFinding("outage", "start", T, "the server refused the views"), skippedFinding(T)]);
		tables.view.pop();
		control.clock += BACKOFF_MS;
		await change();
		expect(await findings()).toEqual([pushFinding("outage", "start", T, "the server refused the views")]);
	});
});

describe("around stop and a new start (CLDMV/digby#18)", () => {
	/** Stop the tick and start anew while `run` is held, and answer the new state as it was before the run ended. */
	async function restarted(tick, held, run) {
		tick.stop();
		clearState();
		const fresh = statusNow();
		held.open();
		await run;
		return fresh;
	}

	it("row 12: a run that finishes after stop() writes nothing into the next start", async () => {
		const { tick, control } = rig({ views: [PUBLIC, damaged()] });
		control.readGate = gate();
		const fresh = await restarted(tick, control.readGate, tick.run());
		expect(statusNow()).toEqual(fresh);
		expect(snapshot()).toBeNull();
		expect(await findings()).toEqual([]);
	});

	it("row 12: a run that fails after stop() writes nothing into the next start", async () => {
		const { tick, control } = rig();
		control.readGate = gate();
		const run = tick.run();
		control.failRead = "the store is gone";
		const fresh = await restarted(tick, control.readGate, run);
		expect(statusNow()).toEqual(fresh);
		expect(await findings()).toEqual([]);
	});

	it("row 12: a push that the server takes after stop() writes nothing into the next start", async () => {
		const { tick, control } = rig();
		control.pushGate = gate();
		const run = tick.run();
		await control.pushCalled.wait;
		const fresh = await restarted(tick, control.pushGate, run);
		expect(statusNow()).toEqual(fresh);
		expect(await findings()).toEqual([]);
	});

	it("row 12: a new start knows nothing of the findings before it", async () => {
		const first = rig({ views: [PUBLIC, damaged()] });
		await first.tick.run();
		first.control.failRead = "the store is not ready";
		await first.change();
		expect(await findings()).toHaveLength(2);
		first.tick.stop();
		const second = rig();
		expect(await findings()).toEqual([]);
		second.control.clock = T + 60000;
		second.control.failPush = "the server refused the views";
		await second.tick.run();
		expect(await findings()).toEqual([pushFinding("outage", "start", T + 60000, "the server refused the views")]);
	});
});

describe("the answer and the status (CLDMV/digby#18)", () => {
	it("row 13: asked twice it says the same, and changing an answer changes nothing", async () => {
		const { tick, control } = rig({ views: [PUBLIC, damaged()] });
		control.failPush = "the server refused the views";
		await tick.run();
		const first = await findings();
		const kept = structuredClone(first);
		expect(await findings()).toEqual(kept);
		first[1].values.rule = "CHANGED";
		first[0].weight = "note";
		first.pop();
		const status = statusNow();
		status.skipped[0].rule = "CHANGED";
		status.skipped.length = 0;
		status.lastFault.message = "CHANGED";
		expect(await findings()).toEqual(kept);
	});

	it("row 14: idle runs announce nothing, and `served` comes with the push in one announcement", async () => {
		const { tick, tables, control, announced, change } = rig();
		await tick.run();
		announced.length = 0;
		for (let i = 0; i < 20; i++) {
			control.clock += 250;
			await tick.run();
		}
		expect(announced).toHaveLength(0);
		tables.view.push(sound(3));
		tick.markDirty();
		announced.length = 0;
		await change();
		expect(announced.map((status) => [status.served, status.push.version])).toEqual([
			[2, 2],
			[2, 2]
		]);
	});

	it("row 15: every code and reason has its texts, in every language, and no message has a placeholder", async () => {
		const { findingsOf } = await lib();
		const of = (extra) => findingsOf({ lastFault: null, served: 1, skipped: [], ...extra });
		const fault = { message: "why", since: iso(T), push: false };
		const all = [
			...of({ served: null, lastFault: fault }),
			...of({ lastFault: fault }),
			...of({ lastFault: { ...fault, push: true } }),
			...of({ skipped: [{ id: "a", name: "a", rule: "BAD_NAME", reason: "damaged", since: iso(T) }, { id: "b", name: "b", rule: "TOO_MANY", reason: "limit", since: iso(T) }] })
		];
		expect(all.map((found) => `${found.code}.${found.reason}`)).toEqual(["views.push.start", "views.push.compile", "views.push.push", "views.skipped.damaged", "views.skipped.limit"]);
		const folder = new URL("../../i18n/", import.meta.url);
		const files = readdirSync(folder).filter((name) => name.endsWith(".jsonv"));
		expect(files).toContain("en-us.jsonv");
		for (const file of files) {
			const { views } = await loadJsonv(new URL(file, folder));
			for (const found of all) {
				const name = found.code.slice("views.".length);
				for (const kind of ["page", "message", "steps"]) {
					const what = `${file}: views.finding.${name}.${kind}.${found.reason}`;
					const text = views.finding?.[name]?.[kind]?.[found.reason];
					expect(text, what).toEqual(expect.stringMatching(/\S/));
					const holes = [...text.matchAll(/\{([^}]*)\}/g)].map((match) => match[1]);
					if (kind === "message") expect(text.includes("{"), what).toBe(false);
					else for (const hole of holes) expect(Object.keys(found.values), what).toContain(hole);
				}
			}
		}
	});
});

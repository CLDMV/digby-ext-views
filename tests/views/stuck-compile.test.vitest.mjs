/**
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/views/stuck-compile.test.vitest.mjs
 */

/**
 * @fileoverview A compile run that does not end is reported (CLDMV/digby#140): `createTick` over a store and a push that
 * can be held, the clock moved by hand, and what health and the page read from the status.
 */

import { describe, expect, it } from "vitest";
import { loadJsonv } from "@cldmv/rummage/jsonv";
import { createTick, STUCK_MS } from "../../src/lib/tick.mjs";
import { findingsOf } from "../../src/lib/findings.mjs";
import { clearState, statusNow } from "../../src/lib/state.mjs";
import { noticeState } from "../../src/view/views/page.mjs";

const T = Date.UTC(2026, 0, 1);
const row = (id, name, order) => ({ id, rowVersion: 1, name, order, match: { sources: [], listeners: [], networks: [] }, recursion: false, internal: false, transfers: false, blocking: null, description: null });

/** A gate: `wait` hangs until `open` or `fail` is called. */
function gate() {
	let open;
	let fail;
	let enter;
	const wait = new Promise((resolve, reject) => {
		open = resolve;
		fail = reject;
	});
	const entered = new Promise((resolve) => (enter = resolve));
	return { wait, open, fail, entered, enter };
}

function rig() {
	clearState();
	const tables = { view: [row("v-public", "public", 100)], "view-default": [{ id: "d-1", rowVersion: 1, key: "default", view: "public" }] };
	const control = { clock: T, readGate: null, pushGate: null, failPush: false, changes: 0, announced: [] };
	const tick = createTick({
		query: async (type) => {
			const held = control.readGate;
			if (held) {
				held.enter();
				await held.wait;
			}
			return [...tables[type]];
		},
		apply: async () => {},
		push: async (_kind, pushed) => {
			const held = control.pushGate;
			if (held) {
				held.enter();
				await held.wait;
			}
			if (control.failPush) throw new Error("the server refused the views");
			return { ok: true, version: pushed.version };
		},
		readSetting: async (name) => ({ privateRanges: ["10.0.0.0/8"], publicRecursion: false })[name],
		announceStatus: () => void control.announced.push(statusNow().stuck ? "stuck" : "not"),
		log: () => {},
		now: () => control.clock
	});
	/** A tick whose first version the server has. */
	const served = async () => {
		await tick.run();
		await tick.run();
	};
	/** A run held at the store's answer or at the push, begun now, with a change to take over. */
	const hang = async (gateName = "readGate") => {
		control[gateName] = gate();
		tables.view = [{ ...tables.view[0], match: { sources: [`10.0.${++control.changes}.0/24`], listeners: [], networks: [] } }];
		tick.markDirty();
		const run = tick.run();
		await control[gateName].entered;
		return { run, held: control[gateName] };
	};
	const after = (ms) => {
		control.clock += ms;
		tick.watch();
		return findingsOf(statusNow());
	};
	return { tick, control, tables, served, hang, after };
}

const stuck = (since, reason = "stuck", weight = "risk") => ({ code: "views.push", subject: "views", weight, since: new Date(since).toISOString(), reason, values: {}, link: "views" });

describe("a run that does not end", () => {
	it("is nothing at 59 s, reported at 61 s, and gone when it answers late, with its result taken", async () => {
		const { control, served, hang, after } = rig();
		await served();
		const before = statusNow().version;
		const { run, held } = await hang();
		expect(after(59_000)).toEqual([]);
		expect(after(2000)).toEqual([stuck(T)]);
		control.readGate = null;
		held.open();
		await run;
		expect(findingsOf(statusNow())).toEqual([]);
		expect(statusNow().stuck).toBeNull();
		expect(statusNow().version).toBe(before + 1);
		expect(statusNow().served).toBe(before + 1);
	});

	it("is not stuck at exactly the limit, and is one millisecond past it", async () => {
		const { served, hang, after } = rig();
		await served();
		await hang();
		expect(after(STUCK_MS)).toEqual([]);
		expect(after(1)).toEqual([stuck(T)]);
	});

	it("is announced once when it gets stuck and once when it ends", async () => {
		const { control, served, hang, after } = rig();
		await served();
		const { run, held } = await hang();
		control.announced.length = 0;
		const changes = () => control.announced.filter((said, i, all) => said !== all[i - 1]);
		after(30_000);
		expect(control.announced).toEqual([]);
		after(31_000);
		after(1000);
		after(1000);
		expect(control.announced).toEqual(["stuck"]);
		control.readGate = null;
		held.open();
		await run;
		expect(changes()).toEqual(["stuck", "not"]);
	});

	it("is never reported for a slow store whose runs each take 10 s", async () => {
		const { control, served, hang, after } = rig();
		await served();
		for (let i = 0; i < 12; i++) {
			const { run, held } = await hang();
			expect(after(10_000)).toEqual([]);
			control.readGate = null;
			held.open();
			await run;
			expect(after(0)).toEqual([]);
		}
	});

	it("that ends in a fault leaves the fault's finding", async () => {
		const { control, served, hang, after } = rig();
		await served();
		const { run, held } = await hang();
		after(61_000);
		control.readGate = null;
		held.fail(new Error("the store gave up"));
		await run;
		expect(findingsOf(statusNow()).map((found) => found.reason)).toEqual(["compile"]);
		expect(statusNow().stuck).toBeNull();
	});

	it("is not reported after stop(), and a report made before it goes", async () => {
		const one = rig();
		await one.served();
		await one.hang();
		one.tick.stop();
		expect(one.after(61_000)).toEqual([]);
		const two = rig();
		await two.served();
		await two.hang();
		expect(two.after(61_000)).toHaveLength(1);
		two.tick.stop();
		expect(findingsOf(statusNow())).toEqual([]);
	});

	it("is an outage while the server has no views at all", async () => {
		const { hang, after } = rig();
		await hang();
		expect(after(61_000)).toEqual([stuck(T, "stuck-start", "outage")]);
	});

	it("in the push is reported too", async () => {
		const { served, hang, after } = rig();
		await served();
		await hang("pushGate");
		expect(after(61_000)).toEqual([stuck(T)]);
	});

	it("after a failed push gives one finding, the run that hangs", async () => {
		const { control, served, hang, after } = rig();
		await served();
		control.failPush = true;
		const failed = await hang("pushGate");
		control.pushGate = null;
		failed.held.open();
		await failed.run;
		expect(findingsOf(statusNow()).map((found) => found.reason)).toEqual(["push"]);
		control.clock += 6000; // past the backoff
		await hang("pushGate");
		expect(after(61_000)).toEqual([stuck(T + 6000)]);
	});
});

describe("what health takes", () => {
	it("every reason has the form health reads, or it drops the finding", async () => {
		const { views } = await loadJsonv(new URL("../../i18n/en-us.jsonv", import.meta.url));
		const reasons = Object.values(views.finding).flatMap((texts) => Object.keys(texts.page));
		expect(reasons).toEqual(expect.arrayContaining(["stuck", "stuck-start", "start", "damaged"]));
		// the form of digby-ext-health's src/lib/entry.mjs
		for (const reason of reasons) expect(reason).toMatch(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/);
	});
});

describe("what the page shows", () => {
	it("asks the same function", () => {
		expect(noticeState({ stuck: { since: "x" }, served: 3 }).stuck).toBe("stuck");
		expect(noticeState({ stuck: { since: "x" }, served: null }).stuck).toBe("stuck-start");
		expect(noticeState({ stuck: null, served: null }).stuck).toBeUndefined();
		expect(noticeState(null).stuck).toBeUndefined();
	});

	it("has its texts, for health and for the page, none with a placeholder", async () => {
		const { views } = await loadJsonv(new URL("../../i18n/en-us.jsonv", import.meta.url));
		const texts = ["page", "message", "steps"].flatMap((kind) => [views.finding.push[kind].stuck, views.finding.push[kind]["stuck-start"]]);
		for (const text of [...texts, views.stuckNotice, views.stuckStartNotice]) {
			expect(text).toEqual(expect.stringMatching(/\S/));
			expect(text).not.toContain("{");
		}
		expect(views.stuckNotice).toContain("restart");
	});
});

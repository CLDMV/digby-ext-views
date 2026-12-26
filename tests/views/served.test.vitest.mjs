/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/views/served.test.vitest.mjs
 *	@Date: 2026-12-25T22:30:18-08:00 (1798266618)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-25T22:30:18-08:00 (1798266618)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview The question to the server over `createTick` (CLDMV/digby#159): the answers, the silence, and what
 * happens to an answer that the run has overtaken. Gates the rows open hold the store, the push and the question.
 */

import { describe, expect, it } from "vitest";
import { readdirSync } from "node:fs";
import { loadJsonv } from "@cldmv/rummage/jsonv";
import { createTick, BACKOFF_MS, STUCK_MS } from "../../src/lib/tick.mjs";
import { clearState, statusNow } from "../../src/lib/state.mjs";
import { findingsOf } from "../../src/lib/findings.mjs";
import { noticeState } from "../../src/view/views/page.mjs";

const T = Date.UTC(2026, 0, 1);
const row = (id, name, extra) => ({ id, rowVersion: 1, name, order: 10, match: { sources: [], listeners: [], networks: [] }, recursion: false, internal: false, transfers: false, blocking: null, description: null, ...extra });

function gate() {
	let open;
	const wait = new Promise((resolve) => {
		open = resolve;
	});
	return { wait, open };
}

/** A tick whose store, push and server answer are the row's to decide. `control.serves` is what the server says. */
function rig({ limit } = {}) {
	clearState();
	const tables = { view: [row("v-public", "public", { order: 100 })], "view-default": [{ id: "d-1", rowVersion: 1, key: "default", view: "public" }] };
	const control = { clock: T, failRead: false, failPush: false, readGate: null, askGate: null, asked: gate(), questions: 0, serves: () => ({ views: null }) };
	const tick = createTick({
		query: async (type) => {
			await control.readGate?.wait;
			if (control.failRead) throw new Error("the store is gone");
			return [...tables[type]];
		},
		apply: async () => {
			throw new Error("no seed");
		},
		push: async (_kind, pushed) => {
			if (control.failPush) throw new Error("the server refused the views");
			return { ok: true, version: pushed.version };
		},
		served: async () => {
			control.questions += 1;
			control.asked.open();
			await control.askGate?.wait;
			return control.serves();
		},
		limit,
		readSetting: async (name) => ({ privateRanges: ["10.0.0.0/8"], publicRecursion: false })[name],
		log: () => {},
		now: () => control.clock
	});
	const change = async () => {
		tick.markDirty();
		await tick.run();
	};
	return { tick, control, change };
}

const found = () => findingsOf(statusNow()).map(({ reason, weight }) => ({ reason, weight }));

describe("asking the server (CLDMV/digby#159)", () => {
	it("asks nothing while there is nothing to report", async () => {
		const { tick, control, change } = rig();
		await tick.run();
		await change();
		await tick.watch();
		expect(control.questions).toBe(0);
	});

	it("a failed run comes out with the server's answer", async () => {
		const { control, change } = rig();
		control.failRead = true;
		control.serves = () => ({ views: 3 });
		await change();
		expect(statusNow().served).toBe(3);
		expect(found()).toEqual([{ reason: "compile", weight: "risk" }]);
	});

	it("the server says it has none although views has pushed: the strong reason", async () => {
		const { tick, control, change } = rig();
		await tick.run();
		control.failRead = true;
		await change();
		expect(statusNow().served).toBeNull();
		expect(found()).toEqual([{ reason: "start", weight: "outage" }]);
		expect(noticeState(statusNow()).served).toBe("none");
	});

	it.each([
		["a refusal", () => Promise.reject(new Error("no"))],
		["no answer object", () => undefined],
		["a text for a version", () => ({ views: "3" })]
	])("%s is unknown, and a risk", async (_what, serves) => {
		const { control, change } = rig();
		control.serves = serves;
		control.failRead = true;
		await change();
		expect(found()).toEqual([{ reason: "unknown", weight: "risk" }]);
		expect(noticeState(statusNow()).served).toBe("unknown");
	});

	it("a question that never ends is unknown after the limit, and the watch job is asked again", async () => {
		const { tick, control, change } = rig({ limit: 20 });
		control.askGate = gate();
		control.failRead = true;
		await change();
		expect(found()).toEqual([{ reason: "unknown", weight: "risk" }]);
		await tick.watch();
		await tick.watch();
		expect(control.questions).toBe(3);
		control.askGate = null;
		control.serves = () => ({ views: 2 });
		await tick.watch();
		expect(found()).toEqual([{ reason: "compile", weight: "risk" }]);
	});

	it("a hung run is reported with the answer: stuck, stuck-start or stuck-unknown", async () => {
		for (const [serves, reason, weight] of [
			[() => ({ views: 1 }), "stuck", "risk"],
			[() => ({ views: null }), "stuck-start", "outage"],
			[() => Promise.reject(new Error("no")), "stuck-unknown", "risk"]
		]) {
			const { tick, control } = rig();
			control.serves = serves;
			control.readGate = gate();
			const run = tick.run();
			control.clock += STUCK_MS + 1;
			await tick.watch();
			expect(found()).toEqual([{ reason, weight }]);
			tick.stop();
			control.readGate.open();
			await run;
		}
	});

	it("an answer that comes after the run has ended does not mark it stuck", async () => {
		const { tick, control } = rig();
		control.readGate = gate();
		control.askGate = gate();
		const run = tick.run();
		control.clock += STUCK_MS + 1;
		const watched = tick.watch();
		await control.asked.wait;
		control.readGate.open();
		await run;
		control.askGate.open();
		await watched;
		expect(statusNow().stuck).toBeNull();
	});

	it("a hung run that has failed is not marked stuck while its answer is on the way", async () => {
		const { tick, control } = rig();
		control.readGate = gate();
		control.askGate = gate();
		control.failRead = true;
		const run = tick.run();
		control.clock += STUCK_MS + 1;
		control.readGate.open();
		await control.asked.wait;
		const watched = tick.watch();
		control.askGate.open();
		await run;
		await watched;
		expect(statusNow().stuck).toBeNull();
		expect(statusNow().lastFault).not.toBeNull();
	});

	it("a hung run stays reported while its failure waits for the answer", async () => {
		const { tick, control } = rig();
		control.readGate = gate();
		const run = tick.run();
		control.clock += STUCK_MS + 1;
		await tick.watch();
		expect(found()).toEqual([{ reason: "stuck-start", weight: "outage" }]);
		control.askGate = gate();
		control.asked = gate();
		control.failRead = true;
		control.readGate.open();
		await control.asked.wait;
		expect(found()).toEqual([{ reason: "stuck-start", weight: "outage" }]);
		control.askGate.open();
		await run;
		expect(statusNow().stuck).toBeNull();
		expect(found()).toEqual([{ reason: "start", weight: "outage" }]);
	});

	it("an answer older than a push is dropped", async () => {
		const { tick, control, change } = rig();
		control.failRead = true;
		await change();
		control.askGate = gate();
		control.asked = gate();
		const watched = tick.watch();
		await control.asked.wait;
		control.failRead = false;
		control.clock += BACKOFF_MS;
		await tick.run();
		const pushed = statusNow().served;
		expect(pushed).toEqual(expect.any(Number));
		control.askGate.open();
		await watched;
		expect(statusNow().served).toBe(pushed);
	});

	it("an answer older than a newer one is dropped", async () => {
		const { tick, control, change } = rig();
		control.failRead = true;
		await change();
		const slow = gate();
		control.askGate = slow;
		control.asked = gate();
		const watched = tick.watch();
		await control.asked.wait;
		control.askGate = null;
		control.serves = () => ({ views: 3 });
		control.clock += BACKOFF_MS;
		await change();
		expect(statusNow().served).toBe(3);
		control.serves = () => undefined;
		slow.open();
		await watched;
		expect(statusNow().served).toBe(3);
	});

	it("a first push the server refuses: the strong reason, in words that hold for it", async () => {
		const { control, change } = rig();
		control.failPush = true;
		await change();
		expect(statusNow().lastFault.push).toBe(true);
		expect(found()).toEqual([{ reason: "start", weight: "outage" }]);
		const { views } = await loadJsonv(new URL("../../i18n/en-us.jsonv", import.meta.url));
		// they were loaded; the server didn't take them
		for (const text of [views.noneNotice, views.unknownNotice, ...["page", "message"].flatMap((kind) => [views.finding.push[kind].start, views.finding.push[kind].unknown])]) expect(text).toContain("weren't taken over");
	});

	it("every reason has its texts, and no message has a placeholder", async () => {
		const fault = { message: "why", since: new Date(T).toISOString(), push: false };
		const stuck = { since: new Date(T).toISOString() };
		const all = [{ served: "unknown", lastFault: fault }, { served: "unknown", stuck }].map((extra) => findingsOf({ skipped: [], ...extra })[0]);
		expect(all.map((entry) => entry.reason)).toEqual(["unknown", "stuck-unknown"]);
		const folder = new URL("../../i18n/", import.meta.url);
		for (const file of readdirSync(folder).filter((name) => name.endsWith(".jsonv"))) {
			const { views } = await loadJsonv(new URL(file, folder));
			for (const entry of all) {
				for (const kind of ["page", "message", "steps"]) {
					const text = views.finding.push[kind][entry.reason];
					expect(text, `${file} ${kind} ${entry.reason}`).toEqual(expect.stringMatching(/\S/));
					if (kind === "message") expect(text).not.toContain("{");
				}
			}
		}
	});
});

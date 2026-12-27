/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/compose-served-views.test.vitest.mjs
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
 * @fileoverview Views asks the server what it answers with (CLDMV/digby#159), composed with the real server and sqlite:
 * views is switched off and on beside a server that keeps running, and its next run fails or hangs.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { composeTestHost } from "@cldmv/rummage/testing";
import { loadJsonv } from "@cldmv/rummage/jsonv";
import { storeDir, sqliteDir, serverDir, seedFixture, ACTIONS } from "./helpers/compose.mjs";

const compose = async () =>
	composeTestHost({
		ext: new URL("..", import.meta.url),
		packages: [storeDir, sqliteDir, serverDir],
		store: "sqlite",
		app: "digby",
		actions: ACTIONS,
		overrides: { "digby.views": { settings: { privateRanges: { default: await seedFixture() } } } }
	});

const ofViews = (_args, { caller }) => caller === "@cldmv/digby-ext-views";
const failingStore = (t) => t.fault("host.records.query", { throw: new Error("the store is not ready"), when: ofViews });
const run = (t, job = "changed") => t.scheduler.run(`digby-ext-views.compile.${job}`);
const push = async (t) => (await t.api.views.findings()).filter((found) => found.code === "views.push").map(({ reason, weight }) => ({ reason, weight }));

/** A run that is made to happen, and to fail. */
async function failedRun(t) {
	const pending = t.api.views.compile();
	const outcome = expect(pending).rejects.toThrow(/not ready/);
	await run(t);
	await outcome;
}

/** Views off and on as the extensions manager does it: its state is gone, the server's isn't. `between` runs while it's off. */
async function restartViews(t, between) {
	const id = t.hostEvents.filter((e) => e.event === "ext:activated").map((e) => e.payload?.id).find((x) => /(^|\.)views$/.test(x ?? ""));
	expect(id).toBeTruthy();
	expect((await t.setEnabled(id, false)).ok).toBe(true);
	between?.();
	expect((await t.setEnabled(id, true)).ok).toBe(true);
}

const finding = async () => (await loadJsonv(new URL("../i18n/en-us.jsonv", import.meta.url))).views.finding.push;

describe("views restarted alone, beside a server that has its views", () => {
	let t;
	let version;
	beforeAll(async () => {
		t = await compose();
		const compiled = t.api.views.compile();
		await run(t);
		version = (await compiled).version;
	}, 300_000);
	afterAll(() => t?.close());

	it("a failed next run: the names go on being answered, and the finding says so", async () => {
		let unwrap;
		await restartViews(t, () => (unwrap = failingStore(t)));
		try {
			await failedRun(t);
			expect(await push(t)).toEqual([{ reason: "compile", weight: "risk" }]);
			expect((await t.api.views.status()).served).toBe(version);
			expect((await finding()).message.compile).toContain("The state before it still applies");
		} finally {
			unwrap();
		}
	}, 120_000);

	it("a hanging next run: the milder reason, and the text says it goes on answering", async () => {
		let entered;
		let answer;
		let off;
		const held = new Promise((resolve) => (entered = resolve));
		await restartViews(t, () => (off = t.fault("host.records.query", { answer: () => new Promise((_resolve, reject) => ((answer = reject), entered())), promise: true, when: ofViews })));
		try {
			const pending = run(t);
			await held;
			vi.setSystemTime(Date.now() + 61_000);
			await run(t, "watch");
			expect(await push(t)).toEqual([{ reason: "stuck", weight: "risk" }]);
			expect((await finding()).message.stuck).toContain("goes on answering with the last ones");
			off();
			answer(new Error("the store gave up"));
			await pending;
		} finally {
			off();
			// a row that failed early must not leave the run held; a second answer does nothing
			answer?.(new Error("the store gave up"));
			vi.useRealTimers();
		}
	}, 120_000);
});

describe("the first start, with a run that fails", () => {
	let t;
	beforeAll(async () => {
		t = await compose();
	}, 300_000);
	afterAll(() => t?.close());

	it("keeps the strong text: the server has none", async () => {
		const unwrap = failingStore(t);
		try {
			await failedRun(t);
			expect(await push(t)).toEqual([{ reason: "start", weight: "outage" }]);
			expect((await t.api.views.status()).served).toBeNull();
		} finally {
			unwrap();
		}
	}, 120_000);
});

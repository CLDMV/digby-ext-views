/**
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views-page-stuck-compile.test.vitest.mjs
 */

/**
 * @fileoverview A compile run that does not end, on the composed host (CLDMV/digby#140): the watch job reports it while
 * the store holds the read, and the page shows its notice instead of the ones about an earlier failure.
 */

import { UUID } from "@cldmv/rummage/uuid";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createViewsRig, names, notices as shownNotices, part, shown, until } from "./helpers/views-rig.mjs";

let status = { id: "status", version: 1, served: 1, stuck: null, lastFault: null, push: { ok: false, code: "PUSH_FAILED" } };
let rig;
beforeAll(async () => {
	rig = await createViewsRig({ stub: { "views.status": () => ({ ...status }) } });
	await until(() => names(rig.page).length >= 3);
}, 300_000);
afterAll(() => rig?.close());

/** A write and the run it causes, so that the page reads the status again. */
let writes = 0;
const announce = async () => {
	const lan = rig.rows("view").find((row) => row.name === "lan");
	await rig.apply({ recordType: "view", op: "update", id: lan.id, fields: { description: `the office lan ${++writes}` } });
	await rig.t.scheduler.run("digby-ext-views.compile.changed");
	await rig.r.catchUp();
};
const notices = () => ["views-notice-stuck", "views-notice-stuck-start"].map((id) => shown(part(rig.page, id)));
const pushNotice = () => shownNotices(rig.page).join(" ").includes("The server has not received the latest views yet.");
const faultNotice = () => shownNotices(rig.page).join(" ").includes("The classifier was not rebuilt");

describe("the page while a run is stuck", () => {
	it("shows the failed push before", async () => {
		await until(pushNotice);
		expect(pushNotice()).toBe(true);
		expect(notices()).toEqual([false, false]);
	});

	it("shows the stuck notice instead", async () => {
		status = { ...status, stuck: { since: new Date().toISOString() }, lastFault: { message: "the store gave up" } };
		await announce();
		await until(() => notices()[0]);
		expect(notices()).toEqual([true, false]);
		expect(pushNotice()).toBe(false);
		expect(faultNotice(), "the earlier fault is not shown beside it").toBe(false);
	});

	it("shows the other text while the server has no views", async () => {
		status = { ...status, served: null };
		await announce();
		await until(() => notices()[1]);
		expect(notices()).toEqual([false, true]);
	});

	it("drops it when the run has ended", async () => {
		status = { ...status, served: 2, stuck: null, push: { ok: true, version: 2 } };
		await announce();
		await until(() => !notices()[1]);
		expect(notices()).toEqual([false, false]);
		await until(faultNotice);
		expect(faultNotice()).toBe(true);
	});
});

describe("the watch job", () => {
	it("reports the run the store holds, and the report goes when the store answers", async () => {
		let answer;
		let entered;
		const held = new Promise((resolve) => (entered = resolve));
		const off = rig.t.fault("host.records.query", { answer: () => new Promise((resolve, reject) => ((answer = { resolve, reject }), entered())), promise: true, when: (_args, { caller }) => caller === "@cldmv/digby-ext-views" });
		try {
			const pending = rig.t.api.views.compile();
			const outcome = pending.then(
				() => "compiled",
				(error) => error.message
			);
			const run = rig.t.scheduler.run("digby-ext-views.compile.changed");
			await held;
			await rig.t.scheduler.run("digby-ext-views.compile.watch");
			expect((await rig.t.api.views.findings()).filter((found) => found.code === "views.push")).toEqual([]);
			vi.setSystemTime(Date.now() + 61_000);
			await rig.t.scheduler.run("digby-ext-views.compile.watch");
			expect((await rig.t.api.views.findings()).filter((found) => found.code === "views.push").map((found) => found.reason)).toEqual(["stuck"]);
			off();
			answer.reject(new Error("the store gave up"));
			await run;
			expect(await outcome).toContain("gave up");
			expect((await rig.t.api.views.findings()).filter((found) => found.code === "views.push").map((found) => found.reason)).toEqual(["compile"]);
		} finally {
			off();
			vi.useRealTimers();
		}
	});
});

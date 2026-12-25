/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views-page-r5-notices.test.vitest.mjs
 */

/**
 * @fileoverview The page's notices go away again (CLDMV/digby#15 §9.3): the check's once a later read of it succeeds,
 * and a write's once a later write is saved on the device. A trigger on the device's outbox is what makes the device
 * refuse a write.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createViewsRig, until, shown, names, part, rowOf, keydown, pick } from "./helpers/views-rig.mjs";

let rig;
beforeAll(async () => {
	rig = await createViewsRig({ publicRecursion: true, stub: { "views.check": () => {
		throw new Error("views.check refused");
	} } });
	await until(() => names(rig.page).length >= 3);
}, 300_000);
afterAll(() => rig?.close());

const local = () => part(rig.page, "views-notice-local");
const refuseWrites = () => rig.r.local.sqlite.exec(`CREATE TRIGGER refuse_writes BEFORE INSERT ON data_outbox BEGIN SELECT RAISE(ABORT, 'the device store is full'); END`);
const acceptWrites = () => rig.r.local.sqlite.exec(`DROP TRIGGER refuse_writes`);
const moveDown = () => keydown(rowOf(rig.page, names(rig.page)[0]).querySelector(".hui-sortable__handle"), "ArrowDown");
const refusal = /The change (was refused|could not be saved)/;

describe("the notices clear", () => {
	it("the check notice goes once the check reads", async () => {
		await until(() => shown(part(rig.page, "views-notice-check")));
		expect(shown(part(rig.page, "views-notice-check"))).toBe(true);
		rig.r.stub("views.check", null);
		const lan = rig.rows("view").find((row) => row.name === "lan");
		await rig.apply({ recordType: "view", op: "update", id: lan.id, fields: { description: "the office lan" } });
		await rig.t.scheduler.run("digby-ext-views.compile.changed");
		await rig.r.catchUp();
		await until(() => !shown(part(rig.page, "views-notice-check")));
		expect(shown(part(rig.page, "views-notice-check"))).toBe(false);
	});

	it("a move the device refuses is said, and the next saved move clears it", async () => {
		const first = names(rig.page)[0];
		moveDown(); // a first write, so the outbox table exists
		await until(() => names(rig.page)[0] !== first && JSON.stringify(rig.storedOrder()) === JSON.stringify(names(rig.page)) && rig.outbox().length === 0);
		refuseWrites();
		moveDown();
		await until(() => shown(local()));
		expect(local().textContent).toMatch(refusal);
		acceptWrites();
		moveDown();
		await until(() => !shown(local()));
		expect(shown(local())).toBe(false);
	});

	it("a default pick the device refuses is said, and the next saved pick clears it", async () => {
		await until(() => rig.outbox().length === 0);
		refuseWrites();
		await pick(rig.page, "lan");
		await until(() => shown(local()));
		expect(local().textContent).toMatch(refusal);
		acceptWrites();
		await pick(rig.page, "tailnet");
		await until(() => !shown(local()));
		expect(shown(local())).toBe(false);
	});
});

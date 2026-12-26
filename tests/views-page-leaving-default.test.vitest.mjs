/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/views-page-leaving-default.test.vitest.mjs
 *	@Date: 2026-12-25T22:10:04-08:00 (1798265404)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-25T22:10:04-08:00 (1798265404)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview Choosing the default view asks before it saves, and moving a view does not (CLDMV/digby#113). Rows C4,
 * C5, C7 and C8 of the brief, and two choices in a row.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createViewsRig, fourViews, until, names, pick, pickerText, pickerOff, rowOf, buttonOf, keydown } from "./helpers/views-rig.mjs";
import { entry, standIn, held, delivered, question, sentences, answerWith, notifications, reopen, WHY_UNSAVED } from "./helpers/leaving-rig.mjs";

const server = standIn();
let rig;
let notified;
beforeAll(async () => {
	rig = await createViewsRig({ boot: false, before: fourViews, stub: server.stub });
	await until(() => names(rig.page).length === 4);
	notified = notifications(rig);
}, 300_000);
afterAll(() => rig?.close());

const stored = () => rig.rows("view-default").map((row) => row.view);
const settledOn = (view) => until(() => stored()[0] === view && rig.outbox().length === 0 && pickerText(rig.page) === view && !pickerOff(rig.page));

describe("the question before another default view", () => {
	beforeEach(async () => {
		if (!rig.page.isConnected) await reopen(rig);
	});

	it("C4 asks, and Cancel puts the picker back and writes nothing", async () => {
		server.say(() => []);
		await pick(rig.page, "alpha");
		await settledOn("alpha");
		expect(stored()).toEqual(["alpha"]);
		const { id, rowVersion } = rig.rows("view-default")[0];
		server.say(() => [entry("10.0.10.1")]);
		await pick(rig.page, "carol");
		await until(question);
		expect(sentences().length).toBe(1);
		expect(server.asked).toEqual([{ type: "view-default", op: "update", id, fields: { view: "carol" } }]);
		answerWith("Cancel");
		await until(() => !question() && pickerText(rig.page) === "alpha");
		await delivered();
		expect(pickerText(rig.page)).toBe("alpha");
		expect(rig.outbox().length).toBe(0);
		expect(rig.rows("view-default")[0]).toMatchObject({ view: "alpha", rowVersion });
	});

	it("C4 writes after Save anyway", async () => {
		server.say(() => [entry("10.0.10.1")]);
		await pick(rig.page, "carol");
		await until(question);
		answerWith("Save anyway");
		await settledOn("carol");
		expect(stored()).toEqual(["carol"]);
	});

	it("asks for a row's Make default too", async () => {
		server.say(() => [entry("10.0.10.1")]);
		buttonOf(rowOf(rig.page, "delta"), "Make default").click();
		await until(question);
		answerWith("Cancel");
		await until(() => !question());
		await delivered();
		expect(stored()).toEqual(["carol"]);
	});

	it("writes only the second of two choices", async () => {
		const first = held();
		server.say((change) => (change.fields.view === "delta" ? first.answer : []));
		await pick(rig.page, "delta");
		await until(() => server.asked.length === 1);
		expect(server.asked.length, "the first is being asked about").toBe(1);
		await pick(rig.page, "alpha");
		await settledOn("alpha");
		first.give([]);
		await delivered();
		await rig.r.catchUp();
		expect(stored()).toEqual(["alpha"]);
		expect(rig.outbox().length).toBe(0);
		expect(question()).toBe(null);
	});

	it("C5 saves when the command fails", async () => {
		server.say(() => {
			throw new Error("refused");
		});
		await pick(rig.page, "carol");
		await settledOn("carol");
		expect(stored()).toEqual(["carol"]);
		expect(question()).toBe(null);
	});

	it("C8 does not ask about a move", async () => {
		server.say(() => [entry("10.0.10.1")]);
		const start = names(rig.page);
		const mover = start.at(-1);
		rowOf(rig.page, mover).querySelector(".hui-sortable__handle").focus();
		keydown(document.activeElement, "ArrowUp");
		await until(() => names(rig.page).at(-2) === mover);
		expect(names(rig.page).at(-2)).toBe(mover);
		await until(() => rig.storedOrder().at(-2) === mover && rig.outbox().length === 0);
		expect(server.asked).toEqual([]);
		expect(question()).toBe(null);
	});

	/** Choose a default, leave the page while the server is asked, and only then let its answer come. */
	async function leaveWhileAsking(view, named) {
		notified.length = 0;
		const slow = held();
		server.say(() => slow.answer);
		await pick(rig.page, view);
		await until(() => server.asked.length === 1);
		expect(server.asked.length, "the choice is being asked about").toBe(1);
		rig.r.unmount(rig.page);
		slow.give(named);
		await delivered();
		expect(question(), "nobody is there to be asked").toBe(null);
	}

	it("C7 writes nothing when the page was left and devices are named, and a notification says so", async () => {
		const before = rig.rows("view-default");
		await leaveWhileAsking("delta", [entry("10.0.10.1")]);
		expect(rig.rows("view-default")).toEqual(before);
		expect(rig.outbox().length).toBe(0);
		expect(notified).toMatchObject([{ level: "warn", title: "“delta” wasn't made the default view", message: WHY_UNSAVED }]);
	});

	it("C7 writes once when the page was left and nobody is named", async () => {
		const { rowVersion } = rig.rows("view-default")[0];
		await leaveWhileAsking("delta", []);
		await until(() => stored()[0] === "delta" && rig.outbox().length === 0);
		expect(rig.rows("view-default")).toMatchObject([{ view: "delta", rowVersion: rowVersion + 1 }]);
		expect(notified).toEqual([]);
	});

	it("writes only the choice made after coming back, not the one still being asked about", async () => {
		const first = held();
		server.say((change) => (change.fields.view === "carol" ? first.answer : []));
		await pick(rig.page, "carol");
		await until(() => server.asked.length === 1);
		expect(server.asked.length, "the first is being asked about").toBe(1);
		await reopen(rig);
		await pick(rig.page, "alpha");
		await settledOn("alpha");
		first.give([]);
		await delivered();
		await rig.r.catchUp();
		expect(stored()).toEqual(["alpha"]);
		expect(rig.outbox().length).toBe(0);
	});
});

/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views-page-r5-moves.test.vitest.mjs
 */

/**
 * @fileoverview Moving a row (CLDMV/digby#15 §16): a second move made before the server has answered the first is
 * saved too, online and offline; a move of a row another device just edited keeps both changes; and a change that
 * arrives redraws without taking the focus or a drag in progress.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { UUID } from "@cldmv/rummage/uuid";
import { createViewsRig, until, shown, names, part, rowOf, buttonOf, keydown } from "./helpers/views-rig.mjs";

let rig;
beforeAll(async () => {
	rig = await createViewsRig({ publicRecursion: true });
	for (const [name, order, source] of [["guests", 40, "10.0.10.0/28"], ["lab", 50, "10.0.10.16/28"]]) {
		const answer = await rig.apply({ recordType: "view", op: "create", id: UUID.TB().toString(), fields: { name, order, match: { sources: [source], listeners: [], networks: [] }, recursion: false, internal: false, description: null } });
		if (answer.status !== "applied") throw new Error(`the view ${name} was not created: ${JSON.stringify(answer)}`);
	}
	await rig.r.catchUp();
	await until(() => names(rig.page).length === 5);
}, 300_000);
afterAll(() => rig?.close());

// A row that fails part-way leaves the next one a connected device with nothing held or refused.
let release = null;
afterEach(() => {
	release?.();
	release = null;
	rig.r.setOnline(true);
	rig.r.resume();
	rig.r.local.sqlite.exec(`DROP TRIGGER IF EXISTS one_write`);
});

const handle = (name) => rowOf(rig.page, name).querySelector(".hui-sortable__handle");
const press = (key) => keydown(document.activeElement, key);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** Wait until the store holds this order and the device has nothing left to send, then hold both to it. */
const expectStored = async (order, message) => {
	await until(() => same(rig.storedOrder(), order) && rig.outbox().length === 0);
	expect(rig.storedOrder(), message).toEqual(order);
	// Two views with one number can list as wanted by their names alone: that is half a move.
	const numbers = rig.rows("view").map((row) => row.order);
	expect(new Set(numbers).size, `${message}, each view with a number of its own`).toBe(numbers.length);
	await until(() => same(names(rig.page), order));
	expect(names(rig.page), "the page lists what is stored").toEqual(order);
};
/** `list` with `name` moved up by `steps`. */
const raised = (list, name, steps) => {
	const out = list.filter((n) => n !== name);
	out.splice(list.indexOf(name) - steps, 0, name);
	return out;
};
const viewId = (name) => rig.rows("view").find((row) => row.name === name).id;
const change = async (name, fields) => {
	const answer = await rig.apply({ recordType: "view", op: "update", id: viewId(name), fields });
	expect(answer.status).toBe("applied");
	await rig.r.catchUp();
};

describe("moving a row", () => {
	it("two presses, each on whatever has the focus, move the same row twice", async () => {
		const start = names(rig.page);
		const mover = start.at(-1);
		handle(mover).focus();
		press("ArrowUp");
		// The server's answer redraws the list too: wait for it, so the second press is made after every redraw.
		await until(() => same(rig.storedOrder(), raised(start, mover, 1)) && rig.outbox().length === 0);
		await rig.r.catchUp();
		press("ArrowUp");
		await expectStored(raised(start, mover, 2), "both presses moved the row");
	});

	it("three presses in one tick move three places", async () => {
		const start = names(rig.page);
		const mover = start.at(-1);
		handle(mover).focus();
		press("ArrowUp");
		press("ArrowUp");
		press("ArrowUp");
		await expectStored(raised(start, mover, 3), "no press was swallowed");
	});

	it("two moves before the server has answered are both saved", async () => {
		const start = names(rig.page);
		const mover = start.at(-1);
		const before = rig.storedOrder();
		release = rig.hold();
		handle(mover).focus();
		press("ArrowUp");
		press("ArrowUp");
		await until(() => same(names(rig.page), raised(start, mover, 2)));
		expect(names(rig.page), "the page shows both moves while neither is answered").toEqual(raised(start, mover, 2));
		expect(rig.storedOrder(), "neither has reached the server").toEqual(before);
		release();
		await expectStored(raised(start, mover, 2), "the second move is saved too");
	});

	it("two moves made offline are both saved once the connection returns", async () => {
		const start = names(rig.page);
		const mover = start.at(-1);
		rig.r.setOnline(false);
		handle(mover).focus();
		press("ArrowUp");
		press("ArrowUp");
		await until(() => same(names(rig.page), raised(start, mover, 2)));
		rig.r.setOnline(true);
		await expectStored(raised(start, mover, 2), "the second move is saved too");
	});

	it("a move of a row another device has just edited keeps both changes", async () => {
		const start = names(rig.page);
		const mover = start.at(-1);
		rig.r.suspend(); // this page does not hear of the other device's edit
		await rig.apply({ recordType: "view", op: "update", id: viewId(mover), fields: { description: "edited there" } });
		handle(mover).focus();
		press("ArrowUp");
		await until(() => same(names(rig.page), raised(start, mover, 1)));
		rig.r.resume();
		await expectStored(raised(start, mover, 1), "the move is saved");
		expect(rig.rows("view").find((row) => row.name === mover).description, "and so is the other device's edit").toBe("edited there");
	});

	it("a change that moves no row takes no row out of its place", async () => {
		const start = names(rig.page);
		const list = rig.page.querySelector(".hui-sortable");
		const moved = [];
		const note = (records) => records.forEach((record) => record.addedNodes.forEach((node) => node.matches?.(".hui-sortable__item") && moved.push(node.querySelector(".views-row__name")?.textContent.trim())));
		const observer = new window.MutationObserver(note);
		observer.observe(list, { childList: true });
		const content = rowOf(rig.page, start[2]).querySelector(".views-row__content");
		await change(start[2], { description: "changed elsewhere" });
		await until(() => rowOf(rig.page, start[2]).querySelector(".views-row__content") !== content);
		note(observer.takeRecords()); // records not delivered yet would be dropped by disconnect
		observer.disconnect();
		expect(rowOf(rig.page, start[2]).querySelector(".views-row__content"), "the changed row was drawn again").not.toBe(content);
		expect(moved).toEqual([]);
	});

	it("a focused Edit button keeps the focus when another view changes", async () => {
		const start = names(rig.page);
		const edit = buttonOf(rowOf(rig.page, start[1]), "Edit");
		edit.focus();
		const content = rowOf(rig.page, start[3]).querySelector(".views-row__content");
		await change(start[3], { description: "changed again" });
		await until(() => rowOf(rig.page, start[3]).querySelector(".views-row__content") !== content);
		expect(document.activeElement).toBe(edit);
	});

	it("a focused Edit button keeps the focus when its own row moves", async () => {
		const start = names(rig.page);
		const mover = start[4];
		const edit = buttonOf(rowOf(rig.page, mover), "Edit");
		edit.focus();
		await change(mover, { order: 1 });
		await until(() => names(rig.page)[0] === mover);
		expect(names(rig.page)[0]).toBe(mover);
		expect(document.activeElement).toBe(edit);
	});

	it("a change that arrives during a drag leaves the drop where the drag is", async () => {
		const start = names(rig.page);
		const dragged = start[0];
		const list = rig.page.querySelector(".hui-sortable");
		const items = () => [...list.querySelectorAll(":scope > .hui-sortable__item")];
		// The geometry the primitive reads: rows 100 px tall, at their place in the list.
		const box = (node, top, height) => (node.getBoundingClientRect = () => ({ x: 0, left: 0, right: 300, width: 300, y: top(), top: top(), bottom: top() + height, height }));
		box(list, () => 0, 1000);
		for (const node of items()) box(node, () => items().indexOf(node) * 100, 100);
		const pointer = (el, type, y) => el.dispatchEvent(new window.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: 100, clientY: y }));
		const markerAt = () => [...list.children].findIndex((n) => n.classList.contains("hui-sortable__marker"));
		const grip = handle(dragged);
		pointer(grip, "pointerdown", 50);
		pointer(grip, "pointermove", 260);
		expect(markerAt(), "the marker shows where the row will land").toBeGreaterThan(0);
		await change(start[4], { order: 1 });
		await until(() => names(rig.page).indexOf(start[4]) < names(rig.page).indexOf(start[1]));
		expect(markerAt(), "the marker was not pushed to the top").toBeGreaterThan(0);
		expect(list.querySelector(".hui-sortable__item--dragging"), "the drag goes on").toBeTruthy();
		pointer(document, "pointermove", 262);
		pointer(document, "pointerup", 262);
		await until(() => names(rig.page).indexOf(dragged) > 1 && same(rig.storedOrder(), names(rig.page)) && rig.outbox().length === 0);
		expect(names(rig.page).indexOf(dragged), "the dragged row moved down").toBeGreaterThan(1);
		expect(rig.storedOrder(), "the page lists what is stored").toEqual(names(rig.page));
	});

	it("a move is taken whole or not at all", async () => {
		await until(() => rig.outbox().length === 0);
		// Number the rows 10, 20, ... first, so that swapping the top two is exactly two writes.
		for (const [index, name] of rig.storedOrder().entries()) {
			const order = (index + 1) * 10;
			// An update that changes nothing is answered "noop", so only the rows that differ are written.
			if (rig.rows("view").find((row) => row.name === name).order !== order) await change(name, { order });
		}
		await until(() => same(names(rig.page), rig.storedOrder()));
		const start = names(rig.page);
		const swapped = raised(start, start[1], 1);
		rig.r.setOnline(false);
		// The device has room for one change and refuses a second.
		rig.r.local.sqlite.exec(`CREATE TRIGGER one_write BEFORE INSERT ON data_outbox WHEN (SELECT count(*) FROM data_outbox) >= 1 BEGIN SELECT RAISE(ABORT, 'the device store is full'); END`);
		handle(start[0]).focus();
		press("ArrowDown");
		await until(() => rig.outbox().length > 0 || shown(part(rig.page, "views-notice-local")));
		await new Promise((ok) => setImmediate(ok)); // any second write of the same move has been tried by now
		rig.r.local.sqlite.exec(`DROP TRIGGER one_write`);
		rig.r.setOnline(true);
		await until(() => rig.outbox().length === 0);
		const orders = rig.rows("view").map((row) => row.order);
		expect(new Set(orders).size, "no two views share an order").toBe(orders.length);
		expect([start, swapped]).toContainEqual(rig.storedOrder());
	});
});

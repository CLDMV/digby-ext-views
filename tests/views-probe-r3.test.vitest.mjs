/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views-probe-r3.test.vitest.mjs
 */

/**
 * @fileoverview The r3 round's composed probes (CLDMV/digby#15, the views-v5a r2 review's Q1–Q6 turned into
 * committed tests). Each asserts the CORRECT behaviour; on the round's base (e61d599) the behaviour is broken, so
 * these ran red first. Q2's pointer-drop swallow was NOT drivable from the page — the primitive's no-op check used
 * to drop a real move whose DOM target equals the row's stale build-time index before onMove ever fired — that
 * primitive gap is now FIXED on rummage dev (CLDMV/rummage#1236), and the drop case (Q2b) runs live
 * here: it is red against the unfixed primitive and green with the fix.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { composeTestHost, composeTestRenderer, installTestDom, clearRedrawFindings, settledRedrawFindings } from "@cldmv/rummage/testing";
import { UUID } from "@cldmv/rummage/uuid";
import { ANN, ACTIONS, serverDir, zonesDir, FIXTURE } from "./helpers/compose.mjs";
import { createRequire } from "node:module";
import path from "node:path";

const req = createRequire(import.meta.url);
const rummageDir = path.dirname(req.resolve("@cldmv/rummage/package.json"));
const storeDir = path.join(rummageDir, "packages", "rummage-ext-store");
const sqliteDir = path.join(rummageDir, "packages", "rummage-ext-store-driver-sqlite");

const rows = async (type) => {
	const out = [];
	for (const row of t.storage.raw.prepare(`SELECT id, row_version, data, deleted_at FROM store__records WHERE record_type = ?`).all(type)) {
		if (row.deleted_at !== null) continue;
		out.push({ id: row.id, rowVersion: row.row_version, ...JSON.parse(row.data) });
	}
	return out;
};
const hostApply = async (m) => t.as(ANN).invoke("records.apply", { opId: UUID.TB().toString(), ...m });
async function until(fn, ms = 8000) {
	const end = Date.now() + ms;
	for (;;) {
		const v = await fn();
		if (v) return v;
		if (Date.now() > end) return null;
		await new Promise((ok) => setTimeout(ok, 25));
	}
}
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const domOrder = () => [...page.querySelectorAll(".views-row__name")].map((n) => n.textContent.trim());
const storeOrder = async () => (await rows("view")).sort((a, b) => a.order - b.order || (a.name < b.name ? -1 : 1)).map((r) => r.name);
const rowLi = (name) => [...page.querySelectorAll(".views-row__name")].find((n) => n.textContent.trim() === name)?.closest("li");
const pickOption = async (label) => {
	const opt = await until(() => [...document.querySelectorAll("[role='option']")].find((n) => n.textContent.trim() === label));
	opt?.click();
	return opt ?? null;
};

let dom, t, r, page;
beforeAll(async () => {
	dom = await installTestDom({ url: "http://digby.test/" });
	t = await composeTestHost({ ext: new URL("..", import.meta.url), packages: [storeDir, sqliteDir, serverDir, zonesDir], store: "sqlite", app: "digby", actions: ACTIONS, overrides: { "@cldmv/digby-ext-views": { settings: { privateRanges: { default: FIXTURE } } } } });
	await t.scheduler.run("digby-ext-views.compile.boot");
	r = await composeTestRenderer(t, { identity: ANN, session: "x" });
	page = await r.render("views.main");
	await until(() => page.textContent.includes("tailnet") && page.textContent.includes("public"));
}, 300_000);
afterAll(async () => {
	await r?.dispose();
	await t?.close();
	await dom?.uninstall();
});

describe("the views page follows its data and its keys (the r2 review's Q1–Q6)", () => {
	it("Q1 every key the page can build resolves — EVERY code and reason the editor admits", () => {
		// The full sets the page's key builder can reach (the r3 review's finding d): the seven editor warning
		// codes with both UNREACHABLE_VIEW reasons, the five field codes, the four badge keys. A bundle
		// regression on ANY of these must turn this test red.
		const keys = [
			"views.warning.OPEN_RESOLVER",
			"views.warning.INTERNAL_PUBLIC_RANGE.ANY",
			"views.warning.INTERNAL_PUBLIC_RANGE.BROAD",
			"views.warning.RECURSION_SUPPRESSED",
			"views.warning.IPV6_ONLY_LISTENER",
			"views.warning.SHADOWED_SOURCE",
			"views.warning.REDUNDANT_SOURCE",
			"views.warning.UNREACHABLE_VIEW.NO_SOURCES",
			"views.warning.UNREACHABLE_VIEW.ALL_SHADOWED",
			"views.field.BAD_NAME",
			"views.field.BAD_SOURCE",
			"views.field.BAD_LISTENER",
			"views.field.REQUIRED_NAME",
			"views.field.NAME_TAKEN",
			"views.badge.default",
			"views.badge.internal",
			"views.badge.recursion-off",
			"views.badge.recursion-suppressed"
		];
		const out = Object.fromEntries(keys.map((k) => [k, r.context.i18n.t(k, { value: "x", source: "192.0.2.10/32", winner: "other", covering: "192.0.2.0/24" })]));
		for (const k of keys) expect(out[k], k).not.toBe(k);
		// The SHADOWED_SOURCE text carries §15.2's params: the lost source and the winner that serves it.
		expect(out["views.warning.SHADOWED_SOURCE"]).toMatch(/192\.0\.2\.10\/32/);
		expect(out["views.warning.SHADOWED_SOURCE"]).toMatch(/other/);
	});

	it("Q2 two keyboard moves of the same row move THAT row both times, and the DOM follows", async () => {
		const start = await storeOrder();
		const mover = start[2];
		const handle = () => rowLi(mover).querySelector(".hui-sortable__handle");
		handle().dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
		await until(async () => (await storeOrder()).indexOf(mover) === 1);
		await until(() => domOrder().indexOf(mover) === 1);
		clearRedrawFindings();
		handle().dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
		await until(async () => (await storeOrder()).indexOf(mover) === 0);
		await until(() => domOrder().indexOf(mover) === 0);
		// WHICH row moved: the other two rows never left their relative order.
		const end = { store: await storeOrder(), dom: domOrder(), redraws: await settledRedrawFindings() };
		expect(end.store, "the same row moves twice — not the row that happens to sit at the stale index").toEqual([mover, ...start.filter((n) => n !== mover)]);
		expect(end.dom).toEqual(end.store);
		expect(end.redraws, "a keyboard move patches in place — no full redraw").toEqual([]);
	});

	it("Q2b a pointer drop whose DOM target equals the row's stale build-time index is NOT swallowed", async () => {
		// The primitive fix is CLDMV/rummage#1236 (on rummage dev): the drop's no-op gate and the
		// announcements read the row's LIVE place from the DOM at event time. This test pins the page side:
		// after an in-place patch, a pointer drop whose DOM target index equals the row's STALE build-time
		// index is a REAL move and must land — the unfixed primitive swallowed exactly this (red-first proven
		// against the unfixed tree, v5a3-drop-red3.log). The first two red attempts were GREEN: the mover was
		// picked by current position, whose build-time index never matched the drop target, so the stale-index
		// trigger never fired and the unfixed primitive looked fine — the red-first discipline caught both
		// non-pinning shapes, and the lesson is: pick the mover by name (a known build index), not by current
		// position. The drop announcement's TEXT resolution is rummage's own suite's pin; this test pins that
		// an announcement fired.
		// The mover is the seed's third view ("public") BY NAME: its build-time index in the primitive (built at
		// mount with the seed order) is 2. The earlier tests leave the order mutated (Q2 moved its own mover to
		// the top), so the mover CANNOT be picked by current position — a red-first run caught exactly that
		// (the drop then never targeted a stale build index and the unfixed primitive looked fine).
		const mover = "public";
		const start = await storeOrder();
		const handle = () => rowLi(mover).querySelector(".hui-sortable__handle");
		// Keyboard-move the mover to the top (each step waits for the index to drop), so its live index is 0
		// and its build-time index is still 2.
		for (;;) {
			const at = (await storeOrder()).indexOf(mover);
			if (at <= 0) break;
			handle().dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
			await until(async () => (await storeOrder()).indexOf(mover) === at - 1);
			await until(() => domOrder().indexOf(mover) === at - 1);
		}
		expect((await storeOrder()).indexOf(mover), "the mover starts at the top").toBe(0);
		clearRedrawFindings();
		// A drop whose DOM target is index 2 (the bottom of the list) equals the STALE build index — the
		// unfixed primitive's no-op gate swallowed this real move before onMove ever fired, leaving the mover
		// at the top; the landed and swallowed final orders differ, so the pin fails when the primitive
		// swallows.
		const list = page.querySelector(".hui-sortable");
		expect(list, "the page's sortable list").toBeTruthy();
		const items = [...list.querySelectorAll(":scope > .hui-sortable__item")];
		// Geometry locate() reads: the list 0..1000 at x 0..300, each row 100 px tall at its DOM position.
		list.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, width: 300, height: 1000, right: 300, bottom: 1000, toJSON: () => {} });
		items.forEach((row, i) => {
			row.getBoundingClientRect = () => ({ x: 0, y: i * 100, left: 0, top: i * 100, width: 300, height: 100, right: 300, bottom: i * 100 + 100, toJSON: () => {} });
		});
		const beforeTexts = [...document.querySelectorAll(".hui-sortable__live")].map((n) => n.textContent);
		// Drag the mover (its handle sits at its live y, 0 * 100 + 50) down to y 260 — past the second row's
		// midpoint with margin, so locate() reports target index 2 (the bottom) without depending on the
		// midpoint comparison's boundary behaviour.
		handle().dispatchEvent(new window.MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, clientX: 100, clientY: 50 }));
		handle().dispatchEvent(new window.MouseEvent("pointermove", { bubbles: true, cancelable: true, clientX: 100, clientY: 260 }));
		document.dispatchEvent(new window.MouseEvent("pointerup", { bubbles: true, cancelable: true, clientX: 100, clientY: 260 }));
		await until(async () => (await storeOrder()).indexOf(mover) === 2);
		await until(() => domOrder().indexOf(mover) === 2);
		const end = { store: await storeOrder(), dom: domOrder() };
		// WHICH row moved: the drop moved the MOVER to the bottom — the other two never left their relative
		// order. The swallowed result (the mover still at the top) differs from this, so the pin fails when the
		// primitive swallows.
		expect(end.store, "a pointer drop after an in-place patch moves the right row — not swallowed").toEqual([...start.filter((n) => n !== mover), mover]);
		expect(end.dom).toEqual(end.store);
		await sleep(30); // the announcement writes its text in a frame
		const afterTexts = [...document.querySelectorAll(".hui-sortable__live")].map((n) => n.textContent);
		expect(afterTexts.length > beforeTexts.length || afterTexts.some((t, i) => t !== beforeTexts[i]), "the drop announces to the live region").toBe(true);
		expect(await settledRedrawFindings(), "a pointer drop patches in place — no full redraw").toEqual([]);
	});

	it("Q3 a refused default pick is attempted, refused by the server, and shows on the picker (the mounted record banner)", async () => {
		const before = (await rows("view-default"))[0]?.view;
		expect(before, "the seed's default is not the view about to be picked").not.toBe("lan");
		const picker = page.querySelector("[data-testid='views-default-picker']");
		const pickerText = () => (picker.querySelector(".hui-select__control, [role='combobox']")?.textContent ?? "").trim();
		picker.querySelector(".hui-select__control, [role='combobox']").click();
		const option = await pickOption("lan");
		expect(option, "the picker offers the view").toBeTruthy();
		expect(pickerText(), "the pick shows at once").toBe("lan");
		// Only a write that the server refuses puts the picker back: nothing else repaints it with the stored
		// default. The wait is therefore the proof that the write was attempted AND refused (the stored row never
		// changes either). The banner bound to the singleton must be mounted. The framework banner keeps
		// itself hidden in this rig (its "not saved: <reason>" text never materialises here), so its display is
		// pinned at the record level by compose-data, not asserted here.
		const reverted = await until(() => pickerText() === before);
		expect(reverted, `the picker returns to "${before}" once the server refuses (it shows "${pickerText()}")`).toBeTruthy();
		await r.catchUp();
		const banner = picker.querySelector(".hui-record-banner");
		expect(banner, "a refused default write shows on the field (§16)").toBeTruthy();
		expect((await rows("view-default"))[0]?.view, "the server refused: the stored default is unchanged").toBe(before);
	});

	it("Q4 picking a new default moves the list's default badge", async () => {
		await t.storage.settings.set("digby.views", "publicRecursion", true);
		await sleep(500);
		const select = page.querySelector("[data-testid='views-default-picker'] .hui-select__control, [data-testid='views-default-picker'] [role='combobox']");
		select.click();
		await pickOption("tailnet");
		await until(async () => (await rows("view-default"))[0]?.view === "tailnet");
		await sleep(1500);
		await r.catchUp();
		const badges = Object.fromEntries(["lan", "tailnet", "public"].map((n) => [n, [...(rowLi(n)?.querySelectorAll(".hui-badge, [class*='badge']") ?? [])].map((b) => b.textContent.trim()).filter(Boolean)]));
		expect(badges.tailnet.join(","), "the new default carries the badge — paintList runs on the view-default tick").toMatch(/default/);
		expect(badges.public.join(","), "the old default's badge is gone").not.toMatch(/default/);
	});

	it("Q5 a view added later reaches the default picker and the tester's listener options", async () => {
		const res = await hostApply({ recordType: "view", op: "create", id: UUID.TB().toString(), fields: { name: "guests", match: { sources: ["192.0.2.128/25"], listeners: ["probe-lst"], networks: [] } } });
		expect(res?.status).toBe("applied");
		await until(() => domOrder().includes("guests"));
		await sleep(500);
		const select = page.querySelector("[data-testid='views-default-picker'] .hui-select__control, [data-testid='views-default-picker'] [role='combobox']");
		select.click();
		await sleep(300);
		const pickerOpts = [...document.querySelectorAll("[role='option']")].map((n) => n.textContent.trim());
		document.body.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
		select.click();
		await sleep(200);
		const input = page.querySelector("[data-testid='views-tester-listener'] input");
		input?.focus();
		input?.click();
		input?.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
		await sleep(300);
		const comboOpts = [...document.querySelectorAll("[role='option']")].map((n) => n.textContent.trim());
		expect(pickerOpts, "the picker's options follow the view tick").toContain("guests");
		expect(comboOpts, "the tester's combobox follows the listener set").toContain("probe-lst");
	});

	it("Q6 the editor sheet and its warnings carry no raw keys or [object Object] — text and attributes", async () => {
		const li = rowLi("lan");
		[...li.querySelectorAll("button")].find((b) => b.textContent.trim() === "Edit").click();
		const sheet = await until(() => document.querySelector(".hui-sheet--open"));
		sheet.querySelector("[data-testid='views-editor-any']").click();
		await sleep(800);
		const text = sheet.textContent;
		const attrs = [...sheet.querySelectorAll("*")].flatMap((n) => ["placeholder", "aria-label", "data-tooltip", "title"].map((a) => n.getAttribute?.(a)).filter(Boolean));
		expect(text).not.toMatch(/views\.[A-Za-z]/);
		expect(text).not.toContain("[object Object]");
		expect(attrs.filter((a) => /views\.[A-Za-z]/.test(a)), "no raw key in an attribute").toEqual([]);
		expect(attrs.filter((a) => /object Object/.test(a)), "no [object Object] in an attribute").toEqual([]);
		sheet.close?.("api");
	});

	it("dispose closes the open editor sheet", async () => {
		const li = rowLi("lan");
		[...li.querySelectorAll("button")].find((b) => b.textContent.trim() === "Edit").click();
		await until(() => document.querySelector(".hui-sheet--open"));
		await r.dispose();
		expect(document.querySelector(".hui-sheet--open"), "dispose closes the sheet — a later Save cannot throw on stale refs").toBeNull();
		r = null; // disposed — the afterAll must not dispose twice
	});

	it("a composed write normalizes: a bare address stores /32, an unknown field drops, order defaults", async () => {
		const res = await hostApply({ recordType: "view", op: "create", id: UUID.TB().toString(), fields: { name: "norm", match: { sources: ["192.0.2.10"], listeners: [] }, recursion: true, bogus: "dropped" } });
		expect(res?.status).toBe("applied");
		const stored = (await rows("view")).find((v) => v.name === "norm");
		expect(stored.match.sources, "a bare address normalizes to its /32").toEqual(["192.0.2.10/32"]);
		expect(stored.bogus, "a field the schema does not declare is dropped").toBeUndefined();
		const others = (await rows("view")).filter((v) => v.name !== "norm").map((v) => v.order ?? 0);
		expect(stored.order, "create defaults order to the highest stored order + 10").toBe(Math.max(...others) + 10);
	});
});

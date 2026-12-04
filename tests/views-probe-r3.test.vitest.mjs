/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views-probe-r3.test.vitest.mjs
 */

/**
 * @fileoverview The r3 round's composed probes (CLDMV/digby#15, the views-v5a r2 review's Q1–Q6 turned into
 * committed tests). Each asserts the CORRECT behaviour; on the round's base (e61d599) the behaviour is broken, so
 * these ran red first. Q2's pointer-drop swallow is NOT drivable from the page — the primitive's no-op check drops
 * a real move whose DOM target equals the row's stale build-time index before onMove ever fires — so that case is
 * PENDING on the rummage primitive fix (CLDMV/rummage#1236); the keyboard and page-side drop handling this round
 * lands is fully pinned here.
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

	it.skip("Q2b a pointer drop whose DOM target equals the row's stale build-time index is NOT swallowed", () => {
		// PENDING on the rummage primitive fix (CLDMV/rummage#1236): sortable-list's drop no-op check compares the
		// DOM target with the index captured at build time, so after the page's in-place patch a real drop can be
		// silently dropped before onMove fires. Unfixable from the page — the primitive needs a keyed update; the
		// page-side handling (key + target.index) is in place and pinned by the pure tests.
	});

	it("Q3 a refused default pick shows on the picker (the mounted record banner)", async () => {
		const before = (await rows("view-default"))[0]?.view;
		const select = page.querySelector("[data-testid='views-default-picker'] .hui-select__control, [data-testid='views-default-picker'] [role='combobox']");
		select.click();
		await pickOption("lan");
		await sleep(2500);
		await r.catchUp();
		const picker = page.querySelector("[data-testid='views-default-picker']");
		// The refusal's mechanism: the server reverts the write, and the singleton's record carries the reverted
		// action state — poll it, so the pin fails when the refusal does NOT happen (the r3 review's finding c:
		// a presence-only check cannot fail on a missing refusal display).
		const reverted = await until(async () => {
			const singleton = (await r.context.data.query("view-default", { scopeId: "" }))[0];
			return singleton?.$action?.state === "reverted" || null;
		});
		expect(reverted, "the server refused the pick and the record shows the revert").toBeTruthy();
		// The refusal's DISPLAY: the banner is bound to the singleton's record; the framework renders
		// "not saved: <reason>" on the revert. Poll its text — the pin fails when the banner shows nothing.
		const bannerText = await until(() => {
			const banner = picker.querySelector(".hui-record-banner");
			const text = banner?.textContent?.trim() ?? "";
			return text.length > 0 ? text : null;
		});
		expect(bannerText, "the banner carries the refusal, not an empty mount").toMatch(/not saved/i);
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

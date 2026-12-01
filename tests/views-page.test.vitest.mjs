/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views-page.test.vitest.mjs
 */

/**
 * @fileoverview The views page on rummage's RENDERER harness (CLDMV/digby#15 §16, the r2 review's required suite):
 * `installTestDom` + `composeTestRenderer` + `r.render("views.main")` — the page as the app runs it, its i18n bundle
 * installed, its data read through the facade's sources. It covers: the stored views listed; create, edit and Save;
 * a reorder writing order in steps of 10; the default picker with and without a singleton; the `*` toggle clearing
 * the sources; the live warnings limited to the editor's codes for the draft; the tester's answer; and — everywhere —
 * no raw i18n keys, no `[object Object]`, `redrawFindings` empty and `unboundDisplays` empty.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { composeTestHost, composeTestRenderer, installTestDom, clearRedrawFindings, settledRedrawFindings, unboundDisplays } from "@cldmv/rummage/testing";
import { UUID } from "@cldmv/rummage/uuid";
import { ANN, ACTIONS, serverDir, zonesDir, FIXTURE } from "./helpers/compose.mjs";
import { createRequire } from "node:module";
import path from "node:path";

const req = createRequire(import.meta.url);
const rummageDir = path.dirname(req.resolve("@cldmv/rummage/package.json"));
const storeDir = path.join(rummageDir, "packages", "rummage-ext-store");
const sqliteDir = path.join(rummageDir, "packages", "rummage-ext-store-driver-sqlite");

/** The stored rows, read straight off the sqlite store (the composed suites' row-level assertions). */
const rows = async (type) => {
	const out = [];
	for (const row of t.storage.raw.prepare(`SELECT id, row_version, data, deleted_at FROM store__records WHERE record_type = ?`).all(type)) {
		if (row.deleted_at !== null) continue;
		out.push({ id: row.id, rowVersion: row.row_version, ...JSON.parse(row.data) });
	}
	return out;
};

const hostApply = async (mutation) => t.as(ANN).invoke("records.apply", { opId: UUID.TB().toString(), ...mutation });

/** Wait for a condition, the reference suites' helper. */
async function until(fn, ms = 8000) {
	const end = Date.now() + ms;
	for (;;) {
		const v = await fn();
		if (v) return v;
		if (Date.now() > end) throw new Error(`timed out waiting for ${fn}`);
		await new Promise((ok) => setTimeout(ok, 25));
	}
}

let dom;
let t;
let r;
let page;

beforeAll(async () => {
	dom = await installTestDom({ url: "http://digby.test/" });
	t = await composeTestHost({ ext: new URL("..", import.meta.url), packages: [storeDir, sqliteDir, serverDir, zonesDir], store: "sqlite", app: "digby", actions: ACTIONS, overrides: { "@cldmv/digby-ext-views": { settings: { privateRanges: { default: FIXTURE } } } } });
	await t.scheduler.run("digby-ext-views.compile.boot"); // seeds SEED_VIEWS, the singleton, and pushes
	r = await composeTestRenderer(t, { identity: ANN, session: "x" });
	page = await r.render("views.main");
}, 300_000);

afterAll(async () => {
	await r?.dispose();
	await t?.close();
	await dom?.uninstall();
});

const openEditor = async (rowName) => {
	// The row's NAME is not a button — find the row by its name element, then click that row's Edit action.
	const nameEl = [...page.querySelectorAll(".views-row__name")].find((n) => n.textContent.trim() === rowName);
	expect(nameEl, `a row named ${rowName}`).toBeTruthy();
	const li = nameEl.closest("li");
	const edit = [...li.querySelectorAll("button")].find((b) => b.textContent.trim() === "Edit");
	expect(edit, `the row's Edit action (${rowName})`).toBeTruthy();
	edit.click();
	return until(() => document.querySelector(".hui-sheet--open"));
};

describe("diagnostics", () => {
	it("the seed is in the store and the page-side invoke answers", async () => {
		const hostList = await t.api.views.list();
		console.log("DIAG host views.list:", JSON.stringify({ views: hostList.views?.length, names: hostList.views?.map((v) => v.name), defaultRow: hostList.defaultRow }));
		try {
			const pageList = await page.ownerDocument.defaultView.host.ext.invoke("views.list");
			console.log("DIAG page-side views.list:", JSON.stringify({ views: pageList?.views?.length, names: pageList?.views?.map((v) => v.name) }));
		} catch (err) {
			console.log("DIAG page-side views.list REFUSED:", err?.code, err?.message);
		}
		expect(hostList.views.length).toBeGreaterThan(0);
	});
});

describe("the views page on the renderer (CLDMV/digby#15 §16)", () => {
	it("the stored views are listed, with no raw i18n keys and no [object Object] anywhere", async () => {
		// The r2 review's P1: without the read path the facade answers only this session's own writes and the
		// list is empty forever — this assertion is the one that reds on e4c43f7 as it stands.
		await until(() => page.textContent.includes("public") && page.textContent.includes("lan"));
		const text = page.textContent;
		for (const name of ["public", "lan", "tailnet"]) expect(text, name).toContain(name);
		expect(text).not.toMatch(/views\.[a-zA-Z]/);
		expect(text).not.toContain("[object Object]");
	});

	it("create, edit and Save: the sheet has a Save button and the write lands", async () => {
		const primary = page.querySelector(".hui-page-head__primary");
		expect(primary, "the header's primary action").toBeTruthy();
		primary.click();
		const sheet = await until(() => document.querySelector(".hui-sheet--open"));
		expect(sheet.querySelector(".hui-sheet__save"), "a Save button (the r2 review's P4)").toBeTruthy();
		const name = sheet.querySelector("[data-testid='views-editor-name'] input") ?? sheet.querySelector("[data-testid='views-editor-name']");
		name.value = "guests";
		name.dispatchEvent(new window.Event("input", { bubbles: true }));
		sheet.querySelector(".hui-sheet__save").click();
		// The write is in flight while the sheet still shows the name — wait for the STORE row.
		await until(async () => (await rows("view")).some((row) => row.name === "guests"));
		expect((await rows("view")).some((row) => row.name === "guests"), `the write landed (the sheet says: ${JSON.stringify((document.querySelector(".hui-sheet--open")?.textContent ?? "").slice(0, 400))})`).toBe(true);
		// Edit: open the row, Save the changed description.
		const editSheet = await openEditor("guests");
		const description = editSheet.querySelector("[data-testid='views-editor-description'] input") ?? editSheet.querySelector("[data-testid='views-editor-description']");
		description.value = "the wifi guests";
		description.dispatchEvent(new window.Event("input", { bubbles: true }));
		editSheet.querySelector(".hui-sheet__save").click();
		await until(async () => (await rows("view")).find((row) => row.name === "guests")?.description === "the wifi guests");
		sheet.close?.("api");
	});

	it("a reorder writes the moved rows' order in steps of 10", async () => {
		const before = (await rows("view")).filter((row) => !row.name.startsWith("(")).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
		expect(before.length).toBeGreaterThan(1);
		const handle = page.querySelectorAll(".hui-sortable__handle")[1]; // the second row's handle
		expect(handle, "a row's drag handle").toBeTruthy();
		handle.focus();
		handle.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
		await until(async () => {
			const after = (await rows("view")).filter((row) => !row.name.startsWith("(")).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
			return after.some((row, i) => row.order !== before[i].order);
		});
		const after = (await rows("view")).filter((row) => !row.name.startsWith("(")).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
		for (const row of after) expect(row.order % 10, `${row.name}'s order is ${JSON.stringify(row.order)}`).toBe(0); // steps of 10
	});

	it("picking the default updates the singleton (DR-3: a singleton is never deleted, so the create path lives in views-page-create.test)", async () => {
		expect((await rows("view-default")).length).toBe(1); // the boot seeded it
		// With publicRecursion off, a private-only view ("lan") is refused as the default (PUBLIC_RECURSION_OFF:
		// the default catches every unmatched client, so a private-only default would classify public clients).
		// Turn recursion on so the private views are legal defaults (the settings surface, as compose-settings does).
		await t.storage.settings.set("digby.views", "publicRecursion", true);
		const select = page.querySelector("[data-testid='views-default-picker'] .hui-select__control, [data-testid='views-default-picker'] [role='combobox']");
		expect(select, "the default picker").toBeTruthy();
		select.click();
		const option = await until(() => [...document.querySelectorAll("[role='option']")].find((n) => n.textContent.trim() === "lan"));
		option.click();
		await until(async () => (await rows("view-default"))[0]?.view === "lan");
		// The next pick updates the same singleton.
		select.click();
		const second = await until(() => [...document.querySelectorAll("[role='option']")].find((n) => n.textContent.trim() === "tailnet"));
		second.click();
		await until(async () => (await rows("view-default"))[0]?.view === "tailnet");
	});

	it("the `*` toggle clears the sources list (the disable waits on the filed rummage gap)", async () => {
		const sheet = await openEditor("lan");
		const list = sheet.querySelector("[data-testid='views-editor-sources']");
		expect(list.textContent).toContain("/");
		const toggle = sheet.querySelector("[data-testid='views-editor-any']");
		toggle.click();
		await until(() => !sheet.querySelector("[data-testid='views-editor-sources']").textContent.includes("/"));
		sheet.close?.("api");
	});

	// The disable waits on the filed rummage gap: until editableList learns `disabled`, the page ships the clear
	// only and never hand-rolls the greying (the gap is named in the page's toggle handler too).
	it.todo("the `*` toggle also disables the sources list while `*` is on — waiting on CLDMV/rummage#1210 (editableList has no disabled mode)");

	it("the live warnings are the editor's codes for the draft, not the store's", async () => {
		const sheet = await openEditor("lan");
		const notice = sheet.querySelector("[data-testid='views-editor-warnings']");
		// The lan draft already recurses; the * toggle (sources ["*"]) is what makes it an OPEN_RESOLVER — a code
		// about the DRAFT. NO_DEFAULT is about the store, and must not show even when the singleton names a gone view.
		const toggle = sheet.querySelector("[data-testid='views-editor-any']");
		toggle.click();
		await until(() => notice.textContent.length > 0);
		expect(notice.textContent).toMatch(/OPEN_RESOLVER|open resolver|recursion/i);
		expect(notice.textContent).not.toMatch(/NO_DEFAULT|no default/i);
		sheet.close?.("api");
	});

	it("the classify tester answers with the classified view", async () => {
		const address = page.querySelector("[data-testid='views-tester-address'] input") ?? page.querySelector("[data-testid='views-tester-address']");
		address.value = "192.0.2.7";
		address.dispatchEvent(new window.Event("input", { bubbles: true }));
		// The run slot is a wrapper div — the button inside is what clicks.
		const run = page.querySelector("[data-testid='views-tester-run'] button") ?? page.querySelector("[data-testid='views-tester-run']");
		run.click();
		// 192.0.2.7 matches no seed source — the DEFAULT view catches it (whichever the singleton names now).
		const expected = (await rows("view-default"))[0]?.view ?? "public";
		try {
			await until(() => page.querySelector("[data-testid='views-tester-result']").textContent.includes(expected));
		} catch (err) {
			throw new Error(`the tester result: ${JSON.stringify(page.querySelector("[data-testid='views-tester-result']")?.textContent ?? null)}`);
		}
		expect(page.querySelector("[data-testid='views-tester-result']").textContent).toContain(expected);
	});

	it("the page patches in place: no redraw findings, no unbound displays, after a write", async () => {
		clearRedrawFindings();
		await hostApply({ recordType: "view", op: "update", id: (await rows("view")).find((row) => row.name === "lan").id, ifRevision: (await rows("view")).find((row) => row.name === "lan").rowVersion, fields: { description: "the office lan" } });
		await r.catchUp();
		expect(await settledRedrawFindings()).toEqual([]);
		expect(unboundDisplays(page)).toEqual([]);
	});
});

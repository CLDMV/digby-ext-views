/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views-page-r4.test.vitest.mjs
 */

/**
 * @fileoverview The views page's round-4 rows on a healthy page (CLDMV/digby#15, the views-v5a r3 review): the `*`
 * toggle disables the sources list and the tester keeps one combobox whose shown value is what Classify sends (F4),
 * the page has no announcer of its own (F5), and the bundle carries `views.description` (F8). The rows that need a
 * failing read are in the `views-page-r4-*` files — one renderer per process.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { UUID } from "@cldmv/rummage/uuid";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createRig, until, names, part } from "./helpers/page-rig.mjs";

let rig;
beforeAll(async () => {
	rig = await createRig();
}, 300_000);
afterAll(() => rig?.close());

describe("the editor and the tester use the primitives' own setters (F4)", () => {
	it("the `*` toggle disables the sources list while it is on, and enables it again when it goes off", async () => {
		const { page } = rig;
		await until(() => names(page).includes("lan"));
		const li = [...page.querySelectorAll(".views-row__name")].find((n) => n.textContent.trim() === "lan").closest("li");
		[...li.querySelectorAll("button")].find((b) => b.textContent.trim() === "Edit").click();
		const sheet = await until(() => document.querySelector(".hui-sheet--open"));
		const list = () => sheet.querySelector("[data-testid='views-editor-sources'] .hui-editable-list");
		expect(list().classList.contains("hui-editable-list--disabled"), "enabled before the toggle").toBe(false);
		sheet.querySelector("[data-testid='views-editor-any']").click();
		await until(() => list()?.classList.contains("hui-editable-list--disabled"));
		expect(list().classList.contains("hui-editable-list--disabled"), "disabled while `*` is on").toBe(true);
		expect(list().querySelector("input").disabled, "the add field is inert").toBe(true);
		expect(list().textContent, "the list still shows the `*`").toContain("*");
		sheet.querySelector("[data-testid='views-editor-any']").click();
		await until(() => !list()?.classList.contains("hui-editable-list--disabled"));
		expect(list().classList.contains("hui-editable-list--disabled"), "enabled again when `*` goes off").toBe(false);
		sheet.close?.("api");
	});

	it("the tester keeps ONE combobox across a listener-set change, its shown value stays, and Classify sends that value", async () => {
		const { page, r, hostApply } = rig;
		const sent = [];
		r.stub("views.classify", (args) => {
			sent.push(args);
			return { view: "public", matched: { by: "default" }, shadowed: [], recursion: false, internal: false, isLan: false, version: 1 };
		});
		await until(() => names(page).length >= 3);
		const slot = part(page, "views-tester-listener");
		const combobox = slot.firstElementChild;
		const input = slot.querySelector("input");
		input.value = "typed-lst";
		input.dispatchEvent(new window.Event("input", { bubbles: true }));
		// A view with a new listener changes the tester's option set.
		await hostApply({ recordType: "view", op: "create", id: UUID.TB().toString(), fields: { name: "guests-r4", match: { sources: ["192.0.2.128/25"], listeners: ["r4-lst"], networks: [] } } });
		await r.catchUp();
		await until(() => names(page).includes("guests-r4"));
		expect(slot.firstElementChild, "the same combobox element — never rebuilt").toBe(combobox);
		expect(slot.querySelector("input").value, "the field still shows what was typed").toBe("typed-lst");
		const address = page.querySelector("[data-testid='views-tester-address'] input") ?? part(page, "views-tester-address");
		address.value = "192.0.2.7";
		address.dispatchEvent(new window.Event("input", { bubbles: true }));
		(part(page, "views-tester-run").querySelector("button") ?? part(page, "views-tester-run")).click();
		await until(() => sent.length > 0);
		expect(sent[0]?.listener, "Classify sends what the field shows").toBe("typed-lst");
	});
});

describe("the page has no announcer of its own (F5)", () => {
	it("main.mjs carries no live region, no onStep and no announcement text of its own", () => {
		const source = readFileSync(fileURLToPath(new URL("../src/view/views/main.mjs", import.meta.url)), "utf8");
		expect(source).not.toContain("hui-sortable__live");
		expect(source).not.toMatch(/\bonStep\b/);
		expect(source).not.toContain("movedAnnouncement");
		const bundle = readFileSync(fileURLToPath(new URL("../i18n/en-us.jsonv", import.meta.url)), "utf8");
		expect(bundle).not.toContain("movedAnnouncement");
	});

	it("a keyboard move is announced once, by the primitive, with the row's name", async () => {
		const { page } = rig;
		await until(() => names(page).length >= 3);
		const mover = names(page)[1];
		const handle = [...page.querySelectorAll(".views-row__name")].find((n) => n.textContent.trim() === mover).closest("li").querySelector(".hui-sortable__handle");
		handle.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
		await until(() => names(page).indexOf(mover) === 0);
		const text = await until(() => [...document.querySelectorAll(".hui-sortable__live")].map((n) => n.textContent).find((x) => x.includes(mover)));
		expect(text, "the live region announces the moved row").toBeTruthy();
		expect(document.querySelectorAll(".hui-sortable__live").length, "one live region in the document").toBe(1);
	});
});

describe("the bundle (F8)", () => {
	it("views.description resolves — the manifest's description is not a raw key", () => {
		const text = rig.r.context.i18n.t("views.description");
		expect(text).not.toBe("views.description");
		expect(text.length).toBeGreaterThan(10);
	});
});

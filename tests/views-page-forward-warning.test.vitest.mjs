/**
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views-page-forward-warning.test.vitest.mjs
 */

/**
 * @fileoverview The editor warns of a forward zone before the save (CLDMV/digby#146): the composed page with zones.
 * `bravo` is internal, recurses and is served, and two zones forward for it; `carol` is served too and has none; `open` recurses for every address and was stored while the public
 * switch was on, so it is held back. The rows are one story.
 */

import { UUID } from "@cldmv/rummage/uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buttonOf, createViewsRig, fourViews, names, part, rowOf, until } from "./helpers/views-rig.mjs";
import { seedFixture } from "./helpers/compose.mjs";

const OFF = "serves no recursion, so it never will";
const HELD = "Digby holds it back";

let rig;
const forward = async (t, name, view) => {
	const answer = await t.api.zones.record.set({ name, kind: "forward", forward: { to: ["10.0.10.53:5353"], views: [view] } });
	if (answer.status !== "applied") throw new Error(`the zone ${name} was not created: ${JSON.stringify(answer)}`);
};
beforeAll(async () => {
	rig = await createViewsRig({
		boot: false,
		before: async ({ t, apply }) => {
			await t.storage.settings.set("digby.zones", "privateRanges", await seedFixture());
			await fourViews({ t, apply });
			// internal with a private source: the one kind of view whose recursion is served with the switch off
			const bravo = (await t.api.views.list()).views.find((row) => row.name === "bravo");
			const narrowed = await apply({ recordType: "view", op: "update", id: bravo.id, fields: { internal: true } });
			if (narrowed.status !== "applied") throw new Error(`the view bravo was not made internal: ${JSON.stringify(narrowed)}`);
			await t.storage.settings.set("digby.views", "publicRecursion", true);
			const answer = await apply({ recordType: "view", op: "create", id: UUID.TB().toString(), fields: { name: "open", order: 50, match: { sources: ["*"], listeners: [], networks: [] }, recursion: true, internal: false, description: null } });
			if (answer.status !== "applied") throw new Error(`the view open was not created: ${JSON.stringify(answer)}`);
			await t.storage.settings.set("digby.views", "publicRecursion", false);
			const carol = (await t.api.views.list()).views.find((row) => row.name === "carol");
			const served = await apply({ recordType: "view", op: "update", id: carol.id, fields: { internal: true, recursion: true } });
			if (served.status !== "applied") throw new Error(`the view carol was not made to recurse: ${JSON.stringify(served)}`);
			await forward(t, "example.net.", "bravo");
			await forward(t, "example.org.", "bravo");
			await forward(t, "example.com.", "open");
		}
	});
	await until(() => names(rig.page).length === 5);
}, 300_000);
afterAll(() => rig?.close());

const sheetOpen = () => document.querySelector(".hui-sheet--open");
const shown = () => (sheetOpen() ? part(document, "views-editor-warnings")?.textContent ?? "" : "");
const close = async () => {
	sheetOpen()?.close?.("api");
	await until(() => !sheetOpen());
};
const open = async (name) => {
	await close();
	buttonOf(rowOf(rig.page, name), "Edit").click();
	await until(sheetOpen);
	await until(() => part(document, "views-editor-name"));
};
const recursion = () => part(document, "views-editor-recursion").querySelector("input").click();
const zones = (text) => ["example.net.", "example.org.", "example.com."].filter((zone) => text.includes(`"${zone}"`));

describe("a forward zone in the editor", () => {
	it("is warned about as soon as recursion is switched off, both of them, and not once it is on again", async () => {
		await open("bravo");
		expect(shown()).not.toContain(OFF);
		expect(shown()).not.toContain(HELD);
		recursion();
		await until(() => shown().includes(OFF));
		expect(shown()).toContain(OFF);
		expect(zones(shown())).toEqual(["example.net.", "example.org."]);
		recursion();
		await until(() => !shown().includes(OFF));
		expect(shown()).not.toContain(OFF);
		expect(shown()).not.toContain(HELD);
	});

	it("is told as held back when the sources make the view so", async () => {
		await open("bravo");
		expect(shown()).not.toContain(HELD);
		part(document, "views-editor-any").click();
		await until(() => shown().includes(HELD));
		expect(shown()).toContain(HELD);
		expect(shown()).not.toContain(OFF);
		expect(zones(shown())).toEqual(["example.net.", "example.org."]);
	});

	it("is told as held back for a view stored so, before and after saving", async () => {
		await open("open");
		await until(() => shown().includes(HELD));
		expect(shown()).toContain(HELD);
		const description = part(document, "views-editor-description");
		const input = description.querySelector("input") ?? description;
		input.value = "for guests";
		input.dispatchEvent(new window.Event("input", { bubbles: true }));
		sheetOpen().querySelector(".hui-sheet__save").click();
		await until(() => !sheetOpen());
		expect(sheetOpen()).toBeFalsy();
		await until(() => rig.rows("view").some((row) => row.description === "for guests"));
		expect(rig.rows("view").some((row) => row.description === "for guests")).toBe(true);
		await rig.r.catchUp();
		await open("open");
		await until(() => shown().includes(HELD));
		expect(shown()).toContain(HELD);
	});

	it("is not spoken of for a view without one, until one is added while the editor is open", async () => {
		await open("carol");
		expect(zones(shown())).toEqual([]);
		await forward(rig.t, "lab.example.net.", "carol");
		await rig.r.catchUp();
		// with recursion on there is no warning of the server's to read the zone from
		recursion();
		await until(() => shown().includes(OFF));
		expect(shown()).toContain('"lab.example.net."');
	});

	it("is not spoken of while zones is off", async () => {
		await close();
		const zonesId = rig.t.hostEvents
			.filter((event) => event.event === "ext:activated")
			.map((event) => event.payload?.id)
			.find((name) => /(^|[.-])zones$/.test(name ?? ""));
		expect((await rig.t.setEnabled(zonesId, false)).ok).toBe(true);
		expect((await rig.t.api.views.check()).forwards).toBeNull();
		const alpha = rig.rows("view").find((row) => row.name === "alpha");
		await rig.apply({ recordType: "view", op: "update", id: alpha.id, fields: { description: "zones are off" } });
		await rig.t.scheduler.run("digby-ext-views.compile.changed");
		await rig.r.catchUp();
		// the page has taken in the answer that has no list
		const loose = () => part(document, "views-loose-warnings")?.textContent ?? "";
		await until(() => loose().includes("zones gave no answer"));
		expect(loose()).toContain("zones gave no answer");
		await open("bravo");
		part(document, "views-editor-any").click();
		// the warning about the held back view shows that the editor has judged the draft
		await until(() => shown().includes("the switch suppresses it"));
		expect(shown()).toContain("the switch suppresses it");
		expect(zones(shown())).toEqual([]);
	});
});

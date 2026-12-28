/**
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views-page-damaged-setting.test.vitest.mjs
 */

/**
 * @fileoverview A view with a setting that can't be used is put right by saving it in the editor, untouched, and is
 * served again (CLDMV/digby#148): the composed page over the real store. The damage is written into the store
 * itself, which is the only way there is to get it.
 */

import { UUID } from "@cldmv/rummage/uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buttonOf, createViewsRig, part, rowOf, until } from "./helpers/views-rig.mjs";

/** [name, what is damaged, what is stored after the save] */
const CASES = [
	["orderly", { order: "70" }, {}],
	["netted", { match: { sources: ["10.0.50.2/32"], listeners: [], networks: ["x"] } }, { match: { sources: ["10.0.50.2/32"], listeners: [], networks: [] } }],
	["recursive", { recursion: "yes" }, { recursion: false }],
	["inner", { internal: 1 }, { internal: false }],
	["moving", { transfers: true }, { transfers: false }],
	["blocked", { blocking: "ads" }, { blocking: null }],
	["described", { description: "a\u0007b" }, { description: "ab" }],
	["both", { recursion: "yes", transfers: true }, { recursion: false, transfers: false }],
	["meshed", { match: { sources: ["10.0.50.9/32"], listeners: [], networks: 5 } }, { match: { sources: ["10.0.50.9/32"], listeners: [], networks: [] } }]
];
const ids = new Map();
const address = (name) => `10.0.50.${[...ids.keys()].indexOf(name) + 1}`;

let rig;
/** Write fields into a stored row past every rule. */
const damage = (t, id, fields) => {
	const { data } = t.storage.raw.prepare(`SELECT data FROM store__records WHERE id = ?`).get(id);
	t.storage.raw.prepare(`UPDATE store__records SET data = ? WHERE id = ?`).run(JSON.stringify({ ...JSON.parse(data), ...fields }), id);
};
beforeAll(async () => {
	// The boot job's own timer may have fired while the views are created. Each test compiles where it needs to.
	rig = await createViewsRig({
		boot: false,
		before: async ({ t, apply }) => {
			for (const name of [...CASES.map(([n]) => n), "healthy", "later", "unlisted", "doubled", "misnamed", "widened"]) {
				const id = UUID.TB().toString();
				ids.set(name, id);
				const answer = await apply({ recordType: "view", op: "create", id, fields: { name, order: ids.size * 10 + 100, match: { sources: [`${address(name)}/32`], listeners: [], networks: [] }, recursion: false, internal: false, description: null } });
				if (answer.status !== "applied") throw new Error(`the view ${name} was not created: ${JSON.stringify(answer)}`);
			}
			for (const [name, fields] of CASES) damage(t, ids.get(name), fields);
			damage(t, ids.get("unlisted"), { match: { sources: "x", listeners: 5, networks: [] } });
			damage(t, ids.get("widened"), { recursion: true }); // public recursion is off, so no write could turn it on
			damage(t, ids.get("misnamed"), { name: "Misnamed", recursion: "yes" });
			damage(t, ids.get("doubled"), { match: { sources: [`${address("doubled")}/32`, address("doubled")], listeners: [], networks: [] } });
		}
	});
	await until(() => rowOf(rig.page, "later"));
}, 300_000);
afterAll(() => rig?.close());

const stored = (name) => rig.rows("view").find((row) => row.name === name);
const shown = () => part(document, "views-editor-warnings")?.textContent ?? "";
const served = async (name) => {
	await rig.t.api.views.compile();
	const snapshot = await rig.t.api.views.snapshot();
	return snapshot.classify(address(name), null).view === name;
};
const open = async (name) => {
	await until(() => !document.querySelector(".hui-sheet--open"));
	buttonOf(rowOf(rig.page, name), "Edit").click();
	const sheet = await until(() => document.querySelector(".hui-sheet--open"));
	await until(() => part(document, "views-editor-name"));
	return sheet;
};
const save = async (sheet) => {
	sheet.querySelector(".hui-sheet__save").click();
	await until(() => !document.querySelector(".hui-sheet--open"));
	await rig.r.catchUp();
};
const SENDS = "Saving sends the values shown in place of what can't be used.";
const CHANGE = "Change what can't be used";

describe("saving a view with a setting that can't be used", () => {
	it.each(CASES)("puts %s right", async (name, _damage, after) => {
		expect(await served(name)).toBe(false);
		const sheet = await open(name);
		await until(() => shown().includes(SENDS));
		expect(shown()).toContain(SENDS);
		await save(sheet);
		await until(() => Object.entries(after).every(([key, value]) => JSON.stringify(stored(name)[key]) === JSON.stringify(value)) && Number.isInteger(stored(name).order));
		expect(stored(name)).toMatchObject(after);
		expect(Number.isInteger(stored(name).order)).toBe(true);
		expect(await served(name)).toBe(true);
	});

	it("lists and puts right a view whose sources and listeners are no lists", async () => {
		const skipped = async () => {
			await rig.t.api.views.compile();
			return (await rig.t.api.views.check()).warnings.some((w) => w.code === "BAD_STORED_VIEW" && w.id === ids.get("unlisted"));
		};
		expect(await skipped()).toBe(true);
		const sheet = await open("unlisted");
		await until(() => shown().includes(SENDS));
		expect(shown()).toContain(SENDS);
		await save(sheet);
		await until(() => Array.isArray(stored("unlisted").match.sources));
		expect(stored("unlisted").match).toEqual({ sources: [], listeners: [], networks: [] });
		expect(await skipped()).toBe(false);
	});

	it("says to change what is shown where that can't be used either", async () => {
		const sheet = await open("doubled");
		await until(() => shown().includes(CHANGE));
		expect(shown()).toContain(CHANGE);
		expect(shown()).not.toContain(SENDS);
		sheet.close?.("api");
	});

	it("says nothing of saving where the name can't be used", async () => {
		const sheet = await open("Misnamed");
		expect(shown()).not.toContain(SENDS);
		expect(shown()).not.toContain(CHANGE);
		sheet.close?.("api");
	});

	it("writes nothing for a healthy view", async () => {
		const before = stored("healthy");
		const sheet = await open("healthy");
		expect(shown()).not.toContain(SENDS);
		await save(sheet);
		expect(rig.outbox()).toEqual([]);
		expect(stored("healthy")).toEqual(before);
	});

	it("says only what is sent where the server refuses it, and the view stays left out", async () => {
		const sheet = await open("widened");
		damage(rig.t, ids.get("widened"), { recursion: "yes" });
		const answer = await rig.apply({ recordType: "view", op: "update", id: ids.get("widened"), fields: { description: "moved" } });
		expect(answer.status).toBe("applied");
		await rig.r.catchUp();
		await until(() => shown().includes(SENDS));
		expect(shown()).toContain(SENDS);
		expect(shown()).not.toContain(CHANGE);
		// Saved offline, so that the list shows the save before the server has judged it.
		const off = () => rowOf(rig.page, "widened").textContent.includes("recursion off");
		expect(off()).toBe(true);
		rig.r.setOnline(false);
		sheet.querySelector(".hui-sheet__save").click();
		await until(() => !off());
		expect(off(), "recursion is sent as shown: on").toBe(false);
		rig.r.setOnline(true);
		await until(off);
		expect(off(), "refused").toBe(true);
		expect(stored("widened")).toMatchObject({ recursion: "yes", description: "moved" });
		expect(await served("widened")).toBe(false);
	});

	it("repairs a value damaged while the editor is open", async () => {
		const sheet = await open("later");
		damage(rig.t, ids.get("later"), { recursion: "yes" });
		// An update over the API of another setting is accepted, and it brings the damaged row to the page.
		const answer = await rig.apply({ recordType: "view", op: "update", id: ids.get("later"), fields: { description: "moved" } });
		expect(answer.status).toBe("applied");
		expect(await served("later")).toBe(false);
		await rig.r.catchUp();
		await until(() => shown().includes(SENDS));
		expect(shown()).toContain(SENDS);
		await save(sheet);
		await until(() => stored("later").recursion === false);
		expect(stored("later")).toMatchObject({ recursion: false, description: "moved" });
		expect(await served("later")).toBe(true);
	});
});

/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views-page-offline-view.test.vitest.mjs
 */

/**
 * @fileoverview Views made while the device is offline, on the real page (CLDMV/digby#128): listed where the server
 * will put them, judged there by the editor, and not written by a move of other rows. The rows are one story: each
 * starts from the list the one before left.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buttonOf, createViewsRig, fourViews, keydown, names, part, rowOf, typeInto, until } from "./helpers/views-rig.mjs";

const TAKEN = "10.0.10.0/26"; // alpha's source
const START = ["alpha", "bravo", "carol", "delta"];

let rig;
beforeAll(async () => {
	rig = await createViewsRig({ boot: false, before: fourViews });
	await until(() => names(rig.page).length === 4);
	rig.r.setOnline(false);
}, 300_000);
afterAll(() => rig?.close());

const sheetOpen = () => document.querySelector(".hui-sheet--open");
const closeSheet = async () => {
	sheetOpen()?.close?.("api");
	await until(() => !sheetOpen());
};
/** Make a view in the editor. */
const add = async (name, source) => {
	await until(() => !sheetOpen());
	buttonOf(rig.page, "Add view").click();
	const sheet = await until(sheetOpen);
	const host = await until(() => part(document, "views-editor-name"));
	typeInto(host.querySelector("input") ?? host, name);
	const sources = await until(() => part(document, "views-editor-sources")?.querySelector("input"));
	sources.focus();
	typeInto(sources, source);
	keydown(sources, "Enter");
	await until(() => part(document, "views-editor-sources").textContent.includes(source));
	sheet.querySelector(".hui-sheet__save").click();
	await until(() => names(rig.page).includes(name));
	await closeSheet();
};
/** What the editor of a listed view warns about. */
const warningsOf = async (name) => {
	await until(() => !sheetOpen());
	buttonOf(rowOf(rig.page, name), "Edit").click();
	await until(sheetOpen);
	const warnings = await until(() => part(document, "views-editor-warnings"));
	await until(() => warnings.textContent.includes("tie"), 2000);
	const text = warnings.textContent;
	await closeSheet();
	return text;
};
/** The device's queued writes, oldest first. */
const queued = () => rig.r.local.sqlite.prepare("SELECT payload FROM data_outbox ORDER BY rowid").all().map((r) => JSON.parse(r.payload));
let ids;
const nameOf = (id) => Object.keys(ids).find((name) => ids[name] === id) ?? rig.rows("view").find((row) => row.id === id)?.name;
/** Press ArrowUp on a row's handle and answer the names of the rows the move's write holds. */
const raise = async (name, expected) => {
	const sent = queued().length;
	const handle = rowOf(rig.page, name).querySelector(".hui-sortable__handle");
	handle.focus();
	keydown(handle, "ArrowUp");
	await until(() => queued().length > sent);
	await until(() => JSON.stringify(names(rig.page)) === JSON.stringify(expected), 2000);
	expect(names(rig.page)).toEqual(expected);
	return queued().at(-1).items.map((item) => nameOf(item.id)).sort();
};

describe("views made offline", () => {
	let before;

	it("are listed last, in the order they were made", async () => {
		await add("zulu", TAKEN); // the names sort against the order of creation
		await add("echo", "10.0.77.0/24");
		await add("mike", "10.0.78.0/24");
		await until(() => queued().length === 3);
		ids = Object.fromEntries(queued().map((write) => [write.fields.name, write.id]));
		expect(names(rig.page)).toEqual([...START, "zulu", "echo", "mike"]);
	});

	it("are judged by the editor where they are listed", async () => {
		before = await warningsOf("zulu");
		expect(before).toContain(`"${TAKEN}" in this view loses an exact tie to "alpha"`);
	});

	it("are not written by a move of other rows", async () => {
		expect(await raise("carol", ["alpha", "carol", "bravo", "delta", "zulu", "echo", "mike"])).toEqual(["bravo", "carol"]);
	});

	it("leave an earlier one where it is when later ones are moved", async () => {
		expect(await raise("mike", ["alpha", "carol", "bravo", "delta", "zulu", "mike", "echo"])).toEqual(["echo", "mike", "zulu"]);
	});

	it("are written with exactly the rows passed when moved", async () => {
		expect(await raise("echo", ["alpha", "carol", "bravo", "delta", "zulu", "echo", "mike"])).toEqual(["echo", "mike"]);
		expect(await raise("echo", ["alpha", "carol", "bravo", "delta", "echo", "zulu", "mike"])).toEqual(["echo", "zulu"]);
		expect(await raise("echo", ["alpha", "carol", "bravo", "echo", "delta", "zulu", "mike"])).toEqual(["delta", "echo"]);
	});

	it("keep their places, and the editor its warnings, once the server has numbered them", async () => {
		const shown = ["alpha", "carol", "bravo", "echo", "delta", "zulu", "mike"];
		rig.r.setOnline(true);
		await until(() => rig.outbox().length === 0);
		await rig.t.scheduler.run("digby-ext-views.compile.changed");
		await rig.r.catchUp();
		expect(rig.outbox()).toEqual([]);
		expect(rig.storedOrder()).toEqual(shown);
		expect(new Set(rig.rows("view").map((row) => row.order)).size).toBe(7);
		await until(() => JSON.stringify(names(rig.page)) === JSON.stringify(shown));
		expect(names(rig.page)).toEqual(shown);
		expect(await warningsOf("zulu")).toBe(before);
	});
});

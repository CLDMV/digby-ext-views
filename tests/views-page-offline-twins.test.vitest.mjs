/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views-page-offline-twins.test.vitest.mjs
 */

/**
 * @fileoverview Views made offline under two stored views that share a number, on the real page (CLDMV/digby#128): a
 * move renumbers the list, and every waiting view is written where it is shown.
 */

import { UUID } from "@cldmv/rummage/uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buttonOf, createViewsRig, keydown, names, part, rowOf, typeInto, until } from "./helpers/views-rig.mjs";

let rig;
const stored = async ({ apply }) => {
	for (const [name, source] of [["alpha", "10.0.20.0/26"], ["bravo", "10.0.20.64/26"]]) {
		const answer = await apply({ recordType: "view", op: "create", id: UUID.TB().toString(), fields: { name, order: 10, match: { sources: [source], listeners: [], networks: [] }, recursion: false, internal: false, description: null } });
		if (answer.status !== "applied") throw new Error(`the view ${name} was not created: ${JSON.stringify(answer)}`);
	}
};
beforeAll(async () => {
	rig = await createViewsRig({ boot: false, before: stored });
	await until(() => names(rig.page).length === 2);
	rig.r.setOnline(false);
}, 300_000);
afterAll(() => rig?.close());

/** Make a view in the editor. */
const add = async (name, source) => {
	await until(() => !document.querySelector(".hui-sheet--open"));
	buttonOf(rig.page, "Add view").click();
	const sheet = await until(() => document.querySelector(".hui-sheet--open"));
	const host = await until(() => part(document, "views-editor-name"));
	typeInto(host.querySelector("input") ?? host, name);
	const sources = await until(() => part(document, "views-editor-sources")?.querySelector("input"));
	sources.focus();
	typeInto(sources, source);
	keydown(sources, "Enter");
	await until(() => part(document, "views-editor-sources").textContent.includes(source));
	sheet.querySelector(".hui-sheet__save").click();
	await until(() => names(rig.page).includes(name));
	sheet.close?.("api");
};
/** The device's queued writes, oldest first. */
const queued = () => rig.r.local.sqlite.prepare("SELECT payload FROM data_outbox ORDER BY rowid").all().map((r) => JSON.parse(r.payload));

describe("views made offline under two that share a number", () => {
	const MOVED = ["alpha", "bravo", "zulu", "mike", "echo"];

	it("are listed last, in the order they were made", async () => {
		await add("zulu", "10.0.77.0/24"); // the names sort against the order of creation
		await add("echo", "10.0.78.0/24");
		await add("mike", "10.0.79.0/24");
		await until(() => queued().length === 3);
		expect(names(rig.page)).toEqual(["alpha", "bravo", "zulu", "echo", "mike"]);
	});

	it("moves the last one up, and stores the list as shown", async () => {
		const handle = rowOf(rig.page, "mike").querySelector(".hui-sortable__handle");
		handle.focus();
		keydown(handle, "ArrowUp");
		await until(() => queued().length === 4);
		await until(() => JSON.stringify(names(rig.page)) === JSON.stringify(MOVED), 2000);
		expect(names(rig.page)).toEqual(MOVED);
		rig.r.setOnline(true);
		await until(() => rig.outbox().length === 0);
		await rig.r.catchUp();
		expect(rig.outbox()).toEqual([]);
		expect(rig.storedOrder()).toEqual(MOVED);
		expect(rig.rows("view").map((row) => row.order).sort((a, b) => a - b)).toEqual([10, 20, 30, 40, 50]);
		expect(names(rig.page)).toEqual(MOVED);
	});
});

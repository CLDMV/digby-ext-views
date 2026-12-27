/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views-page-r5-lock.test.vitest.mjs
 */

/**
 * @fileoverview The first default, picked offline (CLDMV/digby#15 §16): until the server has answered, the picker and
 * every row's Make default are off and the page says why; after that they are on again and the pick is stored.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { UUID } from "@cldmv/rummage/uuid";
import { createViewsRig, fourViews, until, shown, names, part, rowOf, buttonOf, pick, pickerText, pickerOff, makeDefaultButtons, notices, bannerText } from "./helpers/views-rig.mjs";

let rig;
beforeAll(async () => {
	rig = await createViewsRig({ boot: false, before: fourViews });
	await until(() => names(rig.page).length === 4);
}, 300_000);
afterAll(() => rig?.close());

const stored = () => rig.rows("view-default").map((row) => row.view);
const off = () => makeDefaultButtons(rig.page).map((button) => button.disabled);
const addView = (name, source) => rig.apply({ recordType: "view", op: "create", id: UUID.TB().toString(), fields: { name, order: 50, match: { sources: [source], listeners: [], networks: [] }, recursion: false, internal: false, description: null } });

describe("the first default, waiting for the server", () => {
	it("locks the picker and every Make default, and says why", async () => {
		expect(off(), "nothing is off before a pick").toEqual([false, false, false, false]);
		rig.r.setOnline(false);
		await pick(rig.page, "alpha");
		await until(() => pickerOff(rig.page));
		expect(pickerOff(rig.page)).toBe(true);
		expect(off()).toEqual([true, true, true, true]);
		expect(notices(rig.page).join(" ")).toContain("Waiting for the server to accept this default");
		await until(() => rig.outbox().length > 0);
		const queued = rig.outbox().length;
		buttonOf(rowOf(rig.page, "bravo"), "Make default").click();
		await new Promise((ok) => setImmediate(ok)); // a write is queued after an await, not in the click's own tick
		expect(rig.outbox().length, "a second pick writes nothing").toBe(queued);
		expect(pickerText(rig.page)).toBe("alpha");
	});

	it("is still locked when the page is opened again while it waits", async () => {
		rig.r.unmount(rig.page);
		rig.page = await rig.r.render("views.main");
		await until(() => names(rig.page).length === 4 && pickerOff(rig.page));
		expect(pickerOff(rig.page)).toBe(true);
		expect(off()).toEqual([true, true, true, true]);
	});

	it("locks a row added while it waits too, and unlocks everything once the server has accepted the pick", async () => {
		const release = rig.hold(); // back online, with the pick still unanswered
		rig.r.setOnline(true);
		expect((await addView("echo", "10.0.10.224/27")).status).toBe("applied");
		const caughtUp = rig.r.catchUp();
		await until(() => names(rig.page).includes("echo"));
		expect(names(rig.page)).toContain("echo");
		expect(off()).toEqual([true, true, true, true, true]);
		release();
		await caughtUp;
		await until(() => !pickerOff(rig.page) && rig.outbox().length === 0 && notices(rig.page).length === 0);
		expect(stored()).toEqual(["alpha"]);
		expect(pickerOff(rig.page)).toBe(false);
		expect(off()).toEqual([false, false, false, false, false]);
		expect(notices(rig.page)).toEqual([]);
		expect(bannerText(rig.page)).not.toMatch(/Not saved/);
		expect(shown(part(rig.page, "views-notice-local"))).toBe(false);
	});
});

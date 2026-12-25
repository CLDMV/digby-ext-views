/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views-page-loose-warnings.test.vitest.mjs
 */

/**
 * @fileoverview Every warning the check reports is visible on the page (CLDMV/digby#123): those of a listed view on
 * its row, the others above the list, in the check's own words, changed in place.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createViewsRig, names, part, rowOf, until } from "./helpers/views-rig.mjs";
import { CHECK_WARNING_CODES } from "../src/lib/check.mjs";

/** The check's codes, and one it does not have yet: the page shows a warning whatever its code. */
const CODES = [...CHECK_WARNING_CODES, "A_LATER_CODE"];
const EVERY = CODES.flatMap((code) => [
	{ code, message: `of no view ${code}` },
	{ code, view: "gone", message: `of a gone view ${code}` },
	{ code, view: "public", message: `of public ${code}` }
]);
let warnings = EVERY;
const answer = () => ({ id: "check", ok: true, warnings });

let rig;
beforeAll(async () => {
	rig = await createViewsRig({ stub: { "views.check": answer } });
	await until(() => names(rig.page).length >= 3);
}, 300_000);
afterAll(() => rig?.close());

const above = () => [...(part(rig.page, "views-loose-warnings")?.children ?? [])];
/** The texts above the list. Their order is the order they appeared in, which the two first reads decide. */
const texts = () => above().map((node) => node.textContent).sort();
/** Have the page read the check again, with the answer as it is now. */
const reread = async (publicRecursion) => {
	await rig.t.storage.settings.set("digby.views", "publicRecursion", publicRecursion);
	await rig.t.scheduler.run("digby-ext-views.compile.changed");
	await rig.r.catchUp();
};

describe("the page shows every warning", () => {
	it("each code of no listed view above the list, exactly once", async () => {
		await until(() => texts().length === CODES.length * 2);
		const expected = CODES.flatMap((code) => [`of no view ${code}`, `View “gone”: of a gone view ${code}`]);
		expect(texts()).toEqual(expected.sort());
	});

	it("those of a listed view in its row's count", async () => {
		const count = () => [...(rowOf(rig.page, "public")?.querySelectorAll("*") ?? [])].some((node) => node.textContent === String(CODES.length));
		await until(count);
		expect(count(), "a badge with the count").toBe(true);
	});

	it("as alerts, above the list", () => {
		expect(above()[0].getAttribute("role")).toBe("alert");
		const host = part(rig.page, "views-loose-warnings");
		expect(host.compareDocumentPosition(part(rig.page, "views-list")) & window.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	});

	it("keeps the one that stays, adds the new one and drops the rest, in place", async () => {
		const stays = () => above().find((node) => node.textContent === EVERY[0].message);
		const kept = stays();
		warnings = [EVERY[0], { code: "ZONES_UNAVAILABLE", message: "a new one" }, { code: "TOO_MANY", message: "twice" }, { code: "TOO_MANY", message: "twice" }];
		await reread(true);
		await until(() => texts().length === 4);
		expect(texts()).toEqual([EVERY[0].message, "a new one", "twice", "twice"].sort());
		expect(stays(), "the node that stayed").toBe(kept);
	});

	it("shows nothing once the check reports nothing", async () => {
		warnings = [];
		await reread(false);
		await until(() => texts().length === 0);
		expect(texts()).toEqual([]);
	});
});

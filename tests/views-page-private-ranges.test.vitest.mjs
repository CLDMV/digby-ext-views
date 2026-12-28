/**
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views-page-private-ranges.test.vitest.mjs
 */

/**
 * @fileoverview The warnings about the private ranges are in the page's own words (CLDMV/digby#158).
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadJsonv } from "@cldmv/rummage/jsonv";
import { createViewsRig, names, part, until } from "./helpers/views-rig.mjs";
import { looseWords } from "../src/view/views/page.mjs";

const EMPTY = "No address ranges count as home";
const NO_LIST = "can't be used, because what is stored is no list";
const UNREADABLE = "Entry 2 of the address ranges that count as home isn't an address range";

let rig;
beforeAll(async () => {
	rig = await createViewsRig({ before: async ({ t }) => void (await t.storage.settings.set("digby.views", "privateRanges", "none")) });
	await until(() => names(rig.page).length >= 3);
}, 300_000);
afterAll(() => rig?.close());

const loose = () => part(rig.page, "views-loose-warnings")?.textContent ?? "";

describe("the warnings about the private ranges", () => {
	it("say what a list that is none, and an empty table, mean", async () => {
		await until(() => loose().includes(EMPTY));
		expect(loose()).toContain(EMPTY);
		expect(loose()).toContain(NO_LIST);
		expect(loose()).not.toContain("BROAD is not judged");
		expect(loose()).not.toContain("privateRanges is not a list");
	});

	it("name the entry that is no range, counted from 1", async () => {
		await rig.t.storage.settings.set("digby.views", "privateRanges", ["10.0.0.0/8", "nope"]);
		await rig.t.scheduler.run("digby-ext-views.compile.changed");
		await rig.r.catchUp();
		await until(() => loose().includes(UNREADABLE));
		expect(loose()).toContain(UNREADABLE);
		expect(loose()).not.toContain(EMPTY);
	});

	it("have a text for every reason, and the server's message for other codes", async () => {
		const { views } = await loadJsonv(new URL("../i18n/en-us.jsonv", import.meta.url));
		for (const [code, reason] of [["NO_PRIVATE_RANGES", "EMPTY"], ["BAD_PRIVATE_RANGE", "NOT_A_LIST"], ["BAD_PRIVATE_RANGE", "PARSE"], ["BAD_PRIVATE_RANGE", "LIMIT"]]) {
			const words = looseWords({ code, reason, index: 4 });
			expect(words).toEqual({ key: `warning.${code}.${reason}`, values: { entry: 5 } });
			expect(views.warning[`${code}.${reason}`]).toEqual(expect.stringMatching(/\S/));
		}
		expect(looseWords({ code: "NO_DEFAULT" })).toBeNull();
		expect(looseWords({ code: "BAD_PRIVATE_RANGE" }), "no reason given").toBeNull();
		expect(looseWords({ code: "BAD_PRIVATE_RANGE", reason: "A_LATER_REASON", index: 4 })).toBeNull();
	});
});

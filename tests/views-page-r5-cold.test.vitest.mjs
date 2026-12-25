/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views-page-r5-cold.test.vitest.mjs
 */

/**
 * @fileoverview The page first opened offline, on a device that never read the settings (CLDMV/digby#15 §16): it says
 * so, rather than judging drafts by defaults without a word.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createViewsRig, until, notices } from "./helpers/views-rig.mjs";

let rig;
beforeAll(async () => {
	rig = await createViewsRig({ publicRecursion: true, offline: true });
}, 300_000);
afterAll(() => rig?.close());

describe("opened offline with nothing read yet", () => {
	it("says the settings could not be read", async () => {
		await until(() => /settings/.test(notices(rig.page).join(" ")));
		expect(notices(rig.page).join(" ")).toContain("Could not read the settings: offline");
	});
});

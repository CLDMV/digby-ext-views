/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views-page-loose-warnings-unread.test.vitest.mjs
 */

/**
 * @fileoverview While the views have not been read, a warning that names a view is not called a warning of no listed
 * view (CLDMV/digby#123).
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createViewsRig, part, until } from "./helpers/views-rig.mjs";

let rig;
beforeAll(async () => {
	rig = await createViewsRig({
		stub: {
			"views.list": () => {
				throw new Error("refused");
			},
			"views.check": () => ({ id: "check", ok: true, warnings: [{ code: "OPEN_RESOLVER", view: "public", message: "of public" }, { code: "NO_DEFAULT", message: "of no view" }] })
		}
	});
}, 300_000);
afterAll(() => rig?.close());

describe("the views could not be read", () => {
	it("shows only the warnings that name no view", async () => {
		const texts = () => [...(part(rig.page, "views-loose-warnings")?.children ?? [])].map((node) => node.textContent);
		await until(() => texts().length > 0);
		expect(texts()).toEqual(["of no view"]);
	});
});

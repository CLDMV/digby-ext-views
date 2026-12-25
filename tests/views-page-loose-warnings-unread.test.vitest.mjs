/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views-page-loose-warnings-unread.test.vitest.mjs
 */

/**
 * @fileoverview While the views are being read, a warning that names a view is not called a warning of no listed view.
 * Once the read has failed nothing is listed, so it is shown (CLDMV/digby#123).
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createViewsRig, part, until } from "./helpers/views-rig.mjs";

let rig;
const waiting = [];
beforeAll(async () => {
	rig = await createViewsRig({
		stub: {
			"views.list": () => new Promise((_ok, no) => waiting.push(no)),
			"views.check": () => ({ id: "check", ok: true, warnings: [{ code: "OPEN_RESOLVER", view: "public", message: "of public" }, { code: "NO_DEFAULT", message: "of no view" }] })
		}
	});
}, 300_000);
const refuse = () => waiting.splice(0).forEach((no) => no(new Error("refused")));
afterAll(async () => {
	refuse(); // a read that never answers must not hang the teardown
	await rig?.close();
});

const texts = () => [...(part(rig.page, "views-loose-warnings")?.children ?? [])].map((node) => node.textContent);

describe("the views are not read", () => {
	it("shows only the warnings that name no view, while the read waits", async () => {
		await until(() => texts().length > 0);
		expect(texts()).toEqual(["of no view"]);
	});

	it("shows the others too once the read has failed", async () => {
		refuse();
		await until(() => texts().length === 2);
		expect(texts()).toEqual(["of no view", "View “public”: of public"]);
	});
});

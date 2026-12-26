/**
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/compose-settings-unset.test.vitest.mjs
 */

/**
 * @fileoverview An installation where nobody stored `privateRanges` and the app pins none: the check and the compile
 * read the declared default, an empty list, and do not call it damaged.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { composeTestHost } from "@cldmv/rummage/testing";
import { storeDir, sqliteDir, serverDir, ACTIONS } from "./helpers/compose.mjs";

let t;
beforeAll(async () => {
	t = await composeTestHost({ ext: new URL("..", import.meta.url), packages: [storeDir, sqliteDir, serverDir], store: "sqlite", app: "digby", actions: ACTIONS });
	await t.scheduler.run("digby-ext-views.compile.boot");
}, 300_000);
afterAll(() => t?.close());

const ranges = (warnings) => warnings.filter((warning) => warning.code.includes("PRIVATE_RANGE")).map((warning) => warning.code);

describe("private ranges nobody has set", () => {
	it("are an empty list to the check, not a damaged one", async () => {
		expect(ranges((await t.api.views.check()).warnings)).toEqual(["NO_PRIVATE_RANGES"]);
	});

	it("are an empty list to the compile too", async () => {
		expect(ranges((await t.api.views.status()).warnings)).toEqual(["NO_PRIVATE_RANGES"]);
	});
});

/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views-list-rowversion.test.vitest.mjs
 */

/**
 * @fileoverview `views.list` answers the whole stored default row (CLDMV/digby#15 §8.3): a write made from it must
 * carry the row's version, and the page tells an unanswered first default by its absence.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { composeTestHost } from "@cldmv/rummage/testing";
import { storeDir, sqliteDir, serverDir, seedFixture, ANN, ACTIONS } from "./helpers/compose.mjs";

let t;
beforeAll(async () => {
	t = await composeTestHost({ ext: new URL("..", import.meta.url), packages: [storeDir, sqliteDir, serverDir], store: "sqlite", app: "digby", actions: ACTIONS, overrides: { "digby.views": { settings: { privateRanges: { default: await seedFixture() } } } } });
	await t.scheduler.run("digby-ext-views.compile.boot");
}, 300_000);
afterAll(() => t?.close());

describe("views.list's default row", () => {
	it("is the stored row, its rowVersion included", async () => {
		const [stored] = t.storage.raw.prepare(`SELECT id, row_version, data FROM store__records WHERE record_type = 'view-default' AND deleted_at IS NULL`).all();
		const { defaultRow } = await t.as(ANN).invoke("views.list");
		expect(defaultRow).toMatchObject({ ...JSON.parse(stored.data), id: stored.id, rowVersion: stored.row_version });
	});
});

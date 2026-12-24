/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/compose-view-zones-absent.test.vitest.mjs
 *	@Date: 2026-12-23T19:44:23-08:00 (1798083863)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-23T19:44:23-08:00 (1798083863)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview Removing a view in an app without zones (CLDMV/digby#94): nothing can use the view, so the removal goes
 * through. A `zone` record type that another package declares does not count as zones.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { composeTestHost } from "@cldmv/rummage/testing";
import { UUID } from "@cldmv/rummage/uuid";
import { storeDir, sqliteDir, serverDir, seedFixture, ANN, ACTIONS } from "./helpers/compose.mjs";

const uuid = () => UUID.TB().toString();

let t;
let counter = 0;

beforeAll(async () => {
	t = await composeTestHost({
		ext: new URL("..", import.meta.url),
		packages: [storeDir, sqliteDir, serverDir],
		store: "sqlite",
		app: "digby",
		actions: ACTIONS,
		overrides: { "digby.views": { settings: { privateRanges: { default: await seedFixture() } } } }
	});
	await t.scheduler.run("digby-ext-views.compile.boot");
}, 300_000);
afterAll(() => t?.close());

const apply = (mutation) => t.as(ANN).invoke("records.apply", { opId: uuid(), ...mutation });
async function makeView(prefix) {
	const name = `${prefix}-${++counter}`;
	const id = uuid();
	await apply({ recordType: "view", op: "create", id, fields: { name, order: 400 + counter, match: { sources: [], listeners: [], networks: [] }, recursion: false, internal: false, transfers: false, blocking: null, description: null } });
	return { name, id };
}
const remove = (view) => apply({ recordType: "view", op: "delete", id: view.id });

describe("removing a view without zones (CLDMV/digby#94)", () => {
	it("row 8: zones not installed — the removal goes through", async () => {
		const view = await makeView("alone");
		expect((await remove(view)).status).toBe("tombstoned");
	}, 60_000);

	it("row 9: a zone type declared by another package is not zones — the removal goes through", async () => {
		const view = await makeView("foreign");
		let asked = 0;
		const off = t.fault("host.records.declared", {
			answer: (value, [type]) => {
				if (type !== "zone") return value;
				asked++;
				return { type, owner: "other", moduleID: "@example/other", ns: [], decl: {} };
			}
		});
		try {
			expect((await remove(view)).status).toBe("tombstoned");
		} finally {
			off();
		}
		expect(asked).toBeGreaterThan(0);
	}, 60_000);
});

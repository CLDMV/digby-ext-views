/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/compose-machines.test.vitest.mjs
 *	@Date: 2026-12-24T01:31:41-08:00 (1798104701)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-24T01:31:41-08:00 (1798104701)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview `views.list` opened to `machines` (CLDMV/digby#22), composed with the real server and sqlite. The callers
 * are stand-ins (`helpers/machines-standin.mjs`): they carry the names of `machines`, of `networks` and of neither.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { composeTestHost } from "@cldmv/rummage/testing";
import { UUID } from "@cldmv/rummage/uuid";
import { SEED_DEFAULT } from "../src/lib/seed.mjs";
import { storeDir, sqliteDir, serverDir, seedFixture, ANN, ACTIONS } from "./helpers/compose.mjs";
import { writeStandin, removeStandin } from "./helpers/machines-standin.mjs";

/** The code a call was refused with, or null and its value. */
const outcome = (call) =>
	call.then(
		(value) => ({ code: null, value }),
		(err) => ({ code: err?.code ?? String(err), value: null })
	);

describe("the views.list leaf is open to machines (CLDMV/digby#22)", () => {
	const view = "homes";
	const standins = ["machines", "networks", "other"].map((slug) => writeStandin(`@cldmv/digby-ext-${slug}`));
	let t;

	beforeAll(async () => {
		t = await composeTestHost({
			ext: new URL("..", import.meta.url),
			packages: [storeDir, sqliteDir, serverDir, ...standins],
			store: "sqlite",
			app: "digby",
			actions: ACTIONS,
			overrides: { "digby.views": { settings: { privateRanges: { default: await seedFixture() } } } }
		});
		// The seed comes first: the first pass writes the default views only into an empty store, so a view written before
		// it would leave no default. `compile` waits for a pass that starts after this call, and that pass seeds.
		const compiled = t.api.views.compile();
		await t.scheduler.run("digby-ext-views.compile.changed");
		await compiled;
		await t.as(ANN).invoke("records.apply", {
			recordType: "view",
			op: "create",
			id: UUID.TB().toString(),
			fields: { name: view, order: 500, match: { sources: ["10.0.10.0/24"], listeners: [], networks: [] }, recursion: false, internal: false, transfers: false, blocking: null, description: null }
		});
	}, 300_000);
	afterAll(async () => {
		await t?.close();
		for (const dir of standins) removeStandin(dir);
	});

	it("row 1: machines gets the views, the one just made among them, and the name of the default view", async () => {
		const out = await outcome(t.api.machines.list());
		expect(out.code).toBe(null);
		expect(out.value).toEqual(await t.api.views.list());
		expect(out.value.default).toBe(SEED_DEFAULT);
		expect(out.value.views.find((row) => row.name === view)?.match.sources).toEqual(["10.0.10.0/24"]);
	}, 60_000);

	it("row 2: after the default view is changed, the next answer names the new one", async () => {
		const { defaultRow } = await t.api.views.list();
		await t.as(ANN).invoke("records.apply", { recordType: "view-default", op: "update", id: defaultRow.id, fields: { view } });
		const out = await outcome(t.api.machines.list());
		expect(out.code).toBe(null);
		const { id, view: named } = out.value.defaultRow;
		expect({ default: out.value.default, id, named }).toEqual({ default: view, id: defaultRow.id, named: view });
	}, 60_000);

	it("row 3: the same leaf in another package is refused PERMISSION_DENIED", async () => {
		expect((await outcome(t.api.other.list())).code).toBe("PERMISSION_DENIED");
	}, 60_000);

	it("row 4: machines is refused views.classify, views.snapshot and views.removed", async () => {
		const classify = await outcome(t.api.machines.classify({ client: "10.0.10.5" }));
		const snapshot = await outcome(t.api.machines.snapshot());
		const removed = await outcome(t.api.machines.removed([view]));
		expect({ classify: classify.code, snapshot: snapshot.code, removed: removed.code }).toEqual({ classify: "PERMISSION_DENIED", snapshot: "PERMISSION_DENIED", removed: "PERMISSION_DENIED" });
	}, 60_000);

	it("row 5: networks is refused views.list", async () => {
		expect((await outcome(t.api.networks.list())).code).toBe("PERMISSION_DENIED");
	}, 60_000);
});

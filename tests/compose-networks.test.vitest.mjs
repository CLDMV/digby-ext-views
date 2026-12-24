/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/compose-networks.test.vitest.mjs
 *	@Date: 2026-12-23T23:47:26-08:00 (1798098446)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-23T23:47:26-08:00 (1798098446)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview `views.classify` opened to `networks` (CLDMV/digby#19), composed with the real server and sqlite. The
 * callers are stand-ins (`helpers/networks-standin.mjs`): one carries the name `@cldmv/digby-ext-networks`, one does not.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { composeTestHost } from "@cldmv/rummage/testing";
import { UUID } from "@cldmv/rummage/uuid";
import { storeDir, sqliteDir, serverDir, seedFixture, ANN, ACTIONS } from "./helpers/compose.mjs";
import { writeStandin, removeStandin } from "./helpers/networks-standin.mjs";

/** A host running views, the server and `standins`. */
const compose = async (standins = []) =>
	composeTestHost({
		ext: new URL("..", import.meta.url),
		packages: [storeDir, sqliteDir, serverDir, ...standins],
		store: "sqlite",
		app: "digby",
		actions: ACTIONS,
		overrides: { "digby.views": { settings: { privateRanges: { default: await seedFixture() } } } }
	});

/** The code a call was refused with, or null and its value. */
const outcome = (call) =>
	call.then(
		(value) => ({ code: null, value }),
		(err) => ({ code: err?.code ?? String(err), value: null })
	);

describe("the views.classify leaf is open to networks alone (CLDMV/digby#19)", () => {
	const view = "routers";
	const standins = [writeStandin("@cldmv/digby-ext-networks"), writeStandin("@cldmv/digby-ext-other")];
	let t;

	beforeAll(async () => {
		t = await compose(standins);
		await t.as(ANN).invoke("records.apply", {
			recordType: "view",
			op: "create",
			id: UUID.TB().toString(),
			fields: { name: view, order: 500, match: { sources: ["10.0.10.0/24"], listeners: [], networks: [] }, recursion: false, internal: false, transfers: false, blocking: null, description: null }
		});
		// Not the boot job: its own 0 ms timer can fire during the write above, before or without the view. `compile`
		// waits for a pass that starts after this call, so the view is in the snapshot whichever ran first.
		const compiled = t.api.views.compile();
		await t.scheduler.run("digby-ext-views.compile.changed");
		await compiled;
	}, 300_000);
	afterAll(async () => {
		await t?.close();
		for (const dir of standins) removeStandin(dir);
	});

	it("row 1: networks asks for an address of a view and gets that view, with the snapshot's version", async () => {
		const out = await outcome(t.api.networks.classify({ client: "10.0.10.5" }));
		expect(out.code).toBe(null);
		const { version } = await t.api.views.status();
		expect(version).toEqual(expect.any(Number));
		expect({ view: out.value.view, version: out.value.version }).toEqual({ view, version });
	}, 60_000);

	it("row 2: the same leaf in another package is refused PERMISSION_DENIED", async () => {
		expect((await outcome(t.api.other.classify({ client: "10.0.10.5" }))).code).toBe("PERMISSION_DENIED");
	}, 60_000);

	it("row 3: networks is refused views.snapshot and views.removed", async () => {
		const snapshot = await outcome(t.api.networks.snapshot());
		const removed = await outcome(t.api.networks.removed([view]));
		expect({ snapshot: snapshot.code, removed: removed.code }).toEqual({ snapshot: "PERMISSION_DENIED", removed: "PERMISSION_DENIED" });
	}, 60_000);

	it("row 4: an address that is none is answered BAD_ADDRESS", async () => {
		expect((await outcome(t.api.networks.classify({ client: "10.0.10.256" }))).code).toBe("BAD_ADDRESS");
	}, 60_000);
});

describe("views without any package of that name (CLDMV/digby#19)", () => {
	let t;

	beforeAll(async () => {
		t = await compose();
	}, 300_000);
	afterAll(() => t?.close());

	it("row 5: the host starts and views answers its own list", async () => {
		expect(await t.api.views.list()).toMatchObject({ views: expect.any(Array) });
	}, 60_000);
});

/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/compose-findings.test.vitest.mjs
 *	@Date: 2026-12-25T12:09:08-08:00 (1798229348)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-25T12:09:08-08:00 (1798229348)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview `views.findings` opened to `health` alone (CLDMV/digby#18), composed with the real server and sqlite. The
 * callers are stand-ins (`helpers/health-standin.mjs`): one carries the name `@cldmv/digby-ext-health`, one does not.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { composeTestHost } from "@cldmv/rummage/testing";
import { storeDir, sqliteDir, serverDir, seedFixture, ACTIONS } from "./helpers/compose.mjs";
import { writeAsker, removeAsker } from "./helpers/health-standin.mjs";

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

describe("the views.findings leaf is open to health alone (CLDMV/digby#18)", () => {
	const standins = [writeAsker("@cldmv/digby-ext-health"), writeAsker("@cldmv/digby-ext-transfer")];
	let t;

	beforeAll(async () => {
		t = await compose(standins);
		const compiled = t.api.views.compile();
		await t.scheduler.run("digby-ext-views.compile.changed");
		await compiled;
	}, 300_000);
	afterAll(async () => {
		await t?.close();
		for (const dir of standins) removeAsker(dir);
	});

	it("row 16: health gets the list, empty and then with a failed run", async () => {
		expect(await outcome(t.api.health.ask())).toEqual({ code: null, value: [] });
		// The fault stays while health asks: the retries fail too.
		const unwrap = t.fault("host.records.query", { throw: new Error("the store is not ready"), when: (_a, { caller }) => caller === "@cldmv/digby-ext-views" });
		try {
			const pending = t.api.views.compile();
			await t.scheduler.run("digby-ext-views.compile.changed");
			await expect(pending).rejects.toThrow(/not ready/);
			const out = await outcome(t.api.health.ask());
			expect(out.code).toBe(null);
			expect(out.value).toEqual([expect.objectContaining({ code: "views.push", weight: "risk", reason: "compile" })]);
		} finally {
			unwrap();
		}
	}, 60_000);

	it("row 16: the same leaf in another package is refused PERMISSION_DENIED", async () => {
		expect((await outcome(t.api.transfer.ask())).code).toBe("PERMISSION_DENIED");
	}, 60_000);
});

describe("without either of them (CLDMV/digby#18)", () => {
	let t;
	beforeAll(async () => {
		t = await compose();
	}, 300_000);
	afterAll(() => t?.close());

	it("row 16: the host starts, and views answers", async () => {
		expect(await t.api.views.status()).toMatchObject({ id: "status" });
	}, 60_000);
});

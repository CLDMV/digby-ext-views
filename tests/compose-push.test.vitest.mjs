/**
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/compose-push.test.vitest.mjs
 *	@Date: 2026-12-01T00:00:00-08:00
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-01T00:00:00-08:00
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview The push's allow path (CLDMV/digby#15 §17.6 compose-push — S1's grant finally proven against the REAL
 * server): after the boot job the server's pointer holds the frozen snapshot views pushed; a write re-pushes with
 * version + 1; a settings flip re-pushes; a failed push retries the CURRENT snapshot; and a peer extension reading
 * the unpublished snapshot leaf is refused. The pushed `classify` closure answers from a bare `setTimeout` — it is
 * frozen data, not a live call into views.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { composeTestHost } from "@cldmv/rummage/testing";
import { self } from "@cldmv/rummage/runtime";
import { UUID } from "@cldmv/rummage/uuid";
import { storeDir, sqliteDir, serverDir, seedFixture, ANN } from "./helpers/compose.mjs";

let t;
beforeAll(async () => {
	t = await composeTestHost({
		ext: new URL("..", import.meta.url),
		packages: [storeDir, sqliteDir, serverDir],
		store: "sqlite",
		app: "digby",
		actions: { transactions: true, effects: true, queue: true },
		overrides: { "digby.views": { settings: { privateRanges: { default: await seedFixture() } } } }
	});
	await t.scheduler.run("digby-ext-views.compile.boot");
}, 300_000);
afterAll(() => t?.close());

describe("the push lands (§6.5)", () => {
	it("after the boot job, status.push.version equals status.version and the server holds the same frozen snapshot", async () => {
		const status = await t.api.views.status();
		expect(status.push).toMatchObject({ ok: true, version: status.version });
		const local = await t.api.views.snapshot();
		expect(Object.isFrozen(local)).toBe(true);
		// The same frozen object across calls.
		const again = await t.api.views.snapshot();
		expect(again).toBe(local);
		expect(again.classify).toBe(local.classify);
		// The pushed closure answers outside any ext context — from a bare setTimeout.
		const classify = local.classify;
		const out = await new Promise((resolve) => setTimeout(() => resolve(classify("192.0.2.7", null)), 0));
		// 192.0.2.7 sits in the fixture table, so it is LAN; it matches no view's sources, so the default serves it.
		expect(out.view).toBe("public");
		expect(out.isLan).toBe(true);
		// The version the server accepted is the version views pushed: a second set with the same snapshot would
		// answer the same version; the pointer's version is read back through status.push (the server publishes no
		// getter — S1's shape).
		expect(status.push.version).toBe(local.version);
	});

	it("a write → the changed job → a push with version + 1", async () => {
		const before = (await t.api.views.status()).version;
		await t.as(ANN).invoke("records.apply", { recordType: "view", op: "create", id: UUID.TB().toString(), fields: { name: "pushed", order: 500, match: { sources: ["203.0.113.0/24"], listeners: [], networks: [] }, recursion: false, internal: false, transfers: false, blocking: null, description: null } });
		await t.scheduler.run("digby-ext-views.compile.changed");
		const status = await t.api.views.status();
		expect(status.version).toBe(before + 1);
		expect(status.push).toMatchObject({ ok: true, version: before + 1 });
	});

	it("a view-default update → a push (M1)", async () => {
		// The default move needs a NON-recursive target: with the switch off, naming a public-recursive view the
		// default is refused (DR-4 — the default catches every unmatched client), and tailnet IS public-recursive
		// as the about-to-be default (§3.5 condition 3).
		await t.as(ANN).invoke("records.apply", { recordType: "view", op: "create", id: UUID.TB().toString(), fields: { name: "guest", order: 490, match: { sources: ["203.0.113.0/24"], listeners: [], networks: [] }, recursion: false, internal: false, transfers: false, blocking: null, description: null } });
		await t.scheduler.run("digby-ext-views.compile.changed");
		const before = (await t.api.views.status()).version;
		const def = (await t.api.views.list()).defaultRow;
		await t.as(ANN).invoke("records.apply", { recordType: "view-default", op: "update", id: def.id, fields: { view: "guest" } });
		await t.scheduler.run("digby-ext-views.compile.changed");
		const status = await t.api.views.status();
		expect(status.version).toBe(before + 1);
		// Put the default back for the later tests.
		await t.as(ANN).invoke("records.apply", { recordType: "view-default", op: "update", id: def.id, fields: { view: "public" } });
		await t.scheduler.run("digby-ext-views.compile.changed");
	});

	it("a publicRecursion flip through the settings write re-pushes, with recursion false and RECURSION_SUPPRESSED for a stored recursive non-internal view", async () => {
		// A stored recursive non-internal view cannot be created with the switch off — flip the switch on first.
		await t.storage.settings.set("digby.views", "publicRecursion", true);
		await t.scheduler.run("digby-ext-views.compile.changed");
		await t.as(ANN).invoke("records.apply", { recordType: "view", op: "create", id: UUID.TB().toString(), fields: { name: "openrec", order: 450, match: { sources: ["*"], listeners: [], networks: [] }, recursion: true, internal: false, transfers: false, blocking: null, description: null } });
		await t.scheduler.run("digby-ext-views.compile.changed");
		const before = (await t.api.views.status()).version;
		// The flip: effective recursion of a public-recursive view goes off — the fingerprint moves, the push follows.
		await t.storage.settings.set("digby.views", "publicRecursion", false);
		await t.scheduler.run("digby-ext-views.compile.changed");
		const status = await t.api.views.status();
		expect(status.version).toBe(before + 1);
		const snapshot = await t.api.views.snapshot();
		expect(snapshot.views.openrec).toMatchObject({ name: "openrec", recursion: false });
		expect(status.warnings.some((warning) => warning.code === "RECURSION_SUPPRESSED" && warning.view === "openrec")).toBe(true);
	});

	it("t.fault on the push: the snapshot swaps locally and push.ok is false; after the backoff the next tick pushes the current snapshot with no record write", async () => {
		const before = (await t.api.views.status()).version;
		const unwrap = t.fault("server.snapshot.set", { throw: Object.assign(new Error("the server refused"), { code: "BAD_SNAPSHOT" }), when: (_a, { caller }) => caller === "@cldmv/digby-ext-views" });
		try {
			await t.as(ANN).invoke("records.apply", { recordType: "view", op: "create", id: UUID.TB().toString(), fields: { name: "faulty", order: 440, match: { sources: ["203.0.113.0/24"], listeners: [], networks: [] }, recursion: false, internal: false, transfers: false, blocking: null, description: null } });
			await t.scheduler.run("digby-ext-views.compile.changed");
			const status = await t.api.views.status();
			expect(status.version).toBe(before + 1); // the snapshot swapped locally
			expect(status.push).toMatchObject({ ok: false, code: "BAD_SNAPSHOT" });
		} finally {
			unwrap();
		}
		// After the backoff the next tick re-pushes the current snapshot — no record write between. The backoff is
		// 5 s of real clock (the jobs run with the host's now), so wait it out before firing the retry.
		await new Promise((resolve) => setTimeout(resolve, 5_200));
		const writes = (await t.api.views.list()).views.length;
		await t.scheduler.run("digby-ext-views.compile.changed");
		const status = await t.api.views.status();
		expect(status.push.ok).toBe(true);
		expect((await t.api.views.list()).views.length).toBe(writes);
	});

	it("another composed extension calling self.views.snapshot() gets PERMISSION_DENIED — the leaf is unpublished", async () => {
		await expect(t.run(() => self.views.snapshot())).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
	});
});

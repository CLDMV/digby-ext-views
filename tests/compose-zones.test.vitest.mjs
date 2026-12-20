/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/compose-zones.test.vitest.mjs
 *	@Date: 2026-12-01T05:20:08-08:00 (1796131208)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-20T15:09:30-08:00 (1797808170)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview The Z1 grants' ALLOW path (CLDMV/digby#15 §17.6 compose-zones, §17.4): the real zones is composed
 * (which pulls in wire), and views' delete-validate reads zones' `view.references` leaf for real — a referenced view
 * refuses VIEW_IN_USE, a view referenced only by a forward zone is in use, and `check()` reports the store-reference
 * warnings. The remove-specific cases (resolutions, conflicts, dry runs) are V4b's; this file is V4a's share.
 * `t.fault` on the references leaf makes the delete fail as a fault, never silently allowed.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { composeTestHost } from "@cldmv/rummage/testing";
import { self } from "@cldmv/rummage/runtime";
import { UUID } from "@cldmv/rummage/uuid";
import { storeDir, sqliteDir, serverDir, zonesDir, seedFixture, SOA, ANN, ACTIONS } from "./helpers/compose.mjs";

const NS = 2;
const A = 1;

let t;
beforeAll(async () => {
	t = await composeTestHost({
		ext: new URL("..", import.meta.url),
		packages: [storeDir, sqliteDir, serverDir, zonesDir],
		store: "sqlite",
		app: "digby",
		actions: ACTIONS,
		overrides: {
			"digby.views": { settings: { privateRanges: { default: await seedFixture() } } },
			"digby.zones": { settings: { privateRanges: { default: await seedFixture() } } }
		}
	});
	await t.scheduler.run("digby-ext-views.compile.boot");
	// The fixture zones: example.com. with an rrset tagged lan, and forward zone example.net. naming lan.
	const zone = await t.api.zones.record.set({ name: "example.com.", kind: "primary", soa: SOA, defaultTtl: 3600 });
	expect(zone.status).toBe("applied");
	const ns = await t.api.zones.record.set({ zone: "example.com.", name: "example.com.", type: NS, records: [{ target: "ns1.example.com." }] });
	expect(ns.status).toBe("applied");
	const tagged = await t.api.zones.record.set({ zone: "example.com.", name: "www.example.com.", type: A, view: "lan", records: [{ address: "192.0.2.5" }] });
	expect(tagged.status).toBe("applied");
	const forward = await t.api.zones.record.set({ name: "example.net.", kind: "forward", forward: { to: ["192.0.2.53:5353"], views: ["lan"] } });
	expect(forward.status).toBe("applied");
}, 300_000);
afterAll(() => t?.close());

describe("the delete-validate reads zones' references (§3.3, §3.4, §17.4)", () => {
	it("a plain delete of a referenced view is VIEW_IN_USE", async () => {
		const lan = (await t.api.views.list()).views.find((row) => row.name === "lan");
		await expect(t.as(ANN).invoke("records.apply", { recordType: "view", op: "delete", id: lan.id })).rejects.toMatchObject({ code: "VIEW_IN_USE", field: "name" });
	});

	it("a view referenced only by a forward zone is in use (§3.4)", async () => {
		// A view no rrset carries and only example.net.'s forward.views names.
		await t.api.zones.record.set({ name: "example.org.", kind: "forward", forward: { to: ["192.0.2.53:5353"], views: ["forward-only"] } });
		await t.as(ANN).invoke("records.apply", { recordType: "view", op: "create", id: UUID.TB().toString(), fields: { name: "forward-only", order: 300, match: { sources: [], listeners: [], networks: [] }, recursion: false, internal: false, transfers: false, blocking: null, description: null } });
		const only = (await t.api.views.list()).views.find((row) => row.name === "forward-only");
		await expect(t.as(ANN).invoke("records.apply", { recordType: "view", op: "delete", id: only.id })).rejects.toMatchObject({ code: "VIEW_IN_USE", field: "name" });
	});

	it("a batch [update another view, delete lan] is refused VIEW_IN_USE and writes neither (§17.6)", async () => {
		await t.as(ANN).invoke("records.apply", { recordType: "view", op: "create", id: UUID.TB().toString(), fields: { name: "batchmate", order: 320, match: { sources: [], listeners: [], networks: [] }, recursion: false, internal: false, transfers: false, blocking: null, description: null } });
		const { views } = await t.api.views.list();
		const mate = views.find((row) => row.name === "batchmate");
		const lan = views.find((row) => row.name === "lan");
		const before = views.length;
		await expect(
			t.as(ANN).invoke("records.apply", {
				recordType: "view",
				op: "batch",
				items: [
					{ op: "update", id: mate.id, fields: { description: "touched" } },
					{ op: "delete", id: lan.id }
				]
			})
		).rejects.toMatchObject({ code: "VIEW_IN_USE" });
		// All-or-none: the update is rolled back with the refused delete.
		const after = await t.api.views.list();
		expect(after.views).toHaveLength(before);
		expect(after.views.find((row) => row.name === "batchmate").description).toBeNull();
		// Clean the helper view up so the later cases see the fixture shape.
		await t.as(ANN).invoke("records.apply", { recordType: "view", op: "delete", id: mate.id });
	});

	it("a delete of a view zones does not reference succeeds", async () => {
		await t.as(ANN).invoke("records.apply", { recordType: "view", op: "create", id: UUID.TB().toString(), fields: { name: "unreferenced", order: 310, match: { sources: [], listeners: [], networks: [] }, recursion: false, internal: false, transfers: false, blocking: null, description: null } });
		const plain = (await t.api.views.list()).views.find((row) => row.name === "unreferenced");
		await t.as(ANN).invoke("records.apply", { recordType: "view", op: "delete", id: plain.id });
		const after = await t.api.views.list();
		expect(after.views.some((row) => row.name === "unreferenced")).toBe(false);
	});

	it("t.fault on zones.view.references makes the delete fail as a fault — the grant unbound fails closed (§3.3)", async () => {
		const unwrap = t.fault("zones.view.references", { throw: new TypeError("the references leaf is broken"), when: (_a, { caller }) => caller === "@cldmv/digby-ext-views" });
		try {
			const lan = (await t.api.views.list()).views.find((row) => row.name === "lan");
			await expect(t.as(ANN).invoke("records.apply", { recordType: "view", op: "delete", id: lan.id })).rejects.toThrow();
			// The delete did not go through: the referenced view is still live.
			expect((await t.api.views.list()).views.some((row) => row.name === "lan")).toBe(true);
		} finally {
			unwrap();
		}
	});
});

describe("check() reads the store references (§9.2)", () => {
	it("DANGLING_ZONE_VIEW for an rrset tag and a forward.views entry with no live view", async () => {
		await t.api.zones.record.set({ zone: "example.com.", name: "ghost.example.com.", type: A, view: "ghost-tag", records: [{ address: "203.0.113.11" }] });
		await t.api.zones.record.set({ name: "ghost.example.", kind: "forward", forward: { to: ["192.0.2.53:5353"], views: ["ghost-forward"] } });
		const out = await t.api.views.check();
		const dangling = out.warnings.filter((warning) => warning.code === "DANGLING_ZONE_VIEW");
		expect(dangling.map((warning) => warning.view).sort()).toEqual(["ghost-forward", "ghost-tag"]);
	});

	it("FORWARD_VIEW_NO_RECURSION for a recursion-off view named by a forward zone", async () => {
		// The default (public) has recursion off — a forward zone naming it never forwards for it.
		await t.api.zones.record.set({ name: "quiet.example.", kind: "forward", forward: { to: ["192.0.2.53:5353"], views: ["public"] } });
		const out = await t.api.views.check();
		expect(out.warnings.some((warning) => warning.code === "FORWARD_VIEW_NO_RECURSION" && warning.view === "public")).toBe(true);
	});
});

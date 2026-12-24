/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/compose-check-zones-off.test.vitest.mjs
 *	@Date: 2026-12-23T19:58:26-08:00 (1798084706)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-23T19:58:26-08:00 (1798084706)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview `check()` while zones cannot answer (CLDMV/digby#96), with the real zones composed beside the real
 * server, sqlite and transactions. A record names a view that does not exist and a forward zone forwards for a view
 * with recursion off, so the check has something to report when zones answers. With no list from zones it must say
 * that this part was not checked, and keep every other warning.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { composeTestHost } from "@cldmv/rummage/testing";
import { UUID } from "@cldmv/rummage/uuid";
import { storeDir, sqliteDir, serverDir, zonesDir, seedFixture, SOA, ANN, ACTIONS } from "./helpers/compose.mjs";

const A = 1;
const ZONE_CODES = ["DANGLING_ZONE_VIEW", "FORWARD_VIEW_NO_RECURSION"];

let t;
let zonesId;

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
	// A view with no source is reported by the check on its own (UNREACHABLE_VIEW), so there is a warning to keep.
	const fields = { name: "draft", order: 500, match: { sources: [], listeners: [], networks: [] }, recursion: false, internal: false, transfers: false, blocking: null, description: null };
	await t.as(ANN).invoke("records.apply", { opId: UUID.TB().toString(), recordType: "view", op: "create", id: UUID.TB().toString(), fields });
	const set = async (record) => expect((await t.api.zones.record.set(record)).status).toBe("applied");
	await set({ name: "example.com.", kind: "primary", soa: SOA, defaultTtl: 3600 });
	await set({ zone: "example.com.", name: "ghost.example.com.", type: A, view: "ghost-tag", records: [{ address: "10.0.10.11" }] });
	await set({ name: "quiet.example.net.", kind: "forward", forward: { to: ["10.0.10.53:5353"], views: ["public"] } });
	zonesId = t.hostEvents
		.filter((event) => event.event === "ext:activated")
		.map((event) => event.payload?.id)
		.find((name) => /(^|[.-])zones$/.test(name ?? ""));
	expect(zonesId, "the id zones activated under").toBeTypeOf("string");
}, 300_000);
afterAll(() => t?.close());

const codes = (out) => out.warnings.map((warning) => warning.code);
const zoneReports = (out) => codes(out).filter((code) => ZONE_CODES.includes(code)).sort();
/** Every warning that is not about what zones answered, or about its not answering. */
const rest = (out) => out.warnings.filter((warning) => ![...ZONE_CODES, "ZONES_UNAVAILABLE"].includes(warning.code));
/** Run `body` with zones switched off, and switch it on again whatever happens. */
async function zonesOff(body) {
	expect((await t.setEnabled(zonesId, false)).ok).toBe(true);
	try {
		return await body();
	} finally {
		expect((await t.setEnabled(zonesId, true)).ok).toBe(true);
	}
}

describe("check() while zones cannot answer (CLDMV/digby#96)", () => {
	it("row 1: zones answers — both zone reports, and no ZONES_UNAVAILABLE", async () => {
		const out = await t.api.views.check();
		expect(zoneReports(out)).toEqual(ZONE_CODES);
		expect(codes(out)).not.toContain("ZONES_UNAVAILABLE");
	}, 60_000);

	it("row 2: zones switched off — one ZONES_UNAVAILABLE, no zone report, every other warning kept, and after it is back as before", async () => {
		const before = await t.api.views.check();
		expect(rest(before).map((warning) => warning.code)).toContain("UNREACHABLE_VIEW");
		const off = await zonesOff(() => t.api.views.check());
		expect({ ok: off.ok, unavailable: codes(off).filter((code) => code === "ZONES_UNAVAILABLE").length, reports: zoneReports(off), rest: rest(off) }).toEqual({ ok: before.ok, unavailable: 1, reports: [], rest: rest(before) });
		expect(await t.api.views.check()).toEqual(before);
	}, 60_000);

	it("row 3: the warning says which part was not checked and why", async () => {
		const off = await zonesOff(() => t.api.views.check());
		const message = off.warnings.find((warning) => warning.code === "ZONES_UNAVAILABLE")?.message ?? "";
		expect(message).toContain("zones gave no answer (it is switched off, not available in this app, blocked, or still starting)");
		expect(message).toContain("the views that zones and forward zones name were not checked");
		expect(message).toContain("Run the check again once zones is running");
	}, 60_000);

	it("row 4: zones answers something that is not a list — ZONES_UNAVAILABLE", async () => {
		const off = t.fault("zones.view.references", { answer: () => undefined, when: (_args, { caller }) => caller === "@cldmv/digby-ext-views" });
		try {
			const out = await t.api.views.check();
			expect(codes(out)).toContain("ZONES_UNAVAILABLE");
			expect(zoneReports(out)).toEqual([]);
		} finally {
			off();
		}
	}, 60_000);

	it("row 5: the call to zones fails — the check fails", async () => {
		const off = t.fault("zones.view.references", { throw: new TypeError("the references leaf is broken"), when: (_args, { caller }) => caller === "@cldmv/digby-ext-views" });
		try {
			await expect(t.api.views.check()).rejects.toThrow();
		} finally {
			off();
		}
	}, 60_000);
});

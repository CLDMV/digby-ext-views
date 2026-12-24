/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/compose-view-zones-off.test.vitest.mjs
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
 * @fileoverview Removing a view while zones cannot answer (CLDMV/digby#94), with the real zones composed beside the real
 * server, sqlite and transactions. A record of example.com. uses one view; with zones switched off or giving no list the
 * removal of any view but the default is refused `ZONES_UNAVAILABLE` and writes nothing, and once zones is back the
 * removal is decided by its answer again.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { composeTestHost } from "@cldmv/rummage/testing";
import { UUID } from "@cldmv/rummage/uuid";
import { storeDir, sqliteDir, serverDir, zonesDir, seedFixture, SOA, ANN, ACTIONS } from "./helpers/compose.mjs";

const A = 1;
const NS = 2;
const uuid = () => UUID.TB().toString();

let t;
let zonesId;
let counter = 0;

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
	expect((await t.api.zones.record.set({ name: "example.com.", kind: "primary", soa: SOA, defaultTtl: 3600 })).status).toBe("applied");
	expect((await t.api.zones.record.set({ zone: "example.com.", name: "example.com.", type: NS, records: [{ target: "ns1.example.com." }] })).status).toBe("applied");
	zonesId = t.hostEvents
		.filter((event) => event.event === "ext:activated")
		.map((event) => event.payload?.id)
		.find((name) => /(^|[.-])zones$/.test(name ?? ""));
	expect(zonesId, "the id zones activated under").toBeTypeOf("string");
}, 300_000);
afterAll(() => t?.close());

const apply = (mutation) => t.as(ANN).invoke("records.apply", { opId: uuid(), ...mutation });
/** The run's outcome: its status, or the refusal's code and field. */
const outcome = (run) =>
	run.then(
		(value) => ({ is: value.status, field: null }),
		(err) => ({ is: err?.code ?? String(err), field: err?.field ?? null })
	);
/** Whether the view's row is live, and its row version: a refused removal must leave both as they were. */
const stored = (id) => {
	const row = t.storage.raw.prepare(`SELECT row_version, deleted_at FROM store__records WHERE record_type = 'view' AND id = ?`).get(id);
	return { live: row.deleted_at === null, rowVersion: row.row_version };
};
const viewFields = (name) => ({ name, order: 400 + counter, match: { sources: [], listeners: [], networks: [] }, recursion: false, internal: false, transfers: false, blocking: null, description: null });
async function makeView(prefix) {
	const name = `${prefix}-${++counter}`;
	const id = uuid();
	await apply({ recordType: "view", op: "create", id, fields: viewFields(name) });
	return { name, id };
}
const removal = (view) => ({ recordType: "view", op: "delete", id: view.id });
/** A record of example.com. in `view`, so zones names the view as used. */
async function useView(view, label) {
	const set = await t.api.zones.record.set({ zone: "example.com.", name: `${label}.example.com.`, type: A, view: view.name, records: [{ address: "10.0.10.10" }] });
	expect(set.status).toBe("applied");
}
/** Run `body` with zones switched off, and switch it on again whatever happens. */
async function zonesOff(body) {
	expect((await t.setEnabled(zonesId, false)).ok).toBe(true);
	try {
		return await body();
	} finally {
		expect((await t.setEnabled(zonesId, true)).ok).toBe(true);
	}
}

describe("removing a view while zones cannot answer (CLDMV/digby#94)", () => {
	it("row 1: zones switched off — a view a record uses is refused ZONES_UNAVAILABLE, and after zones is back it is VIEW_IN_USE", async () => {
		const view = await makeView("used");
		await useView(view, "r1");
		const before = stored(view.id);
		const off = await zonesOff(async () => ({ ...(await outcome(apply(removal(view)))), row: stored(view.id) }));
		expect(off).toEqual({ is: "ZONES_UNAVAILABLE", field: "name", row: before });
		expect(await outcome(apply(removal(view)))).toEqual({ is: "VIEW_IN_USE", field: "name" });
		expect(stored(view.id)).toEqual(before);
	}, 60_000);

	it("row 2: zones switched off — an unused view is refused too, and is removed once zones is back", async () => {
		const view = await makeView("unused");
		const before = stored(view.id);
		const off = await zonesOff(async () => ({ ...(await outcome(apply(removal(view)))), row: stored(view.id) }));
		expect(off).toEqual({ is: "ZONES_UNAVAILABLE", field: "name", row: before });
		expect((await apply(removal(view))).status).toBe("tombstoned");
		expect(stored(view.id).live).toBe(false);
	}, 60_000);

	it("row 3: the message names the view, says why and says what to do", async () => {
		const view = await makeView("message");
		const message = await zonesOff(() =>
			apply(removal(view)).then(
				() => "removed",
				(err) => err.message
			)
		);
		expect(message).toContain(`"${view.name}" cannot be removed now`);
		expect(message).toContain("zones gave no answer");
		expect(message).toContain("If zones is switched off, switch it on; remove the view again once zones is running");
	}, 60_000);

	it("row 4: zones switched off — a batch that removes a view writes none of its items", async () => {
		const mate = await makeView("mate");
		const gone = await makeView("gone");
		const before = [stored(mate.id), stored(gone.id)];
		const off = await zonesOff(async () => ({
			is: (await outcome(apply({ recordType: "view", op: "batch", items: [{ op: "update", id: mate.id, fields: { description: "touched" } }, { op: "delete", id: gone.id }] }))).is,
			rows: [stored(mate.id), stored(gone.id)]
		}));
		expect(off).toEqual({ is: "ZONES_UNAVAILABLE", rows: before });
	}, 60_000);

	it("row 5: zones switched off — the default view is still DEFAULT_DELETE, and a view can still be changed", async () => {
		const view = await makeView("edit");
		const { views, default: defaultName } = await t.api.views.list();
		const chosen = views.find((row) => row.name === defaultName);
		const off = await zonesOff(async () => ({
			removal: (await outcome(apply(removal(chosen)))).is,
			update: (await outcome(apply({ recordType: "view", op: "update", id: view.id, fields: { description: "changed with zones off" } }))).is
		}));
		expect(off).toEqual({ removal: "DEFAULT_DELETE", update: "applied" });
	}, 60_000);

	it("row 6: zones answers something that is not a list — refused ZONES_UNAVAILABLE, nothing written", async () => {
		const view = await makeView("silent");
		const before = stored(view.id);
		const off = t.fault("zones.view.references", { answer: () => undefined, when: (_args, { caller }) => caller === "@cldmv/digby-ext-views" });
		try {
			expect(await outcome(apply(removal(view)))).toEqual({ is: "ZONES_UNAVAILABLE", field: "name" });
		} finally {
			off();
		}
		expect(stored(view.id)).toEqual(before);
	}, 60_000);

	it("row 7: the call to zones fails — the removal fails and nothing is written", async () => {
		const view = await makeView("broken");
		const before = stored(view.id);
		const off = t.fault("zones.view.references", { throw: new TypeError("the references leaf is broken"), when: (_args, { caller }) => caller === "@cldmv/digby-ext-views" });
		try {
			await expect(apply(removal(view))).rejects.toThrow();
		} finally {
			off();
		}
		expect(stored(view.id)).toEqual(before);
	}, 60_000);
});

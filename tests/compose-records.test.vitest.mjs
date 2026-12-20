/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/compose-records.test.vitest.mjs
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
 * @fileoverview The record types' write path at host standing (CLDMV/digby#15 §17.6 compose-records): the boot job
 * seeds exactly SEED_VIEWS plus the singleton and compiles; a re-run after edits writes nothing; a sample of rules
 * reaches the client as answers with their fields through the real command bus; a batch is all-or-none; and the
 * stored-data cases the validate leaves cannot produce — a row written OUTSIDE validate, straight into the store's
 * `store__records` table through the harness's raw engine handle — surface as the pass's warnings. Composes the real
 * server; the real zones joins in compose-zones.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { composeTestHost } from "@cldmv/rummage/testing";
import { self } from "@cldmv/rummage/runtime";
import { UUID } from "@cldmv/rummage/uuid";
import { SEED_VIEWS, SEED_DEFAULT } from "../src/lib/seed.mjs";
import { storeDir, sqliteDir, serverDir, seedFixture, ANN, ACTIONS } from "./helpers/compose.mjs";

let t;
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

/** Write one `view` row straight into the store, outside validate — the shape only the pass's skip paths can see. */
function storeRow(harness, id, fields) {
	harness.storage.raw.prepare("UPDATE store__records SET data = ? WHERE record_type = 'view' AND id = ?").run(JSON.stringify(fields), id);
}

/** Run ONE compile pass through the compile leaf, deterministically: a raw store write bypasses the record bus, so
 * no mark can be raced safely against the every-job — `compile()` marks dirty and awaits its own pass. Only the
 * transient action restart (the pass's read saw data change before its first write) is retried, with the clock
 * moved past the 5 s backoff the fault set; anything else propagates with what was caught. */
async function compilePass(harness) {
	for (let attempt = 0; attempt < 4; attempt++) {
		try {
			return await harness.api.views.compile(); // { ok, version }
		} catch (err) {
			const transient = typeof err?.message === "string" && /changed before its first write/.test(err.message);
			if (!transient) throw err;
			vi.setSystemTime(Date.now() + 6_000);
		}
	}
	throw new Error("the compile pass kept restart-faulting");
}

const VIEW_FIELDS = (name, order, sources = []) => ({ name, order, match: { sources, listeners: [], networks: [] }, recursion: false, internal: false, transfers: false, blocking: null, description: null });

describe("the boot job seeds, compiles and pushes (§6.6)", () => {
	it("the store holds exactly SEED_VIEWS plus the singleton — full shapes — and the snapshot answers", async () => {
		const { views, default: defaultName, defaultRow } = await t.api.views.list();
		expect(views.map((row) => row.name).sort()).toEqual([...SEED_VIEWS.map((view) => view.name)].sort());
		// Each row's shape fields match the imported seed entry exactly (§17.6), and the singleton names SEED_DEFAULT.
		for (const view of SEED_VIEWS) {
			const row = views.find((candidate) => candidate.name === view.name);
			expect(row, `the seeded row ${view.name}`).toMatchObject({ ...view, match: { ...view.match } });
		}
		expect(defaultName).toBe(SEED_DEFAULT);
		expect(defaultRow).toMatchObject({ view: SEED_DEFAULT });
		const snapshot = await t.api.views.snapshot();
		expect(snapshot).not.toBeNull();
		// 192.0.2.7 sits in the fixture table (LAN) and matches no view's sources — the default serves it.
		expect(snapshot.classify("192.0.2.7", null).view).toBe("public");
		expect(snapshot.classify("192.0.2.7", null).isLan).toBe(true);
		const status = await t.api.views.status();
		expect(status.push).toMatchObject({ ok: true, version: status.version });
	});

	it("firing the boot job again after editing public's description and deleting lan writes nothing", async () => {
		const { views: rows } = await t.api.views.list();
		const lan = rows.find((row) => row.name === "lan");
		const publicRow = rows.find((row) => row.name === "public");
		const before = (await t.api.views.list()).views.length;
		// Edit public's description (a seed the operator touched) and delete lan.
		await t.as(ANN).invoke("records.apply", { recordType: "view", op: "update", id: publicRow.id, fields: { description: "operator edited" } });
		await t.as(ANN).invoke("records.apply", { recordType: "view", op: "delete", id: lan.id });
		// The boot job is a once-job — consumed by beforeAll's run; the changed job runs the same pass.
		await t.scheduler.run("digby-ext-views.compile.changed");
		// The seed is stateless (§6.6): nothing was re-written — lan stays deleted (2 rows left), the edited
		// description stays, and the singleton still names the live public.
		const { views } = await t.api.views.list();
		expect(views).toHaveLength(before - 1);
		expect(views.some((row) => row.name === "lan")).toBe(false);
		expect(views.find((row) => row.name === "public").description).toBe("operator edited");
		// The singleton read AFTER the run: it still names the live public (the seed wrote nothing).
		expect((await t.api.views.list()).defaultRow.view).toBe("public");
	});
});

describe("the rules reach the client as answers with their fields (§17.6)", () => {
	const write = (fields) => t.as(ANN).invoke("records.apply", { recordType: "view", op: "create", id: UUID.TB().toString(), fields });

	it("VR-1 BAD_NAME on an empty name", async () => {
		await expect(write(VIEW_FIELDS(""))).rejects.toMatchObject({ code: "BAD_NAME", field: "name" });
	});

	it("VR-8 BAD_CIDR on a non-CIDR source", async () => {
		await expect(write(VIEW_FIELDS("badcidr", 10, ["192.0.2.999.1/24"]))).rejects.toMatchObject({ code: "BAD_CIDR", field: "match" });
	});

	it("VR-9 BAD_SOURCES on * beside a CIDR", async () => {
		await expect(write({ ...VIEW_FIELDS("badsources", 10), match: { sources: ["*", "192.0.2.0/24"], listeners: [], networks: [] } })).rejects.toMatchObject({ code: "BAD_SOURCES", field: "match" });
	});

	it("VR-21 PUBLIC_RECURSION_OFF on a create with recursion on and internal false", async () => {
		await expect(write({ ...VIEW_FIELDS("openrec", 10), recursion: true })).rejects.toMatchObject({ code: "PUBLIC_RECURSION_OFF", field: "recursion" });
	});

	it("VR-22 DEFAULT_DELETE on deleting the default view", async () => {
		const { views: rows } = await t.api.views.list();
		const publicRow = rows.find((row) => row.name === "public");
		await expect(t.as(ANN).invoke("records.apply", { recordType: "view", op: "delete", id: publicRow.id })).rejects.toMatchObject({ code: "DEFAULT_DELETE", field: "name" });
	});

	it("DR-2 DEFAULT_EXISTS on a second view-default create", async () => {
		await expect(t.as(ANN).invoke("records.apply", { recordType: "view-default", op: "create", id: UUID.TB().toString(), fields: { key: "default", view: "tailnet" } })).rejects.toMatchObject({ code: "DEFAULT_EXISTS", field: "key" });
	});

	it("DR-3 VIEW_NOT_FOUND on naming a view that is not stored", async () => {
		const def = (await t.api.views.list()).defaultRow;
		await expect(t.as(ANN).invoke("records.apply", { recordType: "view-default", op: "update", id: def.id, fields: { view: "nosuch" } })).rejects.toMatchObject({ code: "VIEW_NOT_FOUND", field: "view" });
	});

	it("DR-4 PUBLIC_RECURSION_OFF on naming a public-recursive view as the default", async () => {
		// A public-recursive view cannot be created with the switch off — flip the switch on, write one, flip back
		// (the way a settings flip leaves one behind), then try to name it the default.
		await t.storage.settings.set("digby.views", "publicRecursion", true);
		const handopen = UUID.TB().toString();
		await t.as(ANN).invoke("records.apply", { recordType: "view", op: "create", id: handopen, fields: { ...VIEW_FIELDS("handopen", 800, ["*"]), recursion: true } });
		await t.storage.settings.set("digby.views", "publicRecursion", false);
		const def = (await t.api.views.list()).defaultRow;
		await expect(t.as(ANN).invoke("records.apply", { recordType: "view-default", op: "update", id: def.id, fields: { view: "handopen" } })).rejects.toMatchObject({ code: "PUBLIC_RECURSION_OFF", field: "view" });
		// The * view matches every client — delete it so the later cases classify against the seed alone.
		await t.as(ANN).invoke("records.apply", { recordType: "view", op: "delete", id: handopen });
	});

	it("DR-5 DEFAULT_DELETE on deleting the singleton", async () => {
		const def = (await t.api.views.list()).defaultRow;
		await expect(t.as(ANN).invoke("records.apply", { recordType: "view-default", op: "delete", id: def.id })).rejects.toMatchObject({ code: "DEFAULT_DELETE", field: "key" });
	});

	it("a batch whose second item is refused leaves the first unapplied", async () => {
		const before = (await t.api.views.list()).views.length;
		await expect(
			t.as(ANN).invoke("records.apply", {
				recordType: "view",
				op: "batch",
				items: [
					{ op: "create", id: UUID.TB().toString(), fields: VIEW_FIELDS("batchok", 700) },
					{ op: "create", id: UUID.TB().toString(), fields: VIEW_FIELDS("") }
				]
			})
		).rejects.toMatchObject({ code: "BAD_NAME" });
		const after = (await t.api.views.list()).views.length;
		expect(after).toBe(before);
	});
});

describe("the stored-data cases, written outside validate (§17.6)", () => {
	it("a bad source row is skipped with BAD_STORED_VIEW and the others classify as before", async () => {
		const id = UUID.TB().toString();
		await t.as(ANN).invoke("records.apply", { recordType: "view", op: "create", id, fields: VIEW_FIELDS("broken", 600) });
		storeRow(t, id, { ...VIEW_FIELDS("broken", 600), match: { sources: "192.0.2.0/24", listeners: [], networks: [] } });
		await compilePass(t); // the raw write bypasses the bus — run the pass through the compile leaf
		const status = await t.api.views.status();
		expect(status.warnings.some((warning) => warning.code === "BAD_STORED_VIEW" && warning.id === id)).toBe(true);
		const snapshot = await t.api.views.snapshot();
		expect(snapshot.classify("192.0.2.7", null).view).toBe("public"); // the others classify as before
		expect(snapshot.classify("192.0.2.7", null).isLan).toBe(true);
	});

	it("the singleton deleted gives NO_DEFAULT and the fallback", async () => {
		// DR-5 refuses deleting the singleton through the write path — the case is a row deleted OUTSIDE validate:
		// the raw engine deletes the stored row outright.
		t.storage.raw.prepare("DELETE FROM store__records WHERE record_type = 'view-default'").run();
		await compilePass(t); // the raw delete bypasses the bus — run the pass through the compile leaf
		const status = await t.api.views.status();
		expect(status.warnings.some((warning) => warning.code === "NO_DEFAULT")).toBe(true);
		const snapshot = await t.api.views.snapshot();
		expect(snapshot.classify("203.0.113.5", null).view).toBe("(fallback)");
	});

	it("every row bad gives NO_VIEWS", async () => {
		const { views: rows } = await t.api.views.list();
		// Corrupt every row raw — a raw write bypasses the record bus, so the pass is driven through the compile
		// leaf (compilePass) AFTER the last corruption, with no every-job race in between.
		for (const row of rows) storeRow(t, row.id, { ...VIEW_FIELDS("Bad Name", row.order ?? 10) });
		await compilePass(t); // after the last corruption: run the pass through the compile leaf
		const status = await t.api.views.status();
		expect(status.warnings.some((warning) => warning.code === "NO_VIEWS")).toBe(true);
		const snapshot = await t.api.views.snapshot();
		expect(snapshot.classify("192.0.2.7", null).view).toBe("(fallback)");
	});

	it("65 valid rows give 64 kept and one TOO_MANY, with the default kept first even at the highest order", async () => {
		// Clean slate: no singleton is live (the earlier case deleted it outside validate), so every row — the
		// corrupted ones included — deletes plainly; then the seed, 62 more, and the singleton come back.
		for (const row of (await t.api.views.list()).views) {
			await t.run(() => self.host.records.apply({ recordType: "view", op: "delete", id: row.id }));
		}
		await t.run(() => self.host.records.apply({ recordType: "view", op: "batch", items: SEED_VIEWS.map((view) => ({ op: "create", id: UUID.TB().toString(), fields: { ...view, match: { ...view.match } } })) }));
		for (let i = 0; i < 61; i++) {
			await t.run(() => self.host.records.apply({ recordType: "view", op: "create", id: UUID.TB().toString(), fields: VIEW_FIELDS(`extra${String(i).padStart(2, "0")}`, 400 + i) }));
		}
		// The 65th row goes in OUTSIDE validate — VR-19 refuses a create at 64 live rows, which is exactly the
		// store state this case needs (the pass's 64-view budget is what drops it).
		const owner = t.storage.raw.prepare("SELECT owner FROM store__records WHERE record_type = 'view' LIMIT 1").get()?.owner;
		t.storage.raw
			.prepare("INSERT INTO store__records (owner, id, record_type, scope_id, data, created_at, updated_at, row_version, schema_version) VALUES (?, ?, 'view', '', ?, ?, ?, 1, 0)")
			.run(owner, UUID.TB().toString(), JSON.stringify(VIEW_FIELDS("overbudget", 465)), Date.now(), Date.now());
		await t.run(() => self.host.records.apply({ recordType: "view-default", op: "create", id: UUID.TB().toString(), fields: { key: "default", view: "public" } }));
		// Give the default the highest order, so the sort provably keeps it first (§6.4 step 5).
		const publicRow = (await t.api.views.list()).views.find((row) => row.name === "public");
		await t.run(() => self.host.records.apply({ recordType: "view", op: "update", id: publicRow.id, fields: { order: 1_000_000 } }));
		await compilePass(t); // deterministic: the pass through the compile leaf
		const status = await t.api.views.status();
		expect(status.warnings.filter((warning) => warning.code === "TOO_MANY")).toHaveLength(1);
		const snapshot = await t.api.views.snapshot();
		expect(Object.keys(snapshot.views)).toHaveLength(64);
		expect(snapshot.views.public).toBeDefined(); // the default kept first
	});
});

describe("an activate over only bad rows (§17.6)", () => {
	// Its own host, and the boot job is NOT fired in beforeAll: the first pass must be the boot, over a store that
	// holds only rows that fail their shape rules — the fresh-activate shape the case names.
	let t2;
	beforeAll(async () => {
		await t?.close(); // one host per process — the earlier suites are done; close before composing
		t = null;
		t2 = await composeTestHost({
			ext: new URL("..", import.meta.url),
			packages: [storeDir, sqliteDir, serverDir],
			store: "sqlite",
			app: "digby",
			actions: ACTIONS,
			overrides: { "digby.views": { settings: { privateRanges: { default: await seedFixture() } } } }
		});
	}, 300_000);
	afterAll(() => t2?.close());

	it("the first pass skips them all, warns NO_VIEWS, and still pushes the fallback snapshot", async () => {
		const id = UUID.TB().toString();
		await t2.as(ANN).invoke("records.apply", { recordType: "view", op: "create", id, fields: VIEW_FIELDS("broken", 600) });
		storeRow(t2, id, { ...VIEW_FIELDS("broken", 600), match: { sources: "192.0.2.0/24", listeners: [], networks: [] } });
		// DEVIATION from §17.6's "after the boot job": the boot once-job's name is consumed per process (the first
		// host ran it), so the compile leaf drives this host's first pass — the state was cleared at activate, so it
		// seeds, compiles and pushes from scratch, exactly what the boot job would have done.
		await compilePass(t2);
		const status = await t2.api.views.status();
		expect(status.warnings.some((warning) => warning.code === "NO_VIEWS")).toBe(true);
		expect(status.push).toMatchObject({ ok: true, version: 1 });
		const snapshot = await t2.api.views.snapshot();
		expect(snapshot.classify("192.0.2.7", null).view).toBe("(fallback)");
	});
});

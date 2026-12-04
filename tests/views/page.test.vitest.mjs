/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views/page.test.vitest.mjs
 */

/**
 * @fileoverview The views page's pure logic (CLDMV/digby#15 §16, the r2 review's "Coverage and testability"): the
 * functions the page's wiring renders with, pulled out of main.mjs so the pod's vitest harness runs them directly.
 */

import { describe, expect, it } from "vitest";
import { orderedRows, reorderWrites, draftFromRow, changedFields, defaultWrite, noticeState, badgeCodes, warnCount, listenerOptions, testerFields, editorWarnings } from "../../src/view/views/page.mjs";

const row = (over = {}) => ({ id: over.id ?? "r1", name: over.name ?? "lan", order: over.order ?? 10, rowVersion: over.rowVersion ?? 1, match: over.match ?? { sources: ["192.0.2.0/24"], listeners: ["udp-lan"], networks: [] }, recursion: over.recursion ?? false, internal: over.internal ?? false, description: over.description ?? null });

describe("orderedRows (§16's display order)", () => {
	it("sorts by order, then by name", () => {
		const out = orderedRows([row({ id: "b", name: "zulu", order: 10 }), row({ id: "a", name: "alpha", order: 10 }), row({ id: "c", name: "mid", order: 5 })]);
		expect(out.map((r) => r.name)).toEqual(["mid", "alpha", "zulu"]);
	});
});

describe("reorderWrites (§16's steps of 10, the from-row found BY KEY)", () => {
	it("re-steps the rows between the moved row and its new index, only the changed ones", () => {
		const rows = [row({ id: "1", order: 10 }), row({ id: "2", order: 20 }), row({ id: "3", order: 30 })];
		// The primitive's build-time index is never trusted (the r2 review's Q2): the plan finds the row by key.
		expect(reorderWrites(rows, "3", 0)).toEqual([
			{ id: "3", order: 10 },
			{ id: "1", order: 20 },
			{ id: "2", order: 30 }
		]);
	});

	it("a move that changes nothing writes nothing", () => {
		const rows = [row({ id: "1", order: 10 }), row({ id: "2", order: 20 })];
		expect(reorderWrites(rows, "1", 0)).toEqual([]);
	});

	it("an out-of-range target writes nothing", () => {
		expect(reorderWrites([row({ id: "1" })], "1", 5)).toEqual([]);
	});
});

describe("draftFromRow and changedFields (the editor's diff)", () => {
	it("the draft carries the row's fields; a create's draft is empty", () => {
		expect(draftFromRow(row({ description: "x" }))).toMatchObject({ name: "lan", description: "x", recursion: false, internal: false });
		expect(draftFromRow(null)).toMatchObject({ name: "", sources: [], listeners: [] });
	});

	it("changedFields sends only what changed; an empty description stores null", () => {
		const base = row({ description: "the office lan" });
		expect(changedFields(draftFromRow(base), base)).toEqual({});
		const draft = draftFromRow(base);
		draft.description = "";
		expect(changedFields(draft, base)).toEqual({ description: null });
		draft.recursion = true;
		expect(changedFields(draft, base)).toMatchObject({ description: null, recursion: true });
	});

	it("changedFields sends the whole match when a source or listener changed", () => {
		const base = row();
		const draft = draftFromRow(base);
		draft.sources = ["192.0.2.0/25"];
		const fields = changedFields(draft, base);
		expect(fields.match).toMatchObject({ sources: ["192.0.2.0/25"], listeners: ["udp-lan"] });
	});
});

describe("defaultWrite (§16, §8.3)", () => {
	it("updates the singleton when one exists, creates when none does, updates the pending one meanwhile", () => {
		expect(defaultWrite({ id: "d1", view: "lan" }, null, "tailnet")).toEqual({ op: "update", id: "d1", fields: { view: "tailnet" } });
		expect(defaultWrite(null, null, "lan")).toEqual({ op: "create", id: null, fields: { view: "lan" } });
		// The race fix: the first create's minted id is kept and the next pick updates it.
		expect(defaultWrite(null, "pending", "tailnet")).toEqual({ op: "update", id: "pending", fields: { view: "tailnet" } });
	});
});

describe("noticeState, badgeCodes and warnCount (§16)", () => {
	it("the notices follow the status", () => {
		expect(noticeState(null)).toEqual({ fault: false, push: false });
		expect(noticeState({ lastFault: { message: "x" } })).toMatchObject({ fault: true, push: false });
		expect(noticeState({ push: { ok: false } })).toMatchObject({ push: true });
		expect(noticeState({ push: { ok: true, version: 2 } })).toMatchObject({ push: false });
	});

	it("the badges follow the row, the singleton and the check", () => {
		const warnings = [{ code: "RECURSION_SUPPRESSED", view: "lan" }];
		expect(badgeCodes(row(), { view: "lan" }, warnings)).toEqual(["default", "recursion-off", "recursion-suppressed"]);
		expect(badgeCodes(row({ internal: true, recursion: true }), null, [])).toEqual(["internal"]);
	});

	it("the warning count is the row's own", () => {
		const warnings = [{ code: "OPEN_RESOLVER", view: "lan" }, { code: "NO_DEFAULT" }];
		expect(warnCount(row(), warnings)).toBe(1);
	});
});

describe("listenerOptions and testerFields (§16's tester)", () => {
	it("the listener pool is every listener any view names, sorted, distinct", () => {
		expect(listenerOptions([row({ match: { sources: [], listeners: ["udp-lan", "pods"], networks: [] } }), row({ id: "r2", match: { sources: [], listeners: ["udp-dns"], networks: [] } })])).toEqual(["pods", "udp-dns", "udp-lan"]);
	});

	it("the tester's fields carry the answer's shape; the yes/no fields ride as booleans (the page resolves them)", () => {
		const fields = testerFields({ view: "lan", matched: { by: "source", source: "192.0.2.0/24", listener: "udp-lan" }, shadowed: ["guests"], recursion: true, internal: false, isLan: true, version: 3 });
		expect(fields).toEqual([
			{ labelKey: "testerView", value: "lan" },
			{ labelKey: "testerMatchedBy", value: "source" },
			{ labelKey: "testerSource", value: "192.0.2.0/24" },
			{ labelKey: "testerListener", value: "udp-lan" },
			{ labelKey: "testerShadowed", value: "guests" },
			{ labelKey: "testerRecursion", value: true, bool: true },
			{ labelKey: "testerInternal", value: false, bool: true },
			{ labelKey: "testerIsLan", value: true, bool: true },
			{ labelKey: "testerVersion", value: "3" }
		]);
	});
});

describe("editorWarnings (§15.2's editor codes, about the draft only)", () => {
	it("keeps the editor codes about the draft and drops the store-level ones and other views'", () => {
		const warnings = [
			{ code: "OPEN_RESOLVER", view: "lan" },
			{ code: "UNREACHABLE_VIEW", reason: "NO_SOURCES", view: "lan" },
			{ code: "NO_DEFAULT" },
			{ code: "NO_PRIVATE_RANGES" },
			{ code: "TOO_MANY", id: "x" },
			{ code: "OPEN_RESOLVER", view: "tailnet" }
		];
		expect(editorWarnings(warnings, "lan")).toEqual([
			{ code: "OPEN_RESOLVER", view: "lan" },
			{ code: "UNREACHABLE_VIEW", reason: "NO_SOURCES", view: "lan" }
		]);
	});
});

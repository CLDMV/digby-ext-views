/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views/page-r3.test.vitest.mjs
 */

/**
 * @fileoverview The r3 round's pure pins (CLDMV/digby#15, the views-v5a r2 review's should-fixes): the reorder plan
 * looks its from-index up BY KEY (a stale build-time index must be irrelevant — the r2 review's Q2), the editor
 * admits REDUNDANT_SOURCE, a create refuses a taken name, an empty name on create is a reported field message (not
 * a silent no-save), and the SHADOWED_SOURCE warning carries §15.2's own params. The reorder tests drive the by-key
 * signature, so they ran red on the round's base (e61d599), where the plan took an index.
 */

import { describe, expect, it } from "vitest";
import { orderedRows, reorderWrites, EDITOR_WARNING_CODES } from "../../../src/view/views/page.mjs";
import { validateDraft } from "../../../src/view/views/warnings.mjs";
import { checkViews } from "../../../src/lib/check.mjs";

const ROWS = [
	{ id: "a", name: "lan", order: 10, match: { networks: [], sources: ["192.0.2.0/24"], listeners: [] } },
	{ id: "b", name: "tailnet", order: 20, match: { networks: [], sources: ["192.0.2.128/25"], listeners: [] } },
	{ id: "c", name: "public", order: 30, match: { networks: [], sources: ["203.0.113.0/24"], listeners: [] } }
];

describe("the reorder plan looks the from-row up by key (the r2 review's Q2)", () => {
	it("the plan moves THAT row, twice in a row, whatever index the caller believed", () => {
		// First move: public up. The primitive's build-time index would say 2 — the plan must find it by key.
		let writes = reorderWrites(ROWS, "c", 1);
		const afterFirst = applyWrites(ROWS, writes);
		expect(afterFirst.map((r) => r.name)).toEqual(["lan", "public", "tailnet"]);
		// Second move of the SAME key: the row now sits at 1, and the stale belief (2) must not move tailnet.
		writes = reorderWrites(ROWS, "c", 0);
		const afterSecond = applyWrites(ROWS, writes);
		expect(afterSecond.map((r) => r.name), "the same row moves again — the stale index never picks another row").toEqual(["public", "lan", "tailnet"]);
	});

	it("an unknown key plans nothing", () => {
		expect(reorderWrites(ROWS, "nope", 0)).toEqual([]);
	});

	it("only the rows whose order actually changed are written", () => {
		const writes = reorderWrites(ROWS, "c", 1);
		// lan keeps 10; public takes 20; tailnet takes 30 — tailnet's order changes from 20, so two writes.
		expect(writes.map((w) => w.id).sort()).toEqual(["c", "b"]);
	});
});

function applyWrites(rows, writes) {
	const byId = new Map(rows.map((r) => [r.id, { ...r }]));
	for (const w of writes) byId.get(w.id).order = w.order;
	return orderedRows([...byId.values()]);
}

describe("the editor's warning set and field messages (the r2 review's should-fixes)", () => {
	it("REDUNDANT_SOURCE is an editor code (§15.2: a CIDR nested in the same view)", () => {
		expect(EDITOR_WARNING_CODES.has("REDUNDANT_SOURCE"), "the editor must not filter the code its own sheet emits").toBe(true);
	});

	it("an empty name on create is a reported field message, never a silent no-save", () => {
		const field = validateDraft({ name: "", sources: [], listeners: [] }, { name: true });
		expect(field.name).toContainEqual(expect.objectContaining({ code: "REQUIRED_NAME" }));
	});

	it("a create whose name a stored row already holds is refused as taken", () => {
		const field = validateDraft({ name: "lan", sources: [], listeners: [] }, { name: true, taken: true });
		expect(field.name).toContainEqual(expect.objectContaining({ code: "NAME_TAKEN", params: { value: "lan" } }));
	});

	it("an update keeps the row's own name out of the taken check", () => {
		const field = validateDraft({ name: "lan", sources: [], listeners: [] }, { name: false, taken: true });
		expect(field.name, "the row being edited owns its name — no taken refusal from the update path").toEqual([]);
	});

	it("the SHADOWED_SOURCE warning carries §15.2's params (the lost source and the winner)", () => {
		// The classifier emits the shape the bundle's text must name; this pins the emission the i18n params ride.
		const { warnings } = checkViews({
			rows: [
				{ id: "a", name: "lan", order: 10, match: { networks: [], sources: ["192.0.2.0/24"], listeners: [] }, recursion: false, internal: false },
				{ id: "b", name: "lan-old", order: 20, match: { networks: [], sources: ["192.0.2.0/24"], listeners: [] }, recursion: false, internal: false }
			],
			defaultRow: null,
			publicRecursion: false,
			privateRanges: ["192.0.2.0/24"],
			references: null
		});
		const shadowed = warnings.find((w) => w.code === "SHADOWED_SOURCE");
		expect(shadowed, "an exact tie lost inside one table is warned").toBeTruthy();
		expect(shadowed.source).toBe("192.0.2.0/24");
		expect(shadowed.winner).toBe("lan");
	});
});


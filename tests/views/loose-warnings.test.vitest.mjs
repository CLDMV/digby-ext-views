/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views/loose-warnings.test.vitest.mjs
 */

/**
 * @fileoverview The one split of the check's warnings into "of a listed view" and "of no listed view"
 * (CLDMV/digby#123), and the check's own list of the codes it can give.
 */

import { describe, expect, it } from "vitest";
import * as page from "../../src/view/views/page.mjs";
import * as check from "../../src/lib/check.mjs";

const view = (name, over = {}) => ({
	id: `id-${name}`,
	name,
	order: over.order ?? 10,
	match: { sources: over.sources ?? [], listeners: over.listeners ?? [], networks: [] },
	recursion: over.recursion ?? false,
	internal: over.internal ?? false,
	transfers: false,
	blocking: null,
	description: null
});

/** Stores that between them make check give every code it has. */
const SCENARIOS = [
	{ rows: [], privateRanges: "none", publicRecursion: true },
	{ rows: [{ id: "id-bad", name: "Bad" }, ...Array.from({ length: 65 }, (_, i) => view(`v${String(i).padStart(2, "0")}`))] },
	{
		rows: [
			view("wan", { recursion: true }),
			view("abe", { sources: ["10.0.10.0/24"], order: 1 }),
			view("bee", { sources: ["10.0.10.0/24"], order: 2 }),
			view("nest", { sources: ["10.0.0.0/16", "10.0.1.0/24"] }),
			view("six", { sources: ["2001:db8::/48"], listeners: ["udp-lan"] })
		]
	},
	{ rows: [view("open", { recursion: true }), view("inside", { sources: ["*"], internal: true })], defaultRow: { view: "open" }, publicRecursion: true },
	{
		rows: [view("lan")],
		defaultRow: { view: "lan" },
		references: [
			{ view: "gone", zones: ["example.com."], forwards: [] },
			{ view: "lan", zones: [], forwards: ["example.net."] }
		]
	},
	{ rows: [view("lan")], unanswered: true }
];

describe("the check's own list of warning codes", () => {
	it("is what the check gives, no more and no less", () => {
		const given = SCENARIOS.flatMap((input) => check.checkViews({ defaultRow: null, publicRecursion: false, privateRanges: ["10.0.0.0/8"], references: null, ...input }).warnings.map((w) => w.code));
		expect([...new Set(given)].sort()).toEqual([...check.CHECK_WARNING_CODES].sort());
	});
});

describe("splitWarnings: of a listed view, or of none", () => {
	const rows = [view("lan"), view("guest"), { id: "nameless" }, null];
	const warnings = [{ code: "OPEN_RESOLVER", view: "lan" }, { code: "NO_DEFAULT" }, { code: "DANGLING_ZONE_VIEW", view: "gone" }, { code: "TOO_MANY", id: "id-lan" }, { code: "IPV6_ONLY_LISTENER", view: "lan" }];

	it("puts each warning in exactly one place", () => {
		const { ofView, loose } = page.splitWarnings(warnings, rows);
		expect(Object.fromEntries([...ofView].map(([name, list]) => [name, list.map((w) => w.code)]))).toEqual({ lan: ["OPEN_RESOLVER", "IPV6_ONLY_LISTENER"], guest: [] });
		expect(loose.map((w) => w.code)).toEqual(["NO_DEFAULT", "DANGLING_ZONE_VIEW", "TOO_MANY"]);
		expect([...ofView.values()].flat().length + loose.length).toBe(warnings.length);
	});

	it.each([
		["no rows: all are of none", [], 5],
		["rows that are not a list", null, 5]
	])("%s", (_title, among, count) => {
		expect(page.splitWarnings(warnings, among).loose).toHaveLength(count);
	});

	it("takes warnings that are not a list as none", () => {
		expect(page.splitWarnings(undefined, rows).loose).toEqual([]);
	});

	it("a row with no name takes no warning that names no view", () => {
		expect(page.warnCount({ id: "nameless" }, warnings)).toBe(0);
	});

	it("the row's count and badge, and the editor, read the same split", () => {
		const suppressed = [{ code: "RECURSION_SUPPRESSED", view: "lan" }];
		expect(page.warnCount(view("lan"), warnings)).toBe(2);
		expect(page.badgeCodes(view("lan", { recursion: true }), null, suppressed)).toEqual(["recursion-suppressed"]);
		expect(page.editorWarnings(warnings, "lan").map((w) => w.code)).toEqual(["OPEN_RESOLVER", "IPV6_ONLY_LISTENER"]);
	});
});

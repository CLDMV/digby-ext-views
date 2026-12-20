/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/views/check.test.vitest.mjs
 *	@Date: 2026-12-01T03:55:20-08:00 (1796126120)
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
 * @fileoverview The pure check's suite (CLDMV/digby#15 §9.2, §17.5): the stored-data and build warnings and the
 * operation-grade reports, over injected rows. The fixture table is ["192.0.2.0/24", "2001:db8:1::/48"] unless a
 * case says otherwise.
 */

import { describe, expect, it } from "vitest";
import { checkViews } from "../../src/lib/check.mjs";

const row = (over = {}) => ({
	id: over.id ?? `view-${over.name ?? "lan"}`,
	name: over.name ?? "lan",
	order: over.order ?? 10,
	match: { sources: over.sources ?? [], listeners: over.listeners ?? [], networks: [] },
	recursion: over.recursion ?? false,
	internal: over.internal ?? false,
	transfers: false,
	blocking: null,
	description: over.description ?? null
});

const input = (over = {}) => ({
	rows: over.rows ?? [],
	defaultRow: over.defaultRow ?? null,
	publicRecursion: over.publicRecursion ?? false,
	privateRanges: over.privateRanges ?? ["192.0.2.0/24", "2001:db8:1::/48"],
	references: over.references ?? null
});

const codes = (out) => out.warnings.map((w) => w.code);

	it("the entry budget is reachable from stored data: three 1,024×32 rows give one entry-budget TOO_MANY and the default survives (the r2 review's must-fix 1)", () => {
		// entryCount is sources × max(1, listeners) and normalizeStored caps the two SEPARATELY: one stored row can
		// hold 1,024 × 32 = 32,768 entries, so three such rows (98,304) exceed ENTRY_LIMIT (65,536).
		const sources = Array.from({ length: 1024 }, (_, i) => `2001:db8:${(i + 1).toString(16)}::/128`);
		const listeners = Array.from({ length: 32 }, (_, i) => `listener${i}`);
		const row = (name, order) => ({ id: name, name, order, match: { sources: [...sources], listeners: [...listeners], networks: [] }, recursion: false, internal: false, transfers: false, blocking: null, description: null });
		const out = checkViews({ rows: [row("alpha", 10), row("bravo", 20), row("charlie", 30)], defaultRow: { key: "default", view: "alpha" }, publicRecursion: false, privateRanges: [], references: null });
		const budget = out.warnings.filter((warning) => warning.code === "TOO_MANY" && warning.message.includes("65,536"));
		expect(budget).toHaveLength(1);
		expect(budget[0].id).toBe("charlie"); // the drop starts from the end and never takes the default
		expect(out.warnings.some((warning) => warning.code === "TOO_MANY" && warning.id === "alpha")).toBe(false);
		expect(out.warnings.some((warning) => warning.code === "TOO_MANY" && warning.id === "bravo")).toBe(false);
	});

	describe("the stored-data and build warnings", () => {
	it("UNREACHABLE_VIEW NO_SOURCES on a non-default empty view, and none on the default", () => {
		const out = checkViews(input({
			rows: [row({ name: "draft" }), row({ name: "public", order: 100 })],
			defaultRow: { key: "default", view: "public" }
		}));
		expect(out.warnings).toContainEqual(expect.objectContaining({ code: "UNREACHABLE_VIEW", view: "draft", reason: "NO_SOURCES" }));
		expect(out.warnings.some((w) => w.view === "public")).toBe(false);
	});

	it("UNREACHABLE_VIEW ALL_SHADOWED when every entry loses an exact tie", () => {
		const out = checkViews(input({
			rows: [row({ name: "lan", sources: ["192.0.2.0/24"] }), row({ name: "lan-old", order: 15, sources: ["192.0.2.0/24"] })],
			defaultRow: { key: "default", view: "lan" }
		}));
		expect(out.warnings).toContainEqual(expect.objectContaining({ code: "UNREACHABLE_VIEW", view: "lan-old", reason: "ALL_SHADOWED" }));
	});

	it("no SHADOWED_SOURCE for a listener tiebreak; it names the listener inside a listener table", () => {
		const out = checkViews(input({
			rows: [row({ name: "lan" }), row({ name: "lan-dns", order: 12, sources: ["192.0.2.0/24"], listeners: ["udp-dns"] })],
			defaultRow: { key: "default", view: "lan" }
		}));
		expect(out.warnings.some((w) => w.code === "SHADOWED_SOURCE" && w.view === "lan")).toBe(false);
	});

	it("SHADOWED_SOURCE names the winner and the listener in a listener table", () => {
		const out = checkViews(input({
			rows: [row({ name: "lan-dns", order: 12, sources: ["192.0.2.0/24"], listeners: ["udp-dns"] }), row({ name: "lan-dns-old", order: 15, sources: ["192.0.2.0/24"], listeners: ["udp-dns"] })]
		}));
		expect(out.warnings).toContainEqual(expect.objectContaining({ code: "SHADOWED_SOURCE", view: "lan-dns-old", source: "192.0.2.0/24", winner: "lan-dns", listener: "udp-dns" }));
	});

	it("REDUNDANT_SOURCE for a CIDR nested in the same view", () => {
		const out = checkViews(input({ rows: [row({ name: "lan", sources: ["192.0.2.0/24", "192.0.2.53/32"] })] }));
		expect(out.warnings).toContainEqual(expect.objectContaining({ code: "REDUNDANT_SOURCE", view: "lan", source: "192.0.2.53/32", covering: "192.0.2.0/24" }));
	});
});

describe("OPEN_RESOLVER (§9.2)", () => {
	it("a recursive * view with listeners", () => {
		const out = checkViews(input({ rows: [row({ name: "open", recursion: true, sources: ["*"], listeners: ["pods"] })], publicRecursion: true }));
		expect(out.warnings).toContainEqual(expect.objectContaining({ code: "OPEN_RESOLVER", view: "open" }));
	});

	it("a recursive /0 view", () => {
		const out = checkViews(input({ rows: [row({ name: "open", recursion: true, sources: ["0.0.0.0/0"] })], publicRecursion: true }));
		expect(codes(out)).toContain("OPEN_RESOLVER");
	});

	it("a recursive default view", () => {
		const out = checkViews(input({ rows: [row({ name: "public", recursion: true })], defaultRow: { key: "default", view: "public" }, publicRecursion: true }));
		expect(codes(out)).toContain("OPEN_RESOLVER");
	});

	it("a recursive narrow view on a non-default listener is not an open resolver", () => {
		const out = checkViews(input({ rows: [row({ name: "narrow", recursion: true, sources: ["192.0.2.53/32"], listeners: ["pods"] })], publicRecursion: true }));
		expect(codes(out)).not.toContain("OPEN_RESOLVER");
	});
});

describe("INTERNAL_PUBLIC_RANGE (§9.2)", () => {
	it("ANY for *, with §9.2's message", () => {
		const out = checkViews(input({ rows: [row({ name: "lan", internal: true, recursion: true, sources: ["*"] })] }));
		expect(out.warnings).toContainEqual({ code: "INTERNAL_PUBLIC_RANGE", view: "lan", reason: "ANY", message: "every client in this view gets private answers and private zones" });
	});

	it("ANY for an internal default", () => {
		const out = checkViews(input({ rows: [row({ name: "lan", internal: true, recursion: true })], defaultRow: { key: "default", view: "lan" } }));
		expect(out.warnings).toContainEqual(expect.objectContaining({ code: "INTERNAL_PUBLIC_RANGE", view: "lan", reason: "ANY" }));
	});

	it("BROAD for a broad public source against the fixture table", () => {
		const out = checkViews(input({ rows: [row({ name: "lan", internal: true, recursion: true, sources: ["2001:db8:8000::/33"] })] }));
		expect(out.warnings).toContainEqual(expect.objectContaining({ code: "INTERNAL_PUBLIC_RANGE", view: "lan", reason: "BROAD" }));
	});

	it("nothing for a public /28 or a fixture-private range", () => {
		const out = checkViews(input({ rows: [row({ name: "lan", internal: true, recursion: true, sources: ["192.0.2.0/28", "198.51.100.0/24"] })] }));
		expect(codes(out)).not.toContain("INTERNAL_PUBLIC_RANGE");
	});
});

describe("the switch's reports", () => {
	it("RECURSION_SUPPRESSED for a stored recursive non-internal view with the switch off", () => {
		const out = checkViews(input({ rows: [row({ name: "lan", recursion: true })] }));
		expect(out.warnings).toContainEqual(expect.objectContaining({ code: "RECURSION_SUPPRESSED", view: "lan" }));
	});

	it("no RECURSION_SUPPRESSED with the switch on, but PUBLIC_RESOLVER_ENABLED appears", () => {
		const out = checkViews(input({ rows: [row({ name: "lan", recursion: true })], publicRecursion: true }));
		expect(codes(out)).not.toContain("RECURSION_SUPPRESSED");
		expect(codes(out)).toContain("PUBLIC_RESOLVER_ENABLED");
	});

	it("no PUBLIC_RESOLVER_ENABLED with the switch off", () => {
		const out = checkViews(input({ rows: [row({ name: "lan" })] }));
		expect(codes(out)).not.toContain("PUBLIC_RESOLVER_ENABLED");
	});
});

describe("IPV6_ONLY_LISTENER", () => {
	it("a listener view with only IPv6 sources", () => {
		const out = checkViews(input({ rows: [row({ name: "lan", sources: ["2001:db8::/48"], listeners: ["udp-lan"] })] }));
		expect(out.warnings).toContainEqual(expect.objectContaining({ code: "IPV6_ONLY_LISTENER", view: "lan" }));
	});

	it("not for a view with an IPv4 source or no listeners", () => {
		const out = checkViews(input({
			rows: [row({ name: "mixed", sources: ["192.0.2.0/24", "2001:db8::/48"], listeners: ["udp-lan"] }), row({ name: "v6", sources: ["2001:db8::/48"] })]
		}));
		expect(codes(out)).not.toContain("IPV6_ONLY_LISTENER");
	});
});

describe("the zones-reference reports", () => {
	it("DANGLING_ZONE_VIEW for a referenced name with no live view, naming the zone", () => {
		const out = checkViews(input({
			rows: [row({ name: "lan" })],
			references: [{ view: "nosuch", zones: ["example.com."], forwards: [] }]
		}));
		expect(out.warnings).toContainEqual(expect.objectContaining({ code: "DANGLING_ZONE_VIEW", view: "nosuch", zone: "example.com." }));
	});

	it("FORWARD_VIEW_NO_RECURSION for a live view named by a forward zone, with §9.2's message", () => {
		const out = checkViews(input({
			rows: [row({ name: "lan" })],
			references: [{ view: "lan", zones: [], forwards: ["example.net."] }]
		}));
		expect(out.warnings).toContainEqual({ code: "FORWARD_VIEW_NO_RECURSION", view: "lan", zone: "example.net.", message: `zone "example.net." forwards for view "lan", but the view has recursion off, so it never will` });
	});

	it("a live recursive view named by a forward zone is clean", () => {
		const out = checkViews(input({
			rows: [row({ name: "lan", recursion: true })],
			publicRecursion: true,
			references: [{ view: "lan", zones: [], forwards: ["example.net."] }]
		}));
		expect(codes(out)).not.toContain("FORWARD_VIEW_NO_RECURSION");
	});

	it("null references (zones not composed) reports neither", () => {
		const out = checkViews(input({ rows: [row({ name: "lan" }), row({ name: "public", order: 100 })], defaultRow: { key: "default", view: "public" } }));
		expect(codes(out)).not.toContain("DANGLING_ZONE_VIEW");
		expect(codes(out)).not.toContain("FORWARD_VIEW_NO_RECURSION");
	});
});

describe("the private-table reports", () => {
	it("NO_PRIVATE_RANGES with an empty table", () => {
		const out = checkViews(input({ rows: [row({ name: "lan" })], privateRanges: [] }));
		expect(codes(out)).toContain("NO_PRIVATE_RANGES");
	});

	it("BAD_PRIVATE_RANGE NOT_A_LIST for a non-array value", () => {
		const out = checkViews(input({ rows: [row({ name: "lan" })], privateRanges: "192.0.2.0/24" }));
		expect(out.warnings).toContainEqual(expect.objectContaining({ code: "BAD_PRIVATE_RANGE", reason: "NOT_A_LIST" }));
	});

	it("BAD_PRIVATE_RANGE PARSE naming the index", () => {
		const out = checkViews(input({ rows: [row({ name: "lan" })], privateRanges: ["192.0.2.0/24", "nope"] }));
		expect(out.warnings).toContainEqual(expect.objectContaining({ code: "BAD_PRIVATE_RANGE", reason: "PARSE", index: 1 }));
	});
});

describe("the limits and the skips", () => {
	it("a bad stored row is skipped with BAD_STORED_VIEW { id, rule }", () => {
		const bad = { id: "v-bad", name: "LAN", order: 10, match: { sources: [], listeners: [], networks: [] }, recursion: false, internal: false };
		const out = checkViews(input({ rows: [bad, row({ name: "lan" })] }));
		expect(out.warnings).toContainEqual(expect.objectContaining({ code: "BAD_STORED_VIEW", id: "v-bad", rule: "BAD_NAME" }));
	});

	it("more than 64 rows: the default is kept first, the rest by (order, name), and the drops are TOO_MANY", () => {
		const rows = [row({ name: "public", order: 100 })];
		for (let i = 0; i < 70; i++) rows.push(row({ name: `v${String(i).padStart(2, "0")}`, order: i }));
		const out = checkViews(input({ rows, defaultRow: { key: "default", view: "public" } }));
		const drops = out.warnings.filter((w) => w.code === "TOO_MANY");
		expect(drops).toHaveLength(7);
		expect(drops.every((w) => w.id.startsWith("view-v6"))).toBe(true); // the highest orders drop
		expect(out.warnings.some((w) => w.id === "view-public")).toBe(false);
	});

	it("the entry budget drops from the end, never the default", () => {
		// Distinct documentation-range sources with clean host bits: /32 hosts across the three ranges, then /31s.
		const sources = Array.from({ length: 1024 }, (_, i) => {
			const base = ["192.0.2", "198.51.100", "203.0.113"][i % 3];
			const slot = Math.floor(i / 3);
			return slot < 256 ? `${base}.${slot}/32` : `${base}.${(slot - 256) * 2}/31`;
		});
		const rows = [row({ name: "public", order: 100 })];
		for (let i = 0; i < 70; i++) rows.push(row({ name: `v${String(i).padStart(2, "0")}`, order: i, sources, listeners: ["pods"] }));
		const out = checkViews(input({ rows, defaultRow: { key: "default", view: "public" } }));
		expect(out.warnings.some((w) => w.id === "view-public")).toBe(false);
		expect(out.warnings.filter((w) => w.code === "TOO_MANY").length).toBeGreaterThan(0);
	});

	it("a singleton naming no surviving view gives NO_DEFAULT", () => {
		const out = checkViews(input({ rows: [row({ name: "lan" })], defaultRow: { key: "default", view: "ghost" } }));
		expect(codes(out)).toContain("NO_DEFAULT");
	});

	it("a deleted singleton gives NO_DEFAULT and the fallback serves", () => {
		const out = checkViews(input({ rows: [row({ name: "lan" })] }));
		expect(codes(out)).toContain("NO_DEFAULT");
	});

	it("no surviving rows gives NO_VIEWS", () => {
		const bad = { id: "v-bad", name: "LAN", order: 10, match: { sources: [], listeners: [], networks: [] }, recursion: false, internal: false };
		const out = checkViews(input({ rows: [bad] }));
		expect(codes(out)).toContain("NO_VIEWS");
	});

	it("ok is always true in slice 1", () => {
		const out = checkViews(input({ rows: [row({ name: "lan" })], privateRanges: "nope" }));
		expect(out.ok).toBe(true);
	});

	it("every warning carries a message (the r1 review's M4)", () => {
		const rows = [
			row({ name: "lan", recursion: true }),
			row({ name: "open", recursion: true, sources: ["*"], listeners: ["pods"], internal: true, order: 20 }),
			row({ name: "v6", sources: ["2001:db8::/48"], listeners: ["udp-lan"], order: 30 }),
			row({ name: "old", order: 40, sources: ["192.0.2.0/24"] }),
			{ id: "v-bad", name: "LAN", order: 50, match: { sources: [], listeners: [], networks: [] }, recursion: false, internal: false }
		];
		const out = checkViews(input({
			rows,
			publicRecursion: true,
			references: [{ view: "nosuch", zones: ["example.com."], forwards: [] }, { view: "lan", zones: [], forwards: ["example.net."] }]
		}));
		expect(out.warnings.length).toBeGreaterThan(4);
		for (const warning of out.warnings) {
			expect(typeof warning.message, `${warning.code} carries no message`).toBe("string");
			expect(warning.message.length).toBeGreaterThan(0);
		}
	});
});

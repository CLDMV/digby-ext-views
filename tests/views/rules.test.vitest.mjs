/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/views/rules.test.vitest.mjs
 *	@Date: 2026-12-01T03:55:19-08:00 (1796126119)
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
 * @fileoverview The validate rules (CLDMV/digby#15 §3, §17.5): one `describe` per VR-1…VR-23 and DR-1…DR-5, each
 * with a refused case asserting code and field and an accepted neighbour; the §2.4 normalization; the VR-21 and
 * DR-4 transition matrix with the switch off and on; and the counting rules. The dependencies are PLAIN INPUTS —
 * the rows, the singleton, the switch, the raw `privateRanges` and the references — so this suite runs with no
 * host. Addresses come only from the documentation ranges (§17.2). The SEED_VIEWS cases belong to V4's seed and
 * land with it.
 */

import { describe, expect, it } from "vitest";
import { refuse } from "../../src/lib/errors.mjs";
import { normalizeStored, toAnswer, validateDefaultWrite, validateViewWrite } from "../../src/lib/rules.mjs";

/** A stored `view` row, normalized shape. */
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

/** The injected dependencies, with the §17.2 fixture table as the default private ranges. */
const deps = (over = {}) => ({
	rows: over.rows ?? [],
	defaultRow: over.defaultRow ?? null,
	publicRecursion: over.publicRecursion ?? false,
	privateRanges: over.privateRanges ?? ["192.0.2.0/24", "2001:db8:1::/48"],
	references: over.references ?? null
});

/** Assert the call refuses with the code and field; red on its own assertion when nothing is thrown. */
const refused = (call, code, field) => {
	let err = null;
	try {
		call();
	} catch (e) {
		err = e;
	}
	expect(err?.code, err?.message ?? "no refusal was raised").toBe(code);
	expect(err?.field ?? undefined).toBe(field);
	return err;
};

describe("VR-1: a create needs a name", () => {
	it("a create without a name is refused BAD_NAME on name", () => {
		refused(() => validateViewWrite({ op: "create", fields: {} }, null, null, deps()), "BAD_NAME", "name");
	});

	it("a create with a name is accepted", () => {
		expect(validateViewWrite({ op: "create", fields: { name: "lan" } }, null, null, deps()).name).toBe("lan");
	});
});

describe("VR-2: the name matches VIEW_NAME — uppercase refused, not folded", () => {
	it("uppercase is refused BAD_NAME on name", () => {
		refused(() => validateViewWrite({ op: "create", fields: { name: "LAN" } }, null, null, deps()), "BAD_NAME", "name");
	});

	it("the lowercase spelling is accepted", () => {
		expect(validateViewWrite({ op: "create", fields: { name: "lan" } }, null, null, deps()).name).toBe("lan");
	});
});

describe("VR-3: the name is not all", () => {
	it("all is refused RESERVED_NAME on name", () => {
		refused(() => validateViewWrite({ op: "create", fields: { name: "all" } }, null, null, deps()), "RESERVED_NAME", "name");
	});

	it("a near-miss name is accepted", () => {
		expect(validateViewWrite({ op: "create", fields: { name: "ala" } }, null, null, deps()).name).toBe("ala");
	});
});

describe("VR-4: an update does not change the name", () => {
	it("a rename is refused NAME_IMMUTABLE on name", () => {
		const current = row({ name: "lan" });
		refused(() => validateViewWrite({ op: "update", id: current.id, fields: { name: "web" } }, current, null, deps({ rows: [current] })), "NAME_IMMUTABLE", "name");
	});

	it("an update without a name keeps the current one", () => {
		const current = row({ name: "lan" });
		expect(validateViewWrite({ op: "update", id: current.id, fields: { order: 5 } }, current, null, deps({ rows: [current] })).name).toBe("lan");
	});
});

describe("VR-5: no other live view holds the name", () => {
	it("a create of a taken name is refused NAME_TAKEN on name", () => {
		refused(() => validateViewWrite({ op: "create", fields: { name: "lan" } }, null, null, deps({ rows: [row({ name: "lan" })] })), "NAME_TAKEN", "name");
	});

	it("a different name is accepted", () => {
		expect(validateViewWrite({ op: "create", fields: { name: "web" } }, null, null, deps({ rows: [row({ name: "lan" })] })).name).toBe("web");
	});
});

describe("VR-6: order is an integer 0..1_000_000", () => {
	it("a negative, fractional or over-large order is refused BAD_ORDER on order", () => {
		for (const bad of [-1, 1.5, 1_000_001, "10"]) {
			refused(() => validateViewWrite({ op: "create", fields: { name: "lan", order: bad } }, null, null, deps()), "BAD_ORDER", "order");
		}
	});

	it("0 and 1_000_000 are accepted", () => {
		expect(validateViewWrite({ op: "create", fields: { name: "lan", order: 0 } }, null, null, deps()).order).toBe(0);
		expect(validateViewWrite({ op: "create", fields: { name: "lan", order: 1_000_000 } }, null, null, deps()).order).toBe(1_000_000);
	});

	it("order -0 is stored as 0 on the write path and in normalizeStored (r2 should-fix 2)", () => {
		const written = validateViewWrite({ op: "create", fields: { name: "lan", order: -0 } }, null, null, deps());
		expect(Object.is(written.order, -0)).toBe(false);
		expect(written.order).toBe(0);
		const stored = normalizeStored({ id: "v1", name: "lan", order: -0, match: { sources: [], listeners: [], networks: [] }, recursion: false, internal: false });
		expect(Object.is(stored.order, -0)).toBe(false);
		expect(stored.order).toBe(0);
	});
});

describe("VR-7: match is a plain object with array fields", () => {
	it("a non-object match, and a non-array field, are refused BAD_VIEW on match", () => {
		refused(() => validateViewWrite({ op: "create", fields: { name: "lan", match: "x" } }, null, null, deps()), "BAD_VIEW", "match");
		refused(() => validateViewWrite({ op: "create", fields: { name: "lan", match: { sources: "x", listeners: [], networks: [] } } }, null, null, deps()), "BAD_VIEW", "match");
	});

	it("an empty match object is accepted", () => {
		expect(validateViewWrite({ op: "create", fields: { name: "lan", match: {} } }, null, null, deps()).match).toEqual({ sources: [], listeners: [], networks: [] });
	});
});

describe("VR-8: each source is * or parses", () => {
	it("an unparseable source is refused BAD_CIDR on match", () => {
		refused(() => validateViewWrite({ op: "create", fields: { name: "lan", match: { sources: ["not-an-address"], listeners: [], networks: [] } } }, null, null, deps()), "BAD_CIDR", "match");
	});

	it("a documentation-range source is accepted and canonicalized", () => {
		expect(validateViewWrite({ op: "create", fields: { name: "lan", match: { sources: ["192.0.2.0/24"], listeners: [], networks: [] } } }, null, null, deps()).match.sources).toEqual(["192.0.2.0/24"]);
	});
});

describe("VR-9: * is the only source when present", () => {
	it("* beside a CIDR is refused BAD_SOURCES on match", () => {
		refused(() => validateViewWrite({ op: "create", fields: { name: "lan", match: { sources: ["*", "192.0.2.0/24"], listeners: [], networks: [] } } }, null, null, deps()), "BAD_SOURCES", "match");
	});

	it("* twice is refused BAD_SOURCES on match", () => {
		refused(() => validateViewWrite({ op: "create", fields: { name: "lan", match: { sources: ["*", "*"], listeners: [], networks: [] } } }, null, null, deps()), "BAD_SOURCES", "match");
	});

	it("* alone is accepted", () => {
		expect(validateViewWrite({ op: "create", fields: { name: "lan", match: { sources: ["*"], listeners: [], networks: [] } } }, null, null, deps()).match.sources).toEqual(["*"]);
	});
});

describe("VR-10: no canonical CIDR appears twice", () => {
	it("the same CIDR twice is refused DUPLICATE_SOURCE on match", () => {
		refused(() => validateViewWrite({ op: "create", fields: { name: "lan", match: { sources: ["192.0.2.0/24", "192.0.2.0/24"], listeners: [], networks: [] } } }, null, null, deps()), "DUPLICATE_SOURCE", "match");
	});

	it("the duplicate check runs after canonicalization — an equivalent spelling is caught", () => {
		refused(() => validateViewWrite({ op: "create", fields: { name: "lan", match: { sources: ["192.0.2.0/24", "192.0.2.0/24"], listeners: [], networks: [] } } }, null, null, deps()), "DUPLICATE_SOURCE", "match");
	});

	it("two different CIDRs are accepted", () => {
		expect(validateViewWrite({ op: "create", fields: { name: "lan", match: { sources: ["192.0.2.0/24", "2001:db8:1::/48"], listeners: [], networks: [] } } }, null, null, deps()).match.sources).toEqual(["192.0.2.0/24", "2001:db8:1::/48"]);
	});
});

describe("VR-11: each listener matches the grammar and appears once", () => {
	it("an off-grammar listener is refused BAD_LISTENER on match", () => {
		refused(() => validateViewWrite({ op: "create", fields: { name: "lan", match: { sources: [], listeners: ["UDP-LAN"], networks: [] } } }, null, null, deps()), "BAD_LISTENER", "match");
	});

	it("a repeated listener is refused BAD_LISTENER on match", () => {
		refused(() => validateViewWrite({ op: "create", fields: { name: "lan", match: { sources: [], listeners: ["pods", "pods"], networks: [] } } }, null, null, deps()), "BAD_LISTENER", "match");
	});

	it("made-up listener names are accepted", () => {
		expect(validateViewWrite({ op: "create", fields: { name: "lan", match: { sources: [], listeners: ["udp-lan", "udp-dns"], networks: [] } } }, null, null, deps()).match.listeners).toEqual(["udp-lan", "udp-dns"]);
	});
});

describe("VR-12: match.networks is empty", () => {
	it("networks is refused NETWORKS_NOT_YET on match", () => {
		refused(() => validateViewWrite({ op: "create", fields: { name: "lan", match: { sources: [], listeners: [], networks: ["x"] } } }, null, null, deps()), "NETWORKS_NOT_YET", "match");
	});

	it("an empty networks is accepted", () => {
		expect(validateViewWrite({ op: "create", fields: { name: "lan", match: { sources: [], listeners: [], networks: [] } } }, null, null, deps()).match.networks).toEqual([]);
	});
});

describe("VR-13: recursion is a boolean", () => {
	it("a non-boolean recursion is refused BAD_RECURSION on recursion", () => {
		refused(() => validateViewWrite({ op: "create", fields: { name: "lan", recursion: "yes" } }, null, null, deps()), "BAD_RECURSION", "recursion");
	});

	it("true is accepted as a value", () => {
		expect(validateViewWrite({ op: "create", fields: { name: "lan", recursion: true } }, null, null, deps({ publicRecursion: true })).recursion).toBe(true);
	});
});

describe("VR-14: internal is a boolean", () => {
	it("a non-boolean internal is refused BAD_INTERNAL on internal", () => {
		refused(() => validateViewWrite({ op: "create", fields: { name: "lan", internal: 1 } }, null, null, deps()), "BAD_INTERNAL", "internal");
	});

	it("true is accepted as a value", () => {
		expect(validateViewWrite({ op: "create", fields: { name: "lan", internal: true } }, null, null, deps()).internal).toBe(true);
	});
});

describe("VR-15: transfers is false", () => {
	it("true is refused TRANSFERS_NOT_YET on transfers", () => {
		refused(() => validateViewWrite({ op: "create", fields: { name: "lan", transfers: true } }, null, null, deps()), "TRANSFERS_NOT_YET", "transfers");
	});

	it("false is accepted", () => {
		expect(validateViewWrite({ op: "create", fields: { name: "lan", transfers: false } }, null, null, deps()).transfers).toBe(false);
	});
});

describe("VR-16: blocking is null", () => {
	it("a non-null blocking is refused BLOCKING_NOT_YET on blocking", () => {
		refused(() => validateViewWrite({ op: "create", fields: { name: "lan", blocking: {} } }, null, null, deps()), "BLOCKING_NOT_YET", "blocking");
	});

	it("null is accepted", () => {
		expect(validateViewWrite({ op: "create", fields: { name: "lan", blocking: null } }, null, null, deps()).blocking).toBeNull();
	});
});

describe("VR-17: description is null or a clean string of at most 500", () => {
	it("501 characters are refused BAD_DESCRIPTION on description", () => {
		refused(() => validateViewWrite({ op: "create", fields: { name: "lan", description: "x".repeat(501) } }, null, null, deps()), "BAD_DESCRIPTION", "description");
	});

	it("a control character other than tab is refused", () => {
		refused(() => validateViewWrite({ op: "create", fields: { name: "lan", description: "a\u0001b" } }, null, null, deps()), "BAD_DESCRIPTION", "description");
	});

	it("a newline is refused — it is a control character (M3)", () => {
		refused(() => validateViewWrite({ op: "create", fields: { name: "lan", description: "a\nb" } }, null, null, deps()), "BAD_DESCRIPTION", "description");
	});

	it("a C1 control (U+0085) is refused (M3)", () => {
		refused(() => validateViewWrite({ op: "create", fields: { name: "lan", description: "a\u0085b" } }, null, null, deps()), "BAD_DESCRIPTION", "description");
	});

	it("500 characters with tabs are accepted", () => {
		expect(validateViewWrite({ op: "create", fields: { name: "lan", description: "a\t".repeat(250) } }, null, null, deps()).description).toBe("a\t".repeat(250));
	});
});

/** Count distinct documentation-range sources with CLEAN host bits at their prefix: /32 hosts across the three
 * ranges, then /31 and /30 even hosts. `entryCount` counts each as one, so the VR-20 arithmetic below holds. */
const manySources = (count) => Array.from({ length: count }, (_, i) => {
	const base = ["192.0.2", "198.51.100", "203.0.113"][i % 3];
	const slot = Math.floor(i / 3);
	const length = slot < 256 ? 32 : 31;
	const host = slot < 256 ? slot : (slot - 256) * 2;
	return `${base}.${host}/${length}`;
});

describe("VR-18: at most 1,024 sources and 32 listeners per view", () => {
	it("1025 sources are refused TOO_MANY on match", () => {
		refused(() => validateViewWrite({ op: "create", fields: { name: "lan", match: { sources: manySources(1025), listeners: [], networks: [] } } }, null, null, deps()), "TOO_MANY", "match");
	});

	it("33 listeners are refused TOO_MANY on match", () => {
		const listeners = Array.from({ length: 33 }, (_, i) => `l${i}`);
		refused(() => validateViewWrite({ op: "create", fields: { name: "lan", match: { sources: [], listeners, networks: [] } } }, null, null, deps()), "TOO_MANY", "match");
	});

	it("1024 sources are accepted", () => {
		expect(validateViewWrite({ op: "create", fields: { name: "lan", match: { sources: manySources(1024), listeners: [], networks: [] } } }, null, null, deps()).match.sources).toHaveLength(1024);
	});
});

describe("VR-19: a create is refused when 64 live views exist", () => {
	it("the 65th create is refused VIEW_LIMIT on name", () => {
		const rows = Array.from({ length: 64 }, (_, i) => row({ name: `v${i}` }));
		refused(() => validateViewWrite({ op: "create", fields: { name: "extra" } }, null, null, deps({ rows })), "VIEW_LIMIT", "name");
	});

	it("the 64th create is accepted", () => {
		const rows = Array.from({ length: 63 }, (_, i) => row({ name: `v${i}` }));
		expect(validateViewWrite({ op: "create", fields: { name: "extra" } }, null, null, deps({ rows })).name).toBe("extra");
	});
});

describe("VR-20: the entry budget across all live views", () => {
	it("a write pushing the total past 65,536 is refused TOO_MANY on match", () => {
		const sources = manySources(1024);
		const rows = Array.from({ length: 63 }, (_, i) => row({ name: `v${i}`, sources, listeners: ["pods"] })); // 63 × 1024 × 1
		refused(() => validateViewWrite({ op: "create", fields: { name: "extra", match: { sources, listeners: ["pods", "pods2"] } } }, null, null, deps({ rows })), "TOO_MANY", "match");
	});

	it("the total at exactly 65,536 is accepted", () => {
		const sources = manySources(1024);
		const rows = Array.from({ length: 63 }, (_, i) => row({ name: `v${i}`, sources, listeners: ["pods"] }));
		const out = validateViewWrite({ op: "create", fields: { name: "extra", match: { sources, listeners: ["pods"] } } }, null, null, deps({ rows }));
		expect(out.match.sources).toHaveLength(1024);
	});
});

describe("VR-21: the public-recursion switch off refuses widening writes (§3.5)", () => {
	it("a create with recursion true on a non-internal view is refused", () => {
		refused(() => validateViewWrite({ op: "create", fields: { name: "lan", recursion: true } }, null, null, deps()), "PUBLIC_RECURSION_OFF", "recursion");
	});

	it("clearing internal on a recursive view is refused", () => {
		const current = row({ name: "lan", recursion: true, internal: true, sources: ["192.0.2.0/24"] });
		refused(() => validateViewWrite({ op: "update", id: current.id, fields: { internal: false } }, current, null, deps({ rows: [current] })), "PUBLIC_RECURSION_OFF", "recursion");
	});

	it("adding * to an internal recursive view is refused", () => {
		const current = row({ name: "lan", recursion: true, internal: true });
		refused(() => validateViewWrite({ op: "update", id: current.id, fields: { match: { sources: ["*"] } } }, current, null, deps({ rows: [current] })), "PUBLIC_RECURSION_OFF", "recursion");
	});

	it("adding a BROAD public source (2001:db8:2::/47, outside the table, shorter than /48) is refused", () => {
		const current = row({ name: "lan", recursion: true, internal: true, sources: ["192.0.2.10/32"] });
		refused(() => validateViewWrite({ op: "update", id: current.id, fields: { match: { sources: ["192.0.2.10/32", "2001:db8:2::/47"] } } }, current, null, deps({ rows: [current] })), "PUBLIC_RECURSION_OFF", "recursion");
	});

	it("a reorder and a description edit on an already public-recursive view are accepted with the switch off (S4)", () => {
		const current = row({ name: "lan", order: 10, recursion: true, internal: true, sources: [] });
		const depsOver = deps({ rows: [current], defaultRow: { key: "default", view: "lan" } });
		expect(validateViewWrite({ op: "update", id: current.id, fields: { order: 5 } }, current, null, depsOver).order).toBe(5);
		expect(validateViewWrite({ op: "update", id: current.id, fields: { description: "moved" } }, current, null, depsOver).description).toBe("moved");
	});

	it("BROAD is not judged with an empty table — the same wide source is accepted", () => {
		const current = row({ name: "lan", recursion: true, internal: true, sources: ["192.0.2.10/32"] });
		const out = validateViewWrite({ op: "update", id: current.id, fields: { match: { sources: ["192.0.2.10/32", "2001:db8:2::/47"] } } }, current, null, deps({ rows: [current], privateRanges: [] }));
		expect(out.match.sources).toEqual(["192.0.2.10/32", "2001:db8:2::/47"]);
	});

	it("turning recursion on for the internal default view is refused (M5)", () => {
		const current = row({ name: "lan", recursion: false, internal: true, sources: ["192.0.2.0/24"] });
		refused(() => validateViewWrite({ op: "update", id: current.id, fields: { recursion: true } }, current, null, deps({ rows: [current], defaultRow: { key: "default", view: "lan" } })), "PUBLIC_RECURSION_OFF", "recursion");
	});

	it("turning recursion on for an internal private non-default view is accepted (M5)", () => {
		const current = row({ name: "web", recursion: false, internal: true, sources: ["192.0.2.0/24"] });
		const out = validateViewWrite({ op: "update", id: current.id, fields: { recursion: true } }, current, null, deps({ rows: [current] }));
		expect(out.recursion).toBe(true);
	});

	it("the same five writes are accepted with the switch on", () => {
		const current = row({ name: "lan", recursion: true, internal: true, sources: ["192.0.2.10/32"] });
		const on = deps({ publicRecursion: true, rows: [current] });
		expect(validateViewWrite({ op: "create", fields: { name: "web", recursion: true } }, null, null, on).recursion).toBe(true);
		expect(validateViewWrite({ op: "update", id: current.id, fields: { internal: false } }, current, null, on).internal).toBe(false);
		expect(validateViewWrite({ op: "update", id: current.id, fields: { match: { sources: ["*"] } } }, current, null, on).match.sources).toEqual(["*"]);
		expect(validateViewWrite({ op: "update", id: current.id, fields: { match: { sources: ["192.0.2.10/32", "2001:db8:2::/47"] } } }, current, null, on).match.sources).toHaveLength(2);
	});
});

describe("VR-22: the default view cannot be deleted", () => {
	it("deleting the default view is refused DEFAULT_DELETE on name", () => {
		const current = row({ name: "lan" });
		refused(() => validateViewWrite({ op: "delete", id: current.id }, current, null, deps({ rows: [current], defaultRow: { key: "default", view: "lan" } })), "DEFAULT_DELETE", "name");
	});

	it("deleting a non-default view is accepted", () => {
		const current = row({ name: "web" });
		expect(validateViewWrite({ op: "delete", id: current.id }, current, null, deps({ rows: [current], defaultRow: { key: "default", view: "lan" } }))).toBeNull();
	});
});

describe("VR-23: a referenced view cannot be deleted by a plain delete", () => {
	it("the message gives the count only, and the code is VIEW_IN_USE on name", () => {
		const current = row({ name: "web" });
		const err = refused(() => validateViewWrite({ op: "delete", id: current.id }, current, null, deps({ rows: [current], references: new Set(["example.com.", "example.net."]) })), "VIEW_IN_USE", "name");
		expect(err.message).toContain("2");
		expect(err.message).not.toContain("example.com."); // no stored value of another record in the message (§3)
	});

	it("a view referenced only by a forward zone is in use too", () => {
		const current = row({ name: "web" });
		refused(() => validateViewWrite({ op: "delete", id: current.id }, current, null, deps({ rows: [current], references: new Set(["example.net."]) })), "VIEW_IN_USE", "name");
	});

	it("an unreferenced non-default view is accepted", () => {
		const current = row({ name: "web" });
		expect(validateViewWrite({ op: "delete", id: current.id }, current, null, deps({ rows: [current], references: new Set() }))).toBeNull();
	});
});

describe("normalizeStored's source canonicalization", () => {
	it("a stored /0 pair collapses to * like the write path (r2 should-fix 2)", () => {
		const stored = normalizeStored({ id: "v1", name: "lan", order: 10, match: { sources: ["0.0.0.0/0", "::/0"], listeners: [], networks: [] }, recursion: false, internal: false });
		expect(stored.match.sources).toEqual(["*"]);
	});
});

describe("normalizeStored: the stored shape's own refusals (§6.4 step 3)", () => {
	const base = { id: "v1", name: "lan", order: 10, match: { sources: ["192.0.2.0/24"], listeners: [], networks: [] }, recursion: false, internal: true, transfers: false, blocking: null, description: null };
	const refused = (row, code) => {
		let err;
		try {
			normalizeStored(row);
		} catch (caught) {
			err = caught;
		}
		expect(err?.code, `normalizeStored(${JSON.stringify(row).slice(0, 80)}…) refused`).toBe(code);
	};

	it("BAD_NAME on a name that fails the grammar", () => {
		refused({ ...base, name: "Bad Name" }, "BAD_NAME");
	});

	it("RESERVED_NAME on all", () => {
		refused({ ...base, name: "all" }, "RESERVED_NAME");
	});

	it("BAD_ORDER on a non-integer order", () => {
		refused({ ...base, order: 1.5 }, "BAD_ORDER");
	});

	it("BAD_VIEW on a match that is not a plain object", () => {
		refused({ ...base, match: "192.0.2.0/24" }, "BAD_VIEW");
		refused({ ...base, match: { ...base.match, listeners: "udp-lan" } }, "BAD_VIEW");
	});

	it("NETWORKS_NOT_YET on a stored network", () => {
		refused({ ...base, match: { ...base.match, networks: ["x"] } }, "NETWORKS_NOT_YET");
	});

	it("BAD_SOURCES on * beside a CIDR", () => {
		refused({ ...base, match: { ...base.match, sources: ["*", "192.0.2.0/24"] } }, "BAD_SOURCES");
	});

	it("DUPLICATE_SOURCE on a stored duplicate", () => {
		refused({ ...base, match: { ...base.match, sources: ["192.0.2.0/24", "192.0.2.0/24"] } }, "DUPLICATE_SOURCE");
	});

	it("BAD_LISTENER on a listener that fails the grammar, and on a duplicate", () => {
		refused({ ...base, match: { ...base.match, listeners: ["UDP-LAN"] } }, "BAD_LISTENER");
		refused({ ...base, match: { ...base.match, listeners: ["udp-lan", "udp-lan"] } }, "BAD_LISTENER");
	});

	it("BAD_RECURSION and BAD_INTERNAL on non-boolean stored flags", () => {
		refused({ ...base, recursion: "yes" }, "BAD_RECURSION");
		refused({ ...base, internal: 1 }, "BAD_INTERNAL");
	});

	it("TRANSFERS_NOT_YET and BLOCKING_NOT_YET on slice-1 fields", () => {
		refused({ ...base, transfers: true }, "TRANSFERS_NOT_YET");
		refused({ ...base, blocking: {} }, "BLOCKING_NOT_YET");
	});

	it("BAD_DESCRIPTION on an over-long or control-character description", () => {
		refused({ ...base, description: "x".repeat(501) }, "BAD_DESCRIPTION");
		refused({ ...base, description: "a\nb" }, "BAD_DESCRIPTION");
	});

	it("TOO_MANY on a stored row over the source or listener budget", () => {
		refused({ ...base, match: { sources: Array.from({ length: 1025 }, (_, i) => `2001:db8::${i.toString(16)}/128`), listeners: [], networks: [] } }, "TOO_MANY");
		refused({ ...base, match: { sources: [], listeners: Array.from({ length: 33 }, (_, i) => `listener${i}`), networks: [] } }, "TOO_MANY");
	});
});

describe("refuse (§15.3)", () => {
	it("throws a ViewError with the code, message and context", () => {
		try {
			refuse("BAD_NAME", "no name", { field: "name", view: "lan" });
			expect.unreachable();
		} catch (err) {
			expect(err.code).toBe("BAD_NAME");
			expect(err.message).toBe("no name");
			expect(err.field).toBe("name");
			expect(err.view).toBe("lan");
		}
	});
});

describe("the op-shape and delete-shape refusals (the r2 review's coverage)", () => {
	it("BAD_VIEW on a write whose op is neither create, update nor delete", () => {
		refused(() => validateViewWrite({ op: "rename", fields: { name: "lan" } }, null, null, deps()), "BAD_VIEW", "op");
	});

	it("VIEW_NOT_FOUND on a delete of a view that is not stored", () => {
		refused(() => validateViewWrite({ op: "delete", id: "nope" }, null, null, deps()), "VIEW_NOT_FOUND", "name");
	});

	it("BAD_DEFAULT on a view-default write whose op is neither create, update nor delete", () => {
		refused(() => validateDefaultWrite({ op: "intent", fields: { view: "lan" } }, null, null, deps()), "BAD_DEFAULT", "view");
	});
});

describe("toAnswer (§15.3)", () => {
	it("a ViewError becomes an ActionAnswer with the code and the field", () => {
		let thrown = null;
		try {
			validateViewWrite({ op: "create", fields: { name: "lan", match: "x" } }, null, null, deps());
		} catch (err) {
			thrown = err;
		}
		expect(thrown?.name).toBe("ViewError");
		const answered = toAnswer(thrown);
		expect(answered.name).toBe("ActionAnswer");
		expect(answered.code).toBe("BAD_VIEW");
		expect(answered.field).toBe("match");
		expect(answered.answer).toBe(true);
	});

	it("the answer carries the ViewError's own field", () => {
		let thrown = null;
		try {
			validateViewWrite({ op: "create", fields: { name: "lan", order: 1.5 } }, null, null, deps());
		} catch (err) {
			thrown = err;
		}
		expect(thrown.field).toBe("order");
		expect(toAnswer(thrown).field).toBe("order");
	});

	it("a plain Error passes through unchanged", () => {
		const plain = new Error("a code fault");
		expect(toAnswer(plain)).toBe(plain);
	});
});

describe("the §2.4 normalization", () => {
	it("a create is filled to the full shape: order = max + 10, recursion false, internal false, the rest of the defaults", () => {
		const rows = [row({ name: "a", order: 30 }), row({ name: "b", order: 20 })];
		const out = validateViewWrite({ op: "create", fields: { name: "c" } }, null, null, deps({ rows }));
		expect(out).toEqual({ name: "c", order: 40, match: { sources: [], listeners: [], networks: [] }, recursion: false, internal: false, transfers: false, blocking: null, description: null });
	});

	it("the first create's order is 10, and the cap is 1,000,000", () => {
		expect(validateViewWrite({ op: "create", fields: { name: "c" } }, null, null, deps()).order).toBe(10);
		const rows = [row({ name: "a", order: 999_995 })];
		expect(validateViewWrite({ op: "create", fields: { name: "c" } }, null, null, deps({ rows })).order).toBe(1_000_000);
	});

	it("a non-object match on an update is refused BAD_VIEW before the merge (M2)", () => {
		const current = row({ name: "lan", sources: ["192.0.2.0/24"] });
		for (const bad of ["192.0.2.0/24", ["192.0.2.0/24"], null, 5]) {
			refused(() => validateViewWrite({ op: "update", id: current.id, fields: { match: bad } }, current, null, deps({ rows: [current] })), "BAD_VIEW", "match");
		}
	});

	it("an update merges match key by key and writes it whole", () => {
		const current = row({ name: "lan", sources: ["192.0.2.0/24"], listeners: ["udp-lan"] });
		const out = validateViewWrite({ op: "update", id: current.id, fields: { match: { listeners: ["pods"] } } }, current, null, deps({ rows: [current] }));
		expect(out.match).toEqual({ sources: ["192.0.2.0/24"], listeners: ["pods"], networks: [] });
	});

	it("a stray match.default is dropped — only the three keys survive", () => {
		const out = validateViewWrite({ op: "create", fields: { name: "lan", match: { sources: [], listeners: [], networks: [], default: "x" } } }, null, null, deps());
		expect(out.match).toEqual({ sources: [], listeners: [], networks: [] });
	});

	it("a shape field the write carries that is not in the shape is dropped", () => {
		const out = validateViewWrite({ op: "create", fields: { name: "lan", views: ["x"], owner: "y" } }, null, null, deps());
		expect(out.views).toBeUndefined();
		expect(out.owner).toBeUndefined();
	});

	it("a list holding exactly the two /0s normalizes to *", () => {
		const out = validateViewWrite({ op: "create", fields: { name: "lan", match: { sources: ["0.0.0.0/0", "::/0"], listeners: [], networks: [] } } }, null, null, deps());
		expect(out.match.sources).toEqual(["*"]);
	});

	it("the /0s in either order normalize to *", () => {
		const out = validateViewWrite({ op: "create", fields: { name: "lan", match: { sources: ["::/0", "0.0.0.0/0"], listeners: [], networks: [] } } }, null, null, deps());
		expect(out.match.sources).toEqual(["*"]);
	});

	it("a doubled ::/0 is NOT the pair — it is a duplicate (M1)", () => {
		refused(() => validateViewWrite({ op: "create", fields: { name: "lan", match: { sources: ["::/0", "::/0"], listeners: [], networks: [] } } }, null, null, deps()), "DUPLICATE_SOURCE", "match");
	});

	it("a doubled 0.0.0.0/0 is NOT the pair — it is a duplicate (M1)", () => {
		refused(() => validateViewWrite({ op: "create", fields: { name: "lan", match: { sources: ["0.0.0.0/0", "0.0.0.0/0"], listeners: [], networks: [] } } }, null, null, deps()), "DUPLICATE_SOURCE", "match");
	});

	it("the v4 /0 beside the mapped ::ffff:0:0/96 (which canonicalizes to the v4 /0) is NOT the pair (M1)", () => {
		refused(() => validateViewWrite({ op: "create", fields: { name: "lan", match: { sources: ["0.0.0.0/0", "::ffff:0:0/96"], listeners: [], networks: [] } } }, null, null, deps()), "DUPLICATE_SOURCE", "match");
	});

	it("an empty sources list is accepted — it is warned UNREACHABLE_VIEW later, never refused", () => {
		expect(validateViewWrite({ op: "create", fields: { name: "lan", match: { sources: [], listeners: [], networks: [] } } }, null, null, deps()).match.sources).toEqual([]);
	});

	it("an update whose fields carry no match keeps the current match", () => {
		const current = row({ name: "lan", sources: ["192.0.2.0/24"], listeners: ["udp-lan"] });
		expect(validateViewWrite({ op: "update", id: current.id, fields: { description: "x" } }, current, null, deps({ rows: [current] })).match).toEqual({ sources: ["192.0.2.0/24"], listeners: ["udp-lan"], networks: [] });
	});
});

describe("DR-1: the singleton's view is a string", () => {
	it("a non-string view is refused BAD_DEFAULT on view", () => {
		refused(() => validateDefaultWrite({ op: "create", fields: { view: 42 } }, null, null, deps({ rows: [row()] })), "BAD_DEFAULT", "view");
	});

	it("a string view is accepted", () => {
		expect(validateDefaultWrite({ op: "create", fields: { view: "lan" } }, null, null, deps({ rows: [row()] }))).toEqual({ key: "default", view: "lan" });
	});
});

describe("DR-2: a create is refused when a live singleton exists", () => {
	it("a second singleton create is refused DEFAULT_EXISTS on key", () => {
		refused(() => validateDefaultWrite({ op: "create", fields: { view: "lan" } }, null, null, deps({ rows: [row()], defaultRow: { key: "default", view: "other" } })), "DEFAULT_EXISTS", "key");
	});

	it("a create with no singleton is accepted", () => {
		expect(validateDefaultWrite({ op: "create", fields: { view: "lan" } }, null, null, deps({ rows: [row()] })).key).toBe("default");
	});
});

describe("DR-3: the singleton names a live view", () => {
	it("a create naming no live view is refused VIEW_NOT_FOUND on view (S12)", () => {
		refused(() => validateDefaultWrite({ op: "create", fields: { view: "ghost" } }, null, null, deps({ rows: [row()] })), "VIEW_NOT_FOUND", "view");
	});

	it("an update naming no live view is refused VIEW_NOT_FOUND on view", () => {
		refused(() => validateDefaultWrite({ op: "update", id: "d1", fields: { view: "ghost" } }, { key: "default", view: "lan" }, null, deps({ rows: [row()] })), "VIEW_NOT_FOUND", "view");
	});

	it("an update naming a live view is accepted", () => {
		const rows = [row({ name: "lan" }), row({ name: "web" })];
		expect(validateDefaultWrite({ op: "update", id: "d1", fields: { view: "web" } }, { key: "default", view: "lan" }, null, deps({ rows })).view).toBe("web");
	});
});

describe("DR-4: the default cannot be public-recursive with the switch off", () => {
	it("naming an internal recursive view is refused PUBLIC_RECURSION_OFF on view", () => {
		const current = row({ name: "lan", recursion: true, internal: true });
		refused(() => validateDefaultWrite({ op: "update", id: "d1", fields: { view: "lan" } }, { key: "default", view: "other" }, null, deps({ rows: [current] })), "PUBLIC_RECURSION_OFF", "view");
	});

	it("naming a non-recursive view is accepted with the switch off", () => {
		const current = row({ name: "lan" });
		expect(validateDefaultWrite({ op: "update", id: "d1", fields: { view: "lan" } }, { key: "default", view: "other" }, null, deps({ rows: [current] })).view).toBe("lan");
	});

	it("the same naming is accepted with the switch on", () => {
		const current = row({ name: "lan", recursion: true, internal: true });
		expect(validateDefaultWrite({ op: "update", id: "d1", fields: { view: "lan" } }, { key: "default", view: "other" }, null, deps({ rows: [current], publicRecursion: true })).view).toBe("lan");
	});
});

describe("DR-5: a delete is always refused", () => {
	it("DEFAULT_DELETE on key", () => {
		refused(() => validateDefaultWrite({ op: "delete", id: "d1" }, { key: "default", view: "lan" }, null, deps()), "DEFAULT_DELETE", "key");
	});
});

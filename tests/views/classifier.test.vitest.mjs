/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/views/classifier.test.vitest.mjs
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
 * @fileoverview The classifier suite (CLDMV/digby#15 §17.5): every line of §4.9's worked example as its own case
 * with its fixture stated in full, plus the longest-prefix, tiebreak, mapped-client, fallback, freezing and
 * entryCount cases. The §4.9 fixture: every view recursion false, internal false, publicRecursion off,
 * privateRanges ["192.0.2.0/24", "2001:db8:1::/48"], public the default.
 */

import { describe, expect, it } from "vitest";
import { buildClassifier, entryCount, FALLBACK_VIEW, fingerprintInput } from "../../src/lib/classifier.mjs";
import { parsePrivateTable } from "../../src/lib/cidr.mjs";

/** The §4.9 fixture rows. */
const view = (name, order, sources, listeners = [], over = {}) => ({
	name,
	order,
	match: { sources, listeners, networks: [] },
	recursion: over.recursion ?? false,
	internal: over.internal ?? false,
	effectiveRecursion: over.effectiveRecursion ?? false
});

/** The §4.9 fixture, built once: buildClassifier is called per describe with the exact rows named there. */
const FIXTURE_VIEWS = [
	view("lan", 10, ["192.0.2.0/24", "2001:db8:1::/48"]),
	view("lan-dns", 12, ["192.0.2.0/24"], ["udp-dns"]),
	view("lan-old", 15, ["192.0.2.0/24"]),
	view("tailnet", 20, ["198.51.100.0/24", "2001:db8:a1e0::/48"]),
	view("pods", 30, ["192.0.2.10/32"], ["pods"]),
	view("pods-any", 35, ["*"], ["pods"]),
	view("carve", 40, ["192.0.2.53/32"]),
	view("draft", 50, []),
	view("public", 100, [])
];
const FIXTURE_TABLE = parsePrivateTable(["192.0.2.0/24", "2001:db8:1::/48"]).table;

const built = () => buildClassifier({ views: FIXTURE_VIEWS, defaultName: "public", privateTable: FIXTURE_TABLE });

describe("§4.9: the worked example, line by line", () => {
	it("192.0.2.7 on udp-lan → lan, /24, isLan true, shadowed [lan-old]", () => {
		const out = built().classify("192.0.2.7", "udp-lan");
		expect(out.view).toBe("lan");
		expect(out.matched).toEqual({ by: "source", source: "192.0.2.0/24", listener: null });
		expect(out.isLan).toBe(true);
		expect(out.shadowed).toEqual(["lan-old"]);
	});

	it("192.0.2.7 on udp-dns → lan-dns by the listener tiebreak at the equal /24", () => {
		const out = built().classify("192.0.2.7", "udp-dns");
		expect(out.view).toBe("lan-dns");
		expect(out.matched.listener).toBe("udp-dns");
		expect(out.isLan).toBe(true);
	});

	it("192.0.2.53 on udp-lan → carve at the /32", () => {
		expect(built().classify("192.0.2.53", "udp-lan").view).toBe("carve");
	});

	it("192.0.2.10 on pods → pods, source /32, listener pods", () => {
		const out = built().classify("192.0.2.10", "pods");
		expect(out.view).toBe("pods");
		expect(out.matched.source).toBe("192.0.2.10/32");
		expect(out.matched.listener).toBe("pods");
	});

	it("192.0.2.10 on udp-lan → lan — pods filters on its own listener", () => {
		expect(built().classify("192.0.2.10", "udp-lan").view).toBe("lan");
	});

	it("192.0.2.7 on pods → lan — pods-any's * is /0 and loses on length", () => {
		expect(built().classify("192.0.2.7", "pods").view).toBe("lan");
	});

	it("203.0.113.9 on pods → pods-any through *, isLan false", () => {
		const out = built().classify("203.0.113.9", "pods");
		expect(out.view).toBe("pods-any");
		expect(out.matched.source).toBe("*");
		expect(out.isLan).toBe(false);
	});

	it("203.0.113.9 on udp-lan → public, the default, isLan false", () => {
		const out = built().classify("203.0.113.9", "udp-lan");
		expect(out.view).toBe("public");
		expect(out.matched).toEqual({ by: "default", source: null, listener: null });
		expect(out.isLan).toBe(false);
	});

	it("::ffff:198.51.100.4 on udp-tailnet → tailnet — a mapped client classifies as IPv4", () => {
		const out = built().classify("::ffff:198.51.100.4", "udp-tailnet");
		expect(out.view).toBe("tailnet");
		expect(out.matched.source).toBe("198.51.100.0/24");
		expect(out.isLan).toBe(false);
	});

	it("2001:db8:a1e0::5 with no listener → tailnet through its /48", () => {
		expect(built().classify("2001:db8:a1e0::5", null).view).toBe("tailnet");
	});

	it("2001:db8:1::5 with no listener → lan through its /48, isLan true", () => {
		expect(built().classify("2001:db8:1::5", null).view).toBe("lan");
		expect(built().classify("2001:db8:1::5", null).isLan).toBe(true);
	});

	it("2001:db8:ffff::1 on pods → pods-any through * (v6 /0)", () => {
		expect(built().classify("2001:db8:ffff::1", "pods").view).toBe("pods-any");
	});

	it("2001:db8:ffff::1 on udp-lan → public, the default", () => {
		expect(built().classify("2001:db8:ffff::1", "udp-lan").view).toBe("public");
	});

	it("the build's warnings under this fixture: lan-old shadowed and unreachable, draft unreachable, nothing else", () => {
		const { warnings } = built();
		expect(warnings).toContainEqual(expect.objectContaining({ code: "SHADOWED_SOURCE", view: "lan-old", source: "192.0.2.0/24", winner: "lan" }));
		expect(warnings).toContainEqual(expect.objectContaining({ code: "UNREACHABLE_VIEW", view: "lan-old", reason: "ALL_SHADOWED" }));
		expect(warnings).toContainEqual(expect.objectContaining({ code: "UNREACHABLE_VIEW", view: "draft", reason: "NO_SOURCES" }));
		expect(warnings).toHaveLength(3);
	});

	it("lan is not warned SHADOWED_SOURCE against lan-dns — the listener tiebreak is the design", () => {
		expect(built().warnings.some((w) => w.code === "SHADOWED_SOURCE" && w.view === "lan")).toBe(false);
	});

	it("a run with no privateRanges: no client is LAN by address (NO_PRIVATE_RANGES is the table parse's warning)", () => {
		const noTable = buildClassifier({ views: FIXTURE_VIEWS, defaultName: "public", privateTable: [] });
		expect(parsePrivateTable([]).warnings.some((w) => w.code === "NO_PRIVATE_RANGES")).toBe(true);
		expect(noTable.classify("192.0.2.7", "udp-lan").isLan).toBe(false);
		expect(noTable.classify("203.0.113.9", "pods").isLan).toBe(false);
	});
});

describe("the longest prefix", () => {
	const views = [view("wide", 10, ["192.0.2.0/24"]), view("narrow", 20, ["192.0.2.7/32"]), view("zero", 5, ["0.0.0.0/0"])];
	const c = buildClassifier({ views, defaultName: null, privateTable: [] }).classify;

	it("/32 beats /24 beats /0", () => {
		expect(c("192.0.2.7", null).view).toBe("narrow");
		expect(c("192.0.2.8", null).view).toBe("wide");
		expect(c("203.0.113.1", null).view).toBe("zero");
	});

	it("an IPv6 /128 beats the /0 token", () => {
		const v6 = [view("any6", 10, ["*"]), view("host6", 20, ["2001:db8::1/128"])];
		const cv6 = buildClassifier({ views: v6, defaultName: null, privateTable: [] }).classify;
		expect(cv6("2001:db8::1", null).view).toBe("host6");
		expect(cv6("2001:db8::2", null).view).toBe("any6");
	});
});

describe("the tiebreaks", () => {
	it("at equal length a view naming the listener beats one without", () => {
		const views = [view("plain", 10, ["192.0.2.0/24"]), view("listed", 20, ["192.0.2.0/24"], ["pods"])];
		const c = buildClassifier({ views, defaultName: null, privateTable: [] }).classify;
		expect(c("192.0.2.7", "pods").view).toBe("listed");
		expect(c("192.0.2.7", "other").view).toBe("plain");
	});

	it("an exact tie resolves by order, then by name", () => {
		const views = [view("b", 20, ["192.0.2.0/24"]), view("a", 20, ["192.0.2.0/24"]), view("early", 10, ["192.0.2.0/24"])];
		const c = buildClassifier({ views, defaultName: null, privateTable: [] }).classify;
		expect(c("192.0.2.7", null).view).toBe("early");
		const sameOrder = [view("b", 20, ["192.0.2.0/24"]), view("a", 20, ["192.0.2.0/24"])];
		expect(buildClassifier({ views: sameOrder, defaultName: null, privateTable: [] }).classify("192.0.2.7", null).view).toBe("a");
	});
});

describe("families and mapped clients", () => {
	it("an IPv6 source never matches an IPv4 client, and the other way", () => {
		const views = [view("v6only", 10, ["2001:db8::/32"]), view("v4only", 20, ["192.0.2.0/24"])];
		const c = buildClassifier({ views, defaultName: null, privateTable: [] }).classify;
		expect(c("192.0.2.7", null).view).toBe("v4only");
		expect(c("2001:db8::1", null).view).toBe("v6only");
	});

	it("a mapped client sees only IPv4 sources, at any spelling", () => {
		const views = [view("v4", 10, ["192.0.2.0/24"]), view("v6", 20, ["2001:db8::/32"])];
		const c = buildClassifier({ views, defaultName: null, privateTable: [] }).classify;
		expect(c("::ffff:192.0.2.7", null).view).toBe("v4");
		expect(c(new Uint8Array([192, 0, 2, 7]), null).view).toBe("v4");
	});
});

describe("listeners as a filter", () => {
	const views = [view("lan", 10, ["192.0.2.0/24"]), view("pods", 20, ["192.0.2.10/32"], ["pods"])];
	const c = buildClassifier({ views, defaultName: null, privateTable: [] }).classify;

	it("an unknown listener and null both see only listener-agnostic views", () => {
		expect(c("192.0.2.7", "nosuch").view).toBe("lan");
		expect(c("192.0.2.7", null).view).toBe("lan");
	});

	it("a non-string listener is refused BAD_LISTENER on listener", () => {
		let err;
		try {
			c("192.0.2.7", 42);
		} catch (e) {
			err = e;
		}
		expect(err?.code).toBe("BAD_LISTENER");
		expect(err?.field).toBe("listener");
	});

	it("an empty source list matches nothing — the view never wins", () => {
		const withEmpty = [view("empty", 1, []), view("lan", 10, ["192.0.2.0/24"])];
		expect(buildClassifier({ views: withEmpty, defaultName: null, privateTable: [] }).classify("192.0.2.7", null).view).toBe("lan");
	});
});

describe("isLan and the default's internal flag", () => {
	it("a private client in a non-internal view is LAN by address; a public client there is not", () => {
		const views = [view("lan", 10, ["192.0.2.0/24"]), view("public", 100, [])];
		const c = buildClassifier({ views, defaultName: "public", privateTable: FIXTURE_TABLE }).classify;
		expect(c("192.0.2.7", null).isLan).toBe(true);
		expect(c("203.0.113.9", null).isLan).toBe(false);
	});

	it("a client in an internal view is LAN by the flag, public or private", () => {
		const views = [view("internal", 10, ["198.51.100.0/24"], [], { internal: true })];
		const c = buildClassifier({ views, defaultName: null, privateTable: [] }).classify;
		expect(c("198.51.100.7", null).isLan).toBe(true); // in the source, not in the private table
		expect(c("203.0.113.9", null).view).toBe("(fallback)"); // outside the source: no match at all
	});

	it("the default view's internal applies when nothing matches", () => {
		const views = [view("public", 100, [], [], { internal: true })];
		const c = buildClassifier({ views, defaultName: "public", privateTable: [] }).classify;
		expect(c("203.0.113.9", null).isLan).toBe(true);
		expect(c("203.0.113.9", null).matched.by).toBe("default");
	});

	it("an internal view's two pair slots are the same object", () => {
		const views = [view("internal", 10, ["198.51.100.0/24"], [], { internal: true })];
		const builtOne = buildClassifier({ views, defaultName: null, privateTable: [] });
		const first = builtOne.classify("198.51.100.7", null);
		const second = builtOne.classify("198.51.100.250", null);
		expect(first).toBe(second); // the same frozen object: internal pins both slots
	});
});

describe("the fallback", () => {
	it("FALLBACK_VIEW is frozen, internal false, recursion false, and its name fails the grammar", () => {
		expect(Object.isFrozen(FALLBACK_VIEW)).toBe(true);
		expect(FALLBACK_VIEW.internal).toBe(false);
		expect(FALLBACK_VIEW.recursion).toBe(false);
		expect(FALLBACK_VIEW.name).toBe("(fallback)");
	});

	it("with no default, the fallback pair serves, matched by fallback", () => {
		const views = [view("lan", 10, ["192.0.2.0/24"])];
		const c = buildClassifier({ views, defaultName: null, privateTable: [] }).classify;
		const out = c("203.0.113.9", null);
		expect(out.view).toBe("(fallback)");
		expect(out.matched.by).toBe("fallback");
		expect(out.isLan).toBe(false);
	});

	it("a private client's fallback result is LAN", () => {
		const views = [view("lan", 10, ["192.0.2.0/24"])];
		const c = buildClassifier({ views, defaultName: "public", privateTable: FIXTURE_TABLE }).classify;
		expect(c("192.0.2.7", "nosuch-listener").view).toBe("lan"); // lan's table entry still wins
		const noViews = buildClassifier({ views: [], defaultName: null, privateTable: FIXTURE_TABLE }).classify;
		expect(noViews("192.0.2.7", null).view).toBe("(fallback)");
		expect(noViews("192.0.2.7", null).isLan).toBe(true);
	});

	it("with no views at all, the fallback serves every client", () => {
		const c = buildClassifier({ views: [], defaultName: "public", privateTable: [] }).classify;
		expect(c("192.0.2.7", null).view).toBe("(fallback)");
		expect(c("2001:db8::1", "pods").view).toBe("(fallback)");
	});
});

describe("freezing and identity", () => {
	it("results are frozen, and the same client gets the same object across calls", () => {
		const c = built().classify;
		const first = c("192.0.2.7", "udp-lan");
		expect(Object.isFrozen(first)).toBe(true);
		expect(Object.isFrozen(first.matched)).toBe(true);
		expect(c("192.0.2.7", "udp-lan")).toBe(first);
	});

	it("the built object and its warnings are frozen", () => {
		const out = built();
		expect(Object.isFrozen(out)).toBe(true);
		expect(Object.isFrozen(out.warnings)).toBe(true);
	});

	it("a duplicated hand-built private-table entry builds — the seal's onShadowed is a no-op (r2 should-fix 2)", () => {
		const entry = { family: 4, value: 0xc0000200, length: 24, canonical: "192.0.2.0/24" };
		const out = buildClassifier({ views: FIXTURE_VIEWS, defaultName: "public", privateTable: [entry, entry] });
		expect(out.classify("192.0.2.7", null).isLan).toBe(true);
	});

	it("two * views tying emit ONE SHADOWED_SOURCE, not one per family cell (r1 nit)", () => {
		const views = [view("any", 10, ["*"]), view("any-old", 20, ["*"])];
		const out = buildClassifier({ views, defaultName: null, privateTable: [] });
		const duplicates = out.warnings.filter((w) => w.code === "SHADOWED_SOURCE" && w.view === "any-old");
		expect(duplicates).toHaveLength(1);
	});

	it("a private and a public client get the two different slots", () => {
		const views = [view("lan", 10, ["192.0.2.0/24"])];
		const builtOne = buildClassifier({ views, defaultName: null, privateTable: FIXTURE_TABLE });
		const lan = builtOne.classify("192.0.2.7", null);
		const wan = builtOne.classify("203.0.113.9", null);
		expect(lan).not.toBe(wan);
		expect(lan.isLan).toBe(true);
		expect(wan.isLan).toBe(false);
	});
});

describe("entryCount (§4.3)", () => {
	it("* counts 2, an empty list counts 0, listeners multiply", () => {
		expect(entryCount({ match: { sources: ["*"], listeners: [] } })).toBe(2);
		expect(entryCount({ match: { sources: [], listeners: [] } })).toBe(0);
		expect(entryCount({ match: { sources: ["192.0.2.0/24"], listeners: [] } })).toBe(1);
		expect(entryCount({ match: { sources: ["192.0.2.0/24", "2001:db8:1::/48"], listeners: ["a", "b"] } })).toBe(4);
	});
});

describe("fingerprintInput (§5)", () => {
	it("the default name, the sorted private entries, and per-view rows sorted by name", () => {
		const views = [view("b", 20, ["192.0.2.0/24"], ["b-l"]), view("a", 10, ["*"], [])];
		views[1].effectiveRecursion = true;
		const input = fingerprintInput("a", views, parsePrivateTable(["2001:db8:1::/48", "192.0.2.0/24"]).table);
		expect(input[0]).toBe("a");
		expect(input[1]).toEqual(["192.0.2.0/24", "2001:db8:1::/48"]);
		expect(input[2]).toEqual(["a", 10, true, false, ["*"], []]);
		expect(input[3]).toEqual(["b", 20, false, false, ["192.0.2.0/24"], ["b-l"]]);
	});

	it("a null default and an empty table", () => {
		const input = fingerprintInput(null, [], []);
		expect(input[0]).toBeNull();
		expect(input[1]).toEqual([]);
		expect(input).toHaveLength(2);
	});
});

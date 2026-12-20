/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/views/cidr.test.vitest.mjs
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
 * @fileoverview The CIDR suite (CLDMV/digby#15 §17.5): every accepted form and its canonical text; the RFC 5952
 * cases; every BAD_CIDR reason one case each; mapped sources at /96, /120 and /128 with `::/0` and `::/80` staying
 * IPv6; `parseClient` on strings, `%zone` strings, mapped strings and `Uint8Array(4/16)`; `parsePrivateTable`'s
 * NOT_A_LIST, PARSE, LIMIT at 257 entries, de-duplication and `*` refused. Addresses come only from the
 * documentation ranges (§17.2).
 */

import { describe, expect, it } from "vitest";
import { contains, formatIPv4, formatIPv6, isBroad, key, MASK4, MASK6, parseCidr, parseClient, parsePrivateTable, PRIVATE_TABLE_LIMIT } from "../../src/lib/cidr.mjs";

/** The BAD_CIDR assertion helper: the code and (when given) the reason fragment of the message. */
const badCidr = (call, fragment) => {
	let err;
	try {
		call();
	} catch (e) {
		err = e;
	}
	expect(err?.code).toBe("BAD_CIDR");
	if (fragment) expect(err.message).toContain(fragment);
	return err;
};

describe("parseCidr: accepted forms and their canonical text", () => {
	it("an IPv4 bare address means /32", () => {
		expect(parseCidr("192.0.2.7")).toEqual({ family: 4, value: 0xc0000207, length: 32, canonical: "192.0.2.7/32" });
	});

	it("an IPv4 CIDR keeps its prefix and canonicalizes", () => {
		expect(parseCidr("192.0.2.0/24")).toEqual({ family: 4, value: 0xc0000200, length: 24, canonical: "192.0.2.0/24" });
	});

	it("an IPv4 /0", () => {
		expect(parseCidr("0.0.0.0/0")).toEqual({ family: 4, value: 0, length: 0, canonical: "0.0.0.0/0" });
	});

	it("an IPv6 bare address means /128", () => {
		expect(parseCidr("2001:db8:1::5")).toEqual({ family: 6, value: 0x20010db8000100000000000000000005n, length: 128, canonical: "2001:db8:1::5/128" });
	});

	it("an IPv6 CIDR keeps its prefix", () => {
		expect(parseCidr("2001:db8:1::/48")).toEqual({ family: 6, value: 0x20010db80001n << 80n, length: 48, canonical: "2001:db8:1::/48" });
	});

	it("an IPv6 /0", () => {
		expect(parseCidr("::/0")).toEqual({ family: 6, value: 0n, length: 0, canonical: "::/0" });
	});

	it("an IPv6 with a dotted tail parses, and the canonical text has none", () => {
		expect(parseCidr("64:ff9b::192.0.2.1")).toEqual({ family: 6, value: (0x64n << 112n) | (0xff9bn << 96n) | 0xc0000201n, length: 128, canonical: "64:ff9b::c000:201/128" });
	});

	it("uppercase hex input canonicalizes to lowercase", () => {
		expect(parseCidr("2001:DB8:1::5").canonical).toBe("2001:db8:1::5/128");
	});
});

describe("parseCidr: the RFC 5952 canonical text", () => {
	it("a single zero group stays uncompressed", () => {
		expect(parseCidr("2001:db8:0:1:1:1:1:1").canonical).toBe("2001:db8:0:1:1:1:1:1/128");
	});

	it("the all-zero address compresses to ::", () => {
		expect(parseCidr("::").canonical).toBe("::/128");
	});

	it("the loopback compresses to ::1", () => {
		expect(parseCidr("::1").canonical).toBe("::1/128");
	});

	it("a trailing zero run compresses", () => {
		expect(parseCidr("2001:db8:1::").canonical).toBe("2001:db8:1::/128");
	});

	it("a tie compresses the first run", () => {
		// Two equal-length zero runs inside 2001:db8::/32: the first is compressed (§4.1, RFC 5952).
		expect(parseCidr("2001:db8:0:0:1:0:0:2").canonical).toBe("2001:db8::1:0:0:2/128");
	});

	it("a dotted tail on a non-mapped address outputs in hex", () => {
		expect(parseCidr("64:ff9b::192.0.2.1/128").canonical).toBe("64:ff9b::c000:201/128");
	});

	it("the longest run wins, not the first", () => {
		expect(parseCidr("2001:db8:0:0:0:1:0:0").canonical).toBe("2001:db8::1:0:0/128");
	});

	it("nine groups are refused — a full spelling has exactly eight", () => {
		badCidr(() => parseCidr("2001:db8:0:1:2:3:4:5:6"), null);
	});
});

describe("parseCidr: every BAD_CIDR reason, one case each", () => {
	it("the * token is refused — normalization handles it before parsing", () => {
		badCidr(() => parseCidr("*"), "*");
	});

	it("a %zone is refused", () => {
		badCidr(() => parseCidr("fe80::1%eth0"), "zone");
	});

	it("host bits set below the prefix are refused, with the network form", () => {
		badCidr(() => parseCidr("192.0.2.7/24"), "use 192.0.2.0/24");
	});

	it("IPv6 host bits are refused the same way", () => {
		badCidr(() => parseCidr("2001:db8:1::5/48"), "use 2001:db8:1::/48");
	});

	it("an IPv4 octet over 255", () => {
		badCidr(() => parseCidr("192.0.2.256"), null);
	});

	it("an IPv4 leading zero is refused, 0 itself allowed", () => {
		badCidr(() => parseCidr("192.0.2.010"), null);
		expect(parseCidr("192.0.2.0").family).toBe(4);
	});

	it("an IPv4 with three octets or whitespace", () => {
		badCidr(() => parseCidr("192.0.2"), null);
		badCidr(() => parseCidr("192.0.2.1 "), null);
	});

	it("a prefix longer than the family's maximum", () => {
		badCidr(() => parseCidr("192.0.2.0/33"), "32");
		badCidr(() => parseCidr("2001:db8::/129"), "128");
	});

	it("a leading zero in the prefix — IPv4 and IPv6", () => {
		badCidr(() => parseCidr("192.0.2.0/024"), "leading zero");
		badCidr(() => parseCidr("2001:db8::/048"), "leading zero");
	});

	it("a prefix that is not a decimal number", () => {
		badCidr(() => parseCidr("192.0.2.0/abc"), null);
	});

	it("a non-string input", () => {
		badCidr(() => parseCidr(undefined), null);
		badCidr(() => parseCidr(""), null);
	});

	it("IPv6 structural refusals: two ::, three colons, a group over four digits", () => {
		badCidr(() => parseCidr("1::2::3"), null);
		badCidr(() => parseCidr("1:::2"), null);
		badCidr(() => parseCidr("12345::"), null);
	});

	it("an IPv6 with nine groups", () => {
		badCidr(() => parseCidr("1:2:3:4:5:6:7:8:9"), null);
	});

	it("a dotted tail not at the end", () => {
		badCidr(() => parseCidr("192.0.2.5::1"), null);
	});
});

describe("the IPv4-mapped forms", () => {
	it("a mapped source at /96 becomes the IPv4 /0 — ::ffff:0:0/96 is the whole mapped space", () => {
		expect(parseCidr("::ffff:0:0/96")).toEqual({ family: 4, value: 0, length: 0, canonical: "0.0.0.0/0" });
	});

	it("a mapped /96 with host bits set is refused before the remap", () => {
		badCidr(() => parseCidr("::ffff:192.0.2.0/96"), "host bits");
	});

	it("a mapped source at /120 becomes the IPv4 /24", () => {
		expect(parseCidr("::ffff:192.0.2.0/120")).toEqual({ family: 4, value: 0xc0000200, length: 24, canonical: "192.0.2.0/24" });
	});

	it("a mapped source at /128 becomes the IPv4 /32", () => {
		expect(parseCidr("::ffff:192.0.2.7/128")).toEqual({ family: 4, value: 0xc0000207, length: 32, canonical: "192.0.2.7/32" });
	});

	it("::/0 stays IPv6 — it never matches a mapped IPv4 client", () => {
		expect(parseCidr("::/0").family).toBe(6);
	});

	it("::/80 stays IPv6 — a shorter IPv6 source is never remapped", () => {
		const parsed = parseCidr("::/80");
		expect(parsed.family).toBe(6);
		expect(parsed.length).toBe(80);
	});
});

describe("parseClient", () => {
	it("an IPv4 string", () => {
		expect(parseClient("192.0.2.7")).toEqual({ family: 4, value: 0xc0000207 });
	});

	it("an IPv6 string", () => {
		expect(parseClient("2001:db8:1::5")).toEqual({ family: 6, value: 0x20010db8000100000000000000000005n });
	});

	it("a %zone string is stripped — this test is about link-local zone ids (RFC 4007), the one place %zone appears", () => {
		expect(parseClient("fe80::1%eth0")).toEqual({ family: 6, value: 0xfe800000000000000000000000000001n });
	});

	it("a %zone on an IPv4 string is refused — a zone id is an IPv6 concept (the r1 round's nit)", () => {
		let err;
		try {
			parseClient("192.0.2.1%eth0");
		} catch (e) {
			err = e;
		}
		expect(err?.code).toBe("BAD_ADDRESS");
	});

	it("a mapped string becomes IPv4", () => {
		expect(parseClient("::ffff:198.51.100.4")).toEqual({ family: 4, value: 0xc6336404 });
	});

	it("a 4-byte Uint8Array", () => {
		expect(parseClient(new Uint8Array([192, 0, 2, 7]))).toEqual({ family: 4, value: 0xc0000207 });
	});

	it("a 16-byte Uint8Array", () => {
		expect(parseClient(new Uint8Array([0x20, 0x01, 0x0d, 0xb8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]))).toEqual({ family: 6, value: (0x20010db8n << 96n) | 1n });
	});

	it("a mapped 16-byte Uint8Array becomes IPv4", () => {
		const bytes = new Uint8Array(16);
		bytes[10] = 0xff;
		bytes[11] = 0xff;
		bytes[12] = 192;
		bytes[15] = 7;
		expect(parseClient(bytes)).toEqual({ family: 4, value: 0xc0000007 });
	});

	it("anything else is BAD_ADDRESS", () => {
		for (const bad of [undefined, 42, new Uint8Array(6), "not-an-address", "192.0.2.256", "1:2::3::4"]) {
			let err;
			try {
				parseClient(bad);
			} catch (e) {
				err = e;
			}
			expect(err?.code).toBe("BAD_ADDRESS");
			expect(err?.field).toBe("client");
		}
	});
});

describe("the masks and the masked key", () => {
	it("MASK4 at the edges", () => {
		expect(MASK4(0)).toBe(0);
		expect(MASK4(32)).toBe(0xffffffff);
		expect(MASK4(24)).toBe(0xffffff00);
	});

	it("MASK6 at the edges", () => {
		expect(MASK6(0)).toBe(0n);
		expect(MASK6(128)).toBe((1n << 128n) - 1n);
		expect(MASK6(48)).toBe(((1n << 48n) - 1n) << 80n);
	});

	it("key masks the address to its network", () => {
		const a = { family: 4, value: 0xc0000207 };
		expect(key(a, 24)).toBe(0xc0000200);
		expect(key(a, 32)).toBe(0xc0000207);
		const b = { family: 6, value: 0x20010db8000100000000000000000005n };
		expect(key(b, 48)).toBe(0x20010db80001n << 80n);
	});
});

describe("isBroad — the union of the private table (§3.5, the r1 review's should-fix 1)", () => {
	const TABLE = parsePrivateTable(["192.0.2.0/24", "2001:db8:1::/48"]).table;

	it("a source shorter than the family floor, inside one entry, is not BROAD", () => {
		const wide = parsePrivateTable(["2001:db8::/32"]).table;
		expect(isBroad(parseCidr("2001:db8:100::/40"), wide)).toBe(false);
	});

	it("a source shorter than the floor, outside the table, is BROAD", () => {
		expect(isBroad(parseCidr("2001:db8:2::/47"), TABLE)).toBe(true);
	});

	it("a source covered by the UNION of two entries is not BROAD", () => {
		const half = parsePrivateTable(["2001:db8::/33", "2001:db8:8000::/33"]).table;
		expect(isBroad(parseCidr("2001:db8::/32"), half)).toBe(false);
	});

	it("a source that straddles the union is still BROAD — the union leaves the c000–ffff quarter out", () => {
		const holed = parsePrivateTable(["2001:db8::/33", "2001:db8:8000::/34"]).table;
		expect(isBroad(parseCidr("2001:db8::/32"), holed)).toBe(true);
	});

	it("a /23 over hole and straddle entries is BROAD — the gap branch fires (the r2 review's should-fix 1)", () => {
		const parts = parsePrivateTable(["192.0.2.0/25", "192.0.2.128/26"]).table;
		expect(isBroad(parseCidr("192.0.2.0/23"), parts)).toBe(true);
	});

	it("a source covered by two /25s inside it is not BROAD — partial overlaps count", () => {
		const halves = parsePrivateTable(["192.0.2.0/25", "192.0.2.128/25"]).table;
		expect(isBroad(parseCidr("192.0.2.0/24"), halves)).toBe(false);
	});

	it("an empty table judges nothing BROAD", () => {
		expect(isBroad(parseCidr("2001:db8::/32"), [])).toBe(false);
	});

	it("a source at or past the family floor is never BROAD", () => {
		expect(isBroad(parseCidr("192.0.2.0/24"), TABLE)).toBe(false);
		expect(isBroad(parseCidr("2001:db8::/48"), TABLE)).toBe(false);
	});
});

describe("contains — the masked-key containment the BROAD test uses", () => {
	it("a /24 contains a /32 inside it", () => {
		expect(contains(parseCidr("192.0.2.0/24"), parseCidr("192.0.2.53/32"))).toBe(true);
	});

	it("a /24 does not contain a sibling /24 or an address outside it", () => {
		expect(contains(parseCidr("192.0.2.0/24"), parseCidr("198.51.100.0/24"))).toBe(false);
		expect(contains(parseCidr("192.0.2.0/24"), parseCidr("203.0.113.0/24"))).toBe(false);
	});

	it("a shorter CIDR never contains a longer one of another family", () => {
		expect(contains(parseCidr("192.0.2.0/24"), parseCidr("2001:db8::/48"))).toBe(false);
	});
});

describe("parsePrivateTable (§4.5)", () => {
	it("a value that is not an array is treated as [] with NOT_A_LIST and NO_PRIVATE_RANGES", () => {
		const { table, warnings } = parsePrivateTable("192.0.2.0/24");
		expect(table).toEqual([]);
		expect(warnings.map((w) => `${w.code} ${w.reason}`)).toEqual(["BAD_PRIVATE_RANGE NOT_A_LIST", "NO_PRIVATE_RANGES EMPTY"]);
	});

	it("a failing entry is skipped with PARSE naming the index", () => {
		const { table, warnings } = parsePrivateTable(["192.0.2.0/24", "not-an-address", "203.0.113.0/24"]);
		expect(table.map((entry) => entry.canonical)).toEqual(["192.0.2.0/24", "203.0.113.0/24"]);
		expect(warnings).toEqual([{ code: "BAD_PRIVATE_RANGE", reason: "PARSE", index: 1, message: expect.any(String) }]);
	});

	it("the * token is refused as a private entry", () => {
		const { table, warnings } = parsePrivateTable(["*"]);
		expect(table).toEqual([]);
		expect(warnings[0].reason).toBe("PARSE");
	});

	it("257 distinct entries warn LIMIT once and keep the first 256", () => {
		const entries = Array.from({ length: PRIVATE_TABLE_LIMIT }, (_, i) => `203.0.113.${i}/32`);
		entries.push("198.51.100.0/32");
		const { table, warnings } = parsePrivateTable(entries);
		expect(table).toHaveLength(PRIVATE_TABLE_LIMIT);
		expect(warnings.map((w) => `${w.code} ${w.reason}`)).toEqual(["BAD_PRIVATE_RANGE LIMIT"]);
	});

	it("LIMIT names the RAW index where the budget ran out, not the distinct count (the r2 review's should-fix 2)", () => {
		const entries = Array.from({ length: 255 }, (_, i) => `203.0.113.${i}/32`);
		entries.push("not-an-address"); // PARSE at raw index 255
		entries.push("198.51.100.0/32"); // the 256th distinct entry
		entries.push("198.51.100.1/32"); // over the budget at raw index 257
		const { table, warnings } = parsePrivateTable(entries);
		expect(table).toHaveLength(256);
		const limit = warnings.find((w) => w.reason === "LIMIT");
		expect(limit?.index).toBe(257);
		expect(warnings.find((w) => w.reason === "PARSE")?.index).toBe(255);
	});

	it("duplicates collapse — a 257th entry that duplicates an earlier one is not a LIMIT", () => {
		const entries = Array.from({ length: PRIVATE_TABLE_LIMIT }, (_, i) => `203.0.113.${i}/32`);
		entries.push("203.0.113.0/32");
		const { table, warnings } = parsePrivateTable(entries);
		expect(table).toHaveLength(PRIVATE_TABLE_LIMIT);
		expect(warnings).toEqual([]);
	});

	it("an empty list gives NO_PRIVATE_RANGES", () => {
		const { table, warnings } = parsePrivateTable([]);
		expect(table).toEqual([]);
		expect(warnings.map((w) => w.code)).toEqual(["NO_PRIVATE_RANGES"]);
	});

	it("the fixture table parses clean", () => {
		const { table, warnings } = parsePrivateTable(["192.0.2.0/24", "2001:db8:1::/48"]);
		expect(warnings).toEqual([]);
		expect(table.map((entry) => entry.canonical)).toEqual(["192.0.2.0/24", "2001:db8:1::/48"]);
	});
});

describe("formatIPv4 and formatIPv6", () => {
	it("formatIPv4 without leading zeros", () => {
		expect(formatIPv4(0xc0000207)).toBe("192.0.2.7");
		expect(formatIPv4(0)).toBe("0.0.0.0");
	});

	it("formatIPv6 compresses per RFC 5952", () => {
		expect(formatIPv6(0x20010db8000100000000000000000005n)).toBe("2001:db8:1::5");
		expect(formatIPv6((0x64n << 112n) | (0xff9bn << 96n))).toBe("64:ff9b::");
	});
});

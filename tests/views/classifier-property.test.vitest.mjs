/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/views/classifier-property.test.vitest.mjs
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
 * @fileoverview The classifier property test (CLDMV/digby#15 §17.5): 300 configurations of 1–8 views drawn from the
 * documentation ranges (prefixes inside the three IPv4 /24s at lengths 24–32, `2001:db8::/32` at lengths 32–128,
 * mapped `::ffff:192.0.2.0/120` forms, `::/0`, `*` and empty lists), orders 0–3, listener sets from a pool of four,
 * one default (sometimes none), a private table that is a random subset of the fixture — then 300 queries each
 * (same ranges, mapped and Uint8Array forms, a pool listener, null or an unknown name). `classify(c, l)` must equal
 * tests/helpers/reference.mjs on `view` and `isLan`. A mismatch prints the seed and the minimal configuration.
 * The generator is written by hand (a seeded mulberry32, the wire suite's prng shape) — no property-testing
 * dependency is added.
 */

import { describe, expect, it } from "vitest";
import { buildClassifier } from "../../src/lib/classifier.mjs";
import { parsePrivateTable } from "../../src/lib/cidr.mjs";
import { parseClientReference, parseSourceReference, referenceClassify } from "../helpers/reference.mjs";

/** An address INSIDE the CIDR, as a client the classifier accepts — dotted or mapped for IPv4, a full-form string
 * or a 16-byte Uint8Array for IPv6 — so the /48–/128 walk and isLan-by-address are really exercised
 * (the r1 review's should-fix 2). */
function clientInside(text, g) {
	const parsed = parseSourceReference(text);
	if (parsed === null) return null;
	if (parsed.family === 4) {
		let value = BigInt(parsed.value);
		const bits = 32n - BigInt(parsed.length);
		if (bits > 0n) value |= BigInt(g.int(0, Number((1n << bits) - 1n)));
		const dotted = `${(value >> 24n) & 255n}.${(value >> 16n) & 255n}.${(value >> 8n) & 255n}.${value & 255n}`;
		return g.chance(0.5) ? dotted : `::ffff:${dotted}`;
	}
	let value = parsed.value;
	const bits = 128n - BigInt(parsed.length);
	for (let bit = 0; bit < Number(bits); bit++) if (g.chance(0.5)) value |= 1n << BigInt(127 - parsed.length - bit);
	const groups = [];
	for (let i = 0; i < 8; i++) groups.push(Number((value >> BigInt((7 - i) * 16)) & 0xffffn).toString(16));
	if (g.chance(0.5)) return groups.join(":");
	const bytes = new Uint8Array(16);
	for (let i = 0; i < 16; i++) bytes[i] = Number((value >> BigInt((15 - i) * 8)) & 0xffn);
	return bytes;
}

/** mulberry32: small, fast, good enough for test data (the wire suite's prng shape, copied, not imported). */
function prng(seed) {
	let a = seed >>> 0;
	const next = () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	const int = (lo, hi) => lo + Math.floor(next() * (hi - lo + 1));
	const chance = (p) => next() < p;
	const pick = (list) => list[Math.floor(next() * list.length)];
	return { next, int, chance, pick };
}

/** A seed: from DIGBY_VIEWS_SEED when set, otherwise random, always printed. */
const seedFromEnv = () => {
	const env = process.env.DIGBY_VIEWS_SEED;
	if (env !== undefined && env !== "") return Number(env) >>> 0;
	return Math.floor(Math.random() * 0x100000000) >>> 0;
};

const LISTENER_POOL = ["udp-lan", "udp-dns", "pods", "mgmt"];
const V4_BASES = [
	{ text: "192.0.2", value: (192 << 24) | (0 << 16) | (2 << 8) },
	{ text: "198.51.100", value: (198 << 24) | (51 << 16) | (100 << 8) },
	{ text: "203.0.113", value: (203 << 24) | (0 << 16) | (113 << 8) }
];
const FIXTURE_RANGES = ["192.0.2.0/24", "2001:db8:1::/48"];

/** A random IPv4 CIDR inside one of the documentation /24s, at a length 24–32, host bits clean. */
function v4Source(g) {
	const base = g.pick(V4_BASES);
	const length = g.int(24, 32);
	let value = base.value;
	for (let bit = 24; bit < length; bit++) if (g.chance(0.5)) value |= 1 << (31 - bit);
	value >>>= 0;
	const parts = [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
	return `${parts.join(".")}/${length}`;
}

/** A random IPv6 CIDR inside 2001:db8::/32, at a length 32–128, spelled in full 8-group form, host bits clean. */
function v6Source(g) {
	const length = g.int(32, 128);
	let value = 0x20010db8n << 96n;
	for (let bit = 32; bit < length; bit++) if (g.chance(0.5)) value |= 1n << BigInt(127 - bit);
	const groups = [];
	for (let i = 0; i < 8; i++) groups.push(Number((value >> BigInt((7 - i) * 16)) & 0xffffn).toString(16));
	return `${groups.join(":")}/${length}`;
}

/** A random mapped source with CLEAN host bits (a mapped CIDR with bits set below its prefix is refused): the
 * /96 is the whole mapped space, /120 sits on the 192.0.2.0 network, /128 carries a full address — the /112 form
 * is dropped (the r2 review's fixture note: it is not a documentation-range form). */
function mappedSource(g) {
	const length = g.pick([96, 120, 128]);
	if (length === 96) return "::ffff:0:0/96";
	if (length === 120) return "::ffff:192.0.2.0/120";
	return `::ffff:192.0.2.${g.int(0, 255)}/128`;
}

/** A random client from the same ranges: an IPv4 or IPv6 string, a mapped string, or a Uint8Array. */
function client(g) {
	const kind = g.int(0, 3);
	if (kind === 0) {
		const base = g.pick(V4_BASES);
		return `${base.text}.${g.int(0, 255)}`;
	}
	if (kind === 1) {
		const value = (0x20010db8n << 96n) | (BigInt(g.int(0, 0xffff)) << 64n) | (BigInt(g.int(0, 0xffff)) << 48n) | BigInt(g.int(0, 0xffffffff));
		const groups = [];
		for (let i = 0; i < 8; i++) groups.push(Number((value >> BigInt((7 - i) * 16)) & 0xffffn).toString(16));
		return groups.join(":");
	}
	if (kind === 2) return `::ffff:192.0.2.${g.int(0, 255)}`;
	const which = g.int(0, 1);
	if (which === 0) {
		const bytes = new Uint8Array(4);
		for (let i = 0; i < 4; i++) bytes[i] = g.int(0, 255);
		return bytes;
	}
	const bytes = new Uint8Array(16);
	bytes[0] = 0x20;
	bytes[1] = 0x01;
	bytes[2] = 0x0d;
	bytes[3] = 0xb8;
	for (let i = 4; i < 16; i++) bytes[i] = g.int(0, 255);
	return bytes;
}

/** A random configuration: 1–8 views, orders 0–3, pool listeners, one default (sometimes none). */
function config(g) {
	const count = g.int(1, 8);
	const views = [];
	for (let i = 0; i < count; i++) {
		const sources = [];
		const shape = g.int(0, 5);
		if (shape === 0) {
			sources.push("*");
		} else if (shape === 1) {
			sources.push("::/0");
		} else if (shape === 2) {
			// empty
		} else {
			const n = g.int(1, 4);
			for (let s = 0; s < n; s++) {
				const which = g.int(0, 2);
				sources.push(which === 0 ? v4Source(g) : which === 1 ? v6Source(g) : mappedSource(g));
			}
		}
		const seen = new Set();
		const unique = sources.filter((source) => (seen.has(source) ? false : (seen.add(source), true)));
		if (unique.length > 1 && unique.includes("*")) continue; // the generator never builds a rule-breaking row
		const listeners = LISTENER_POOL.filter(() => g.chance(0.4));
		views.push({
			name: `view${i}`,
			order: g.int(0, 3),
			match: { sources: unique, listeners, networks: [] },
			recursion: false,
			internal: g.chance(0.5),
			effectiveRecursion: false
		});
	}
	if (views.length === 0) views.push({ name: "view0", order: 0, match: { sources: [], listeners: [], networks: [] }, recursion: false, internal: false, effectiveRecursion: false });
	const defaultName = g.chance(0.8) ? g.pick(views).name : null;
	const privateRanges = FIXTURE_RANGES.filter(() => g.chance(0.7));
	return { views, defaultName, privateRanges };
}

describe("the classifier property (§17.5)", () => {
	it("classify agrees with the reference over 300 configurations × 300 queries", () => {
		const seed = seedFromEnv();
		const g = prng(seed);
		let checked = 0;
		let v6LanByAddress = 0; // an IPv6 client that is LAN because it sits in a private range
		let v6DeepHits = 0; // an IPv6 client matching an IPv6 source at /48 or longer
		const inside = (source, theClient) => {
			const a = parseClientReference(theClient);
			if (a === null || a.family !== source.family) return false;
			const bits = a.family === 4 ? 32n : 128n;
			const shift = bits - BigInt(source.length);
			return shift <= 0n ? BigInt(a.value) === BigInt(source.value) : (BigInt(a.value) >> shift) === (BigInt(source.value) >> shift);
		};
		for (let c = 0; c < 300; c++) {
			const one = config(g);
			const { table } = parsePrivateTable(one.privateRanges);
			const builtClassifier = buildClassifier({ views: one.views, defaultName: one.defaultName, privateTable: table });
			for (let q = 0; q < 300; q++) {
				// Half the queries draw the client from INSIDE a drawn source or private range, so the longest
				// /48–/128 prefix walk and isLan-by-address actually hit (the r1 review's should-fix 2); the other
				// half stays random over the same ranges.
				let theClient = client(g);
				if (g.chance(0.5)) {
					const pool = [...one.views.flatMap((v) => v.match?.sources ?? []), ...one.privateRanges].filter((text) => text && text !== "::/0");
					if (pool.length > 0) {
						const drawn = clientInside(g.pick(pool), g);
						if (drawn !== null) theClient = drawn;
					}
				}
				const theListener = g.chance(0.5) ? g.pick(LISTENER_POOL) : g.chance(0.5) ? null : "nosuch";
				const got = builtClassifier.classify(theClient, theListener);
				const want = referenceClassify(one, theClient, theListener);
				checked += 1;
				// The hit counts (the r2 review's N3): IPv6 LAN-by-address and the deep /48+ walk must actually fire,
				// or the agreement proves nothing about them.
				const clientIsV6 = theClient instanceof Uint8Array ? theClient.length === 16 : typeof theClient === "string" && theClient.includes(":") && !theClient.startsWith("::ffff:");
				if (clientIsV6) {
					if (want.isLan === true && one.privateRanges.some((text) => {
						const range = parseSourceReference(text);
						return range !== null && range.family === 6 && inside(range, theClient);
					})) v6LanByAddress += 1;
					if (one.views.some((v) => (v.match?.sources ?? []).some((text) => {
						const source = parseSourceReference(text);
						return source !== null && source.family === 6 && source.length >= 48 && inside(source, theClient);
					}))) v6DeepHits += 1;
				}
				if (got.view !== want.view || got.isLan !== want.isLan) {
					const minimal = {
						seed,
						configuration: { views: one.views, defaultName: one.defaultName, privateRanges: one.privateRanges },
						query: { client: theClient instanceof Uint8Array ? Array.from(theClient) : theClient, listener: theListener },
						got: { view: got.view, isLan: got.isLan },
						want
					};
					throw new Error(`mismatch: ${JSON.stringify(minimal)}`);
				}
			}
		}
		expect(checked).toBe(90_000);
		expect(v6LanByAddress, "IPv6 LAN-by-address never fired — the deep private walk is unexercised").toBeGreaterThan(0);
		expect(v6DeepHits, "no IPv6 query matched an IPv6 source at /48 or longer").toBeGreaterThan(0);
	});
});

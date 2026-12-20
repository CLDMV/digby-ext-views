/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/views/perf.test.vitest.mjs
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
 * @fileoverview The classifier's perf test (CLDMV/digby#15 §17.5, in the zones gate style): medians over batches of
 * 1,000 calls, at 1 view × 1 source and at 64 views × 1,000 sources. IPv4 at 10 lengths (/0 and /24–/32), IPv6 at
 * 20 lengths inside 2001:db8::/32, with a non-empty private table so the isLan lookup is measured. Per family the
 * large case is at most 3× the small one with a 2 µs floor; the absolute bounds are an IPv4 median under 20 µs and
 * an IPv6 median under 40 µs. The medians are logged. This suite runs in the pod only.
 */

import { describe, expect, it } from "vitest";
import { buildClassifier } from "../../src/lib/classifier.mjs";
import { parsePrivateTable } from "../../src/lib/cidr.mjs";

const TABLE = parsePrivateTable(["192.0.2.0/24", "2001:db8:1::/48"]).table;

/** The IPv4 lengths: /0 and /24–/32. */
const V4_LENGTHS = [0, 24, 25, 26, 27, 28, 29, 30, 31, 32];

/** The IPv6 lengths: 20 of them inside 2001:db8::/32, spread from /32 to /128. */
const V6_LENGTHS = Array.from({ length: 20 }, (_, i) => 32 + Math.floor(i * (96 / 19)));

/** An IPv4 CIDR at `length` inside the documentation ranges, in network form — host bits below the prefix are
 * refused, so the sources are the masked networks. */
function v4Cidr(length, index) {
	if (length === 0) return "0.0.0.0/0";
	const base = [(192 << 24) | (2 << 8), (198 << 24) | (51 << 16) | (100 << 8), (203 << 24) | (113 << 8)][index % 3];
	const mask = (0xffffffff << (32 - length)) >>> 0;
	const value = (base & mask) >>> 0;
	return `${[(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255].join(".")}/${length}`;
}

/** An IPv6 CIDR at `length` inside 2001:db8::/32, host bits clean, spelled in full. */
function v6Cidr(length, index) {
	let value = 0x20010db8n << 96n;
	const host = BigInt(index) * 0x9e3779b97f4a7c15n & ((1n << BigInt(128 - length)) - 1n);
	value |= host << 0n;
	value &= ((1n << BigInt(length)) - 1n) << BigInt(128 - length);
	const groups = [];
	for (let i = 0; i < 8; i++) groups.push(Number((value >> BigInt((7 - i) * 16)) & 0xffffn).toString(16));
	return `${groups.join(":")}/${length}`;
}

/** A classifier with `viewCount` views of `sourcesPerView` sources at the family's lengths. */
function build(viewCount, sourcesPerView, family) {
	const lengths = family === 4 ? V4_LENGTHS : V6_LENGTHS;
	const views = [];
	for (let v = 0; v < viewCount; v++) {
		const sources = [];
		for (let s = 0; s < sourcesPerView; s++) {
			const source = family === 4 ? v4Cidr(lengths[s % lengths.length], v * sourcesPerView + s) : v6Cidr(lengths[s % lengths.length], v * sourcesPerView + s);
			sources.push(source);
		}
		// Every view carries one listener, so the large build's D₁ is measured too (the r1 review's should-fix 7).
		views.push({ name: `view${v}`, order: v, match: { sources, listeners: ["pods"], networks: [] }, recursion: false, internal: false, effectiveRecursion: false });
	}
	return buildClassifier({ views, defaultName: viewCount > 0 ? "view0" : null, privateTable: TABLE });
}

/** The queries: 1,000 distinct addresses across the family's ranges. */
function queries(family) {
	const list = [];
	for (let i = 0; i < 1000; i++) {
		if (family === 4) {
			// Inside the three documentation /24s: the base network with a random final octet (§17.2).
			const base = [(192 << 24) | (2 << 8), (198 << 24) | (51 << 16) | (100 << 8), (203 << 24) | (113 << 8)][i % 3];
			const value = (base | ((i * 2654435761) >>> 0 & 0xff)) >>> 0;
			list.push(`${[(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255].join(".")}`);
		} else {
			const value = (0x20010db8n << 96n) | (BigInt(i) * 0x9e3779b97f4a7c15n & ((1n << 96n) - 1n));
			const groups = [];
			for (let k = 0; k < 8; k++) groups.push(Number((value >> BigInt((7 - k) * 16)) & 0xffffn).toString(16));
			list.push(groups.join(":"));
		}
	}
	return list;
}

/** The median per-call microseconds over 9 batches of 1,000 calls (one warm-up batch first). */
function medianMicros(builtClassifier, list) {
	const run = () => {
		const start = performance.now();
		// The listener is one the views name, so the listener table is probed on every call (the r1 review's
		// should-fix 7); every third call passes null to keep the agnostic path measured too.
		for (let i = 0; i < 1000; i++) builtClassifier.classify(list[i % list.length], i % 3 === 0 ? null : "pods");
		return ((performance.now() - start) / 1000) * 1000;
	};
	run(); // warm-up
	const times = [];
	for (let b = 0; b < 9; b++) times.push(run());
	times.sort((a, b) => a - b);
	return times[4];
}

describe("the classifier's per-call cost (§17.5)", () => {
	it("IPv4: the large build is at most 3× the small one (2 µs floor), and the median is under 20 µs", () => {
		const list = queries(4);
		const small = medianMicros(build(1, 1, 4), list);
		const large = medianMicros(build(64, 1000, 4), list);
		console.log(`[perf] ipv4 median: small ${small.toFixed(3)} µs, large ${large.toFixed(3)} µs per call`);
		expect(large).toBeLessThanOrEqual(Math.max(small * 3, 2));
		expect(small).toBeLessThan(20);
		expect(large).toBeLessThan(20);
	});

	it("IPv6: the large build is at most 3× the small one (2 µs floor), and the median is under 40 µs", () => {
		const list = queries(6);
		const small = medianMicros(build(1, 1, 6), list);
		const large = medianMicros(build(64, 1000, 6), list);
		console.log(`[perf] ipv6 median: small ${small.toFixed(3)} µs, large ${large.toFixed(3)} µs per call`);
		expect(large).toBeLessThanOrEqual(Math.max(small * 3, 2));
		expect(small).toBeLessThan(40);
		expect(large).toBeLessThan(40);
	});
});

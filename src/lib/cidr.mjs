/**
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /src/lib/cidr.mjs
 *	@Date: 2026-12-01T00:00:00-08:00
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-01T00:00:00-08:00
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview Views' own address and CIDR parsing (CLDMV/digby#15 §4.1), pure, browser-safe, no `node:` imports.
 * `node:net` is forbidden by the network audit, the wire extension's lib belongs to another extension, and
 * validation and matching must share one parser so that what is stored is exactly what is matched. IPv4 values are
 * JS numbers (unsigned 32-bit), IPv6 values BigInt — BigInt `Map` keys compare by value, which is what the
 * classifier's masked-key tables need. Also here: `parsePrivateTable`, the one parse of the app's `privateRanges`
 * setting that the compile, validate (for BROAD) and the UI all share (§4.5).
 */

import { ViewError, refuse } from "./errors.mjs";

/** The most entries a private table uses; past it one `BAD_PRIVATE_RANGE LIMIT` names the cap (§4.5). */
export const PRIVATE_TABLE_LIMIT = 256;

/** The IPv4-mapped prefix's high 96 bits: an IPv6 CIDR whose network sits inside it and whose prefix covers all
 * of them becomes the IPv4 CIDR with prefix − 96. */
const MAPPED_HIGH = 0xffffn;

/**
 * The IPv4 mask for a prefix length: the high `len` bits set. `MASK4[0]` is 0 (a /0 matches everything).
 * @param {number} len
 * @returns {number}
 */
export function MASK4(len) {
	return len === 0 ? 0 : (0xffffffff << (32 - len)) >>> 0;
}

/**
 * The IPv6 mask for a prefix length, as BigInt. `MASK6[0]` is 0n.
 * @param {number} len
 * @returns {bigint}
 */
export function MASK6(len) {
	return len === 0 ? 0n : ((1n << BigInt(len)) - 1n) << BigInt(128 - len);
}

/**
 * The masked table key for an address at a prefix length — the one lookup key every probe uses (§4.1).
 * @param {{ family: 4|6, value: number|bigint }} a
 * @param {number} len
 * @returns {number|bigint}
 */
export function key(a, len) {
	if (a.family === 4) return len === 0 ? 0 : (a.value & MASK4(len)) >>> 0;
	return len === 0 ? 0n : a.value & MASK6(len);
}

/**
 * Parse one IPv4 address: four decimal octets 0–255, no leading zeros (`0` itself is allowed), no whitespace.
 * @param {string} text
 * @returns {number|null} the unsigned 32-bit value, or null when the text does not parse
 */
function parseIPv4(text) {
	if (typeof text !== "string" || text.length === 0 || /\s/.test(text)) return null;
	const parts = text.split(".");
	if (parts.length !== 4) return null;
	let value = 0;
	for (const part of parts) {
		if (!/^[0-9]{1,3}$/.test(part)) return null;
		if (part.length > 1 && part[0] === "0") return null; // leading zeros are refused, `0` itself is allowed
		const octet = Number(part);
		if (octet > 255) return null;
		value = (value * 256 + octet) >>> 0;
	}
	return value;
}

/**
 * Parse one IPv6 address per RFC 4291: 1–4 hex digits per group, at most one `::`, an optional dotted IPv4 tail as
 * the last two groups, exactly 128 bits. No `%zone` (the caller strips or refuses it).
 * @param {string} text
 * @returns {bigint|null} the 128-bit value, or null when the text does not parse
 */
function parseIPv6(text) {
	if (typeof text !== "string" || text.length === 0 || /\s/.test(text)) return null;
	if (text.includes("%")) return null;
	if (text.includes(":::")) return null; // three colons in a row is never valid
	// An optional dotted IPv4 tail: the segment after the LAST colon, when the text carries a dot. The tail is two
	// groups (the last 32 bits). Drop the tail and its separating colon; when what remains ends in `:` the removed
	// colon was the second of a `::`, so it goes back — otherwise `::1.2.3.4` would read as a single colon.
	let tail = 0n;
	let body = text;
	if (text.includes(".")) {
		const at = text.lastIndexOf(":");
		if (at < 0) return null; // a bare IPv4 string is not an IPv6 address
		const v4 = parseIPv4(text.slice(at + 1));
		if (v4 === null) return null;
		tail = BigInt(v4);
		body = text.slice(0, at);
		if (body.endsWith(":")) body += ":";
	}
	const halves = body.split("::");
	if (halves.length > 2) return null; // at most one `::`
	const groupsOf = (side) => (side === undefined || side.length === 0 ? [] : side.split(":"));
	const left = groupsOf(halves[0]);
	const right = groupsOf(halves[1]);
	const groups = [];
	for (const group of [...left, ...right]) {
		if (!/^[0-9a-fA-F]{1,4}$/.test(group)) return null;
		groups.push(parseInt(group, 16));
	}
	const tailGroups = text.includes(".") ? 2 : 0;
	const total = groups.length + tailGroups;
	if (halves.length === 2) {
		if (total > 7) return null; // `::` stands for at least one zero group
	} else if (total !== 8) {
		return null; // without `::` the address is spelled in full
	}
	// Layout, big-endian: [left groups][zero groups the `::` stands for][right groups][dotted tail].
	const missing = 8 - tailGroups - groups.length; // zero groups the `::` stands for (0 without a `::`)
	let value = 0n;
	for (const group of groups.slice(0, left.length)) value = (value << 16n) | BigInt(group);
	value <<= BigInt(missing * 16);
	for (const group of groups.slice(left.length)) value = (value << 16n) | BigInt(group);
	value <<= BigInt(tailGroups * 16);
	if (tailGroups) value |= tail;
	return value;
}

/**
 * Format one IPv4 value dotted, without leading zeros.
 * @param {number} value
 * @returns {string}
 */
export function formatIPv4(value) {
	return [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255].join(".");
}

/**
 * Format one IPv6 value per RFC 5952: lowercase, leading zeros suppressed, the longest run of two or more zero
 * groups compressed (the first run on a tie), no dotted tail.
 * @param {bigint} value
 * @returns {string}
 */
export function formatIPv6(value) {
	const groups = [];
	for (let i = 0; i < 8; i++) groups.push(Number((value >> BigInt((7 - i) * 16)) & 0xffffn));
	// The longest run of zero groups of length ≥ 2, the first on a tie.
	let best = -1;
	let bestLen = 0;
	for (let i = 0; i < 8; i++) {
		if (groups[i] !== 0) continue;
		let j = i;
		while (j < 8 && groups[j] === 0) j++;
		if (j - i > bestLen) {
			best = i;
			bestLen = j - i;
		}
		i = j;
	}
	const parts = groups.map((g) => g.toString(16));
	if (bestLen >= 2) {
		const head = parts.slice(0, best).join(":");
		const tail = parts.slice(best + bestLen).join(":");
		return `${head}::${tail}`;
	}
	return parts.join(":");
}

/**
 * Does this text parse as a CIDR (any family, canonical or not)? The NON-THROWING check the UI's inline validation
 * uses (the r2 review's §9.3 note): an unparseable source text is a reported field message, never a thrown refusal —
 * so the check is a predicate, not a try/catch probe at the call site.
 * @param {unknown} text
 * @returns {boolean}
 */

export function isCidrText(text) {
	if (typeof text !== "string" || text.length === 0) return false;
	try {
		parseCidr(text);
		return true;
	// catch-exempt: the parser-refusal probe (§9.3 kind 4's family) — an unparseable source text is a reported field message, never a fault; the predicate exists to tell the two apart without a try/catch at every call site.
	} catch {
		return false;
	}
}

/**
 * Parse one address-or-CIDR (§4.1): `"*"` is refused (normalization handles it before parsing), a `%zone` is
 * refused, host bits set below the prefix are refused (never masked — a typo must not silently widen a view), and
 * an IPv4-mapped IPv6 CIDR at /96 or more becomes the IPv4 CIDR with prefix − 96.
 * @param {string} text
 * @returns {{ family: 4|6, value: number|bigint, length: number, canonical: string }}
 * @throws {ViewError} `BAD_CIDR` with the reason
 */
export function parseCidr(text) {
	if (typeof text !== "string" || text.length === 0) {
		throw new ViewError("BAD_CIDR", `a source is a CIDR or an address, got ${JSON.stringify(text)}`, { field: "match" });
	}
	if (text === "*") {
		throw new ViewError("BAD_CIDR", `the any-address source is the token "*", which normalization handles before parsing`, { field: "match" });
	}
	if (text.includes("%")) {
		throw new ViewError("BAD_CIDR", `a source carries an IPv6 zone id (${text}) — zones have no zone ids`, { field: "match" });
	}
	const slash = text.indexOf("/");
	const addrText = slash === -1 ? text : text.slice(0, slash);
	const lenText = slash === -1 ? null : text.slice(slash + 1);
	const family = addrText.includes(":") ? 6 : 4;
	const max = family === 4 ? 32 : 128;
	let length = max;
	if (lenText !== null) {
		if (!/^[0-9]{1,3}$/.test(lenText)) {
			throw new ViewError("BAD_CIDR", `the prefix "${lenText}" is not a decimal number`, { field: "match" });
		}
		if (lenText.length > 1 && lenText[0] === "0") {
			throw new ViewError("BAD_CIDR", `the prefix has a leading zero ("/${lenText}")`, { field: "match" });
		}
		length = Number(lenText);
		if (length > max) {
			throw new ViewError("BAD_CIDR", `the prefix /${length} is longer than the family's ${max}`, { field: "match" });
		}
	}
	if (family === 4) {
		const value = parseIPv4(addrText);
		if (value === null) {
			throw new ViewError("BAD_CIDR", `"${addrText}" is not an IPv4 address — four octets 0-255, no leading zeros`, { field: "match" });
		}
		if ((value & ~MASK4(length) >>> 0) !== 0) {
			const masked = (value & MASK4(length)) >>> 0;
			throw new ViewError("BAD_CIDR", `"${text}" sets host bits below the prefix — use ${formatIPv4(masked)}/${length}`, { field: "match" });
		}
		return { family: 4, value, length, canonical: `${formatIPv4(value)}/${length}` };
	}
	const value = parseIPv6(addrText);
	if (value === null) {
		throw new ViewError("BAD_CIDR", `"${addrText}" is not an IPv6 address — RFC 4291 text, at most one ::, no zone id`, { field: "match" });
	}
	if ((value & ~MASK6(length)) !== 0n) {
		const masked = value & MASK6(length);
		throw new ViewError("BAD_CIDR", `"${text}" sets host bits below the prefix — use ${formatIPv6(masked)}/${length}`, { field: "match" });
	}
	// An IPv4-mapped CIDR inside ::ffff:0:0/96 with a prefix of 96 or more becomes the IPv4 CIDR with prefix − 96.
	// A shorter IPv6 source (::/0, ::/80) stays IPv6 and never matches a mapped IPv4 client.
	if (length >= 96 && value >> 32n === MAPPED_HIGH) {
		const v4 = Number(value & 0xffffffffn);
		const mapped = { family: 4, value: v4, length: length - 96 };
		return { ...mapped, canonical: `${formatIPv4(v4)}/${mapped.length}` };
	}
	return { family: 6, value, length, canonical: `${formatIPv6(value)}/${length}` };
}

/**
 * Parse one CLIENT address (§4.1): a string (its `%zone` suffix is stripped; a mapped IPv6 address becomes IPv4) or
 * a 4- or 16-byte `Uint8Array`. The classifier calls this once per classify.
 * @param {string|Uint8Array} input
 * @returns {{ family: 4|6, value: number|bigint }}
 * @throws {ViewError} `BAD_ADDRESS`
 */
export function parseClient(input) {
	if (typeof input === "string") {
		const pct = input.indexOf("%");
		const text = pct === -1 ? input : input.slice(0, pct);
		if (!text.includes(":") && pct !== -1) {
			// A %zone is an IPv6 zone id (RFC 4007); an IPv4 string never carries one.
			throw new ViewError("BAD_ADDRESS", `"${input}" carries a zone id — an IPv4 address has none`, { field: "client" });
		}
		if (text.includes(":")) {
			const value = parseIPv6(text);
			if (value === null) {
				throw new ViewError("BAD_ADDRESS", `"${input}" is not an IPv6 address — RFC 4291 text`, { field: "client" });
			}
			if (value >> 32n === MAPPED_HIGH) {
				return { family: 4, value: Number(value & 0xffffffffn) };
			}
			return { family: 6, value };
		}
		const value = parseIPv4(text);
		if (value === null) {
			throw new ViewError("BAD_ADDRESS", `"${input}" is not an IPv4 address — four octets 0-255, no leading zeros`, { field: "client" });
		}
		return { family: 4, value };
	}
	if (input instanceof Uint8Array) {
		if (input.length === 4) {
			return { family: 4, value: ((input[0] << 24) | (input[1] << 16) | (input[2] << 8) | input[3]) >>> 0 };
		}
		if (input.length === 16) {
			let value = 0n;
			for (const byte of input) value = (value << 8n) | BigInt(byte);
			if (value >> 32n === MAPPED_HIGH) {
				return { family: 4, value: Number(value & 0xffffffffn) };
			}
			return { family: 6, value };
		}
	}
	throw new ViewError("BAD_ADDRESS", "the client is an address string or a 4- or 16-byte Uint8Array", { field: "client" });
}

/**
 * Does the private-table entry `entry` contain the CIDR `cidr`? Same family, the CIDR's prefix at least as long,
 * and the CIDR's network sitting at the entry's network — the masked-key containment the BROAD test uses.
 * @param {{ family: 4|6, value: number|bigint, length: number }} entry
 * @param {{ family: 4|6, value: number|bigint, length: number }} cidr
 * @returns {boolean}
 */
export function contains(entry, cidr) {
	if (entry.family !== cidr.family || cidr.length < entry.length) return false;
	return key(cidr, entry.length) === entry.value;
}

/**
 * Parse the raw `privateRanges` setting value into the matcher's table (§4.5), collecting the warnings the pass
 * and `check` report (§15.2). Pure over the seam — the one parse everywhere (§7.1). A value that is not an array
 * is treated as `[]` with `BAD_PRIVATE_RANGE NOT_A_LIST`; each entry must be a string `parseCidr` accepts and not
 * `"*"` — a failing entry is skipped with `PARSE` naming the index; at most 256 DISTINCT entries are used, past
 * them one `LIMIT`; duplicates collapse; an empty result gives `NO_PRIVATE_RANGES`, and then no client is LAN by
 * address and BROAD is not judged (§3.5).
 * @param {unknown} value
 * @returns {{ table: Array<{ family: 4|6, value: number|bigint, length: number, canonical: string }>, warnings: Array<{ code: string, reason: string, index?: number, message: string }> }}
 */
export function parsePrivateTable(value) {
	const warnings = [];
	if (!Array.isArray(value)) {
		return {
			table: [],
			warnings: [
				{ code: "BAD_PRIVATE_RANGE", reason: "NOT_A_LIST", message: "privateRanges is not a list of CIDR strings — treating it as empty" },
				{ code: "NO_PRIVATE_RANGES", reason: "EMPTY", message: "the private-range table is empty — no client is LAN by address, and BROAD is not judged" }
			]
		};
	}
	const table = [];
	const seen = new Set();
	for (let i = 0; i < value.length; i++) {
		let parsed;
		try {
			parsed = parseCidr(value[i]);
		// catch-exempt: the private-range entry skip (§9.3, exemption 4) — a table entry the parser refuses is skipped with a BAD_PRIVATE_RANGE warning and the rest of the table parses.
		} catch (err) {
			warnings.push({ code: "BAD_PRIVATE_RANGE", reason: "PARSE", index: i, message: `privateRanges[${i}] (${JSON.stringify(value[i])}) is not a CIDR — skipped` });
			continue;
		}
		const dedupeKey = `${parsed.family}|${parsed.value}|${parsed.length}`;
		if (seen.has(dedupeKey)) continue; // duplicates collapse
		if (table.length >= PRIVATE_TABLE_LIMIT) {
			// The cap stops the parse — the input is never read unbounded — and LIMIT names the RAW index where the
			// budget ran out (the r1 review's nit; the index was a count of distinct entries before).
			warnings.push({ code: "BAD_PRIVATE_RANGE", reason: "LIMIT", index: i, message: `privateRanges carries more than ${PRIVATE_TABLE_LIMIT} usable entries — the rest are skipped` });
			break;
		}
		seen.add(dedupeKey);
		table.push(parsed);
	}
	if (table.length === 0) {
		warnings.push({ code: "NO_PRIVATE_RANGES", reason: "EMPTY", message: "the private-range table is empty — no client is LAN by address, and BROAD is not judged" });
	}
	return { table, warnings };
}

/** Is the CIDR BROAD (§3.5 condition 4): shorter than /24 for IPv4 or /48 for IPv6, overlapping space OUTSIDE the
 * private table? Evaluated only when the table is non-empty; with an empty table nothing is BROAD. The test is
 * against the UNION of the table's entries: a source covered only by several entries together is not BROAD. The
 * union check is interval arithmetic over the same family: sort the entries that overlap the source by network,
 * merge them, and see whether the merged intervals cover the source end to end. */
export function isBroad(cidr, privateTable) {
	if (privateTable.length === 0) return false;
	const floor = cidr.family === 4 ? 24 : 48;
	if (cidr.length >= floor) return false;
	const bits = cidr.family === 4 ? 32n : 128n;
	const size = 1n << (bits - BigInt(cidr.length)); // the source spans this many addresses
	const start = BigInt(cidr.value);
	const end = start + size; // exclusive
	// CIDR networks are nested or disjoint, so an entry overlaps the source exactly when one contains the other;
	// entries inside the source contribute their clipped part of it.
	const covering = privateTable
		.filter((entry) => entry.family === cidr.family && (contains(entry, cidr) || contains(cidr, entry)))
		.map((entry) => {
			const entrySize = 1n << (bits - BigInt(entry.length));
			const at = BigInt(entry.value);
			return [at < start ? start : at, at + entrySize > end ? end : at + entrySize];
		})
		.sort((a, b) => (a[0] < b[0] ? -1 : 1));
	let reach = start;
	for (const [from, to] of covering) {
		if (from > reach) return true; // a gap before this entry: space outside the table
		if (to > reach) reach = to;
		if (reach >= end) return false; // the union covers the source
	}
	return reach < end;
}

/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: src/lib/limits.mjs
 *	@Date: 2026-12-01T04:18:47-08:00 (1796127527)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-20T15:09:29-08:00 (1797808169)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview The limits and the public-recursion predicate (CLDMV/digby#15 §3.5, §4.3), host-free and
 * browser-safe: the constants and the two derivations the write rules, the compile pass, `check` and the editor
 * all share. This module exists so that `check.mjs` — which the UI runs (§16) — never imports `rules.mjs`
 * (§2.5: the UI imports `names.mjs` and `cidr.mjs`, never the rules, because those import the host's answer
 * helper). Only `rules.mjs` imports `@cldmv/rummage/answer`.
 */

import { isBroad, parseCidr, readCidr } from "./cidr.mjs";
import { isViewName, RESERVED_VIEW_NAME } from "./names.mjs";
import { ViewError } from "./errors.mjs";

/** The limits (§4.3): 64 views, 1,024 sources and 32 listeners per view, 65,536 entries in total, order 0..1e6. */
export const VIEW_LIMIT = 64;
export const SOURCE_LIMIT = 1024;
/** The longest description, in characters. */
const DESCRIPTION_LIMIT = 500;
export const LISTENER_LIMIT = 32;
export const ENTRY_LIMIT = 65536;
export const ORDER_MAX = 1_000_000;

/** Is this a `*`-only source list? The token stands for both /0s and is handled before parsing (§2.4). */
export function isAnySources(sources) {
	return sources.length === 1 && sources[0] === "*";
}

/** Is this a single `0.0.0.0/0` plus a single `::/0` — exactly one of each, the pair that collapses to `*`? */
export function isZeroPair(canonical) {
	return canonical.length === 2 && canonical.includes("0.0.0.0/0") && canonical.includes("::/0");
}

/** Views in their order: by `order`, then by name (by code unit). The first one answers a client two views name. */
export function compareViews(a, b) {
	return (a?.order ?? 0) - (b?.order ?? 0) || (a?.name < b?.name ? -1 : a?.name > b?.name ? 1 : 0);
}

/** Does this one source stand for every address of a family? */
export function isAnyAddress(source) {
	return source === "*" || source === "0.0.0.0/0" || source === "::/0";
}

/** Does a source list match any address? A damaged stored view may hold something that is no list: that matches none. */
export function matchesAnyAddress(sources) {
	return Array.isArray(sources) && sources.some(isAnyAddress);
}

/**
 * Is the view public-recursive, `P(v)` (§3.5)? `recursion === true` and at least one of: not internal; the sources
 * include `*`, a /0 or BROAD; it is (or is about to become) the default; a BROAD source. BROAD is judged only when
 * the private table is non-empty.
 * @param {{ name?: string, recursion: boolean, internal: boolean, match?: { sources?: string[] } }} v
 * @param {{ defaultName: string|null, privateTable: object[], countsAsDefault?: boolean }} at
 * @returns {boolean}
 */
export function isPublicRecursive(v, { defaultName, privateTable, countsAsDefault = false }) {
	if (v.recursion !== true) return false;
	const sources = v.match?.sources ?? [];
	if (v.internal !== true) return true;
	if (matchesAnyAddress(sources)) return true;
	if (countsAsDefault || (defaultName !== null && v.name === defaultName)) return true;
	return sources.some((source) => isBroad(parseCidr(source), privateTable));
}

/**
 * The served value (§3.5): `effectiveRecursion = recursion && (publicRecursion || !P(v))`.
 * @param {object} v - the normalized row
 * @param {{ publicRecursion: boolean, defaultName: string|null, privateTable: object[] }} at
 * @returns {boolean}
 */
export function effectiveRecursionOf(v, { publicRecursion, defaultName, privateTable }) {
	if (v.recursion !== true) return false;
	if (publicRecursion) return true;
	return !isPublicRecursive(v, { defaultName, privateTable });
}

/** Where a row is listed: by its order where that is a number, one that can't be used too (`hasOrder` says which can), else as 0; a damaged name as none. */
const listed = (row) => ({ order: Number.isFinite(row?.order) ? row.order : 0, name: typeof row?.name === "string" ? row.name : "" });

/**
 * The views in the order their list shows them. The same rows give the same order however they were read, the damaged
 * ones and two with one name too: a warning tells them apart by their place (CLDMV/digby#145).
 * @param {unknown} rows
 * @returns {object[]} a new array; empty when `rows` is not a list
 */
export function orderedViews(rows) {
	return [...(Array.isArray(rows) ? rows : [])].sort((a, b) => compareViews(listed(a), listed(b)) || compareViews({ name: a?.id }, { name: b?.id }));
}

/**
 * The watched rows, each one the server has not numbered yet carrying the number it will be given: `nextOrder` over the
 * rows made before it (an id is a UUID.TB, so ids sort by creation) and every stored one. A row made after it and not
 * stored yet is left out: an order it has comes from a move, which the server applies after this create. Only a missing
 * order on a row not stored yet is one not given; a damaged one stays as it is, a stored row with none included. A row numbered here says so with `waiting: true`, which is
 * for the page's own decisions and is never written (CLDMV/digby#128).
 * @param {unknown} rows
 * @returns {object[]} a new array; empty when `rows` is not a list
 */
export function numberedViews(rows) {
	const list = Array.isArray(rows) ? rows : [];
	const waiting = list.filter((row) => row && row.order === undefined && !row.rowVersion).sort((a, b) => compareViews({ name: a.id }, { name: b.id }));
	const given = new Map();
	for (const row of waiting) {
		const before = list.map((other) => given.get(other) ?? other).filter((other) => other?.order !== undefined && (other.rowVersion || other.id < row.id));
		given.set(row, { ...row, order: nextOrder(before), waiting: true });
	}
	return list.map((row) => given.get(row) ?? row);
}

/** Every control character except tab (the r1 round's M3): U+0000–U+0008, U+000A–U+001F, U+007F–U+009F. */
export const CONTROL_CHARS = /[\u0000-\u0008\u000a-\u001f\u007f-\u009f]/;

/** The first `length` UTF-16 units of a text, without a first half of a surrogate pair left at the end. */
const cutText = (text, length) => text.slice(0, length).replace(/[\ud800-\udbff]$/, "");

/**
 * Stored text as a message repeats it. A damaged row's text can be anything: no control character, the tab included, no
 * character nobody sees (zero-width ones, and those that turn the direction of the text around them), and no longer than
 * `limit` (in UTF-16 units, as health counts), the "…" of a cut one with them.
 * @param {unknown} value
 * @param {number} limit
 * @returns {string} "" when there is nothing to show
 */
export function shownText(value, limit) {
	if (typeof value !== "string") return "";
	const text = value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}\p{Default_Ignorable_Code_Point}]/gu, "").trim();
	if (text.length <= limit) return text;
	return `${cutText(text, limit - 1)}…`;
}

/**
 * Whether a view holds an order that can be used (CLDMV/digby#150). A stored row may have none: that is no fault,
 * but it is no number either.
 * @param {object} row
 * @returns {boolean}
 */
export function hasOrder(row) {
	return row?.order !== undefined && fieldFault("order", row.order) === null;
}

/**
 * The `order` a new view gets: the highest stored order that can be used + 10 (10 when there are none), capped (§2.4).
 * Saving gives it, and the editor previews the new view with it.
 * @param {object[]} rows - the stored views
 * @returns {number}
 */
export function nextOrder(rows) {
	const highest = rows.reduce((max, row) => (hasOrder(row) && row.order > max ? row.order : max), 0);
	return Math.min(highest + 10, ORDER_MAX);
}

/** One source as it is stored: "*" as written, anything else canonical; a `ViewError` when it does not parse. */
function readSource(source) {
	return source === "*" ? { canonical: "*" } : readCidr(source);
}

/**
 * The sources a stored view holds, to ask whether a write adds one (CLDMV/digby#155): each read as it would be stored, so
 * another spelling of a source is that source and the two /0s are "*". What can't be read counts for nothing.
 * @param {unknown} raw - the stored `match.sources`
 * @returns {string[]}
 */
export function heldSources(raw) {
	const canonical = listOf(raw)
		.map(readSource)
		.filter((range) => !(range instanceof ViewError))
		.map((range) => range.canonical);
	return isZeroPair(canonical) ? ["*"] : canonical;
}

/** The source list, or the first rule it breaks. It never throws: `fieldFault` answers with what it finds. */
function readSources(raw) {
	let sources = ["*"];
	if (!isAnySources(raw)) {
		const canonical = [];
		// Array.from: a hole in the list is an entry that does not parse
		for (const source of Array.from(raw)) {
			const range = readSource(source);
			if (range instanceof ViewError) return { fault: range };
			canonical.push(range.canonical);
		}
		// Exactly one 0.0.0.0/0 plus one ::/0 collapses to the token (§2.4). A doubled /0 of either family, or the v4
		// /0 beside the mapped ::ffff:0:0/96 (which canonicalizes to the v4 /0), is NOT the pair: it falls through to
		// the duplicate check, because collapsing it would widen the view into the other family.
		if (!isZeroPair(canonical)) sources = canonical;
	}
	if (sources.includes("*") && sources.length > 1) {
		return { fault: new ViewError("BAD_SOURCES", `"*" is the only source when present — it stands for both /0s`, { field: "match" }) };
	}
	const seen = new Set();
	for (const source of sources) {
		if (seen.has(source)) return { fault: new ViewError("DUPLICATE_SOURCE", `${source} appears twice in one view`, { field: "match" }) };
		seen.add(source);
	}
	return { fault: null, sources };
}

/**
 * A view's source list as it is stored, for a write and for a stored row: "*" as written, everything else canonical,
 * the two /0s together as "*"; the duplicate check comes after.
 * @param {unknown[]} raw - `match.sources`, a list
 * @returns {string[]}
 * @throws {ViewError} an entry that does not parse, `*` beside anything, or a source twice
 */
export function storedSources(raw) {
	const { fault, sources } = readSources(raw);
	if (fault) throw fault;
	return sources;
}

/**
 * A stored or given list as it can be read: what is not a list reads as an empty one.
 * @param {unknown} value
 * @returns {unknown[]}
 */
export function listOf(value) {
	return Array.isArray(value) ? value : [];
}

const matchFault = (code, message) => new ViewError(code, message, { field: "match" });

/**
 * Why a value can't be a `match` at all, for a stored row, and for an update before it merges the keys.
 * @param {unknown} value
 * @returns {ViewError|null}
 */
export function matchObjectFault(value) {
	return value === null || typeof value !== "object" || Array.isArray(value) ? matchFault("BAD_VIEW", "match is a plain object with sources, listeners and networks") : null;
}

/** `match`: its first shape fault, else the stored sources and, apart from the shape, whether there are too many entries. */
function readMatch(value) {
	const match = value ?? {};
	const bad = (code, message) => ({ fault: matchFault(code, message) });
	const shape = matchObjectFault(match);
	if (shape) return { fault: shape };
	for (const key of ["sources", "listeners", "networks"]) {
		if (!Array.isArray(match[key])) return bad("BAD_VIEW", `match.${key} is an array`);
	}
	if (match.networks.length > 0) return bad("NETWORKS_NOT_YET", "match.networks is slice 4 — it must be empty for now");
	const { fault, sources } = readSources(match.sources);
	if (fault) return { fault };
	for (const listener of match.listeners) {
		if (!isViewName(listener)) return bad("BAD_LISTENER", `a listener is a name per the view-name grammar — got ${JSON.stringify(listener)}`);
	}
	if (new Set(match.listeners).size !== match.listeners.length) return bad("BAD_LISTENER", "a listener appears twice in one view");
	const over = sources.length > SOURCE_LIMIT || match.listeners.length > LISTENER_LIMIT;
	return { fault: null, sources, limit: over ? bad("TOO_MANY", `at most ${SOURCE_LIMIT} sources and ${LISTENER_LIMIT} listeners per view`).fault : null };
}

/** The settings after the name, in the order their faults are reported. */
const SETTINGS = ["order", "match", "recursion", "internal", "transfers", "blocking", "description"];

const refused = (field, code, message) => new ViewError(code, message, { field });

/** One rule per setting other than `match`. */
const RULES = {
	order: (value) => (value !== undefined && (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > ORDER_MAX) ? refused("order", "BAD_ORDER", `order is an integer 0..${ORDER_MAX}, got ${JSON.stringify(value)}`) : null),
	recursion: (value) => (typeof value !== "boolean" ? refused("recursion", "BAD_RECURSION", `recursion is a boolean, got ${JSON.stringify(value)}`) : null),
	internal: (value) => (typeof value !== "boolean" ? refused("internal", "BAD_INTERNAL", `internal is a boolean, got ${JSON.stringify(value)}`) : null),
	transfers: (value) => (value !== undefined && value !== false ? refused("transfers", "TRANSFERS_NOT_YET", "transfers is slice 1 — it must be false for now") : null),
	blocking: (value) => (value !== undefined && value !== null ? refused("blocking", "BLOCKING_NOT_YET", "blocking is slice 1 — it must be null for now") : null),
	description: (value) =>
		value !== undefined && value !== null && (typeof value !== "string" || value.length > DESCRIPTION_LIMIT || CONTROL_CHARS.test(value))
			? refused("description", "BAD_DESCRIPTION", "description is null, or at most 500 characters with no control character other than tab")
			: null
};

/**
 * Why one stored setting of a view can't be used: the one answer for the write, for a stored row and for the editor.
 * @param {"order"|"match"|"recursion"|"internal"|"transfers"|"blocking"|"description"} field
 * @param {unknown} value
 * @returns {ViewError|null}
 */
export function fieldFault(field, value) {
	if (field !== "match") return RULES[field](value);
	const read = readMatch(value);
	return read.fault ?? read.limit;
}

/**
 * The first fault among a view's settings, and its sources as they are stored when there is none. Too many sources
 * or listeners is reported after every other setting.
 * @param {object} values - a stored row, or the fields of a write
 * @param {{ partial?: boolean }} [options] - `partial`: a write may leave a setting out (`match` is always judged)
 * @returns {{ fault: ViewError|null, sources?: string[] }}
 */
export function settingsFault(values, { partial = false } = {}) {
	let match = null;
	for (const field of SETTINGS) {
		if (field === "match") {
			match = readMatch(values.match);
			if (match.fault) return { fault: match.fault };
		} else if (!partial || values[field] !== undefined) {
			const fault = fieldFault(field, values[field]);
			if (fault) return { fault };
		}
	}
	return match.limit ? { fault: match.limit } : { fault: null, sources: match.sources };
}

/**
 * What the editor shows for a stored description, and so what saving it stores: text the rule accepts.
 * @param {unknown} value
 * @returns {string}
 */
export function shownDescription(value) {
	if (typeof value !== "string") return "";
	return fieldFault("description", value) ? cutText(value.replace(new RegExp(CONTROL_CHARS, "g"), ""), DESCRIPTION_LIMIT) : value;
}

/**
 * Why a stored view's name can't be used. No save puts that right: a view's name cannot change.
 * @param {unknown} name
 * @returns {ViewError|null}
 */
export function nameFault(name) {
	if (!isViewName(name)) return refused("name", "BAD_NAME", `a stored view's name is a name per the grammar — got ${JSON.stringify(name)}`);
	return name === RESERVED_VIEW_NAME ? refused("name", "RESERVED_NAME", `"all" is reserved — it is zones' all-variants key`) : null;
}

/**
 * Why a write that only gives a stored view another place is refused, or null: the server judges its name and its
 * `match` on every write of it (CLDMV/digby#156), with the same `nameFault` and `readMatch` as here.
 * @param {object} row - the stored view
 * @returns {ViewError|null}
 */
export function orderWriteFault(row) {
	const named = nameFault(row?.name);
	if (named) return named;
	const { fault, limit } = readMatch(row?.match);
	return fault ?? limit;
}

/**
 * Normalize one stored row with the shape rules VR-2..VR-18 — no cross-row rules (§6.4 step 3). The caller skips a
 * failing row with a `BAD_STORED_VIEW` warning `{ id, rule }`; only a write outside validate can store one. This
 * module is host-free, so the pass, `check` and the rules share the one implementation (the r2 review's N2).
 * @param {object} row
 * @returns {object} the normalized row
 * @throws {ViewError} the first shape rule the row breaks (with the code the warning names)
 */
export function normalizeStored(row) {
	const named = nameFault(row?.name);
	if (named) throw named;
	const { fault, sources } = settingsFault(row);
	if (fault) throw fault;
	const { match } = row;
	return {
		...row,
		name: row.name,
		order: (row.order ?? 0) === 0 ? 0 : row.order ?? 0, // -0 is stored as 0
		match: { sources, listeners: [...match.listeners], networks: [] },
		recursion: row.recursion,
		internal: row.internal,
		transfers: row.transfers ?? false,
		blocking: row.blocking ?? null,
		description: row.description ?? null
	};
}
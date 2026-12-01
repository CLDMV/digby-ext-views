/**
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /src/lib/rules.mjs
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
 * @fileoverview The view and view-default write rules (CLDMV/digby#15 §2.4, §3), pure over injected dependencies:
 * the live rows, the `view-default` row, the `publicRecursion` switch, the raw `privateRanges` value and the zones
 * references — the validate leaves (V4) read them and hand them in, so the unit tests inject them with no host.
 * Every refusal is a `ViewError`; the leaves convert it with {@link toAnswer}. This module imports
 * `@cldmv/rummage/answer`, so the UI imports `names.mjs` and `cidr.mjs` instead (§2.5).
 */

import { answer } from "@cldmv/rummage/answer";
import { ViewError, refuse } from "./errors.mjs";
import { contains, isBroad, parseCidr, parsePrivateTable } from "./cidr.mjs";
import { FALLBACK_VIEW_NAME, isViewName, RESERVED_VIEW_NAME } from "./names.mjs";

/** The limits (§4.3): 64 views, 1,024 sources and 32 listeners per view, 65,536 entries in total. */
export const VIEW_LIMIT = 64;
export const SOURCE_LIMIT = 1024;
export const LISTENER_LIMIT = 32;
export const ENTRY_LIMIT = 65536;
export const ORDER_MAX = 1_000_000;

/** The shape fields a write may carry; everything else is dropped (§2.4). */
const SHAPE_FIELDS = ["name", "order", "match", "recursion", "internal", "transfers", "blocking", "description"];

/** The default answer field per code, when the ViewError carries none of its own (§15.1). */
const FIELD = {
	BAD_NAME: "name",
	RESERVED_NAME: "name",
	NAME_IMMUTABLE: "name",
	NAME_TAKEN: "name",
	VIEW_LIMIT: "name",
	DEFAULT_DELETE: "name",
	VIEW_IN_USE: "name",
	BAD_ORDER: "order",
	BAD_VIEW: "match",
	BAD_CIDR: "match",
	BAD_SOURCES: "match",
	DUPLICATE_SOURCE: "match",
	BAD_LISTENER: "match",
	NETWORKS_NOT_YET: "match",
	TOO_MANY: "match",
	BAD_RECURSION: "recursion",
	BAD_INTERNAL: "internal",
	TRANSFERS_NOT_YET: "transfers",
	BLOCKING_NOT_YET: "blocking",
	BAD_DESCRIPTION: "description",
	PUBLIC_RECURSION_OFF: "recursion",
	BAD_DEFAULT: "view",
	DEFAULT_EXISTS: "key",
	VIEW_NOT_FOUND: "view"
};

/**
 * Map a `ViewError` refusal to an answer, and return anything else unchanged (§15.3): a plain Error inside a
 * record write is a code fault the journal parks, and a refusal must go back to the caller.
 * @param {unknown} err
 * @returns {unknown} the answer error to throw, or `err` as it is
 */
export function toAnswer(err) {
	if (!(err instanceof ViewError)) return err;
	const field = err.field ?? FIELD[err.code];
	return answer(err.code, err.message, field ? { field } : {});
}

/** The default `order`: the highest stored order + 10 (10 when there are none), capped (§2.4). */
function nextOrder(rows) {
	const highest = rows.reduce((max, row) => (typeof row?.order === "number" && Number.isInteger(row.order) && row.order > max ? row.order : max), 0);
	return Math.min(highest + 10, ORDER_MAX);
}

/** Is this a `*`-only list? The token stands for both /0s and is handled before parsing (§2.4). */
const isAnySources = (sources) => sources.length === 1 && sources[0] === "*";

/**
 * Normalize and rule-check one `view` write (§2.4, §3.1). A create is filled to the full shape; an update merges
 * `match` key by key; every VR rule runs after normalization. `by` is never consulted — views has no server-written
 * fields (§2.4).
 * @param {{ op: "create"|"update"|"delete", fields?: object, id?: string }} mutation
 * @param {object|null} current - the stored row for an update or a delete
 * @param {unknown} by - the writer's module identity; ignored
 * @param {{ rows: object[], defaultRow: object|null, publicRecursion: boolean, privateRanges: unknown, references: Set<string>|number|null }} deps
 *   the reads the validate leaf made: the live rows, the singleton, the switch, the raw private-range value, and
 *   `|zones ∪ forwards|` for the view on a delete (null when zones is not composed)
 * @returns {object|null} the normalized fields to write, or null for a delete
 * @throws {ViewError} the first rule the write breaks
 */
export function validateViewWrite(mutation, current, by, deps) {
	const { rows, defaultRow, publicRecursion, privateRanges } = deps ?? {};
	const op = mutation?.op;
	if (op === "delete") {
		validateDelete(mutation, current, deps);
		return null;
	}
	if (op !== "create" && op !== "update") {
		throw new ViewError("BAD_VIEW", `op is "create", "update" or "delete", got ${JSON.stringify(op)}`, { field: "op" });
	}
	const live = Array.isArray(rows) ? rows : [];
	const privateTable = parsePrivateTable(privateRanges).table;

	// The name rules run on the write's own name first: a create needs one (VR-1), the grammar admits only the
	// canonical spelling and uppercase is refused, not folded (VR-2), `all` is zones' key (VR-3), an update
	// cannot change it (VR-4), and no other live view holds it (VR-5).
	if (op === "create") {
		const name = mutation.fields?.name;
		if (typeof name !== "string" || name.length === 0) {
			throw new ViewError("BAD_NAME", "a create needs a name", { field: "name" });
		}
	}
	const inputName = op === "update" ? (mutation.fields?.name ?? current?.name) : mutation.fields?.name;
	if (op === "update" && mutation.fields?.name !== undefined && mutation.fields.name !== current?.name) {
		throw new ViewError("NAME_IMMUTABLE", `a view's name cannot change — create "${mutation.fields.name}" and remove "${current?.name}" instead`, { field: "name" });
	}
	if (!isViewName(inputName)) {
		throw new ViewError("BAD_NAME", `a view name is 1-32 characters, a lowercase letter first, no trailing hyphen — got ${JSON.stringify(inputName)}`, { field: "name" });
	}
	if (inputName === RESERVED_VIEW_NAME) {
		throw new ViewError("RESERVED_NAME", `"all" is reserved — it is zones' all-variants key`, { field: "name" });
	}
	if (op === "create" && live.some((row) => row?.name === inputName)) {
		throw new ViewError("NAME_TAKEN", `a view named "${inputName}" already exists`, { field: "name" });
	}

	// The shape: only the known fields survive (§2.4). A create is filled to the full shape; an update merges
	// `match` key by key and writes it whole.
	const fields = {};
	for (const key of SHAPE_FIELDS) {
		if (mutation.fields && mutation.fields[key] !== undefined) fields[key] = mutation.fields[key];
	}
	if (op === "update") {
		if (fields.name === undefined && current?.name !== undefined) fields.name = current.name;
		fields.match = { ...(current?.match ?? {}), ...(fields.match ?? {}) };
	} else if (fields.match === undefined || (fields.match !== null && typeof fields.match === "object" && !Array.isArray(fields.match))) {
		fields.match = { sources: [], listeners: [], networks: [], ...(fields.match ?? {}) };
	} // a non-object match is left as it is: VR-7 refuses it below
	if (op === "create") {
		if (fields.order === undefined) fields.order = nextOrder(live);
		if (fields.recursion === undefined) fields.recursion = false; // an accidental open resolver is the worse failure
		if (fields.internal === undefined) fields.internal = false;
		if (fields.transfers === undefined) fields.transfers = false;
		if (fields.blocking === undefined) fields.blocking = null;
		if (fields.description === undefined) fields.description = null;
	}

	// VR-6 .. VR-18 on the merged shape.
	if (fields.order !== undefined && (typeof fields.order !== "number" || !Number.isInteger(fields.order) || fields.order < 0 || fields.order > ORDER_MAX)) {
		throw new ViewError("BAD_ORDER", `order is an integer 0..${ORDER_MAX}, got ${JSON.stringify(fields.order)}`, { field: "order" });
	}
	const match = fields.match ?? {};
	if (match === null || typeof match !== "object" || Array.isArray(match)) {
		throw new ViewError("BAD_VIEW", "match is a plain object with sources, listeners and networks", { field: "match" });
	}
	for (const key of ["sources", "listeners", "networks"]) {
		if (!Array.isArray(match[key])) {
			throw new ViewError("BAD_VIEW", `match.${key} is an array`, { field: "match" });
		}
	}
	if (match.networks.length > 0) {
		throw new ViewError("NETWORKS_NOT_YET", "match.networks is slice 4 — it must be empty for now", { field: "match" });
	}
	// The sources: "*" as written; everything else canonicalized; the both-/0s pair collapses to the token; the
	// duplicate check runs after canonicalization.
	const rawSources = match.sources;
	let sources;
	if (isAnySources(rawSources)) {
		sources = ["*"];
	} else {
		const canonical = rawSources.map((source) => (source === "*" ? "*" : parseCidr(source).canonical));
		const zeros = canonical.filter((source) => source === "0.0.0.0/0" || source === "::/0");
		if (zeros.length === 2 && canonical.length === 2) {
			sources = ["*"]; // the two /0s together are the any-address token (§2.4)
		} else {
			sources = canonical;
		}
	}
	for (const source of sources) {
		if (source !== "*") parseCidr(source); // VR-8 on the canonical text (it parses by construction; a stored one may not)
	}
	if (sources.includes("*") && sources.length > 1) {
		throw new ViewError("BAD_SOURCES", `"*" is the only source when present — it stands for both /0s`, { field: "match" });
	}
	const seen = new Set();
	for (const source of sources) {
		if (seen.has(source)) {
			throw new ViewError("DUPLICATE_SOURCE", `${source} appears twice in one view`, { field: "match" });
		}
		seen.add(source);
	}
	const listeners = match.listeners;
	for (const listener of listeners) {
		if (!isViewName(listener)) {
			throw new ViewError("BAD_LISTENER", `a listener is a name per the view-name grammar — got ${JSON.stringify(listener)}`, { field: "match" });
		}
	}
	if (new Set(listeners).size !== listeners.length) {
		throw new ViewError("BAD_LISTENER", "a listener appears twice in one view", { field: "match" });
	}
	if (fields.recursion !== undefined && typeof fields.recursion !== "boolean") {
		throw new ViewError("BAD_RECURSION", `recursion is a boolean, got ${JSON.stringify(fields.recursion)}`, { field: "recursion" });
	}
	if (fields.internal !== undefined && typeof fields.internal !== "boolean") {
		throw new ViewError("BAD_INTERNAL", `internal is a boolean, got ${JSON.stringify(fields.internal)}`, { field: "internal" });
	}
	if (fields.transfers !== undefined && fields.transfers !== false) {
		throw new ViewError("TRANSFERS_NOT_YET", "transfers is slice 1 — it must be false for now", { field: "transfers" });
	}
	if (fields.blocking !== undefined && fields.blocking !== null) {
		throw new ViewError("BLOCKING_NOT_YET", "blocking is slice 1 — it must be null for now", { field: "blocking" });
	}
	if (fields.description !== undefined && fields.description !== null) {
		if (typeof fields.description !== "string" || fields.description.length > 500 || /[\u0000-\u0008\u000b-\u001f\u007f]/.test(fields.description)) {
			throw new ViewError("BAD_DESCRIPTION", "description is null, or at most 500 characters with no control character other than tab", { field: "description" });
		}
	}
	if (sources.length > SOURCE_LIMIT || listeners.length > LISTENER_LIMIT) {
		throw new ViewError("TOO_MANY", `at most ${SOURCE_LIMIT} sources and ${LISTENER_LIMIT} listeners per view`, { field: "match" });
	}

	// VR-19: a create when 64 live views exist.
	if (op === "create" && live.length >= VIEW_LIMIT) {
		throw new ViewError("VIEW_LIMIT", `${VIEW_LIMIT} views already exist — remove one first`, { field: "name" });
	}

	// VR-20: the classifier entry budget across all live views, counting the written shape. An update replaces its
	// own row's entries, so the current row's count comes off the total.
	const written = { name: inputName, order: fields.order ?? 0, match: { sources, listeners, networks: [] } };
	const currentCount = op === "update" && current ? entryCountOf(current) : 0;
	const total = live.reduce((sum, row) => sum + entryCountOf(row), 0) - currentCount + entryCountOf(written);
	if (total > ENTRY_LIMIT) {
		throw new ViewError("TOO_MANY", `the classifier's entry budget is ${ENTRY_LIMIT} across all views — this write would take it to ${total}`, { field: "match" });
	}

	// VR-21: with the switch off, a WIDENING write that leaves the view public-recursive is refused (§3.5): a
	// create, recursion false→true, internal true→false, or adding a source that is `*`, a /0 or BROAD and was not
	// already in the list. Any other write to a view P already holds for is allowed — a reorder, a description
	// edit, removing sources, listener edits.
	if (publicRecursion !== true) {
		const after = { name: inputName, recursion: fields.recursion ?? current?.recursion ?? false, internal: fields.internal ?? current?.internal ?? false, match: { sources, listeners } };
		if (isPublicRecursive(after, { defaultName: defaultRow?.view ?? null, privateTable })) {
			let why = null;
			if (op === "create") {
				why = "a new public-recursive view would hand recursion to non-LAN clients";
			} else if (after.recursion === true && current?.recursion !== true) {
				why = "turning recursion on for a public-recursive view is refused";
			} else if (after.internal === false && current?.internal === true) {
				why = "clearing internal on a public-recursive view is refused";
			} else {
				for (const source of sources) {
					const wasThere = isAnySources(current?.match?.sources ?? []) || (current?.match?.sources ?? []).includes(source);
					const wide = source === "*" || source === "0.0.0.0/0" || source === "::/0" || isBroad(parseCidr(source), privateTable);
					if (wide && !wasThere) {
						why = `adding ${source} makes the view public-recursive`;
						break;
					}
				}
			}
			if (why !== null) {
				throw new ViewError("PUBLIC_RECURSION_OFF", `publicRecursion is off: ${why}`, { field: "recursion" });
			}
		}
	}

	// The written shape carries exactly the canonical form.
	const out = {};
	for (const key of SHAPE_FIELDS) {
		if (fields[key] !== undefined) out[key] = fields[key];
	}
	out.match = { sources, listeners, networks: [] };
	return out;
}

/**
 * The delete rules: VR-22 (the default view cannot be deleted) and VR-23 (a view zones reference cannot be
 * deleted by a plain record delete — the message gives the count only).
 * @param {{ op: "delete", id?: string }} mutation
 * @param {object|null} current
 * @param {{ defaultRow: object|null, references: Set<string>|number|null }} deps
 * @returns {void}
 */
function validateDelete(mutation, current, deps) {
	if (!current || typeof current.name !== "string") {
		throw new ViewError("VIEW_NOT_FOUND", "the view is not stored", { field: "name" });
	}
	if (deps?.defaultRow?.view === current.name) {
		throw new ViewError("DEFAULT_DELETE", `"${current.name}" is the default view — point the default at another view first`, { field: "name", view: current.name });
	}
	const refs = deps?.references;
	const count = refs instanceof Set ? refs.size : typeof refs === "number" ? refs : 0;
	if (count > 0) {
		throw new ViewError("VIEW_IN_USE", `${count} zone(s) or forward zone(s) reference "${current.name}" — use views.remove`, { field: "name", view: current.name });
	}
}

/**
 * Normalize and rule-check one `view-default` write (§3.2). The singleton's `key` is the constant `"default"` on
 * every write, so the store's unique check allows exactly one live row.
 * @param {{ op: "create"|"update"|"delete", fields?: object, id?: string }} mutation
 * @param {object|null} current
 * @param {unknown} by - ignored
 * @param {{ rows: object[], defaultRow: object|null, publicRecursion: boolean, privateRanges: unknown }} deps
 * @returns {object} the normalized singleton fields (`{ key: "default", view }`)
 * @throws {ViewError} the first DR rule the write breaks
 */
export function validateDefaultWrite(mutation, current, by, deps) {
	const { rows, defaultRow, publicRecursion, privateRanges } = deps ?? {};
	const op = mutation?.op;
	if (op === "delete") {
		throw new ViewError("DEFAULT_DELETE", "the default singleton cannot be deleted — point it at another view instead", { field: "key" });
	}
	if (op !== "create" && op !== "update") {
		throw new ViewError("BAD_DEFAULT", `op is "create", "update" or "delete", got ${JSON.stringify(op)}`, { field: "view" });
	}
	const view = mutation.fields?.view;
	if (typeof view !== "string" || view.length === 0) {
		throw new ViewError("BAD_DEFAULT", `view is the name of the default view, got ${JSON.stringify(view)}`, { field: "view" });
	}
	if (op === "create" && defaultRow) {
		throw new ViewError("DEFAULT_EXISTS", "the default singleton already exists — update it instead", { field: "key" });
	}
	const live = Array.isArray(rows) ? rows : [];
	if (!live.some((row) => row?.name === view)) {
		throw new ViewError("VIEW_NOT_FOUND", `no live view named "${view}"`, { field: "view" });
	}
	// DR-4: with the switch off, naming a view that would be public-recursive as the default is refused — the
	// default catches every unmatched client, so it counts like a `*` source (§3.5 condition 3).
	if (publicRecursion !== true) {
		const row = live.find((r) => r?.name === view);
		const privateTable = parsePrivateTable(privateRanges).table;
		if (isPublicRecursive({ name: view, recursion: row?.recursion === true, internal: row?.internal === true, match: row?.match ?? { sources: [], listeners: [] } }, { defaultName: view, privateTable, countsAsDefault: true })) {
			throw new ViewError("PUBLIC_RECURSION_OFF", `publicRecursion is off: "${view}" would be public-recursive as the default — the default catches every unmatched client`, { field: "view", view });
		}
	}
	return { key: "default", view };
}

/**
 * Normalize one stored row with the shape rules VR-2..VR-18 — no cross-row rules (§6.4 step 3). The caller skips a
 * failing row with a `BAD_STORED_VIEW` warning `{ id, rule }`; only a write outside validate can store one.
 * @param {object} row
 * @returns {object} the normalized row
 * @throws {ViewError} the first shape rule the row breaks (with the code the warning names)
 */
export function normalizeStored(row) {
	if (!row || typeof row !== "object" || !isViewName(row.name)) {
		throw new ViewError("BAD_NAME", `a stored view's name is a name per the grammar — got ${JSON.stringify(row?.name)}`, { field: "name" });
	}
	if (row.name === RESERVED_VIEW_NAME) {
		throw new ViewError("RESERVED_NAME", `"all" is reserved — it is zones' all-variants key`, { field: "name" });
	}
	if (row.order !== undefined && (typeof row.order !== "number" || !Number.isInteger(row.order) || row.order < 0 || row.order > ORDER_MAX)) {
		throw new ViewError("BAD_ORDER", `order is an integer 0..${ORDER_MAX}, got ${JSON.stringify(row.order)}`, { field: "order" });
	}
	const match = row.match ?? {};
	if (match === null || typeof match !== "object" || Array.isArray(match)) {
		throw new ViewError("BAD_VIEW", "match is a plain object with sources, listeners and networks", { field: "match" });
	}
	for (const key of ["sources", "listeners", "networks"]) {
		if (!Array.isArray(match[key])) {
			throw new ViewError("BAD_VIEW", `match.${key} is an array`, { field: "match" });
		}
	}
	if (match.networks.length > 0) {
		throw new ViewError("NETWORKS_NOT_YET", "match.networks is slice 4 — it must be empty for now", { field: "match" });
	}
	const sources = isAnySources(match.sources) ? ["*"] : match.sources.map((source) => (source === "*" ? "*" : parseCidr(source).canonical));
	if (sources.includes("*") && sources.length > 1) {
		throw new ViewError("BAD_SOURCES", `"*" is the only source when present`, { field: "match" });
	}
	const seen = new Set();
	for (const source of sources) {
		if (seen.has(source)) throw new ViewError("DUPLICATE_SOURCE", `${source} appears twice in one view`, { field: "match" });
		seen.add(source);
	}
	for (const listener of match.listeners) {
		if (!isViewName(listener)) throw new ViewError("BAD_LISTENER", `a listener is a name per the view-name grammar — got ${JSON.stringify(listener)}`, { field: "match" });
	}
	if (new Set(match.listeners).size !== match.listeners.length) {
		throw new ViewError("BAD_LISTENER", "a listener appears twice in one view", { field: "match" });
	}
	if (typeof row.recursion !== "boolean") throw new ViewError("BAD_RECURSION", `recursion is a boolean, got ${JSON.stringify(row.recursion)}`, { field: "recursion" });
	if (typeof row.internal !== "boolean") throw new ViewError("BAD_INTERNAL", `internal is a boolean, got ${JSON.stringify(row.internal)}`, { field: "internal" });
	if (row.transfers !== undefined && row.transfers !== false) throw new ViewError("TRANSFERS_NOT_YET", "transfers is slice 1 — it must be false for now", { field: "transfers" });
	if (row.blocking !== undefined && row.blocking !== null) throw new ViewError("BLOCKING_NOT_YET", "blocking is slice 1 — it must be null for now", { field: "blocking" });
	if (row.description !== undefined && row.description !== null) {
		if (typeof row.description !== "string" || row.description.length > 500 || /[\u0000-\u0008\u000b-\u001f\u007f]/.test(row.description)) {
			throw new ViewError("BAD_DESCRIPTION", "description is null, or at most 500 characters with no control character other than tab", { field: "description" });
		}
	}
	if (sources.length > SOURCE_LIMIT || match.listeners.length > LISTENER_LIMIT) {
		throw new ViewError("TOO_MANY", `at most ${SOURCE_LIMIT} sources and ${LISTENER_LIMIT} listeners per view`, { field: "match" });
	}
	return {
		...row,
		name: row.name,
		order: row.order ?? 0,
		match: { sources, listeners: [...match.listeners], networks: [] },
		recursion: row.recursion,
		internal: row.internal,
		transfers: row.transfers ?? false,
		blocking: row.blocking ?? null,
		description: row.description ?? null
	};
}

/**
 * `entryCount(v)` (§4.3): `s × max(1, l)` — `s` is 2 for a `["*"]` list, else the source count (0 when empty); `l`
 * is the listener count. Exported for VR-20 and the build's budget.
 * @param {{ match?: { sources?: string[], listeners?: string[] } }} v
 * @returns {number}
 */
export function entryCount(v) {
	const sources = v?.match?.sources ?? [];
	const s = sources.length === 1 && sources[0] === "*" ? 2 : sources.length;
	const l = v?.match?.listeners?.length ?? 0;
	return s * Math.max(1, l);
}

/** `entryCount` over a row that may predate normalization. */
function entryCountOf(row) {
	try {
		return entryCount({ match: row?.match });
	} catch {
		return 0;
	}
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
	if (isAnySources(sources) || sources.includes("0.0.0.0/0") || sources.includes("::/0")) return true;
	if (countsAsDefault || (defaultName !== null && v.name === defaultName)) return true;
	return sources.some((source) => source !== "*" && isBroad(parseCidr(source), privateTable));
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

/** The contains() helper re-exported for check.mjs's INTERNAL_PUBLIC_RANGE `ANY` test. */
export { contains };

/**
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /src/lib/limits.mjs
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
 * @fileoverview The limits and the public-recursion predicate (CLDMV/digby#15 §3.5, §4.3), host-free and
 * browser-safe: the constants and the two derivations the write rules, the compile pass, `check` and the editor
 * all share. This module exists so that `check.mjs` — which the UI runs (§16) — never imports `rules.mjs`
 * (§2.5: the UI imports `names.mjs` and `cidr.mjs`, never the rules, because those import the host's answer
 * helper). Only `rules.mjs` imports `@cldmv/rummage/answer`.
 */

import { isBroad, parseCidr } from "./cidr.mjs";

/** The limits (§4.3): 64 views, 1,024 sources and 32 listeners per view, 65,536 entries in total, order 0..1e6. */
export const VIEW_LIMIT = 64;
export const SOURCE_LIMIT = 1024;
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

/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: src/lib/check.mjs
 *	@Date: 2026-12-01T03:55:20-08:00 (1796126120)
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
 * @fileoverview The pure check (CLDMV/digby#15 §9.2): it builds from the stored rows WITHOUT swapping, through the
 * same steps as the pass, and answers `{ ok, warnings }` — every pass warning (§15.2 "pass"), every build warning
 * (§4.8), and the operation-grade reports: OPEN_RESOLVER, INTERNAL_PUBLIC_RANGE, RECURSION_SUPPRESSED,
 * PUBLIC_RESOLVER_ENABLED, and the zones-reference ones from an injected references list. `ok` is true when no
 * warning is of a refusal-grade kind; slice 1 has none, so it is always true and is kept for the G13 operation
 * shape. Pure and browser-safe: every input is injected.
 */

import { isBroad, parseCidr, parsePrivateTable } from "./cidr.mjs";
import { matchesAnyAddress, normalizeStored } from "./limits.mjs";
import { buildClassifier } from "./classifier.mjs";
import { damagedWarning, keptViews } from "./view-set.mjs";

/** Every code a warning of the check can carry: its own, the pass's and the private table's. */
export const CHECK_WARNING_CODES = Object.freeze([
	"BAD_PRIVATE_RANGE",
	"NO_PRIVATE_RANGES",
	"BAD_STORED_VIEW",
	"NO_DEFAULT",
	"TOO_MANY",
	"RECURSION_SUPPRESSED",
	"NO_VIEWS",
	"SHADOWED_SOURCE",
	"REDUNDANT_SOURCE",
	"UNREACHABLE_VIEW",
	"IPV6_ONLY_LISTENER",
	"PUBLIC_RESOLVER_ENABLED",
	"OPEN_RESOLVER",
	"INTERNAL_PUBLIC_RANGE",
	"DANGLING_ZONE_VIEW",
	"FORWARD_VIEW_NO_RECURSION",
	"ZONES_UNAVAILABLE"
]);

/**
 * Run the check over injected inputs.
 * @param {{ rows: object[], defaultRow: object|null, publicRecursion: boolean, privateRanges: unknown, references: Array<{ view: string, zones: string[], forwards: string[] }>|null, unanswered?: boolean }} input
 *   `references` is zones' `self.zones.view.references()` list (null when zones gave none); `unanswered` is true when
 *   zones is installed and gave none
 * @returns {{ ok: boolean, warnings: object[], forwards: Array<{ view: string, zone: string }>|null, classify: Function }} `forwards` is every
 *   forward zone `references` names for a view, warned about or not; null when there is no `references`. `classify` is the
 *   built classifier's, the one the pass would push for these inputs
 */
export function checkViews({ rows, defaultRow, publicRecursion, privateRanges, references, unanswered }) {
	const warnings = [];
	const { table: privateTable, warnings: tableWarnings } = parsePrivateTable(privateRanges);
	warnings.push(...tableWarnings);

	// Normalize stored rows: a failing row is skipped with BAD_STORED_VIEW { id, rule } (§6.4 step 3) — only a
	// write outside validate can store one.
	const normalized = [];
	const stored = Array.isArray(rows) ? rows : [];
	for (const row of stored) {
		try {
			normalized.push(normalizeStored(row));
		// catch-exempt: the stored-row skip (§9.3, exemption 3) — a stored row that fails its shape rules is skipped with a BAD_STORED_VIEW warning and the rest of the views still compile.
		} catch (err) {
			warnings.push(damagedWarning(row, stored, err));
		}
	}

	// The default, the budgets and effective recursion: the pass's own steps (§6.4 steps 4-7).
	const set = keptViews({ views: normalized, defaultRow, publicRecursion, privateTable, rows: stored });
	const { views: kept, defaultName, heldBack } = set;
	warnings.push(...set.warnings);

	// The build's own warnings (§4.8), computed with the same steps as the pass.
	const built = buildClassifier({ views: kept, defaultName, privateTable });
	warnings.push(...built.warnings);

	// The operation-grade reports (§9.2).
	if (publicRecursion === true) warnings.push({ code: "PUBLIC_RESOLVER_ENABLED", message: "the public-recursion switch is on — views serve recursion to non-LAN clients" });
	for (const row of kept) {
		const sources = row.match?.sources ?? [];
		const any = matchesAnyAddress(sources);
		const isDefault = row.name === defaultName;
		if (row.effectiveRecursion && (isDefault || any)) {
			warnings.push({ code: "OPEN_RESOLVER", view: row.name, message: "the view serves recursion to every client it matches" });
		}
		if (row.internal === true) {
			if (any || isDefault) {
				warnings.push({ code: "INTERNAL_PUBLIC_RANGE", view: row.name, reason: "ANY", message: "every client in this view gets private answers and private zones" });
			} else {
				const broad = sources.some((source) => isBroad(parseCidr(source), privateTable));
				if (broad) warnings.push({ code: "INTERNAL_PUBLIC_RANGE", view: row.name, reason: "BROAD", message: "every client in this view gets private answers and private zones" });
			}
		}
	}

	// The zones-reference reports (§9.2): zones must be composed and its references leaf callable for these to
	// appear; the validate leaf's shape is an entry per view with its zones and forward zones. A view dropped by
	// the limits above counts as missing here — a DANGLING_ZONE_VIEW names it, and the drop's TOO_MANY names the
	// row, so both sides of the store state are visible.
	// Every forward zone goes into `forwards` too (CLDMV/digby#146): the editor cannot ask zones, and it warns before a
	// save that costs a view its recursion.
	const forwards = Array.isArray(references) ? [] : null;
	for (const entry of Array.isArray(references) ? references : []) {
		if (!entry || typeof entry.view !== "string") continue;
		const live = kept.find((row) => row.name === entry.view);
		for (const zone of entry.zones ?? []) {
			if (!live) warnings.push({ code: "DANGLING_ZONE_VIEW", view: entry.view, zone, message: `a zone references view "${entry.view}", which is not stored` });
		}
		for (const zone of entry.forwards ?? []) {
			forwards.push({ view: entry.view, zone });
			if (!live) {
				warnings.push({ code: "DANGLING_ZONE_VIEW", view: entry.view, zone, message: `a zone references view "${entry.view}", which is not stored` });
			} else if (live.effectiveRecursion !== true) {
				const held = heldBack.has(live.name);
				const why = held ? " and recursion is switched on, but Digby holds it back: recursion for the internet is switched off, and this view counts as open to it" : ", but the view has recursion off, so it never will";
				warnings.push({ code: "FORWARD_VIEW_NO_RECURSION", view: entry.view, zone, ...(held ? { reason: "HELD" } : {}), message: `zone "${zone}" forwards for view "${entry.view}"${why}` });
			}
		}
	}

	// An installed zones that gave no list leaves the reports above unmade, which must not read as "none found".
	if (unanswered) {
		warnings.push({ code: "ZONES_UNAVAILABLE", message: "zones gave no answer (it is switched off, not available in this app, blocked, or still starting), so the views that zones and forward zones name were not checked: a name with no view, or a forward zone for a view with recursion off, is not reported. Run the check again once zones is running" });
	}

	// Slice 1 has no refusal-grade warning, so ok is always true (§9.2) — kept for the G13 operation shape.
	return { ok: true, warnings, forwards, classify: built.classify };
}

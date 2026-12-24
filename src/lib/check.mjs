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
import { effectiveRecursionOf, normalizeStored, ENTRY_LIMIT, VIEW_LIMIT } from "./limits.mjs";
import { buildClassifier, entryCount } from "./classifier.mjs";

/**
 * Run the check over injected inputs.
 * @param {{ rows: object[], defaultRow: object|null, publicRecursion: boolean, privateRanges: unknown, references: Array<{ view: string, zones: string[], forwards: string[] }>|null, unanswered?: boolean }} input
 *   `references` is zones' `self.zones.view.references()` list (null when zones gave none); `unanswered` is true when
 *   zones is installed and gave none
 * @returns {{ ok: boolean, warnings: object[] }}
 */
export function checkViews({ rows, defaultRow, publicRecursion, privateRanges, references, unanswered }) {
	const warnings = [];
	const { table: privateTable, warnings: tableWarnings } = parsePrivateTable(privateRanges);
	warnings.push(...tableWarnings);

	// Normalize stored rows: a failing row is skipped with BAD_STORED_VIEW { id, rule } (§6.4 step 3) — only a
	// write outside validate can store one.
	const normalized = [];
	for (const row of Array.isArray(rows) ? rows : []) {
		try {
			normalized.push(normalizeStored(row));
		// catch-exempt: the stored-row skip (§9.3, exemption 3) — a stored row that fails its shape rules is skipped with a BAD_STORED_VIEW warning and the rest of the views still compile.
		} catch (err) {
			warnings.push({ code: "BAD_STORED_VIEW", id: row?.id, rule: err?.code ?? "BAD_VIEW", message: `the stored view fails rule ${err?.code ?? "BAD_VIEW"} and is skipped` });
		}
	}

	// The default: the singleton's view when it names a surviving row, else null with NO_DEFAULT (§6.4 step 4).
	let defaultName = null;
	if (defaultRow && typeof defaultRow.view === "string" && normalized.some((row) => row.name === defaultRow.view)) {
		defaultName = defaultRow.view;
	} else {
		warnings.push({ code: "NO_DEFAULT", message: "no default view is set, or it names no live view — the fallback serves every client" });
	}

	// The limits: the default first, then by (order, name); keep 64; then drop from the end (never the default)
	// until the entry budget holds — each dropped row a TOO_MANY (§6.4 step 5).
	const ordered = [...normalized].sort((a, b) => {
		const aDefault = a.name === defaultName ? 0 : 1;
		const bDefault = b.name === defaultName ? 0 : 1;
		return (aDefault - bDefault) || ((a.order ?? 0) - (b.order ?? 0)) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
	});
	const kept = ordered.slice(0, VIEW_LIMIT);
	for (const dropped of ordered.slice(VIEW_LIMIT)) warnings.push({ code: "TOO_MANY", id: dropped.id, message: "the row is outside the 64-view budget and is skipped" });
	let total = kept.reduce((sum, row) => sum + entryCount(row), 0);
	// The entry-budget drop is reachable from stored data: entryCount is sources × max(1, listeners), and
	// normalizeStored caps sources (1024) and listeners (32) separately — one stored row can hold 32,768 entries,
	// so three such rows (98,304) exceed ENTRY_LIMIT. The drop starts from the end and never takes the default.
	while (total > ENTRY_LIMIT && kept.length > 1) {
		const dropped = kept.pop(); // never the default: it sorts first
		total -= entryCount(dropped);
		warnings.push({ code: "TOO_MANY", id: dropped.id, message: "the row is outside the 65,536-entry budget and is skipped" });
	}

	// Effective recursion per view (§3.5), with RECURSION_SUPPRESSED for each suppressed view (§6.4 step 6).
	const effective = new Map();
	for (const row of kept) {
		const value = effectiveRecursionOf(row, { publicRecursion: publicRecursion === true, defaultName, privateTable });
		effective.set(row.name, value);
		if (row.recursion === true && value === false) {
			warnings.push({ code: "RECURSION_SUPPRESSED", view: row.name, message: "recursion is stored on but the switch suppresses it — the view serves no recursion" });
		}
	}

	// No surviving rows: the fallback serves everything (§6.4 step 7).
	if (kept.length === 0) warnings.push({ code: "NO_VIEWS", message: "no views are stored — the fallback serves every client" });

	// The build's own warnings (§4.8), computed with the same steps as the pass.
	const built = buildClassifier({ views: kept.map((row) => ({ ...row, effectiveRecursion: effective.get(row.name) })), defaultName, privateTable });
	warnings.push(...built.warnings);

	// The operation-grade reports (§9.2).
	if (publicRecursion === true) warnings.push({ code: "PUBLIC_RESOLVER_ENABLED", message: "the public-recursion switch is on — views serve recursion to non-LAN clients" });
	for (const row of kept) {
		const effectiveRecursion = effective.get(row.name) === true;
		const sources = row.match?.sources ?? [];
		const any = sources.includes("*") || sources.includes("0.0.0.0/0") || sources.includes("::/0");
		const isDefault = row.name === defaultName;
		if (effectiveRecursion && (isDefault || any)) {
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
	for (const entry of Array.isArray(references) ? references : []) {
		if (!entry || typeof entry.view !== "string") continue;
		const live = kept.some((row) => row.name === entry.view);
		for (const zone of entry.zones ?? []) {
			if (!live) warnings.push({ code: "DANGLING_ZONE_VIEW", view: entry.view, zone, message: `a zone references view "${entry.view}", which is not stored` });
		}
		for (const zone of entry.forwards ?? []) {
			if (!live) {
				warnings.push({ code: "DANGLING_ZONE_VIEW", view: entry.view, zone, message: `a zone references view "${entry.view}", which is not stored` });
			} else if (effective.get(entry.view) !== true) {
				warnings.push({ code: "FORWARD_VIEW_NO_RECURSION", view: entry.view, zone, message: `zone "${zone}" forwards for view "${entry.view}", but the view has recursion off, so it never will` });
			}
		}
	}

	// An installed zones that gave no list leaves the reports above unmade, which must not read as "none found".
	if (unanswered) {
		warnings.push({ code: "ZONES_UNAVAILABLE", message: "zones gave no answer (it is switched off, not available in this app, blocked, or still starting), so the views that zones and forward zones name were not checked: a name with no view, or a forward zone for a view with recursion off, is not reported. Run the check again once zones is running" });
	}

	// Slice 1 has no refusal-grade warning, so ok is always true (§9.2) — kept for the G13 operation shape.
	return { ok: true, warnings };
}

/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /src/lib/view-set.mjs
 */

/**
 * @fileoverview From the stored views to the set that is compiled (CLDMV/digby#15 §6.4 steps 3-7), for the
 * compile pass and for check: host-free and browser-safe, because the page runs check.
 */

import { entryCount } from "./classifier.mjs";
import { compareViews, effectiveRecursionOf, ENTRY_LIMIT, normalizeStored, VIEW_LIMIT } from "./limits.mjs";

/**
 * The stored rows that can be read, normalized. A damaged one is left out with BAD_STORED_VIEW { id, rule }: only a
 * write outside validate can store one.
 * @param {unknown} rows - the stored `view` rows
 * @returns {{ views: object[], warnings: object[] }}
 */
export function readStoredViews(rows) {
	const views = [];
	const warnings = [];
	for (const row of Array.isArray(rows) ? rows : []) {
		try {
			views.push(normalizeStored(row));
		// catch-exempt: the stored-row skip (§9.3, exemption 3) — a stored row that fails its shape rules is skipped with a BAD_STORED_VIEW warning and the rest of the views still compile.
		} catch (err) {
			warnings.push({ code: "BAD_STORED_VIEW", id: row?.id, rule: err?.code ?? "BAD_VIEW", message: `the stored view fails rule ${err?.code ?? "BAD_VIEW"} and is skipped` });
		}
	}
	return { views, warnings };
}

/**
 * The default view, what the budgets leave out, and the recursion each kept view serves.
 * @param {{ views: object[], defaultRow: object|null, publicRecursion: unknown, privateTable: object[] }} input
 *   `views` are the normalized rows; only `publicRecursion === true` turns the switch on
 * @returns {{ views: object[], defaultName: string|null, warnings: object[] }} `views` the kept ones, the default
 *   first, each with its `effectiveRecursion`
 */
export function keptViews({ views, defaultRow, publicRecursion, privateTable }) {
	const warnings = [];

	// The default: the singleton's view when it names a readable row, else null with NO_DEFAULT.
	let defaultName = null;
	if (defaultRow && typeof defaultRow.view === "string" && views.some((row) => row.name === defaultRow.view)) {
		defaultName = defaultRow.view;
	} else {
		warnings.push({ code: "NO_DEFAULT", message: "no default view is set, or it names no live view — the fallback serves every client" });
	}

	// The budgets: the default first, then the views in their order; keep 64; then drop from the end (never the
	// default) until the entry budget holds.
	const ordered = [...views].sort((a, b) => (a.name === defaultName ? 0 : 1) - (b.name === defaultName ? 0 : 1) || compareViews(a, b));
	const kept = ordered.slice(0, VIEW_LIMIT);
	for (const dropped of ordered.slice(VIEW_LIMIT)) warnings.push({ code: "TOO_MANY", id: dropped.id, message: "the row is outside the 64-view budget and is skipped" });
	let total = kept.reduce((sum, row) => sum + entryCount(row), 0);
	// Reachable from stored data: one row may hold 1,024 sources on 32 listeners, so three rows exceed the budget.
	while (total > ENTRY_LIMIT && kept.length > 1) {
		const dropped = kept.pop(); // never the default: it sorts first
		total -= entryCount(dropped);
		warnings.push({ code: "TOO_MANY", id: dropped.id, message: "the row is outside the 65,536-entry budget and is skipped" });
	}

	// Effective recursion per view (§3.5), with RECURSION_SUPPRESSED for each suppressed one.
	const effective = new Map();
	for (const row of kept) {
		const value = effectiveRecursionOf(row, { publicRecursion: publicRecursion === true, defaultName, privateTable });
		effective.set(row.name, value);
		if (row.recursion === true && value === false) {
			warnings.push({ code: "RECURSION_SUPPRESSED", view: row.name, message: "recursion is stored on but the switch suppresses it — the view serves no recursion" });
		}
	}

	if (kept.length === 0) warnings.push({ code: "NO_VIEWS", message: "no views are stored — the fallback serves every client" });

	return { views: kept.map((row) => ({ ...row, effectiveRecursion: effective.get(row.name) })), defaultName, warnings };
}

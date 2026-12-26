/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /src/lib/view-set.mjs
 */

/**
 * @fileoverview From the readable stored views to the set that is compiled (CLDMV/digby#15 §6.4 steps 4-7), for the
 * compile pass and for check: host-free and browser-safe, because the page runs check.
 */

import { entryCount } from "./classifier.mjs";
import { compareViews, effectiveRecursionOf, ENTRY_LIMIT, orderedViews, shownText, VIEW_LIMIT } from "./limits.mjs";

/** The longest name or id a message repeats. A name the grammar allows is at most 32 characters. */
const SHOWN_LIMIT = 40;

/**
 * How a warning says which stored view it means: its name, or that it has none, and its place in the list in the
 * page's order. A nameless one gives its id too: the list shows no name to find it by.
 * @param {unknown} view - the stored row, or what was normalized from it
 * @param {unknown[]} rows - every stored row, the damaged ones with them
 * @returns {string}
 */
export function viewCalled(view, rows) {
	const place = orderedViews(rows).findIndex((row) => row === view || (typeof view?.id === "string" && row?.id === view.id)) + 1;
	const name = shownText(view?.name, SHOWN_LIMIT);
	if (name !== "") return `view "${name}" (number ${place} in the list)`;
	const id = shownText(view?.id, SHOWN_LIMIT);
	return `the view with no name (number ${place} in the list${id === "" ? "" : `, id ${id}`})`;
}

/**
 * The warning for a stored row that a shape rule refuses, for the compile pass and for check (§6.4 step 3).
 * @param {unknown} row - the stored row
 * @param {unknown[]} rows - every stored row
 * @param {{ code?: string }} [refusal] - what `normalizeStored` threw
 * @returns {object}
 */
export function damagedWarning(row, rows, refusal) {
	const rule = refusal?.code ?? "BAD_VIEW";
	return { code: "BAD_STORED_VIEW", id: row?.id, rule, message: `${viewCalled(row, rows)} fails rule ${rule} and is skipped` };
}

/**
 * The default view, what the budgets leave out, and the recursion each kept view serves.
 * @param {{ views: object[], defaultRow: object|null, publicRecursion: unknown, privateTable: object[], rows?: unknown[] }} input
 *   `views` are the normalized rows; only `publicRecursion === true` turns the switch on; `rows` are all the stored
 *   rows, for the places the warnings name
 * @returns {{ views: object[], defaultName: string|null, warnings: object[], heldBack: Set<string> }} `views` the kept
 *   ones, the default first, each with its `effectiveRecursion`; `heldBack` the names whose recursion is on and held back
 */
export function keptViews({ views, defaultRow, publicRecursion, privateTable, rows = views }) {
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
	for (const dropped of ordered.slice(VIEW_LIMIT)) warnings.push({ code: "TOO_MANY", id: dropped.id, message: `${viewCalled(dropped, rows)} is outside the 64-view budget and is skipped` });
	let total = kept.reduce((sum, row) => sum + entryCount(row), 0);
	// Reachable from stored data: one row may hold 1,024 sources on 32 listeners, so three rows exceed the budget.
	while (total > ENTRY_LIMIT && kept.length > 1) {
		const dropped = kept.pop(); // never the default: it sorts first
		total -= entryCount(dropped);
		warnings.push({ code: "TOO_MANY", id: dropped.id, message: `${viewCalled(dropped, rows)} is outside the 65,536-entry budget and is skipped` });
	}

	// Effective recursion per view (§3.5), with RECURSION_SUPPRESSED for each suppressed one.
	const effective = new Map();
	const heldBack = new Set();
	for (const row of kept) {
		const value = effectiveRecursionOf(row, { publicRecursion: publicRecursion === true, defaultName, privateTable });
		effective.set(row.name, value);
		if (row.recursion === true && value === false) {
			heldBack.add(row.name);
			warnings.push({ code: "RECURSION_SUPPRESSED", view: row.name, message: "recursion is stored on but the switch suppresses it — the view serves no recursion" });
		}
	}

	if (kept.length === 0) warnings.push({ code: "NO_VIEWS", message: "no views are stored — the fallback serves every client" });

	return { views: kept.map((row) => ({ ...row, effectiveRecursion: effective.get(row.name) })), defaultName, warnings, heldBack };
}

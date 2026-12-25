/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /src/view/views/page.mjs
 */

/**
 * @fileoverview The views page's PURE logic (CLDMV/digby#15 §16, the r2 review's "Coverage and testability"): the
 * ordering, the reorder's write plan, the draft shape and its changed-fields diff, the default picker's write, the
 * notice states, the row badges and warning counts, the tester's fields and the editor's warning filter. No DOM, no
 * imports beyond views' own pure libs — every function is a pure map from its inputs, so the pod's vitest harness
 * runs it directly and the page's wiring only renders what it answers.
 */

import { orderedViews, ORDER_MAX } from "../../lib/limits.mjs";
import { isDefaultView } from "../../lib/names.mjs";

/** The rows in display order: by `order`, then by name (§16's ordered list). */
export function orderedRows(rows) {
	return orderedViews(rows);
}

/** New numbers for a moved list whose old ones are no use. The rows after `last`, the last place the move touched, keep
 * theirs where they are whole and ascending: a row that did not move is then not written, one made offline above all
 * (CLDMV/digby#128). The rows before them end on the highest number they had, in steps of 10 or less, so a waiting row
 * stays where it is shown. With no such rows, or no room below them: 10, 20, 30. */
function freshNumbers(ordered, last) {
	let good = ordered.length; // from here on the numbers are whole and ascending
	while (good > 0 && Number.isInteger(ordered[good - 1].order) && (good === ordered.length || ordered[good - 1].order < ordered[good].order)) good--;
	for (let kept = Math.max(good, last + 1); kept < ordered.length; kept++) {
		const top = Math.min(ORDER_MAX, Math.max(kept, ...ordered.slice(0, kept).map((row) => row.order).filter(Number.isInteger)));
		const step = Math.min(10, Math.floor(top / kept)); // 1 or more: top is never under kept
		if (top < ordered[kept].order) return ordered.map((row, i) => (i < kept ? top - (kept - 1 - i) * step : row.order));
	}
	return ordered.map((_, i) => (i + 1) * 10);
}

/** The order writes a move needs (§16): the numbers the listed rows already hold, given out again by the new positions,
 * and ONLY the rows whose number changes. Every row the moved one passes is then written, so two moves that get in each
 * other's way write a common row, and the store can tell (CLDMV/rummage#1366); renumbering in 10s does not ensure that.
 * A list where two rows share a number, or a row has none, is renumbered (`freshNumbers`). The from-row is found BY KEY — the
 * sortable primitive's build-time index goes stale the moment the page patches in place (the r2 review's Q2: a
 * second keyboard move of the same row moved the wrong row because the primitive reported the row's OLD index).
 * The caller passes the key it was told about and the fresh DOM index it is going to; the plan never trusts a
 * captured index. An unknown key, and a move to the row's own place, plan nothing. */
export function reorderWrites(rows, key, toIndex) {
	const ordered = orderedRows(rows);
	const fromIndex = ordered.findIndex((row) => row.id === key);
	if (fromIndex < 0) return [];
	if (toIndex < 0 || toIndex >= ordered.length || toIndex === fromIndex) return [];
	const held = ordered.map((row) => row.order); // ascending: the rows are listed by it
	const usable = held.every(Number.isFinite) && new Set(held).size === held.length;
	ordered.splice(toIndex, 0, ...ordered.splice(fromIndex, 1));
	const numbers = usable ? held : freshNumbers(ordered, Math.max(fromIndex, toIndex));
	return ordered.flatMap((row, i) => (row.order === numbers[i] ? [] : [{ id: row.id, order: numbers[i] }]));
}

/** The editor's draft from a stored row (null on create). */
export function draftFromRow(row) {
	return {
		name: row?.name ?? "",
		description: row?.description ?? "",
		sources: [...(row?.match?.sources ?? [])],
		listeners: [...(row?.match?.listeners ?? [])],
		recursion: row?.recursion === true,
		internal: row?.internal === true
	};
}

/** Only the fields the draft changed (the r2 review's should-fix: an update must not overwrite concurrent edits to
 * fields the person didn't touch). An empty description stores null. */
export function changedFields(draft, row) {
	const fields = {};
	if ((row?.name ?? "") !== draft.name) fields.name = draft.name;
	const description = draft.description === "" ? null : draft.description;
	if ((row?.description ?? null) !== description) fields.description = description;
	const match = { networks: [], ...(row?.match ?? {}) };
	const sources = [...draft.sources];
	const listeners = [...draft.listeners];
	const networks = [...(row?.match?.networks ?? [])];
	// The networks are compared like the rest (the r2 review's nit: the old `.every` could never see a change —
	// the page never edits them, so the only honest test is equality with the stored list).
	if (JSON.stringify(match.sources ?? []) !== JSON.stringify(sources) || JSON.stringify(match.listeners ?? []) !== JSON.stringify(listeners) || JSON.stringify(match.networks ?? []) !== JSON.stringify(networks)) {
		fields.match = { networks, sources, listeners };
	}
	if ((row?.recursion === true) !== draft.recursion) fields.recursion = draft.recursion;
	if ((row?.internal === true) !== draft.internal) fields.internal = draft.internal;
	return fields;
}

/** The default picker's write (§16, §8.3): update the singleton when one exists, else create. */
export function defaultWrite(defaultRow, view) {
	if (defaultRow?.id) return { op: "update", id: defaultRow.id, fields: { view } };
	return { op: "create", fields: { view } };
}

/** The two notices the header shows (§16): the classifier's last fault, and a push the server has not received. */
export function noticeState(status) {
	return { fault: !!status?.lastFault && !status.lastFault.push, push: !!status?.push && status.push.ok === false };
}

/**
 * The one split of the check's warnings, so that each is shown exactly once: those of a listed view, by its name, and
 * those of no listed view (they name none, or one that isn't listed).
 * @param {object[]} warnings
 * @param {object[]} rows - the listed views
 * @returns {{ ofView: Map<string, object[]>, loose: object[] }}
 */
export function splitWarnings(warnings, rows) {
	const ofView = new Map((Array.isArray(rows) ? rows : []).filter((row) => typeof row?.name === "string").map((row) => [row.name, []]));
	const loose = [];
	for (const warning of Array.isArray(warnings) ? warnings : []) (ofView.get(warning.view) ?? loose).push(warning);
	return { ofView, loose };
}

/** The warnings of the one view with this name. */
function warningsOf(name, warnings) {
	return splitWarnings(warnings, [{ name }]).ofView.get(name) ?? [];
}

/** The badges one row shows (§16): default, internal, recursion off, and recursion suppressed (from the check). */
export function badgeCodes(row, defaultRow, warnings) {
	const codes = [];
	if (isDefaultView(defaultRow, row?.name)) codes.push("default");
	if (row?.internal === true) codes.push("internal");
	if (row?.recursion !== true) codes.push("recursion-off");
	if (warningsOf(row?.name, warnings).some((w) => w.code === "RECURSION_SUPPRESSED")) codes.push("recursion-suppressed");
	return codes;
}

/** The row's warning count from the check (the list's warn badge). */
export function warnCount(row, warnings) {
	return warningsOf(row?.name, warnings).length;
}

/** The tester's listener pool: every listener any view names, sorted, distinct (§16). */
export function listenerOptions(rows) {
	const set = new Set();
	for (const row of Array.isArray(rows) ? rows : []) for (const l of row?.match?.listeners ?? []) set.add(l);
	return [...set].sort();
}

/** The tester's field grid (§16): the classify answer's fields, labelled by i18n key, the booleans as yes/no keys. */
export function testerFields(answer) {
	return [
		{ labelKey: "testerView", value: answer?.view ?? "" },
		{ labelKey: "testerMatchedBy", value: answer?.matched?.by ?? "" },
		{ labelKey: "testerSource", value: answer?.matched?.source ?? "" },
		{ labelKey: "testerListener", value: answer?.matched?.listener ?? "" },
		{ labelKey: "testerShadowed", value: (Array.isArray(answer?.shadowed) ? answer.shadowed : []).join(", ") },
		// The yes/no fields ride as booleans with `bool: true` — the page resolves them through the i18n
		// (the r2 review's must-fix 4: no hardcoded English in a value a primitive stringifies).
		{ labelKey: "testerRecursion", value: answer?.recursion === true, bool: true },
		{ labelKey: "testerInternal", value: answer?.internal === true, bool: true },
		{ labelKey: "testerIsLan", value: answer?.isLan === true, bool: true },
		{ labelKey: "testerVersion", value: answer?.version == null ? "" : String(answer.version) }
	];
}

/** The EDITOR's warnings (§15.2, the r2 review's should-fix): only the editor codes ABOUT THE DRAFT — every code a row
 * can count (CLDMV/digby#145). The store-level
 * reports (NO_DEFAULT, NO_PRIVATE_RANGES, BAD_PRIVATE_RANGE, the budgets) and every other view's warnings stay on the
 * list page, where they belong. */
export const EDITOR_WARNING_CODES = new Set(["OPEN_RESOLVER", "INTERNAL_PUBLIC_RANGE", "RECURSION_SUPPRESSED", "IPV6_ONLY_LISTENER", "SHADOWED_SOURCE", "REDUNDANT_SOURCE", "UNREACHABLE_VIEW", "DANGLING_ZONE_VIEW", "FORWARD_VIEW_NO_RECURSION"]);

export function editorWarnings(warnings, draftName) {
	return warningsOf(draftName, warnings).filter((w) => EDITOR_WARNING_CODES.has(w.code));
}

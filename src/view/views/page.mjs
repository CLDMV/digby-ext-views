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

import { serverViews, stuckReason } from "../../lib/findings.mjs";
import { fieldFault, hasOrder, listOf, nextOrder, orderedViews, orderWriteFault, shownDescription } from "../../lib/limits.mjs";
import { viewCalled } from "../../lib/view-set.mjs";
import { isDefaultView } from "../../lib/names.mjs";

/** The rows in display order: by `order`, then by name (§16's ordered list). */
export function orderedRows(rows) {
	return orderedViews(rows);
}

/** The order writes a move needs (§16): the numbers the listed rows already hold, given out again by the new positions,
 * and ONLY the rows whose number changes. Every row the moved one passes is then written, so two moves that get in each
 * other's way write a common row, and the store can tell (CLDMV/rummage#1366); renumbering in 10s does not ensure that.
 * A list where two rows share a number, or a row has none it can use, is renumbered 10, 20, 30, and every row still waiting for its
 * number (`numberedViews`) is written with it: left out, the server's number for it would not be the one the list was
 * renumbered around (CLDMV/digby#128). For the same reason a move that writes a waiting row writes every waiting one
 * listed before it: the server's number for that one is higher when another device added a view meanwhile. The from-row is found BY KEY — the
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
	const usable = ordered.every(hasOrder) && new Set(held).size === held.length;
	const numbers = usable ? held : held.map((_, i) => (i + 1) * 10);
	ordered.splice(toIndex, 0, ...ordered.splice(fromIndex, 1));
	const through = usable ? ordered.findLastIndex((row, i) => row.waiting && row.order !== numbers[i]) : ordered.length;
	return ordered.flatMap((row, i) => (row.order === numbers[i] && !(row.waiting && i < through) ? [] : [{ id: row.id, order: numbers[i] }]));
}

/**
 * The view that stops a move, in the words the check names it by, or null: the first listed one the move would write and
 * the server would refuse (CLDMV/digby#156). Nothing is numbered around it.
 * @param {object[]} rows - the listed rows
 * @param {Array<{ id: string }>} writes - `reorderWrites`' answer
 * @returns {{ id: string, view: string }|null}
 */
export function moveBlocker(rows, writes) {
	const written = new Set(writes.map((write) => write.id));
	const blocker = orderedRows(rows).find((row) => written.has(row.id) && orderWriteFault(row));
	return blocker ? { id: blocker.id, view: viewCalled(blocker, rows) } : null;
}

/** The editor's draft from a stored row (null on create). */
export function draftFromRow(row) {
	return {
		name: row?.name ?? "",
		description: shownDescription(row?.description),
		sources: [...listOf(row?.match?.sources)],
		listeners: [...listOf(row?.match?.listeners)],
		recursion: row?.recursion === true,
		internal: row?.internal === true
	};
}

/**
 * Only the fields the draft changed (the r2 review's should-fix: an update must not overwrite concurrent edits to
 * fields the person didn't touch), and each field whose stored value can't be used, with what the editor shows
 * (CLDMV/digby#148). An empty description stores null.
 * @param {object} draft - the editor's draft
 * @param {object} row - the row the editor was opened on
 * @param {{ current?: object, rows?: object[] }} [now] - that row as it is stored now, and every listed row
 * @returns {object}
 */
export function changedFields(draft, row, { current = row, rows = [current] } = {}) {
	const unusable = (field) => fieldFault(field, current?.[field]) !== null;
	const shown = draftFromRow(row); // touched means: other than what the editor showed
	const differs = (key) => JSON.stringify(shown[key]) !== JSON.stringify(draft[key]);
	const fields = {};
	if (differs("name")) fields.name = draft.name;
	if (unusable("description") || differs("description")) fields.description = draft.description === "" ? null : draft.description;
	// The match is written whole. The editor shows no networks, and a view has none yet.
	if (unusable("match") || differs("sources") || differs("listeners")) fields.match = { networks: [], sources: [...draft.sources], listeners: [...draft.listeners] };
	if (unusable("recursion") || differs("recursion")) fields.recursion = draft.recursion;
	if (unusable("internal") || differs("internal")) fields.internal = draft.internal;
	if (unusable("order")) fields.order = nextOrder(rows);
	if (unusable("transfers")) fields.transfers = false;
	if (unusable("blocking")) fields.blocking = null;
	return fields;
}

/** The default picker's write (§16, §8.3): update the singleton when one exists, else create. */
export function defaultWrite(defaultRow, view) {
	if (defaultRow?.id) return { op: "update", id: defaultRow.id, fields: { view } };
	return { op: "create", fields: { view } };
}

/** How many addresses the question before a save names; the rest are counted. */
const LEAVING_NAMED = 3;

/** What becomes of one busy address, from where the server says it would stand: the key of its sentence. */
function leavingKey({ internal, recursion }) {
	if (internal) return "recursion";
	return recursion ? "limited" : "outside";
}

/** The question's title, as a key. Nobody loses names when all that happens to each address is that it counts as a stranger. */
export function leavingTitle(named) {
	return named.every((entry) => leavingKey(entry.after) === "limited") ? "leaving.strangers" : "leaving.title";
}

/**
 * The lines of the question before a save: one for each address `views.leaving` names, at most three, then how many more. An
 * address named on two listeners gets the line of the one it asked more on.
 * @param {{ address: string, asked: number, after: { internal: boolean, recursion: boolean } }[]} named
 * @returns {{ key: string, params: object }[]}
 */
export function leavingLines(named) {
	const byAddress = new Map();
	for (const entry of named) if (!(byAddress.get(entry.address)?.asked >= entry.asked)) byAddress.set(entry.address, entry);
	const all = [...byAddress.values()];
	const lines = all.slice(0, LEAVING_NAMED).map((entry) => ({ key: `leaving.${leavingKey(entry.after)}`, params: { address: entry.address, asked: entry.asked } }));
	if (all.length > LEAVING_NAMED) lines.push({ key: "leaving.more", params: { count: all.length - LEAVING_NAMED } });
	return lines;
}

/** The notices the header shows (§16): the classifier's last fault, a push the server has not received, why a stuck run
 * matters (`stuckReason`, shown instead of all the others) and, after any fault, that the server answers with no views
 * or may not (`serverViews`), which takes the place of the fault's "the previous one is still serving". */
export function noticeState(status) {
	const views = status?.lastFault ? serverViews(status) : "some";
	return { fault: !!status?.lastFault && !status.lastFault.push, push: !!status?.push && status.push.ok === false, stuck: stuckReason(status) ?? undefined, served: views === "some" ? undefined : views };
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

/**
 * What a listed row draws (CLDMV/digby#149). The row is drawn from this, and drawn again when this differs, so an
 * edit the server has not answered shows at once.
 * @param {object} row
 * @param {object|null} defaultRow
 * @param {object[]} warnings - the check's
 * @returns {{ name: string, badges: string[], sources: unknown[], listeners: unknown[], warnings: number }}
 */
export function rowShown(row, defaultRow, warnings) {
	return { name: row?.name, badges: badgeCodes(row, defaultRow, warnings), sources: listOf(row?.match?.sources), listeners: listOf(row?.match?.listeners), warnings: warnCount(row, warnings) };
}

/**
 * The key a row's drawn content is kept under: what it draws, and the row's version.
 * @param {object} row
 * @param {object} shown - `rowShown` of the row
 * @returns {string}
 */
export function rowKey(row, shown) {
	return `${row.id}:${row.rowVersion}:${JSON.stringify(shown)}`;
}

/** The tester's listener pool: every listener any view names, sorted, distinct (§16). */
export function listenerOptions(rows) {
	const set = new Set();
	for (const row of Array.isArray(rows) ? rows : []) for (const l of listOf(row?.match?.listeners)) set.add(l);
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

/** The warnings, with their reasons, shown above the list in the page's own words and not the server's (CLDMV/digby#158). */
const PAGE_WORDED = new Set(["NO_PRIVATE_RANGES.EMPTY", "BAD_PRIVATE_RANGE.NOT_A_LIST", "BAD_PRIVATE_RANGE.PARSE", "BAD_PRIVATE_RANGE.LIMIT"]);

/**
 * The page's text for such a warning, or null where the server's message is shown.
 * @param {{ code: string, reason?: string, index?: number }} warning
 * @returns {{ key: string, values: { entry: number } }|null} `entry` is the range's place in the list, from 1
 */
export function looseWords(warning) {
	const worded = `${warning.code}.${warning.reason}`;
	return PAGE_WORDED.has(worded) ? { key: `warning.${worded}`, values: { entry: (warning.index ?? 0) + 1 } } : null;
}

/** The EDITOR's warnings (§15.2, the r2 review's should-fix): only the editor codes ABOUT THE DRAFT — every code a row
 * can count (CLDMV/digby#145). The store-level
 * reports (NO_DEFAULT, NO_PRIVATE_RANGES, BAD_PRIVATE_RANGE, the budgets) and every other view's warnings stay on the
 * list page, where they belong. */
export const EDITOR_WARNING_CODES = new Set(["OPEN_RESOLVER", "INTERNAL_PUBLIC_RANGE", "RECURSION_SUPPRESSED", "IPV6_ONLY_LISTENER", "SHADOWED_SOURCE", "REDUNDANT_SOURCE", "UNREACHABLE_VIEW", "DANGLING_ZONE_VIEW", "FORWARD_VIEW_NO_RECURSION"]);

export function editorWarnings(warnings, draftName) {
	return warningsOf(draftName, warnings).filter((w) => EDITOR_WARNING_CODES.has(w.code));
}

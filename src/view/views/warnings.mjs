/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /src/view/views/warnings.mjs
 */

/**
 * @fileoverview The views editor's PURE validation and live-warning builder (CLDMV/digby#15 §16): what the page's
 * editor shows while the draft changes. It imports `names.mjs` and `cidr.mjs` for the inline field checks and the
 * host-free `check.mjs` for the live warnings — never `rules.mjs` (§2.5: the UI validates inline, the write
 * validates on the record path). Pure and browser-safe: no `node:` imports, every input injected, so the pod's
 * vitest harness runs it directly and the page's DOM wiring only debounces and renders what it answers.
 */

import { isViewName } from "../../lib/names.mjs";
import { parseCidr } from "../../lib/cidr.mjs";
import { checkViews } from "../../lib/check.mjs";

/**
 * The editor's inline validation, field by field. The name is checked against the view-name grammar; a source or
 * listener entry that is not yet valid is reported, not silently dropped.
 * @param {{ name: string, sources: string[], listeners: string[] }} draft
 * @param {{ name?: boolean }} [options] — `name: false` skips the grammar check (the name is read-only after create)
 * @returns {{ name: string[], sources: string[], listeners: string[] }} one message per offending entry, in order
 */
export function validateDraft(draft, options = {}) {
	const name = options.name === false ? [] : (typeof draft?.name === "string" && draft.name.length > 0 && !isViewName(draft.name) ? [`"${draft.name}" is not a view name: 1–32 characters, a lowercase letter first, no trailing hyphen`] : []);
	const sources = (Array.isArray(draft?.sources) ? draft.sources : []).map((s) => (typeof s === "string" && (s === "*" || s === "0.0.0.0/0" || s === "::/0" || parseCidrOr(s)) ? null : `"${s}" is not an address or CIDR`)).filter((m) => m !== null);
	const listeners = (Array.isArray(draft?.listeners) ? draft.listeners : []).map((l) => (typeof l === "string" && l.length > 0 && isViewName(l) ? null : `"${l}" is not a listener name (lowercase letters, digits and hyphens)`)).filter((m) => m !== null);
	return { name, sources, listeners };
}

/** A source is a CIDR text, `*`, or one of the two /0 forms the rules accept. */
function parseCidrOr(text) {
	try {
		parseCidr(text);
		return true;
	// catch-exempt: the editor's inline validation probe (§16) — an unparseable source text is a reported field message, never a fault; the probe exists to tell the two apart.
	} catch {
		return false;
	}
}

/**
 * The editor's live warnings: `check.mjs` over the WATCHED rows with the draft applied (the draft's name, sources,
 * listeners, recursion and internal replace the watched row's — the stored ones still stand for every other view),
 * with the readable `privateRanges`. The answer is the warning LIST (the notice under the sources shows each); the
 * page rebuilds it when those fields change and debounces the rebuild (§16).
 * @param {{ name: string, sources: string[], listeners: string[], recursion: boolean, internal: boolean }} draft
 * @param {object[]} rows — the watched `view` rows (stored form)
 * @param {object|null} defaultRow — the watched `view-default` row
 * @param {boolean} publicRecursion — the readable `publicRecursion` setting
 * @param {unknown} privateRanges — the readable `privateRanges` setting
 * @returns {object[]} the warnings the draft's pass would carry (an empty array: the draft builds clean)
 */
export function liveWarnings({ draft, rows, defaultRow, publicRecursion, privateRanges }) {
	const watched = Array.isArray(rows) ? rows : [];
	const stored = watched.find((row) => row?.name === draft?.name);
	const merged = {
		...(stored ?? { name: draft?.name, order: 10 }),
		name: draft?.name,
		match: { networks: [], ...(stored?.match ?? {}), sources: [...(draft?.sources ?? [])], listeners: [...(draft?.listeners ?? [])] },
		recursion: draft?.recursion === true,
		internal: draft?.internal === true,
		id: stored?.id ?? "draft"
	};
	const others = watched.filter((row) => row?.name !== draft?.name);
	const { warnings } = checkViews({ rows: [merged, ...others], defaultRow: stored?.name === defaultRow?.view ? defaultRow : defaultRow, publicRecursion: publicRecursion === true, privateRanges, references: null });
	// The editor's notice is about the draft; a stored row's own warnings stay on the list page. Only the draft's
	// name is the subject here — the rest (NO_DEFAULT, another view's OPEN_RESOLVER) still show: they are true of
	// the state the draft would create. NO_VIEWS/TOO_MANY budget warnings are about the store, not the draft.
	return warnings.filter((warning) => warning.code !== "BAD_STORED_VIEW" || warning.id === "draft");
}

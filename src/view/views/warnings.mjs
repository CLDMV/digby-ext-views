/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /src/view/views/warnings.mjs
 */

/**
 * @fileoverview The views editor's PURE validation and live-warning builder (CLDMV/digby#15 §16): what the page's
 * editor shows while the draft changes. It imports `names.mjs` and `cidr.mjs` for the inline field checks and the
 * host-free `check.mjs` for the live warnings — never `rules.mjs` (§2.5: the UI validates inline, the write
 * validates on the record path). Pure and browser-safe: no `node:` imports, every input injected, no catch (the
 * inline CIDR check is cidr.mjs's non-throwing `isCidrText` — the r2 review's §9.3 note). The field refusals are
 * STRUCTURED (code + params), and the page renders them through i18n keys — never English literals.
 */

import { isNameTaken, isViewName } from "../../lib/names.mjs";
import { isAnyAddress } from "../../lib/limits.mjs";
import { isCidrText } from "../../lib/cidr.mjs";
import { checkViews } from "../../lib/check.mjs";

/**
 * The editor's inline validation, field by field. The name is checked against the view-name grammar; a source or
 * listener entry that is not yet valid is reported as its code and params, never as English text.
 * @param {{ name: string, sources: string[], listeners: string[] }} draft
 * @param {{ name?: boolean }} [options] — `name: false` skips the grammar check (the name is read-only after create)
 * @returns {{ name: Array<{ code: string, params: object }>, sources: Array<{ code: string, params: object }>, listeners: Array<{ code: string, params: object }> }}
 */
export function validateDraft(draft, options = {}) {
	// The name checks (§16): an UPDATE skips them (the row owns its name); a CREATE reports an empty name as
	// REQUIRED_NAME (the r2 review's should-fix: the old skip made Save silently do nothing) and a name a stored
	// row already holds as NAME_TAKEN (the r2 review's should-fix: the old liveWarnings merge silently compared
	// the draft against the row it would overwrite).
	const name = [];
	if (options.name !== false) {
		if (!draft?.name) name.push({ code: "REQUIRED_NAME" });
		else if (!isViewName(draft.name)) name.push({ code: "BAD_NAME", params: { value: draft.name } });
		if (options.taken) name.push({ code: "NAME_TAKEN", params: { value: draft?.name ?? "" } });
	}
	const sources = (Array.isArray(draft?.sources) ? draft.sources : []).filter((s) => !(typeof s === "string" && (isAnyAddress(s) || isCidrText(s)))).map((s) => ({ code: "BAD_SOURCE", params: { value: s } }));
	const listeners = (Array.isArray(draft?.listeners) ? draft.listeners : []).filter((l) => !(typeof l === "string" && l.length > 0 && isViewName(l))).map((l) => ({ code: "BAD_LISTENER", params: { value: l } }));
	return { name, sources, listeners };
}

/** The zones' references a check's warnings tell of, as `checkViews` reads them: the page cannot ask zones itself, so
 * what the server's check found is judged again against the draft. */
function referencesOf(checked) {
	return (Array.isArray(checked) ? checked : []).flatMap((warning) => {
		if (warning?.code === "DANGLING_ZONE_VIEW") return [{ view: warning.view, zones: [warning.zone], forwards: [] }];
		if (warning?.code === "FORWARD_VIEW_NO_RECURSION") return [{ view: warning.view, zones: [], forwards: [warning.zone] }];
		return [];
	});
}

/**
 * The editor's live warnings: `check.mjs` over the WATCHED rows with the draft applied (the draft's name, sources,
 * listeners, recursion and internal replace the watched row's — the stored ones still stand for every other view),
 * with the readable `privateRanges`. The page filters the answer to the editor's codes about the draft (page.mjs's
 * `editorWarnings`) and rebuilds only when the draft's sources, listeners, recursion or internal change (§16).
 * @param {{ name: string, sources: string[], listeners: string[], recursion: boolean, internal: boolean }} draft
 * @param {object[]} rows — the watched `view` rows (stored form)
 * @param {object|null} defaultRow — the watched `view-default` row
 * @param {boolean} publicRecursion — the readable `publicRecursion` setting
 * @param {unknown} privateRanges — the readable `privateRanges` setting (raw: parsePrivateTable reports NOT_A_LIST itself)
 * @param {boolean} [existing=true] — false for a create: a draft whose name a stored row already holds is not that row,
 *   and the stored row's warnings are never shown as the draft's — the field message NAME_TAKEN says it, and the
 *   draft has no live warnings until the name is free
 * @param {object[]} [checked] — the warnings of the server's last check, for what they say of zones
 * @returns {object[]} the warnings the draft's pass would carry (an empty array: the draft builds clean)
 */
export function liveWarnings({ draft, rows, defaultRow, publicRecursion, privateRanges, existing = true, checked }) {
	const watched = Array.isArray(rows) ? rows : [];
	if (isNameTaken(watched, draft?.name, !existing)) return [];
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
	const { warnings } = checkViews({ rows: [merged, ...others], defaultRow, publicRecursion: publicRecursion === true, privateRanges, references: referencesOf(checked) });
	return warnings.filter((warning) => warning.code !== "BAD_STORED_VIEW" || warning.id === "draft");
}

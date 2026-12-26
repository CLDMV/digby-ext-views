/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: src/lib/change.mjs
 *	@Date: 2026-12-25T21:52:31-08:00 (1798264351)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-25T21:52:31-08:00 (1798264351)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview The views state as it would be after a planned change (CLDMV/digby#113), for judging a save before it is made. A
 * record write goes through the rules of the write itself, so it is merged and written as the save would do it, or refused as the
 * save would be. The rules for deleting aren't asked: they belong to the write.
 */

import { refuse } from "./errors.mjs";
import { validateDefaultWrite, validateViewWrite } from "./rules.mjs";

const OPS = ["create", "update", "delete"];
const SETTINGS = ["privateRanges", "publicRecursion"];

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** A change that can't be judged is refused: an answer of "nobody" would be a guess. */
const unjudged = (why) => refuse("BAD_VIEW", `this change can't be judged: ${why}`, { field: "change" });

/** One change on a state. */
function applied(state, change) {
	if (!isObject(change)) unjudged("a change is an object, or a list of them");
	const { type, op, id, fields, name, value } = change;
	if (type === "setting") {
		if (!SETTINGS.includes(name)) unjudged(`a setting is one of ${SETTINGS.join(", ")}`);
		// null takes the stored value back. What applies then is the app's own default if it has one, and the host tells that only
		// while nothing is stored.
		if (value === undefined || value === null) unjudged("a setting needs a value: what it falls back to isn't known before it is taken back");
		if (name === "publicRecursion" && typeof value !== "boolean") unjudged("publicRecursion is true or false");
		return { ...state, [name]: value };
	}
	if (type !== "view" && type !== "view-default") unjudged(`type is "view", "view-default" or "setting", got ${JSON.stringify(type)}`);
	if (!OPS.includes(op)) unjudged(`op is one of ${OPS.join(", ")}, got ${JSON.stringify(op)}`);
	const held = type === "view" ? state.rows : state.defaultRow ? [state.defaultRow] : [];
	const current = op === "create" ? null : held.find((row) => typeof id === "string" && row.id === id);
	if (current === undefined) unjudged(`no stored ${type} has the id ${JSON.stringify(id)}`);
	if (op === "create" && id !== undefined && held.some((row) => row.id === id)) unjudged(`a ${type} with the id ${JSON.stringify(id)} is stored already`);
	if (op !== "delete" && !isObject(fields)) unjudged("fields is an object");

	if (type === "view-default") {
		const written = validateDefaultWrite({ op, id, fields }, current, null, state);
		return { ...state, defaultRow: { id, ...current, ...written } };
	}
	if (op === "delete") return { ...state, rows: state.rows.filter((row) => row !== current) };
	const written = validateViewWrite({ op, id, fields }, current, null, state);
	const rows = op === "create" ? [...state.rows, { id, ...written }] : state.rows.map((row) => (row === current ? { ...current, ...written } : row));
	return { ...state, rows };
}

/**
 * The state after a change, or after a list of changes taken in order. The state handed in is left as it is.
 * @param {{ rows: object[], defaultRow: object|null, publicRecursion: boolean, privateRanges: unknown }} state
 * @param {object|object[]} change - `{ type: "view"|"view-default", op, id, fields }` or `{ type: "setting", name, value }`
 * @returns {{ rows: object[], defaultRow: object|null, publicRecursion: boolean, privateRanges: unknown }}
 * @throws {ViewError} `BAD_VIEW` on `change` for what can't be judged, and what the write rules refuse
 */
export function withChange(state, change) {
	return (Array.isArray(change) ? change : [change]).reduce((after, one) => applied(after, one), state);
}

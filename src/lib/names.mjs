/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: src/lib/names.mjs
 *	@Date: 2026-12-01T03:55:19-08:00 (1796126119)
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
 * @fileoverview The view-name grammar (CLDMV/digby#15 §2.5), pure and browser-safe. 1–32 characters, a lowercase
 * letter first, no trailing hyphen. Zones duplicates this regex for its tag and `forward.views` grammars (ZR-1,
 * ZR-2) with this file named as the source — zones cannot import another extension's lib, so the copies must be
 * kept identical by review. `all` is reserved (it is zones' all-variants key) and is enforced by the RULES (VR-3),
 * not here: the grammar itself admits it. `(fallback)` fails the grammar by construction, so no record can ever
 * take FALLBACK_VIEW's name.
 */

/** The view-name and listener-name grammar: 1–32 characters, a lowercase letter first, no trailing hyphen. */
export const VIEW_NAME = /^[a-z](?:[a-z0-9-]{0,30}[a-z0-9])?$/;

/** The reserved name: zones' all-variants key. VR-3 refuses it for records; the grammar itself admits it. */
export const RESERVED_VIEW_NAME = "all";

/** FALLBACK_VIEW's name. It fails {@link VIEW_NAME} (a `(` is not a lowercase letter), so no record can take it. */
export const FALLBACK_VIEW_NAME = "(fallback)";

/**
 * Is `name` a view or listener name per the grammar? Uppercase is refused, never folded (VR-2).
 * @param {unknown} name
 * @returns {boolean}
 */
export function isViewName(name) {
	return typeof name === "string" && VIEW_NAME.test(name);
}

/**
 * Is the name of a new view already held? Only a create can be refused: an update keeps the name it has.
 * @param {object[]} views - the live views
 * @param {unknown} name - the name asked for
 * @param {boolean} create
 * @returns {boolean}
 */
export function isNameTaken(views, name, create) {
	return create === true && Array.isArray(views) && views.some((view) => view?.name === name);
}

/**
 * Is `name` the view the default row names? A view with no name is never it.
 * @param {{ view?: string }|null|undefined} defaultRow
 * @param {unknown} name
 * @returns {boolean}
 */
export function isDefaultView(defaultRow, name) {
	return typeof name === "string" && defaultRow?.view === name;
}

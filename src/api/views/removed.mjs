/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: src/api/views/removed.mjs
 *	@Date: 2026-12-23T16:07:34-08:00 (1798070854)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-23T16:07:34-08:00 (1798070854)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview Slothlet leaf — exposed at `ext.<app>.views.removed` (CLDMV/digby#76): which of the given view names
 * have been removed. A save in zones asks it, inside the save's own action, for the view names the write adds, and refuses
 * the save when a name has been removed. The manifest opens it to `@cldmv/digby-ext-zones` alone (`callers: { removed: [...] }`),
 * and it is not in `public`.
 *
 * A name is removed when a deleted `view` record carries it and no live one does. A delete leaves a tombstone that keeps its
 * fields and is never pruned, so the answer lasts; a view removed and created again under the same name is live. A name
 * that never existed is not removed. It reads the store, never the compiled snapshot, which can be behind. A read that fails
 * fails the call: a failed check is never an answer of "not removed".
 */

import { self } from "@cldmv/rummage/runtime";

/**
 * @param {string[]} names - the view names to ask about, as they are stored
 * @returns {Promise<string[]>} the names that have been removed, in the order asked, each once
 */
export default async function removed(names) {
	if (!Array.isArray(names)) throw new TypeError("views.removed: names is an array of view names");
	const gone = [];
	for (const name of new Set(names)) {
		if (typeof name !== "string" || name.length === 0) continue;
		const rows = await self.host.records.find("view", { name }, { includeDeleted: true });
		if (rows.length > 0 && !rows.some((row) => row.deletedAt == null)) gone.push(name);
	}
	return gone;
}

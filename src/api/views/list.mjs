/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: src/api/views/list.mjs
 *	@Date: 2026-12-01T05:20:08-08:00 (1796131208)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-20T15:09:28-08:00 (1797808168)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview Slothlet leaf — exposed at `ext.<app>.views.list` (CLDMV/digby#15 §8.1): the live view rows sorted by
 * `(order, name)`, plus `default` (the singleton's view). The list the views page renders.
 */

import { self } from "@cldmv/rummage/runtime";

/**
 * @returns {Promise<{ views: object[], default: string|null, defaultRow: { id: string, view: string }|null }>} the
 *   stored rows (each with its `id`, `rowVersion` and the full shape), sorted by `order` then `name`; `default` the
 *   singleton's view name or null; `defaultRow` the singleton row itself (`id` + `view`) — the default picker's write
 *   (`ctx.data.records("view-default").update(id, { view })`, §8.3) needs the row's id
 */
export default async function list() {
	const rows = await self.host.records.query("view");
	const [defaultRow = null] = await self.host.records.query("view-default");
	const views = [...(Array.isArray(rows) ? rows : [])].sort((a, b) => ((a.order ?? 0) - (b.order ?? 0)) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
	// The FULL singleton row (the r2 review's §8.3 change): id and rowVersion ride, so writes made from it carry
	// the right CAS version.
	return { views, default: defaultRow?.view ?? null, defaultRow: defaultRow ? { ...defaultRow } : null };
}

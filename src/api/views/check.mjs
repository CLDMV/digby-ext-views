/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: src/api/views/check.mjs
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
 * @fileoverview Slothlet leaf — exposed at `ext.<app>.views.check` (CLDMV/digby#15 §8.1, §9.2): builds from the stored
 * rows without swapping, through the same steps as the pass, and answers `{ ok, warnings }`. When zones is composed
 * and its references leaf is callable, the store-reference reports join in; a DENIED references call fails the check
 * closed (the fault propagates — a check that cannot read its references does not guess).
 */

import { self } from "@cldmv/rummage/runtime";
import { checkViews } from "../../lib/check.mjs";
import { readSettingOf } from "../../lib/state.mjs";

/**
 * @returns {Promise<{ ok: boolean, warnings: object[] }>} every pass and build warning plus the operation-grade
 *   reports; `ok` true when no warning is of a refusal-grade kind (slice 1 has none — kept for the G13 shape)
 * @throws a fault — a rejected read propagates (§9.2: a check that cannot read fails, it does not guess)
 */
export default async function check() {
	const rows = await self.host.records.query("view");
	const [defaultRow = null] = await self.host.records.query("view-default");
	const publicRecursion = (await readSettingOf("publicRecursion")) === true;
	const privateRanges = await readSettingOf("privateRanges");
	const leaf = self.zones?.view?.references; // undefined when zones is not composed
	const references = typeof leaf === "function" ? await leaf() : null;
	return checkViews({ rows, defaultRow, publicRecursion, privateRanges, references });
}

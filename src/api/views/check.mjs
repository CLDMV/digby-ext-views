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
 * rows without swapping, through the same steps as the pass, and answers `{ ok, warnings }`. When zones gives its
 * references, the store-reference reports join in; an installed zones that gives none is the warning
 * `ZONES_UNAVAILABLE` (CLDMV/digby#96). A DENIED references call fails the check
 * closed (the fault propagates — a check that cannot read its references does not guess).
 */

import { self } from "@cldmv/rummage/runtime";
import { checkViews } from "../../lib/check.mjs";
import { readSettingOf } from "../../lib/state.mjs";
import { askZones } from "../../lib/zones.mjs";

/**
 * The `view-check` state read (§8.2): ONE object — the scope's one row, its id "check" — the G13 answer shape
 * (`ok` + `warnings`) under the row id. A fault propagates: a check that cannot read fails, it does not guess.
 * @returns {Promise<{ id: string, ok: boolean, warnings: object[], forwards: Array<{ view: string, zone: string }>|null }>}
 * @throws a fault — a rejected read propagates (§9.2)
 */
export default async function check() {
	const rows = await self.host.records.query("view");
	const [defaultRow = null] = await self.host.records.query("view-default");
	const publicRecursion = (await readSettingOf("publicRecursion")) === true;
	const privateRanges = await readSettingOf("privateRanges");
	// The leaf is undefined when zones is not running or not installed.
	const { references, unanswered } = await askZones(self.zones?.view?.references, (type) => self.host.records.declared(type));
	const answer = checkViews({ rows, defaultRow, publicRecursion, privateRanges, references, unanswered });
	return { id: "check", ok: answer.ok, warnings: answer.warnings, forwards: answer.forwards };
}

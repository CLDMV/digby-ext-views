/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: src/api/views/compile.mjs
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
 * @fileoverview Slothlet leaf — exposed at `ext.<app>.views.compile` (CLDMV/digby#15 §8.1): runs a pass through the
 * tick (§6.3) and answers `{ ok, version }`. It marks dirty, notes the sequence number current at the call, and
 * awaits the first pass that starts with a higher number — through the same promise the jobs run, so it never races
 * them. The tick's capture lives in `src/lib/state.mjs`'s tick slot, set at activate.
 */

import { tickOf } from "../../lib/state.mjs";

/**
 * @returns {Promise<{ ok: boolean, version?: number }>} `ok` true when the pass swapped; `version` the snapshot's
 *   after it (absent when the pass faulted — the caller sees the fault's answer instead)
 */
export default async function compile() {
	const tick = tickOf();
	if (!tick) throw new Error("views: the compile tick is not captured — activate has not run");
	const out = await tick.compile();
	return { ok: out.swapped === true, version: out.snapshot?.version };
}

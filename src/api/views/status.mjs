/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: src/api/views/status.mjs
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
 * @fileoverview Slothlet leaf — exposed at `ext.<app>.views.status` (CLDMV/digby#15 §8.1): the §6.2 status — version,
 * fingerprint, compiledAt, view count, warnings, the last fault, the push outcome, and the run flags.
 */

import { statusNow } from "../../lib/state.mjs";

/**
 * @returns {object} the status (§6.2)
 */
export default function status() {
	return statusNow();
}

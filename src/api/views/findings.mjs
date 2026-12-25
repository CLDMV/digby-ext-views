/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: src/api/views/findings.mjs
 *	@Date: 2026-12-25T12:09:08-08:00 (1798229348)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-25T12:09:08-08:00 (1798229348)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview Slothlet leaf — exposed at `ext.<app>.views.findings` (CLDMV/digby#18): what is wrong with views, as a
 * finished list, from memory. The manifest opens it to `@cldmv/digby-ext-health` alone (`callers: { findings: [...] }`),
 * and it is not in `public`.
 */

import { findingsOf } from "../../lib/findings.mjs";
import { statusNow } from "../../lib/state.mjs";

/** @returns {object[]} the findings; an empty list when nothing is wrong */
export default function findings() {
	return findingsOf(statusNow());
}

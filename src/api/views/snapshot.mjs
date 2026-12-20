/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: src/api/views/snapshot.mjs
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
 * @fileoverview Slothlet leaf — exposed at `ext.<app>.views.snapshot` (CLDMV/digby#15 §8.1): the current frozen
 * snapshot, or null. Synchronous and UNPUBLISHED (nothing is in the manifest's `public`): used by views' own leaves
 * and the tests; a peer extension's call is refused PERMISSION_DENIED by the host (compose-push pins it).
 */

import { snapshot } from "../../lib/state.mjs";

/**
 * @returns {object|null} the current frozen snapshot (§5), or null before the first swap
 */
export default function snapshotLeaf() {
	return snapshot();
}

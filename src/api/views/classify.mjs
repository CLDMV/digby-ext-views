/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: src/api/views/classify.mjs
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
 * @fileoverview Slothlet leaf — exposed at `ext.<app>.views.classify` (CLDMV/digby#15 §8.1): the current result plus
 * `version`. The tester's leaf, not the hot path — the server classifies from the pushed snapshot's own closure.
 */

import { ViewError } from "../../lib/errors.mjs";
import { toAnswer } from "../../lib/rules.mjs";
import { snapshot } from "../../lib/state.mjs";

/**
 * @param {{ client: string|Uint8Array, listener?: string|null }} what - `client` the address in any accepted form
 *   (§4.1), `listener` the listener name or null (null/undefined sees only listener-agnostic views)
 * @returns {Promise<object>} the classify pair (§4.6) plus `version` (the snapshot's)
 * @throws an answer — `NOT_COMPILED` before the first swap, `BAD_ADDRESS`/`BAD_LISTENER` from the classifier
 */
export default async function classify(what) {
	const current = snapshot();
	if (!current) {
		throw toAnswer(new ViewError("NOT_COMPILED", "no views snapshot is compiled yet — the first pass has not run", {}));
	}
	// The classifier throws its own ViewError refusals; the leaf shapes them as answers — a ViewError becomes an
	// answer, anything else is a fault and is rethrown unchanged; the handler always throws (§9.3 rule b).
	try {
		const result = current.classify(what?.client, what?.listener ?? null);
		return { ...result, version: current.version };
	} catch (err) {
		throw toAnswer(err);
	}
}

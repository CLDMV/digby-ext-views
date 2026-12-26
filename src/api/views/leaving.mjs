/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: src/api/views/leaving.mjs
 *	@Date: 2026-12-25T21:52:31-08:00 (1798264351)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-25T21:52:31-08:00 (1798264351)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview Slothlet leaf — exposed at `ext.<app>.views.leaving` (CLDMV/digby#113): which busy devices would stop counting as
 * inside if a planned change were saved. It builds the classifier of the stored views with the change, through the same steps as
 * `check`, and the server's leaf says who drops out. It writes nothing and leaves the current snapshot alone, so it has to be asked
 * before the write: after it, those devices are outside already.
 *
 * No gate of its own: it is for this package's own use and not public. Its answer holds devices' addresses, so whatever puts it
 * before a person or a page must first ask `self.host.admin.require("views.leaving")`, as `admin/leaving.mjs` does for the
 * command.
 */

import { self } from "@cldmv/rummage/runtime";
import { withChange } from "../../lib/change.mjs";
import { checkViews } from "../../lib/check.mjs";
import { toAnswer } from "../../lib/rules.mjs";
import { readStored } from "../../lib/state.mjs";

/**
 * @param {object|object[]} change - as `withChange` takes it
 * @returns {Promise<{ address: string, listener: string|null, asked: number, before: object, after: object }[]>}
 * @throws an answer — `BAD_VIEW` for a change that can't be judged, or the rule the write would break; a fault as it is
 */
export default async function leaving(change) {
	const stored = await readStored((type) => self.host.records.query(type));
	let built;
	try {
		built = checkViews({ ...withChange(stored, change), references: null });
	} catch (err) {
		throw toAnswer(err); // always throws
	}
	return await self.server.askers.leaving(built.classify);
}

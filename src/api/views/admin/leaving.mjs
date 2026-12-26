/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: src/api/views/admin/leaving.mjs
 *	@Date: 2026-12-25T22:08:56-08:00 (1798265336)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-25T22:08:56-08:00 (1798265336)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview Slothlet leaf — exposed at `ext.<app>.views.admin.leaving` and registered as the command `views.leaving`
 * (CLDMV/digby#113): `views.leaving` for a person. The answer holds devices' addresses, so only an administrator gets it, a
 * read-only one too.
 */

import { self } from "@cldmv/rummage/runtime";

/**
 * @param {object|object[]} change - as `withChange` takes it
 * @returns {Promise<object[]>} what `views.leaving` answers
 * @throws an answer — `PERMISSION_DENIED` for anybody but an administrator, before the change is looked at
 */
export default async function leaving(change) {
	await self.host.admin.require("views.leaving");
	return await self.views.leaving(change);
}

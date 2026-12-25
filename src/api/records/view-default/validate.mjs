/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: src/api/records/view-default/validate.mjs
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
 * @fileoverview The `view-default` record type's validate leaf (CLDMV/digby#15 §3.3), composed at
 * `self.records.viewDefault.validate` — the framework's key for the type (the api tree folds `view-default` to
 * `viewDefault`, `leafKeyOf`), the same shape as the `view` leaf: read everything first, then the pure rules.
 */

import { self } from "@cldmv/rummage/runtime";
import { toAnswer, validateDefaultWrite } from "../../../lib/rules.mjs";
import { readSettingOf } from "../../../lib/state.mjs";

/**
 * @param {{ op: string, recordType: string, id?: string, fields?: object, scopeId?: string, base?: object }} mutation
 * @param {object|null} current - the current flattened row (null on create)
 * @param {{ caller: object|null, module: string|null }} by
 * @returns {Promise<object|null>} the normalized singleton fields (`{ key: "default", view }`; null for a delete)
 * @throws an answer — the first DR rule the write breaks, or a faulting read rethrown unchanged
 */
export async function validate(mutation, current, by) {
	const rows = await self.host.records.query("view");
	const [defaultRow = null] = await self.host.records.query("view-default");
	const publicRecursion = (await readSettingOf("publicRecursion")) === true;
	const privateRanges = await readSettingOf("privateRanges");
	// The refusal path itself (§9.3 rule b): a ViewError becomes an answer for the store, anything else is a fault
	// and is rethrown unchanged; the handler always throws.
	try {
		// The store's apply takes the verdict's `fields` — the normalized shape to write (as the view leaf above).
		return { fields: validateDefaultWrite(mutation, current, by, { rows, defaultRow, publicRecursion, privateRanges }) };
	} catch (err) {
		throw toAnswer(err); // always throws
	}
}

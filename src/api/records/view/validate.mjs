/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: src/api/records/view/validate.mjs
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
 * @fileoverview The `view` record type's validate leaf (CLDMV/digby#15 §3.3), composed at
 * `self.records.view.validate` — the store calls it for every write to the type (the mutation is refused by throwing
 * an answer). It reads everything it needs FIRST, outside any swallow, so a read that fails fails the write, then
 * hands the reads to the pure rules as dependencies.
 */

import { self } from "@cldmv/rummage/runtime";
import { toAnswer, validateViewWrite } from "../../../lib/rules.mjs";
import { readSettingOf } from "../../../lib/state.mjs";
import { askZones } from "../../../lib/zones.mjs";

/**
 * @param {{ op: string, recordType: string, id?: string, fields?: object, scopeId?: string, base?: object }} mutation
 * @param {object|null} current - the current flattened row (null on create)
 * @param {{ caller: object|null, module: string|null }} by
 * @returns {Promise<object|null>} the normalized fields (null for a delete)
 * @throws an answer — the first VR rule the write breaks, or a faulting read rethrown unchanged
 */
export async function validate(mutation, current, by) {
	const rows = await self.host.records.query("view"); // own partition; at most 64 live rows
	const [defaultRow = null] = await self.host.records.query("view-default");
	const publicRecursion = (await readSettingOf("publicRecursion")) === true;
	const privateRanges = await readSettingOf("privateRanges"); // raw; the rules parse it as the compile does (§4.5)
	let references = null; // null = no answer from zones
	let unanswered = false; // true = zones should have answered and did not: the removal is refused
	if (mutation?.op === "delete" && current) {
		// The leaf is undefined when zones is not running or not installed.
		const asked = await askZones(self.zones?.view?.references, (type) => self.host.records.declared(type));
		unanswered = asked.unanswered;
		if (asked.references) {
			const entry = asked.references.find((candidate) => candidate.view === current.name);
			references = new Set([...(entry?.zones ?? []), ...(entry?.forwards ?? [])]); // zones ∪ forwards (§3.4)
		}
	}
	// The refusal path itself (§9.3 rule b): a ViewError becomes an answer for the store, anything else is a fault
	// and is rethrown unchanged; the handler always throws.
	try {
		// The store's apply takes the verdict's `fields` — the normalized shape to write. A bare return is ignored
		// and the caller's raw fields land instead (the r2 round's lost `order` default on create).
		return { fields: validateViewWrite(mutation, current, by, { rows, defaultRow, publicRecursion, privateRanges, references, unanswered }) };
	} catch (err) {
		throw toAnswer(err); // always throws
	}
}

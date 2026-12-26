/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: src/lib/findings.mjs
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
 * @fileoverview What views tells the health page is wrong with it (CLDMV/digby#18): `views.push` while the tick's last
 * run failed or its run in progress is stuck, `views.skipped` for each stored view a compile left out. Two pure functions: no clock, no store, no `self`.
 */

import { shownText } from "./limits.mjs";

/** The warnings that leave a view out, and the reason each gives its finding. */
const REASONS = { BAD_STORED_VIEW: "damaged", TOO_MANY: "limit" };

/** The longest subject and the longest text value health accepts: it drops an entry with a longer one. */
const SUBJECT_LIMIT = 200;
const TEXT_LIMIT = 500;

/**
 * The views a compile left out, each with the time it was first left out. A view that is no longer named goes; one that
 * comes back later counts anew.
 * @param {ReadonlyArray<{ id: string, since: string }>} before - the list of the compile before this one
 * @param {ReadonlyArray<{ code: string, id?: string, rule?: string }>} warnings - this compile's warnings
 * @param {object[]} rows - the stored views this compile read, for the names people know them by
 * @param {string} at - this compile's time
 * @returns {Array<{ id: string, name: string, rule: string, reason: string, since: string }>} one entry per id; the rows without an id
 *   are one entry, `unknown`. A view without a usable name goes by its id
 */
export function skippedOf(before, warnings, rows, at) {
	const since = new Map(before.map((entry) => [entry.id, entry.since]));
	const names = new Map(rows.filter((row) => typeof row?.id === "string").map((row) => [row.id, row.name]));
	const left = new Map();
	for (const warning of warnings) {
		if (!Object.hasOwn(REASONS, warning.code)) continue;
		const id = typeof warning.id === "string" && warning.id !== "" ? warning.id.slice(0, SUBJECT_LIMIT) : "unknown";
		if (left.has(id)) continue;
		const name = shownText(names.get(warning.id), TEXT_LIMIT);
		left.set(id, { id, name: name === "" ? id : name, rule: warning.rule ?? warning.code, reason: REASONS[warning.code], since: since.get(id) ?? at });
	}
	return [...left.values()];
}

/**
 * Does the server answer with views from us (CLDMV/digby#159)? Every reason and notice that depends on it asks here.
 * `served` is what the tick last heard: the version of the views the server took or says it has, null while it says it has
 * none, `"unknown"` when it was asked and gave no answer.
 * @param {object} status - `statusNow()`'s answer
 * @returns {"some"|"none"|"unknown"}
 */
export function serverViews(status) {
	if (status.served === "unknown") return "unknown";
	return status.served === null ? "none" : "some";
}

/** The reason of a run that does not end, by what the server answers with. */
const STUCK_REASONS = { some: "stuck", none: "stuck-start", unknown: "stuck-unknown" };

/**
 * Why a run that does not end matters, or null while none is stuck (the tick says when one is, CLDMV/digby#140). The
 * health finding and the page's notice both ask here.
 * @param {object|null} status - `statusNow()`'s answer
 * @returns {"stuck"|"stuck-start"|"stuck-unknown"|null} `stuck-start` while the server has no views at all
 */
export function stuckReason(status) {
	if (!status?.stuck) return null;
	return STUCK_REASONS[serverViews(status)];
}

/**
 * The findings of a status, as health reads them.
 * @param {object} status - `statusNow()`'s answer
 * @returns {object[]} new objects every call
 */
export function findingsOf(status) {
	const list = [];
	const fault = status.lastFault;
	const stuck = stuckReason(status);
	// One `views.push`: the run that hangs comes before a failure of an earlier one, as nothing moves until it ends.
	if (stuck) {
		list.push({ code: "views.push", subject: "views", weight: stuck === "stuck-start" ? "outage" : "risk", since: status.stuck.since, reason: stuck, values: {}, link: "views" });
	} else if (fault) {
		// A server with no views at all answers every question with an error. Whether it has none may not be known.
		const views = serverViews(status);
		list.push({
			code: "views.push",
			subject: "views",
			weight: views === "none" ? "outage" : "risk",
			since: fault.since,
			reason: views === "none" ? "start" : views === "unknown" ? "unknown" : fault.push ? "push" : "compile",
			values: { error: fault.message.slice(0, TEXT_LIMIT) },
			link: "views"
		});
	}
	for (const { id, name, rule, reason, since } of status.skipped) {
		list.push({ code: "views.skipped", subject: id, weight: "risk", since, reason, values: { id, name, rule }, link: "views" });
	}
	return list;
}

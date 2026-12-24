/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: src/lib/zones.mjs
 *	@Date: 2026-12-23T19:58:26-08:00 (1798084706)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-23T19:58:26-08:00 (1798084706)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview The one way views asks zones which zones use a view, shared by the removal (the `view` validate leaf,
 * CLDMV/digby#94) and `check()` (CLDMV/digby#96). Zones gives no list when it is not running; whether that means
 * "nobody uses it" depends on zones being installed. Zones is installed when its `zone` record type is declared, which
 * it is from discovery on, also while the extension is switched off or not mounted yet. The owner is checked, because
 * a type name is global. Both reaches into the host are handed in by the caller, so this imports nothing.
 */

/**
 * @param {(() => Promise<unknown>)|undefined} references - zones' `view.references` leaf, undefined when not mounted
 * @param {(type: string) => unknown} declared - the host's record type lookup (`self.host.records.declared`)
 * @returns {Promise<{ references: Array<{ view: string, zones: string[], forwards: string[] }>|null, unanswered: boolean }>}
 *   the list, or null with `unanswered` true when zones is installed and gave none (false: not installed)
 * @throws a fault — a failing call to zones propagates
 */
export async function askZones(references, declared) {
	const listed = typeof references === "function" ? await references() : undefined;
	if (Array.isArray(listed)) return { references: listed, unanswered: false };
	const type = await declared("zone");
	return { references: null, unanswered: type?.moduleID === "@cldmv/digby-ext-zones" };
}

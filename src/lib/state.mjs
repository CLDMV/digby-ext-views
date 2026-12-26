/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: src/lib/state.mjs
 *	@Date: 2026-12-01T05:20:08-08:00 (1796131208)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-20T15:09:29-08:00 (1797808169)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview The compile tick's in-memory state (CLDMV/digby#15 §6.2): the current snapshot, the status object the
 * `views.status` leaf answers, and the settings reader the passes read with. Lib state is SHARED module state (slothlet
 * composes leaves per instance; `src/lib/` is imported once per process), so the root leaf's `activate()` clears it — a
 * fresh host starts dirty and seed-pending, and the boot job's first pass builds everything from the store. Nothing here
 * is persisted: the store holds the records, the server holds the pushed snapshot.
 */

/** The settings reader the passes read with: `context.storage.settings.get` captured at activate (§3.3, §6.1 step 3).
 * A pass that runs before activate set it throws rather than guessing a value. */
let readSetting = null;

/** The current frozen snapshot, or null before the first swap. */
let current = null;

/** The tick the `compile` leaf awaits through — the root leaf's activate builds and captures it (§6.1 step 4). */
let tick = null;

/** The §6.2 status: one mutable object, replaced by `setStatus` on every update. */
let status = initialStatus();

function initialStatus() {
	return {
		version: 0,
		fingerprint: null,
		compiledAt: null,
		views: 0,
		warnings: [],
		lastFault: null,
		stuck: null,
		push: null,
		served: null,
		skipped: [],
		dirty: true,
		seedPending: true,
		pushPending: false
	};
}

/**
 * The settings read the passes use — one reader, captured at activate (§3.3: the seed writes from a scheduler job,
 * where `self.host.settings.get` would throw; `context.storage.settings.get` is own-scope with the same resolution
 * order). Unset, it throws a fault rather than guessing a value.
 * @param {string} name
 * @returns {Promise<unknown>} the setting's value (the declared default when never set)
 */
export function readSettingOf(name) {
	if (typeof readSetting !== "function") throw new Error("views: the settings reader is not captured — activate has not run");
	return readSetting(name);
}

/**
 * The stored views and the two settings they are judged by, as `checkViews` takes them.
 * @param {(type: string) => Promise<object[]>} query - the store read (views' own partition)
 * @returns {Promise<{ rows: object[], defaultRow: object|null, publicRecursion: boolean, privateRanges: unknown }>}
 */
export async function readStored(query) {
	const rows = await query("view");
	const [defaultRow = null] = await query("view-default");
	const publicRecursion = (await readSettingOf("publicRecursion")) === true;
	const privateRanges = await readSettingOf("privateRanges");
	return { rows, defaultRow, publicRecursion, privateRanges };
}

/**
 * Capture the settings reader (the root leaf's activate, §6.1 step 3).
 * @param {(name: string) => Promise<unknown>} get
 * @returns {void}
 */
export function setSettingsReader(get) {
	readSetting = get;
}

/**
 * The current frozen snapshot, or null before the first swap (§5).
 * @returns {object|null}
 */
export function snapshot() {
	return current;
}

/**
 * Capture the tick (the root leaf's activate).
 * @param {object} t - `createTick`'s answer
 * @returns {void}
 */
export function setTick(t) {
	tick = t;
}

/**
 * The captured tick, or null before activate.
 * @returns {object|null}
 */
export function tickOf() {
	return tick;
}

/**
 * Swap the pointer to a freshly built snapshot (§6.4 step 10).
 * @param {object} next - frozen, with `classify` and an integer `version`
 * @returns {void}
 */
export function setSnapshot(next) {
	current = next;
}

/**
 * The §6.2 status object (a shallow copy — the caller cannot mutate the internal one).
 * @returns {object}
 */
export function statusNow() {
	return { ...status, warnings: [...status.warnings], skipped: status.skipped.map((entry) => ({ ...entry })), lastFault: status.lastFault ? { ...status.lastFault } : null, stuck: status.stuck ? { ...status.stuck } : null, push: status.push ? { ...status.push } : null };
}

/**
 * Replace the status object (the pass and the tick write it through this).
 * @param {object} next
 * @returns {void}
 */
export function setStatus(next) {
	status = { ...initialStatus(), ...next, warnings: [...(next?.warnings ?? [])], skipped: [...(next?.skipped ?? [])] };
}

/**
 * Reset everything — the root leaf's `activate()` runs it, so a composed host never sees a previous host's state (lib
 * state carries over between sequential hosts in one process; the test harness documents the limit). The initial state
 * is dirty and seed-pending (§6.2): a restart over an existing store compiles and pushes after the boot job even though
 * no `data:changed` arrives.
 * @returns {void}
 */
export function clearState() {
	current = null;
	readSetting = null;
	tick = null;
	status = initialStatus();
}

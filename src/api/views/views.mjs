/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: src/api/views/views.mjs
 *	@Date: 2026-10-31T21:58:51-07:00 (1793509131)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-20T15:09:28-08:00 (1797808168)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/*
 * @cldmv/digby-ext-views — the NODE half's root leaf. The ext-host mounts this package's
 * src/api tree at ext.<app>.views (filename-matches-folder flatten:
 * this file's exports land on the mount root). Sibling leaves reach each other
 * through slothlet's `self` — never by raw import (a raw import is a SECOND
 * module instance outside composition).
 *
 * Storage: the records live in the store (the manifest declares the `view` and
 * `view-default` record types); sql/settings.mjs declares the two settings this
 * package reads.
 */

import { self } from "@cldmv/rummage/runtime";
import { setupSettings } from "@cldmv/rummage/storage";
import { settings as _settingsSchema } from "../../../sql/settings.mjs";
import { createTick } from "../../lib/tick.mjs";
import { clearState, setSettingsReader, setTick } from "../../lib/state.mjs";

/** The compile cadence (§6.1 step 5): the every-job is the fixed poll behind the pass; a dirty store compiles on the
 * next poll after its writes commit. */
const TICK_MS = 250;
/** The scheduler job names — the harness fires them by name, and `deactivate` cancels both. */
const BOOT_JOB = "digby-ext-views.compile.boot";
const CHANGED_JOB = "digby-ext-views.compile.changed";
const WATCH_JOB = "digby-ext-views.compile.watch";
const WATCH_MS = 1000;

/** This activation's teardown: the two subscriptions, this activation's scheduler jobs, and the tick. */
const _offs = [];
let _bootJob = null;
let _changedJob = null;
let _watchJob = null;
let _tick = null;

export const name = "views";

export function activate(context) {
	// Wire this extension's settings declaration to its storage scope so the
	// sibling leaves at src/api/views/settings/*.mjs can resolve what they
	// validate against + which scope to read/write. Must run before any
	// cross-extension call into our settings leaves.
	setupSettings({ settings: _settingsSchema, scope: context.storage, extId: context.extId });

	// THE PERSISTED COMPILE, PINNED AT ACTIVATE (§6.1): every write to the `view`/`view-default` records is announced
	// content-free on the framework bus after it commits; the pass reads the store, builds the classifier and pushes
	// the frozen snapshot to the server (src/lib/compile-run.mjs, §6.4–§6.5). The pass runs from jobs registered HERE,
	// at activate — NOT from a job a listener registers: a scheduler job registered inside a caller's flow is pinned to
	// that caller for its whole lifetime (the host records the registration's verified caller — rummage#119). Activate
	// runs with no verified caller, so both jobs are this package's own server work forever, and the push the job
	// originates is attributed to this package — the `callers` grant on the server's snapshot.set leaf applies to it.
	// The listener below only marks the tick dirty.
	clearState();
	const recordsQuery = self.host.records.query;
	const recordsApply = self.host.records.apply;
	const schedulerEvery = self.host.scheduler.every;
	const schedulerOnce = self.host.scheduler.once;
	// The push target: the server extension (manifest `requires: ["@cldmv/digby-ext-server"]`) is mounted and
	// activated BEFORE this leaf runs. `self` is in-call-only — activate is a call, so this is the one place the
	// capture resolves; the tick carries it into every push.
	const push = self.server.snapshot.set;
	// What the server answers with (CLDMV/digby#159): asked while a failed or stuck run is to be reported.
	const serving = self.server.snapshot.served;
	// THE SETTINGS READER (§3.3): the passes read `privateRanges` and `publicRecursion` through
	// `context.storage.settings.get` captured HERE — the jobs run with no verified caller, where
	// `self.host.settings.get` would throw. One reader serves every path (§6.2).
	// The host answers null for a setting that is neither stored nor pinned by the app, and leaves the declared
	// default to its owner: it is applied here, once, for every reader.
	const stored = context.storage.settings.get;
	const settingsGet = async (name) => (await stored(name)) ?? _settingsSchema[name]?.default ?? null;
	setSettingsReader(settingsGet);
	// THE STATE ANNOUNCER (§8.2): the tick announces view-status when the written status differs and view-check
	// after a dirty pass or a fault, content-free. `self` is in-call-only — captured HERE, bound, and handed to the tick.
	const stateChanged = self.host.state.changed;
	const announceStatus = () => stateChanged("view-status", { scopeId: "" });
	const announceCheck = () => stateChanged("view-check", { scopeId: "" });

	// The tick (§6.3): single flight, sequence numbers, the run steps (backoff → seed → pass → push), the fault
	// recording and the 5 s backoff. The `compile` leaf awaits through it.
	const tickState = createTick({
		query: (type) => recordsQuery(type),
		apply: (mutation) => recordsApply(mutation),
		push,
		served: () => serving(),
		readSetting: settingsGet,
		announceStatus,
		announceCheck
	});
	_tick = tickState;
	setTick(tickState);

	// THE OWN-SETTINGS SUBSCRIPTION (§6.1 step 7): a `privateRanges` or `publicRecursion` change marks the tick
	// dirty, so the next pass recompiles and re-pushes without a record write. The subscription is on the SLOTHLET
	// bus (`self.slothlet.event`), which carries the host's `settings:changed:<owner>` emits; a package's own
	// settings event is allowed to it without a manifest `subscribes` entry. `self` is in-call-only — both surfaces
	// are captured at activate.
	const settingsOwner = self.host.settings.owner();
	const settingsOff = self.slothlet.event.on(`settings:changed:${settingsOwner}`, ({ key }) => {
		if (key === "privateRanges" || key === "publicRecursion") tickState.markDirty();
	});
	if (typeof settingsOff === "function") _offs.push(settingsOff);

	_changedJob = schedulerEvery(TICK_MS, tickState.run, { name: CHANGED_JOB });
	_bootJob = schedulerOnce(0, tickState.run, { name: BOOT_JOB });
	_watchJob = schedulerEvery(WATCH_MS, tickState.watch, { name: WATCH_JOB });

	// The subscription is on the EXT-HOST BUS — `context.events.on` — because that is the bus the record apply's
	// `data:changed` goes out on. The listener only marks the tick dirty for this package's own record types. A
	// zones-type write (zone, rrset — zones' own record types) may move the store-reference reports the check
	// builds (DANGLING_ZONE_VIEW, FORWARD_VIEW_NO_RECURSION), so it announces view-check too (§8.2): the devices
	// holding the type re-read the check, no polling.
	_offs.push(
		context.events.on("data:changed", (frame) => {
			if (frame?.type === "view" || frame?.type === "view-default") tickState.markDirty();
			if (frame?.type === "zone" || frame?.type === "rrset") announceCheck();
		})
	);

	// The read commands (§8.3): the renderer reaches them via context.ext.invoke("views.<cmd>", …). Each handler is
	// captured off `self.views` HERE — `self` is in-call-only, and a stored closure has none. `views.list` is the
	// page's read path (§8.3's sources pull through it), answering the FULL rows — id and rowVersion ride.
	context.commands.register("views.classify", self.views.classify);
	context.commands.register("views.check", self.views.check);
	context.commands.register("views.list", self.views.list);
	context.commands.register("views.status", self.views.status);
	// The answer holds devices' addresses, so what is registered asks for an administrator first.
	context.commands.register("views.leaving", self.views.admin.leaving);
}

export function deactivate() {
	// Tear down anything not auto-disposed: the two subscriptions and this activation's three jobs (the host
	// scheduler is shared across extensions — its jobs are not cancelled at an extension's deactivate, only at host
	// shutdown), and the tick itself: no run past this seeds, swaps or pushes, and a pending `compile()` waiter
	// rejects (the V4a review's must-fix 3) — the slot is cleared with it.
	while (_offs.length) _offs.pop()?.();
	_bootJob?.cancel();
	_bootJob = null;
	_changedJob?.cancel();
	_changedJob = null;
	_watchJob?.cancel();
	_watchJob = null;
	_tick?.stop();
	_tick = null;
	setTick(null);
}

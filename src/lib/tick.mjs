/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: src/lib/tick.mjs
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
 * @fileoverview The compile tick (CLDMV/digby#15 §6.3): single flight, sequence numbers, the run steps (backoff →
 * seed → pass → push), the fault recording and the 5 s backoff, and the `compile` leaf's await. The pass runs ONLY
 * when the tick is dirty (the V4a review's must-fix 1) — a clean tick with `pushPending` set re-pushes the current
 * snapshot and touches nothing else. `stop()` (the review's must-fix 3) ends the tick: a run in flight neither
 * seeds, swaps nor pushes after it, and pending `compile()` waiters reject. The tick owns the run flags (`dirty`,
 * `seedPending`, `pushPending`) and writes them into the status after every run; the pass never touches them.
 * Exported for the unit suite; the root leaf is the one production caller.
 */

import { compileViews } from "./compile-run.mjs";
import { seed } from "./seed.mjs";
import { setStatus, snapshot, statusNow } from "./state.mjs";

/** How long a fault holds the tick off before the next run retries (§6.3 step 5, §6.5). */
export const BACKOFF_MS = 5000;
/** A run open for longer than this is stuck (CLDMV/digby#140). It is not cut off or run a second time beside itself: a
 * store that answers late must not meet a second run. */
export const STUCK_MS = 60_000;
/** How long the server has to say what it answers with before that counts as unknown (CLDMV/digby#159). */
export const ASK_MS = 1000;

/** A push failure, rethrown for the run's rejection handler. The real cause may be a frozen Error, a string or null
 * — a rejection is never mutated (the r2 review's should-fix) — so it rides here, and the handler keeps `dirty`
 * false and records the real cause in `lastFault`. */
class PushFailure extends Error {
	constructor(cause) {
		super(cause?.message ?? String(cause));
		this.cause = cause;
		this.pushFailed = true;
	}
}

/**
 * @param {{ query(type: string): Promise<object[]>, apply(mutation: object): Promise<unknown>, push(kind: string, snapshot: object): Promise<{ ok: true, version: number }>, readSetting(name: string): Promise<unknown>, log?(message: string): void, now?(): number }} deps -
 *   `query` the store read (views' own partition), `apply` the record apply the seed writes through, `push` the
 *   server's `snapshot.set` (captured at activate), `readSetting` the captured settings reader (§3.3); `log` the
 *   failure line (default console.warn); `now` the clock (tests pin it); `served` the server's `snapshot.served`, asked
 *   only while a failed or stuck run is to be reported, with `limit` ms to answer (without it nothing is asked)
 * @returns {{ run(): Promise, watch(): Promise|void, markDirty(): void, compile(): Promise<{ ok: boolean, version?: number }>, stop(): void, flags(): object }}
 *   — `run` always answers a promise (a skipped tick a resolved one)
 */
export function createTick({ query, apply, push, served, limit = ASK_MS, readSetting, announceStatus = () => {}, announceCheck = () => {}, log = (message) => void (console.warn ?? console.error ?? console.log).call(console, `[digby-ext-views] ${message}`), now = () => Date.now() } = {}) {
	/** The sequence counter: one number per pass, taken when the pass starts (§6.3). */
	let seqCounter = 0;
	/** The highest sequence number that has swapped a snapshot. */
	let lastSwapped = 0;
	/** The run flags — the tick owns them (§6.2: dirty and seedPending start true, pushPending false). */
	let dirty = true;
	let seedPending = true;
	let pushPending = false;
	/** The backoff: runs before this timestamp return at once (§6.3 step 1). */
	let backoffUntil = 0;
	/** The in-flight run, or null. */
	let inFlight = null;
	/** When its pass began, null once the pass has ended. It stays out of the status, which is announced on every change;
	 * only `stuck` goes in. */
	let startedAt = null;
	/** Questions to the server and pushes it has taken, in one count, and the newest of them that `served` comes from: what
	 * is older says nothing any more. */
	let asked = 0;
	let known = 0;
	/** The `compile` leaf's waiters: { want, resolve, reject } — resolved by the first pass that starts after their call. */
	const waiters = [];
	/** Set by `stop()` (deactivate): a run in flight neither seeds, swaps nor pushes past the check. */
	let stopped = false;
	/** How many passes have started — the single-flight probe reads it (the reviewer's P2). */
	let passCount = 0;

	// §8.2: a status move announces view-status (content-free — the devices holding the type re-read), but ONLY
	// when the written status differs from the one before it: the scheduler runs the tick every 250 ms, and a
	// clean idle tick writes the same status back, which must announce nothing (the r3 review's F1). The check
	// is announced after a dirty pass or a fault, never after an idle tick.
	// The compare is against the last ANNOUNCED status, so a move the pass wrote straight through setStatus (the
	// swap's version, fingerprint and warnings) is announced by the next write that follows it.
	let announced = JSON.stringify(statusNow());
	const writeStatus = (next) => {
		if (stopped) return; // a run that outlives `stop()` writes nothing into the next activation's state
		setStatus(next);
		const after = JSON.stringify(statusNow());
		if (after === announced) return;
		announced = after;
		announceStatus();
	};

	const sync = () => writeStatus({ ...statusNow(), dirty, seedPending, pushPending });

	/** What the server answers with: a version, null for none, `"unknown"` without a usable answer in time. */
	const ask = () => {
		// catch-exempt: a question to the server that fails answers "unknown", which the findings say in words
		const said = new Promise((answered) => answered(served())).then(
			(answer) => (answer?.views === null || Number.isInteger(answer?.views) ? answer.views : "unknown"),
			() => "unknown"
		);
		return new Promise((resolve) => {
			const timer = setTimeout(resolve, limit, "unknown");
			said.then((views) => {
				clearTimeout(timer);
				resolve(views);
			});
		});
	};

	/** Hands `write` what the server says, to write with the report it belongs to. */
	const withServed = (write) => {
		if (!served) return write({});
		const mine = ++asked;
		return ask().then((views) => {
			if (mine < known) return write({});
			known = mine;
			return write({ served: views });
		});
	};

	const recordFault = (message, err, push, heard) => {
		const cause = err?.message ?? String(err);
		const at = new Date(now()).toISOString();
		// `since` is the first failure in a row; `at` moves with every try.
		writeStatus({ ...statusNow(), ...heard, stuck: null, lastFault: { message: `${message} — ${cause}`, since: statusNow().lastFault?.since ?? at, at, push } });
		log(`${message}: ${cause}`);
	};

	/** One pass, with its sequence number: seed → pass → push. Throws on a fault — the run's rejection handler
	 * records it (the ONE catch of the tick, §9.3 exemption 1: the push failure rethrows into it). */
	async function runPass() {
		const seq = ++seqCounter;
		passCount += 1;
		let ranDirty = false; // a pass that rebuilt the snapshot — the check's inputs may have moved
		let finished = false; // false when the run threw: a fault announces the check too
		try {
			// Step 2 — the seed: two independent applies, each from a fresh read (§6.6). A refused or faulted apply
			// throws out of here — seedPending stays set, under the backoff.
			if (seedPending) {
				const seeded = await seed({ query, apply, isStopped: () => stopped });
				if (seeded.wrote === false) seedPending = false;
			}
			// Step 3 — the pass, ONLY when the tick is dirty (the V4a review's must-fix 1): a clean tick rebuilds
			// and hashes nothing. A pass that faults throws; the tick re-marks dirty below.
			let out;
			if (dirty) {
				dirty = false;
				ranDirty = true;
				out = await compileViews({ query, readSetting, now: () => new Date(now()), seq, staleFrom: lastSwapped, isStopped: () => stopped });
				if (out.swapped && !stopped) {
					lastSwapped = Math.max(lastSwapped, seq);
					pushPending = true;
				}
			} else {
				out = { swapped: false, snapshot: snapshot(), warnings: [] };
			}
			// Step 4 — the push (§6.5): only the pass that swapped sets pushPending; the push re-pushes the CURRENT
			// snapshot, never a stale one, even when nothing is dirty. The server's OWN answer version is what the
			// status records (the V4a review's must-fix 2).
			if (!stopped && pushPending && out.snapshot) {
				// The push failure is not swallowed here — it rethrows into the run's rejection handler (the one
				// catch of the tick), which records the fault and sets the backoff; pushPending stays set.
				try {
					const answer = await push("views", out.snapshot);
					pushPending = false;
					known = ++asked;
					writeStatus({ ...statusNow(), served: answer.version, push: { ok: true, version: answer.version, at: new Date(now()).toISOString() } });
				} catch (err) {
					writeStatus({ ...statusNow(), push: { ok: false, code: err?.code ?? "PUSH_FAILED", at: new Date(now()).toISOString() } });
					throw new PushFailure(err); // the rejection handler must not re-mark dirty: the data is fine, only the push failed
				}
			}
			finished = true;
			return out;
		} finally {
			startedAt = null;
			writeStatus({ ...statusNow(), dirty, seedPending, pushPending, ...(finished ? { stuck: null, lastFault: null } : {}) });
			if (!stopped && (ranDirty || !finished)) announceCheck(); // §8.2: after a dirty pass or a fault, never after an idle tick
		}
	}

	/** Resolve the waiters a finished pass satisfies, in call order. */
	function settle(seq, err, result) {
		for (let i = 0; i < waiters.length; ) {
			const w = waiters[i];
			if (seq > w.want) {
				waiters.splice(i, 1);
				if (err) w.reject(err);
				else w.resolve(result);
			} else {
				i += 1; // a waiter whose want is not below this pass's sequence waits for a later one
			}
		}
	}

	return {
		/** The tick body: single flight (a call while pending returns at once), the backoff gate, then the run. */
		run() {
			if (inFlight) return Promise.resolve();
			if (stopped) return Promise.resolve();
			if (backoffUntil && now() < backoffUntil) return Promise.resolve();
			const seq = seqCounter + 1; // the sequence the pass about to start will take
			startedAt = now();
			// catch-exempt: the tick's rejection handler (§9.3, exemption 1) — a fault (a rejected read, a refused seed, a failed push) keeps the last good snapshot serving, re-marks dirty, records the fault and sets the 5 s backoff.
			inFlight = runPass().then(
				(out) => {
					inFlight = null;
					settle(seq, null, out);
					return out;
				},
				(err) =>
					// The fault and what the server says about it go into the status in one write.
					withServed((heard) => {
						inFlight = null;
						const push = err instanceof PushFailure;
						if (!push) {
							dirty = true; // a push failure leaves the store clean — only the push retries
							sync(); // the status owes the retry too: dirty again, for the whole backoff
						}
						backoffUntil = now() + BACKOFF_MS;
						recordFault(push ? "the server did not take the views; the tick retries after the backoff" : "the compile pass failed; the tick retries after the backoff", push ? err.cause : err, push, heard);
						settle(seq, err, null);
						return null;
					})
			);
			return inFlight;
		},
		/** Says that the run in progress is stuck (CLDMV/digby#140), and keeps what the server answers with up to date
		 * while there is that or a failed run to report (CLDMV/digby#159). It has a scheduler job of its own: the
		 * scheduler skips a job whose run has not ended, so `run` is not called again while it hangs. */
		watch() {
			const began = startedAt;
			const hung = began !== null && now() - began > STUCK_MS;
			if (!hung && !statusNow().lastFault) return undefined;
			return withServed((heard) => {
				// the pass may have ended while the server was asked
				const still = hung && startedAt === began;
				writeStatus({ ...statusNow(), ...heard, ...(still ? { stuck: { since: new Date(began).toISOString() } } : {}) });
			});
		},
		/** The data:changed mark — the listener filters the frame's type; this just stamps the flag. */
		markDirty() {
			dirty = true;
			sync();
		},
		/** The `compile` leaf (§6.3): mark dirty, note the sequence now, await the first pass that starts after the call.
		 * A stopped tick rejects at once — no run will ever fire to settle the waiter. */
		compile() {
			if (stopped) return Promise.reject(new Error("views: the compile tick was stopped before the pass ran"));
			const want = seqCounter;
			dirty = true;
			sync();
			return new Promise((resolve, reject) => {
				waiters.push({ want, resolve, reject });
			});
		},
		/** Deactivate's stop (the V4a review's must-fix 3): no run past this seeds, swaps or pushes, and pending
		 * `compile()` waiters reject — no run will ever fire again to settle them. */
		stop() {
			writeStatus({ ...statusNow(), dirty, seedPending, pushPending, stuck: null }); // the last write: nothing is written once `stopped` is set
			stopped = true;
			for (const w of waiters.splice(0)) w.reject(new Error("views: the compile tick was stopped before the pass ran"));
		},
		/** The flags the unit suite asserts. */
		flags: () => ({ dirty, seedPending, pushPending, passes: passCount })
	};
}

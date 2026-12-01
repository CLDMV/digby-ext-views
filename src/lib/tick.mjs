/**
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /src/lib/tick.mjs
 *	@Date: 2026-12-01T00:00:00-08:00
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-01T00:00:00-08:00
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview The compile tick (CLDMV/digby#15 §6.3): single flight, sequence numbers, the run steps (backoff →
 * seed → pass → push), the fault recording and the 5 s backoff, and the `compile` leaf's await. The tick owns the
 * run flags (`dirty`, `seedPending`, `pushPending`) and writes them into the status after every run; the pass never
 * touches them (§6.4 step 10 only swaps). Exported for the unit suite; the root leaf is the one production caller.
 */

import { compileViews } from "./compile-run.mjs";
import { seed } from "./seed.mjs";
import { setStatus, statusNow } from "./state.mjs";

/** How long a fault holds the tick off before the next run retries (§6.3 step 5, §6.5). */
export const BACKOFF_MS = 5000;

/**
 * @param {{ query(type: string): Promise<object[]>, apply(mutation: object): Promise<unknown>, push(kind: string, snapshot: object): Promise<{ ok: true, version: number }>, readSetting(name: string): Promise<unknown>, log?(message: string): void, now?(): number }} deps -
 *   `query` the store read (views' own partition), `apply` the record apply the seed writes through, `push` the
 *   server's `snapshot.set` (captured at activate), `readSetting` the captured settings reader (§3.3); `log` the
 *   failure line (default console.warn); `now` the clock (tests pin it)
 * @returns {{ run(): Promise, markDirty(): void, compile(): Promise<{ ok: boolean, version?: number }>, flags(): object }}
 *   — `run` always answers a promise (a skipped tick a resolved one)
 */
export function createTick({ query, apply, push, readSetting, log = (message) => void (console.warn ?? console.error ?? console.log).call(console, `[digby-ext-views] ${message}`), now = () => Date.now() } = {}) {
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
	/** The `compile` leaf's waiters: { want, resolve, reject } — resolved by the first pass that starts after their call. */
	const waiters = [];

	const sync = () => setStatus({ ...statusNow(), dirty, seedPending, pushPending });

	const recordFault = (message, err) => {
		const cause = err?.message ?? String(err);
		setStatus({ ...statusNow(), lastFault: { message: `${message} — ${cause}`, at: new Date(now()).toISOString() } });
		log(`${message}: ${cause}`);
	};

	/** One pass, with its sequence number: seed → pass → push. Throws on a fault — the run's rejection handler records it. */
	async function runPass() {
		const seq = ++seqCounter;
		try {
			// Step 2 — the seed: two independent applies, each from a fresh read (§6.6). A refused or faulted apply
			// throws out of here — seedPending stays set, under the backoff.
			if (seedPending) {
				const seeded = await seed({ query, apply });
				if (seeded.wrote === false) seedPending = false;
			}
			// Step 3 — the pass. A pass that faults throws; the tick re-marks dirty below.
			dirty = false;
			const out = await compileViews({ query, readSetting, now: () => new Date(now()), seq, staleFrom: lastSwapped });
			if (out.swapped) {
				lastSwapped = Math.max(lastSwapped, seq);
				pushPending = true;
			}
			// Step 4 — the push (§6.5): only the pass that swapped sets pushPending; the push re-pushes the CURRENT
			// snapshot, never a stale one, even when nothing is dirty.
			if (pushPending && out.snapshot) {
				try {
					await push("views", out.snapshot);
					pushPending = false;
					setStatus({ ...statusNow(), push: { ok: true, version: out.snapshot.version, at: new Date(now()).toISOString() } });
				// catch-exempt: the tick's push handler (§9.3, exemption 1) — a refused or faulted push is a status: pushPending stays set, the backoff holds the retry off, and the next run re-pushes.
				} catch (err) {
					pushPending = true;
					backoffUntil = now() + BACKOFF_MS;
					setStatus({ ...statusNow(), push: { ok: false, code: err?.code ?? "PUSH_FAILED", at: new Date(now()).toISOString() } });
					log(`the push failed; it stays pending and the next tick retries it: ${err?.message ?? String(err)}`);
				}
			}
			return out;
		} finally {
			sync();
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
				i += 1;
			}
		}
	}

	return {
		/** The tick body: single flight (a call while pending returns at once), the backoff gate, then the run. */
		run() {
			if (inFlight) return Promise.resolve();
			if (backoffUntil && now() < backoffUntil) return Promise.resolve();
			const seq = seqCounter + 1; // the sequence the pass about to start will take
			// catch-exempt: the tick's rejection handler (§9.3, exemption 1) — a fault keeps the last good snapshot serving, re-marks dirty, records the fault and sets the 5 s backoff.
			inFlight = runPass().then(
				(out) => {
					inFlight = null;
					settle(seq, null, out);
					return out;
				},
				(err) => {
					inFlight = null;
					dirty = true;
					backoffUntil = now() + BACKOFF_MS;
					recordFault("the compile pass failed; the last snapshot keeps serving and the tick retries after the backoff", err);
					settle(seq, err, null);
				}
			);
			return inFlight;
		},
		/** The data:changed mark — the listener filters the frame's type; this just stamps the flag. */
		markDirty() {
			dirty = true;
			sync();
		},
		/** The `compile` leaf (§6.3): mark dirty, note the sequence now, await the first pass that starts after the call. */
		compile() {
			const want = seqCounter;
			dirty = true;
			sync();
			return new Promise((resolve, reject) => {
				waiters.push({ want, resolve, reject });
			});
		},
		/** The flags the unit suite asserts. */
		flags: () => ({ dirty, seedPending, pushPending })
	};
}

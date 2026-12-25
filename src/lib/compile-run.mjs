/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: src/lib/compile-run.mjs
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
 * @fileoverview The compile pass (CLDMV/digby#15 §6.4) and the snapshot it builds (§5). The pass reads the store,
 * normalizes the stored rows (a failing one skipped with a warning), applies the budgets, computes effective recursion,
 * builds the classifier and — when the fingerprint moved — swaps the frozen snapshot into `state` and marks the push
 * pending. The push itself is the tick's step (§6.5): the pass never pushes, so a fingerprint that did not move does
 * not push. `node:crypto` is imported only here, so `classifier.mjs` stays browser-safe.
 */

import { createHash } from "node:crypto";
import { buildClassifier, fingerprintInput, FALLBACK_VIEW } from "./classifier.mjs";
import { parsePrivateTable } from "./cidr.mjs";
import { skippedOf } from "./findings.mjs";
import { normalizeStored } from "./limits.mjs";
import { keptViews } from "./view-set.mjs";
import { setSnapshot, snapshot, setStatus, statusNow } from "./state.mjs";

/**
 * Build the frozen snapshot object (§5) from a finished build.
 * @param {object} built - `buildClassifier`'s answer ({ classify, warnings, entries })
 * @param {{ version: number, fingerprint: string, compiledAt: string, defaultName: string|null, views: object[] }} meta
 * @returns {object} frozen
 */
function freezeSnapshot(built, meta) {
	const views = {};
	for (const row of meta.views) views[row.name] = { name: row.name, order: row.order, recursion: row.effectiveRecursion === true, internal: row.internal === true };
	return Object.freeze({
		version: meta.version,
		fingerprint: meta.fingerprint,
		compiledAt: meta.compiledAt,
		default: meta.defaultName,
		fallback: FALLBACK_VIEW,
		views: Object.freeze(views),
		warnings: Object.freeze(built.warnings.map((warning) => Object.freeze({ ...warning }))),
		classify: built.classify
	});
}

/**
 * The compile pass (§6.4): read → private table → normalize → default → limits → effective recursion → build →
 * fingerprint → swap. No refusals — stored-data problems are warnings; a rejected read or a `buildClassifier` throw
 * is a fault (it propagates, and the tick records it).
 * @param {{ query(type: string): Promise<object[]>, readSetting(name: string): Promise<unknown>, now?(): Date, seq?: number, staleFrom?: number, isStopped?: () => boolean }} deps
 *   `query` the store read (views' own partition), `readSetting` the captured settings reader (§3.3), `now` the clock;
 *   `seq`/`staleFrom` the tick's sequence gate (§6.3) — a pass whose `seq` is lower than `staleFrom` never swaps and
 *   never pushes, because a newer pass already swapped a snapshot carrying the same or newer data; `isStopped` is
 *   the tick's stop gate (§6.1) — checked before anything is written, so a pass still in flight after deactivate
 *   writes nothing into the state (after a re-activate it would land in the NEW activation's state and suppress its
 *   first push)
 * @returns {Promise<{ swapped: boolean, snapshot: object|null, warnings: object[] }>} `swapped` true when this pass
 *   put a new snapshot in place (the tick then pushes it); `warnings` every pass warning including the build's
 */
export async function compileViews({ query, readSetting, now = () => new Date(), seq, staleFrom, isStopped }) {
	// Step 1 — the reads, outside any swallow: a rejected read is a fault.
	const [rows, defaultRows, ranges, publicRecursionRaw] = await Promise.all([query("view"), query("view-default"), readSetting("privateRanges"), readSetting("publicRecursion")]);
	const [def = null] = Array.isArray(defaultRows) ? defaultRows : [];

	// Step 2 — the private table and its warnings (§4.5).
	const parsed = parsePrivateTable(ranges);
	const warnings = [...parsed.warnings];
	const privateTable = parsed.table;

	// Step 3 — normalize the stored rows; a failing one is skipped with BAD_STORED_VIEW { id, rule }.
	const normalized = [];
	for (const row of Array.isArray(rows) ? rows : []) {
		try {
			normalized.push(normalizeStored(row));
		// catch-exempt: the stored-row skip (§9.3, exemption 3) — a stored row that fails its shape rules is skipped with a BAD_STORED_VIEW warning and the rest of the views still compile.
		} catch (err) {
			warnings.push({ code: "BAD_STORED_VIEW", id: row?.id, rule: err?.code ?? "BAD_VIEW", message: `the stored view fails rule ${err?.code ?? "BAD_VIEW"} and is skipped` });
		}
	}

	// Steps 4 to 7 — the default, the budgets and effective recursion.
	const set = keptViews({ views: normalized, defaultRow: def, publicRecursion: publicRecursionRaw, privateTable });
	const { views: withEffective, defaultName } = set;
	warnings.push(...set.warnings);

	// Step 8 — build, with the build's own warnings (§4.8).
	const built = buildClassifier({ views: withEffective, defaultName, privateTable });
	warnings.push(...built.warnings);

	// What the status says about this compile. The list of the views it left out keeps the times of the list before it.
	const record = (at) => ({ warnings, skipped: skippedOf(statusNow().skipped, warnings, Array.isArray(rows) ? rows : [], at) });

	// Step 9 — the fingerprint (§5): unchanged → update the status's warnings and stop. No swap, and no push unless
	// pushPending is already set (the tick's step 4 handles that on its own).
	const fingerprint = createHash("sha256").update(JSON.stringify(fingerprintInput(defaultName, withEffective, privateTable))).digest("hex");
	const previous = snapshot();

	// The stop gate, before anything is written (§6.1): a pass still in flight after deactivate neither swaps nor updates
	// the warnings — after a re-activate either would land in the NEW activation's state.
	if (isStopped?.()) return { swapped: false, snapshot: previous, warnings };

	if (previous && previous.fingerprint === fingerprint) {
		setStatus({ ...statusNow(), ...record(now().toISOString()) });
		return { swapped: false, snapshot: previous, warnings };
	}

	// The stale gate (§6.3): a pass whose sequence number is lower than the last swapped pass's never swaps and
	// never pushes — its build is already obsolete. The newer pass's snapshot and warnings stand.
	if (seq !== undefined && staleFrom !== undefined && seq < staleFrom) {
		return { swapped: false, snapshot: previous, warnings };
	}

	// Step 10 — swap: version + 1, the frozen snapshot in place, the status updated. pushPending is the tick's
	// local (§6.3); the tick writes it into the status after the run.
	const nextVersion = (previous?.version ?? 0) + 1;
	const next = freezeSnapshot(built, { version: nextVersion, fingerprint, compiledAt: now().toISOString(), defaultName, views: withEffective });
	setSnapshot(next);
	setStatus({ ...statusNow(), version: nextVersion, fingerprint, compiledAt: next.compiledAt, views: withEffective.length, ...record(next.compiledAt) });
	return { swapped: true, snapshot: next, warnings };
}

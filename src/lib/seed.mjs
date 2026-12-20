/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: src/lib/seed.mjs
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
 * @fileoverview The seed (CLDMV/digby#15 §6.6): the three starting views and the default singleton, applied by the
 * tick's run when the store has none. The decision is STATELESS — "no live row of this type", never a stored flag, so
 * a restore to empty re-seeds and an edited or deleted seed stays that way. The two applies are independent on
 * purpose: with transactions off, a failure between them leaves views without a singleton, and the next run still
 * creates it. The literals here are the approved exception to the documentation-range rule (seed.mjs and docs/views.md
 * only): `lan` and `tailnet` name the private networks a real digby install has, and onboarding (the app, A1) narrows
 * them to the detected network.
 */

import { UUID } from "@cldmv/rummage/uuid";

/** The three seed views, in the shape a create writes (the ids are minted per apply). */
export const SEED_VIEWS = Object.freeze([
	Object.freeze({
		name: "public",
		order: 100,
		match: { sources: [], listeners: [], networks: [] },
		recursion: false,
		internal: false,
		transfers: false,
		blocking: null,
		description: "Everything else"
	}),
	Object.freeze({
		name: "lan",
		order: 10,
		match: { sources: ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "127.0.0.0/8", "::1/128", "fc00::/7", "fe80::/10"], listeners: [], networks: [] },
		recursion: true,
		internal: true,
		transfers: false,
		blocking: null,
		description: "Private and loopback addresses"
	}),
	Object.freeze({
		name: "tailnet",
		order: 20,
		match: { sources: ["100.64.0.0/10", "fd7a:115c:a1e0::/48"], listeners: [], networks: [] },
		recursion: true,
		internal: true,
		transfers: false,
		blocking: null,
		description: "Tailscale addresses"
	})
]);

/** The view the seed singleton names. */
export const SEED_DEFAULT = "public";

/**
 * The seed's applies (§6.6): each from a fresh read, each skipped when its condition does not hold.
 * @param {{ query(type: string): Promise<object[]>, apply(mutation: object): Promise<unknown>, isStopped?(): boolean }} deps -
 *   `isStopped` is the tick's stop gate (the V4a review's must-fix 3): checked before each apply, so a deactivate
 *   mid-seed writes nothing further
 * @returns {Promise<{ wrote: boolean }>} `wrote` true when either apply had anything to write — seedPending clears
 *   only once neither has
 * @throws the first refused or faulted apply (the tick records it as a fault and keeps seedPending set)
 */
export async function seed({ query, apply, isStopped = () => false }) {
	let wrote = false;

	// Views: no live `view` row at all.
	const views = await query("view");
	if (isStopped()) return { wrote };
	if (Array.isArray(views) && views.length === 0) {
		await apply({
			recordType: "view",
			op: "batch",
			items: SEED_VIEWS.map((view) => ({ op: "create", id: UUID.TB().toString(), fields: { ...view, match: { ...view.match } } }))
		});
		wrote = true;
	}

	// The default: no live singleton AND a live view named SEED_DEFAULT. If `public` is absent, write nothing —
	// the pass then warns NO_DEFAULT and the fallback serves.
	const defaults = await query("view-default");
	if (isStopped()) return { wrote };
	if (Array.isArray(defaults) && defaults.length === 0) {
		const fresh = await query("view");
		if (isStopped()) return { wrote }; // the last read before the apply is gated too (the r2 review's should-fix)
		if (Array.isArray(fresh) && fresh.some((row) => row?.name === SEED_DEFAULT)) {
			await apply({ recordType: "view-default", op: "create", id: UUID.TB().toString(), fields: { key: "default", view: SEED_DEFAULT } });
			wrote = true;
		}
	}

	return { wrote };
}

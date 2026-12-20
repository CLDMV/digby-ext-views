/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/helpers/compose.mjs
 *	@Date: 2026-12-01T05:20:08-08:00 (1796131208)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-20T15:09:30-08:00 (1797808170)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview The composed suites' shared setup (CLDMV/digby#15 §17.6): the real packages by NAME (the store, the
 * sqlite driver, the server, zones — resolved through the workspace links, never a stand-in under a real package
 * name), the compose options, the SEED_FIXTURE table built at runtime, and the two fixture identities.
 */

import { createRequire } from "node:module";
import path from "node:path";

const req = createRequire(import.meta.url);

/** The store orchestrator and the sqlite driver (the composed suites run on sqlite with atomic actions on). */
export const storeDir = path.join(path.dirname(req.resolve("@cldmv/rummage/package.json")), "packages", "rummage-ext-store");
export const sqliteDir = path.join(path.dirname(req.resolve("@cldmv/rummage/package.json")), "packages", "rummage-ext-store-driver-sqlite");

/** The real server (the push target) and the real zones (the references leaf) — by package name. */
export const serverDir = path.dirname(req.resolve("@cldmv/digby-ext-server/package.json"));
export const zonesDir = path.dirname(req.resolve("@cldmv/digby-ext-zones/package.json"));

/** The private-range fixture (§17.2): documentation ranges, pinned the way the app pins them. */
export const FIXTURE = Object.freeze(["192.0.2.0/24", "2001:db8:1::/48"]);

/** SEED_FIXTURE (§17.6): FIXTURE plus every source of the imported SEED_VIEWS, built at runtime with no literal —
 * with the seed's own networks in the table, the seed's views are inside the table and no seed warning fires. */
export async function seedFixture() {
	const { SEED_VIEWS } = await import("../../src/lib/seed.mjs");
	return [...FIXTURE, ...SEED_VIEWS.flatMap((view) => view.match.sources)];
}

/** The composed suites' actions shape (§17.6). */
export const ACTIONS = Object.freeze({ observe: true, transactions: true, effects: true });

/** The SOA of the fixture zones. */
export const SOA = Object.freeze({ mname: "ns1.example.com.", rname: "host.example.com.", serial: 2026120100, refresh: 7200, retry: 900, expire: 1209600, minimum: 3600 });

/** The harness's default identity. */
export const ANN = Object.freeze({ sub: "p_ada", email: "ada@example.com", deviceId: "d_ada", isAdmin: true, roles: [] });

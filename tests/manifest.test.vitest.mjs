/**
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/manifest.test.vitest.mjs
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
 * @fileoverview The manifest pin (CLDMV/digby#15 §8.2, §17.7): `requires`, `records`, `subscribes` and `online`
 * exactly — and that `public` and `emits` are ABSENT. Nothing views publishes is peer-callable: the server's
 * snapshot.set grant binds views as a CALLER, not as a callee, and the deny paths are proven in the composed suites.
 */

import { describe, expect, it } from "vitest";
import manifest from "../rummage.manifest.mjs";

describe("rummage.manifest.mjs (§8.2)", () => {
	it("declares the extension protocol and the i18n prefix", () => {
		expect(manifest.protocol).toEqual({ version: "1.0" });
		expect(manifest.i18n).toEqual({ prefix: "views" });
	});

	it("requires the server — the push target must exist at activate (and the server does not list views, which avoids a cycle)", () => {
		expect(manifest.requires).toEqual(["@cldmv/digby-ext-server"]);
	});

	it("declares the view and view-default record types over the shared records namespace (§2.3)", () => {
		// Scope `org` matches zones. `unique` sits on `name` itself — names are canonical by construction (lowercase
		// only, never folded); the default singleton's unique sits on its constant `key` (§2.2).
		expect(manifest.records).toEqual({
			view: { scope: "org", title: "{name}", unique: ["name"] },
			"view-default": { scope: "org", title: "default view", unique: ["key"] }
		});
	});

	it("subscribes to the record-change bus — the tick's marks come from data:changed (§6.1 step 6)", () => {
		expect(manifest.subscribes).toEqual(["data:changed"]);
	});

	it("publishes nothing: no public list and no emits — the grants bind views as a caller, never as a callee", () => {
		expect(manifest.public).toBeUndefined();
		expect(manifest.emits).toBeUndefined();
	});

	it("declares the live state types the page watches (§8.2, §8.3): one row each, read through the owner's command", () => {
		expect(manifest.state).toEqual({
			"view-status": { scope: "org", read: "views.status" },
			"view-check": { scope: "org", read: "views.check" }
		});
	});

	it("declares the online operations — the answers only exist on the server (§8.2, §8.3)", () => {
		expect(manifest.online).toEqual({
			"views.remove": { reason: "Deletes a view and rewrites the zone records that use it" },
			"views.classify": { reason: "Answers from the classifier compiled on the server" }
		});
	});
});

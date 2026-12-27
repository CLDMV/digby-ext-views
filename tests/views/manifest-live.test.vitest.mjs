/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views/manifest-live.test.vitest.mjs
 */

/**
 * @fileoverview The manifest's live state types and online operations (CLDMV/digby#15 §8.2, §8.3). `views.remove`
 * is not declared: the command does not exist until V4b brings it.
 */

import { describe, expect, it } from "vitest";
import manifest from "../../rummage.manifest.mjs";

describe("rummage.manifest.mjs live state and online operations (§8.2)", () => {
	it("declares the live state types the page watches: one row each, read through the owner's command", () => {
		expect(manifest.state).toEqual({
			"view-status": { scope: "org", read: "views.status" },
			"view-check": { scope: "org", read: "views.check" }
		});
	});

	it("declares only the online operations whose commands exist", () => {
		expect(manifest.online).toEqual({
			"views.classify": { reason: "Answers from the classifier compiled on the server" },
			"views.leaving": { reason: "Asks the server which addresses are busy now" }
		});
	});
});

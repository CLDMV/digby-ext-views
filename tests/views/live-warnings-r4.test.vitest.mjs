/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views/live-warnings-r4.test.vitest.mjs
 */

/**
 * @fileoverview The editor's live warnings for a CREATE whose name a stored row already holds (the views-v5a r3
 * review's F10): the stored row's warnings are never shown as the draft's — the field message says the name is
 * taken, and the draft has no live warnings until the name is free.
 */

import { describe, expect, it } from "vitest";
import { liveWarnings } from "../../src/view/views/warnings.mjs";
import { editorWarnings } from "../../src/view/views/page.mjs";

const ROWS = [
	{ id: "a", name: "lan", order: 10, match: { networks: [], sources: ["192.0.2.0/24"], listeners: [] }, recursion: true, internal: false },
	{ id: "b", name: "tailnet", order: 20, match: { networks: [], sources: ["198.51.100.0/24"], listeners: [] }, recursion: false, internal: false }
];
const OPEN_DRAFT = { name: "lan", sources: ["*"], listeners: [], recursion: true, internal: false };
const base = { rows: ROWS, defaultRow: null, publicRecursion: true, privateRanges: ["192.0.2.0/24"] };

describe("the live warnings of a create that collides with a stored name (F10)", () => {
	it("an update of the stored row still reports its draft's warnings", () => {
		const warnings = editorWarnings(liveWarnings({ ...base, draft: OPEN_DRAFT, existing: true }), "lan");
		expect(warnings.map((w) => w.code)).toContain("OPEN_RESOLVER");
	});

	it("a create whose name a stored row holds has no live warnings — the stored row's are not the draft's", () => {
		const warnings = editorWarnings(liveWarnings({ ...base, draft: OPEN_DRAFT, existing: false }), "lan");
		expect(warnings).toEqual([]);
	});

	it("a create with a free name reports its own warnings", () => {
		const warnings = editorWarnings(liveWarnings({ ...base, draft: { ...OPEN_DRAFT, name: "fresh" }, existing: false }), "fresh");
		expect(warnings.map((w) => w.code)).toContain("OPEN_RESOLVER");
	});
});

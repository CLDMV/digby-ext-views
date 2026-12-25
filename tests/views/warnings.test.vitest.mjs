/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views/warnings.test.vitest.mjs
 */

/**
 * @fileoverview The views editor's pure validation and live-warning builder (CLDMV/digby#15 §16): the page runs
 * these on every draft change (debounced in the DOM wiring, which the pod harness does not drive — the pure module
 * is what carries the behaviour). The FIXTURE is §17.2's: documentation ranges, example.* names, made-up listeners.
 */

import { describe, expect, it } from "vitest";
import { validateDraft, liveWarnings } from "../../src/view/views/warnings.mjs";
import { SEED_VIEWS } from "../../src/lib/seed.mjs";

const draft = (over = {}) => ({ name: "guests", sources: ["192.0.2.0/24"], listeners: [], recursion: false, internal: false, ...over });

describe("validateDraft (§16 — the editor's inline validation, structured entries)", () => {
	it("a name off the grammar is reported as its code and params; a grammar name is not", () => {
		expect(validateDraft(draft({ name: "Lan" })).name).toEqual([{ code: "BAD_NAME", params: { value: "Lan" } }]);
		expect(validateDraft(draft({ name: "lan" })).name).toEqual([]);
	});

	it("a source that is neither a CIDR, *, nor a /0 form is reported as BAD_SOURCE", () => {
		const out = validateDraft(draft({ sources: ["192.0.2.0/24", "*", "0.0.0.0/0", "::/0", "2001:db8::/32", "not-a-cidr"] }));
		expect(out.sources).toEqual([{ code: "BAD_SOURCE", params: { value: "not-a-cidr" } }]);
	});

	it("a listener that is not a listener name is reported as BAD_LISTENER", () => {
		expect(validateDraft(draft({ listeners: ["udp-lan", "UDP"] })).listeners).toEqual([{ code: "BAD_LISTENER", params: { value: "UDP" } }]);
	});

	it("the name check is skipped when the name is read-only after create (§16)", () => {
		expect(validateDraft(draft({ name: "Bad" }), { name: false }).name).toEqual([]);
	});
});

describe("liveWarnings (§16 — the editor's live warnings)", () => {
	const watched = SEED_VIEWS.map((view, i) => ({ id: `s${i}`, name: view.name, order: (i + 1) * 10, match: { ...view.match }, recursion: view.recursion, internal: view.internal }));
	const singleton = { id: "d1", view: "public" };
	const RANGES = ["192.0.2.0/24", "2001:db8:1::/48"];

	it("a non-default draft with no sources warns UNREACHABLE_VIEW NO_SOURCES; the default draft with none does not", () => {
		const none = liveWarnings({ draft: draft({ sources: [] }), rows: watched, defaultRow: singleton, publicRecursion: false, privateRanges: RANGES });
		expect(none.some((w) => w.code === "UNREACHABLE_VIEW" && w.reason === "NO_SOURCES" && w.view === "guests")).toBe(true);
		const asDefault = liveWarnings({ draft: draft({ name: "public", sources: [] }), rows: watched, defaultRow: singleton, publicRecursion: false, privateRanges: RANGES });
		expect(asDefault.some((w) => w.code === "UNREACHABLE_VIEW" && w.reason === "NO_SOURCES")).toBe(false);
	});

	it("a recursive * draft warns OPEN_RESOLVER with the switch on; recursion off on it does not", () => {
		const open = liveWarnings({ draft: draft({ sources: ["*"], recursion: true }), rows: watched, defaultRow: singleton, publicRecursion: true, privateRanges: RANGES });
		expect(open.some((w) => w.code === "OPEN_RESOLVER" && w.view === "guests")).toBe(true);
		const closed = liveWarnings({ draft: draft({ sources: ["*"], recursion: false }), rows: watched, defaultRow: singleton, publicRecursion: true, privateRanges: RANGES });
		expect(closed.some((w) => w.code === "OPEN_RESOLVER" && w.view === "guests")).toBe(false);
	});

	it("an internal draft with * warns INTERNAL_PUBLIC_RANGE ANY", () => {
		const out = liveWarnings({ draft: draft({ sources: ["*"], internal: true }), rows: watched, defaultRow: singleton, publicRecursion: false, privateRanges: RANGES });
		expect(out.some((w) => w.code === "INTERNAL_PUBLIC_RANGE" && w.view === "guests" && w.reason === "ANY")).toBe(true);
	});

	it("the switch off with recursion on warns RECURSION_SUPPRESSED for the draft", () => {
		const out = liveWarnings({ draft: draft({ recursion: true, sources: ["192.0.2.0/28"] }), rows: watched, defaultRow: singleton, publicRecursion: false, privateRanges: RANGES });
		expect(out.some((w) => w.code === "RECURSION_SUPPRESSED" && w.view === "guests")).toBe(true);
	});

	it("the draft replaces its watched row: a stored OPEN_RESOLVER disappears when the draft turns recursion off", () => {
		const withOpen = liveWarnings({ draft: draft({ name: "public", sources: ["*"], recursion: true }), rows: watched, defaultRow: singleton, publicRecursion: true, privateRanges: RANGES });
		expect(withOpen.some((w) => w.code === "OPEN_RESOLVER" && w.view === "public")).toBe(true);
		const closed = liveWarnings({ draft: draft({ name: "public", sources: ["192.0.2.0/28"], recursion: false }), rows: watched, defaultRow: singleton, publicRecursion: true, privateRanges: RANGES });
		expect(closed.some((w) => w.code === "OPEN_RESOLVER" && w.view === "public")).toBe(false);
	});

	it("a warning the stored state already carries still shows (the singleton naming a gone view)", () => {
		const out = liveWarnings({ draft: draft(), rows: watched, defaultRow: { id: "d1", view: "gone" }, publicRecursion: false, privateRanges: RANGES });
		expect(out.some((w) => w.code === "NO_DEFAULT")).toBe(true);
	});
});

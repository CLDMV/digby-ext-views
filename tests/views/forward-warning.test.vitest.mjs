/**
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/views/forward-warning.test.vitest.mjs
 */

/**
 * @fileoverview The check says every forward zone it was given, and the editor warns from that list before a save
 * costs a view its recursion (CLDMV/digby#146). A view that is held back by the setting is told so, not that its
 * recursion is off.
 */

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { checkViews } from "../../src/lib/check.mjs";
import { liveWarnings } from "../../src/view/views/warnings.mjs";

const view = (name, over = {}) => ({ id: name, name, order: over.order ?? 10, match: { sources: over.sources ?? ["10.0.10.0/24"], listeners: [], networks: [] }, recursion: over.recursion ?? true, internal: over.internal ?? true, transfers: false, blocking: null, description: null });
const rows = [view("lan"), view("guests", { order: 20, sources: ["10.0.20.0/24"] })];
const at = { defaultRow: null, privateRanges: ["10.0.0.0/8"] };
const entry = (name, ...forwards) => ({ view: name, zones: [], forwards });
const two = [
	{ view: "lan", zone: "example.net." },
	{ view: "lan", zone: "example.org." }
];
const forwarding = (out) => out.filter((w) => w.code === "FORWARD_VIEW_NO_RECURSION").map((w) => [w.view, w.zone, w.reason ?? "off"]);
const live = ({ name = "lan", recursion = true, sources = ["10.0.10.0/24"], internal = true, publicRecursion = false, ...rest }) =>
	forwarding(liveWarnings({ draft: { name, sources, listeners: [], recursion, internal }, rows, publicRecursion, checked: [], forwards: two, ...at, ...rest }));
const off = [
	["lan", "example.net.", "off"],
	["lan", "example.org.", "off"]
];
const held = [
	["lan", "example.net.", "HELD"],
	["lan", "example.org.", "HELD"]
];

describe("the check's forwards", () => {
	const check = (references, stored = rows) => checkViews({ rows: stored, publicRecursion: false, references, ...at });

	it("are every forward zone given, warned about or not, a view that is not stored with them", () => {
		const out = check([entry("lan", "example.net.", "example.org."), entry("gone", "example.com.")]);
		expect(out.forwards).toEqual([...two, { view: "gone", zone: "example.com." }]);
		expect(forwarding(out.warnings)).toEqual([]);
	});

	it("are null when there are no references, and empty when zones names none", () => {
		expect(check(null).forwards).toBeNull();
		expect(check([]).forwards).toEqual([]);
		expect(check([{ view: "lan", zones: ["example.com."] }]).forwards).toEqual([]);
	});

	it("warn of a view with recursion off as before", () => {
		const out = check([entry("lan", "example.net.")], [view("lan", { recursion: false })]);
		expect(out.warnings).toContainEqual({ code: "FORWARD_VIEW_NO_RECURSION", view: "lan", zone: "example.net.", message: 'zone "example.net." forwards for view "lan", but the view has recursion off, so it never will' });
	});

	it("say of a view held back that it is held back", () => {
		const out = check([entry("lan", "example.net.")], [view("lan", { sources: ["*"] })]);
		expect(out.warnings).toContainEqual({ code: "FORWARD_VIEW_NO_RECURSION", view: "lan", zone: "example.net.", reason: "HELD", message: 'zone "example.net." forwards for view "lan" and recursion is switched on, but Digby holds it back: recursion for the internet is switched off, and this view counts as open to it' });
	});
});

describe("the editor, before the save", () => {
	it("warns once recursion is switched off, and no longer once it is on again", () => {
		expect(live({})).toEqual([]);
		expect(live({ recursion: false })).toEqual(off);
	});

	it("says nothing of a view without a forward zone", () => {
		expect(live({ name: "guests", recursion: false, sources: ["10.0.20.0/24"] })).toEqual([]);
	});

	it("says a view is held back when its sources make it so, and not with the switch on", () => {
		expect(live({ sources: ["*"] })).toEqual(held);
		expect(live({ sources: ["*"], publicRecursion: true })).toEqual([]);
		expect(live({ sources: ["*"], recursion: false })).toEqual(off);
	});

	it("says a view not marked internal is held back, however narrow its sources", () => {
		expect(live({ internal: false })).toEqual(held);
	});

	it("says the default view, and a view with a wide range outside the private ones, is held back although marked internal", () => {
		expect(live({ defaultRow: { key: "default", view: "lan" } })).toEqual(held);
		expect(live({ defaultRow: { key: "default", view: "lan" }, publicRecursion: true })).toEqual([]);
		expect(live({ sources: ["2001:db8::/32"] })).toEqual(held);
	});

	it("judges a new view by the name typed", () => {
		const forwards = [{ view: "fresh", zone: "example.com." }];
		expect(live({ name: "fresh", recursion: false, existing: false, forwards })).toEqual([["fresh", "example.com.", "off"]]);
		expect(live({ name: "fresher", recursion: false, existing: false, forwards })).toEqual([]);
		expect(live({ recursion: false, existing: false })).toEqual([]);
	});
});

describe("which forward zones the editor knows", () => {
	const checked = [{ code: "FORWARD_VIEW_NO_RECURSION", view: "lan", zone: "example.com." }];

	it("the list, an empty one too, whatever the warnings still name", () => {
		expect(live({ recursion: false, forwards: [], checked })).toEqual([]);
		expect(live({ recursion: false, checked })).toEqual(off);
	});

	it("nothing when zones gave none", () => {
		expect(live({ recursion: false, forwards: null })).toEqual([]);
	});

	it("those of the warnings when the answer has no list", () => {
		expect(live({ recursion: false, forwards: undefined, checked })).toEqual([["lan", "example.com.", "off"]]);
	});
});

describe("the text of a view held back", () => {
	it("has its own key", () => {
		const bundle = readFileSync(fileURLToPath(new URL("../../i18n/en-us.jsonv", import.meta.url)), "utf8");
		expect(bundle).toMatch(/^\s*"FORWARD_VIEW_NO_RECURSION\.HELD": ".*holds it back.*",?$/m);
	});
});

/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views/row-count-texts.test.vitest.mjs
 */

/**
 * @fileoverview Every warning counted in a view's row has its text in that view's editor (CLDMV/digby#145), over every
 * code of the check's list.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as check from "../../src/lib/check.mjs";
import * as page from "../../src/view/views/page.mjs";
import { liveWarnings } from "../../src/view/views/warnings.mjs";

const view = (name, over = {}) => ({
	id: `id-${name}`,
	name,
	order: over.order ?? 10,
	match: { sources: over.sources ?? [], listeners: over.listeners ?? [], networks: [] },
	recursion: over.recursion ?? false,
	internal: over.internal ?? false,
	transfers: false,
	blocking: null,
	description: null
});

/** Stores that between them make check give every code it has. */
const SCENARIOS = [
	{ rows: [], privateRanges: "none", publicRecursion: true },
	{ rows: [{ id: "id-bad", name: "Bad" }, ...Array.from({ length: 65 }, (_, i) => view(`v${String(i).padStart(2, "0")}`))] },
	{
		rows: [
			view("wan", { recursion: true }),
			view("abe", { sources: ["10.0.10.0/24"], order: 1 }),
			view("bee", { sources: ["10.0.10.0/24"], order: 2 }),
			view("nest", { sources: ["10.0.0.0/16", "10.0.1.0/24"] }),
			view("six", { sources: ["2001:db8::/48"], listeners: ["udp-lan"] })
		]
	},
	{ rows: [view("open", { recursion: true }), view("inside", { sources: ["*"], internal: true })], defaultRow: { view: "open" }, publicRecursion: true },
	{
		rows: [view("lan")],
		defaultRow: { view: "lan" },
		references: [
			{ view: "gone", zones: ["example.com."], forwards: [] },
			{ view: "lan", zones: [], forwards: ["example.net."] }
		]
	},
	{ rows: [view("lan")], unanswered: true }
];

const given = SCENARIOS.flatMap((input) => check.checkViews({ defaultRow: null, publicRecursion: false, privateRanges: ["10.0.0.0/8"], references: null, ...input }).warnings);
const counted = given.filter((warning) => typeof warning.view === "string");

const bundle = readFileSync(fileURLToPath(new URL("../../i18n/en-us.jsonv", import.meta.url)), "utf8");
const texts = bundle.slice(bundle.indexOf("warning: {"));

describe("counted in a row means shown in the editor", () => {
	it("the stores below give every code of the check's list", () => {
		expect([...new Set(given.map((warning) => warning.code))].sort()).toEqual([...check.CHECK_WARNING_CODES].sort());
	});

	it.each(check.CHECK_WARNING_CODES)("%s: the editor keeps it and has words for it, if it is ever counted", (code) => {
		for (const warning of counted.filter((each) => each.code === code)) {
			expect(page.editorWarnings([warning], warning.view)).toEqual([warning]);
			const key = warning.reason ? `"${code}.${warning.reason}"` : code;
			expect(texts, `no text for ${key}`).toMatch(new RegExp(`^\\s*${key.replace(".", "\\.")}: "`, "m"));
		}
	});
});

describe("the editor's live check keeps what zones said", () => {
	const rows = [view("lan"), view("open", { recursion: true })];
	const reported = [
		{ code: "FORWARD_VIEW_NO_RECURSION", view: "lan", zone: "example.net." },
		{ code: "FORWARD_VIEW_NO_RECURSION", view: "open", zone: "example.org." }
	];
	const live = (name, over = {}, checked = reported, stored = rows) => {
		const draft = { name, sources: [], listeners: [], recursion: false, internal: false, ...over };
		const out = liveWarnings({ draft, rows: stored, defaultRow: null, publicRecursion: true, privateRanges: ["10.0.0.0/8"], checked });
		return page.editorWarnings(out, name).filter((w) => w.code.endsWith("_ZONE_VIEW") || w.code.startsWith("FORWARD_")).map((w) => [w.code, w.zone]);
	};

	it("a forward zone of a view with recursion off", () => {
		expect(live("lan")).toEqual([["FORWARD_VIEW_NO_RECURSION", "example.net."]]);
	});

	it("gone once the draft turns recursion on", () => {
		expect(live("lan", { recursion: true })).toEqual([]);
	});

	it("a zone of a listed view that is left out", () => {
		const checked = [{ code: "DANGLING_ZONE_VIEW", view: "lan", zone: "example.com." }];
		expect(live("lan", {}, checked, [{ ...view("lan"), order: "first" }])).toEqual([["DANGLING_ZONE_VIEW", "example.com."]]);
	});

	it("a zone of a view left out for a field the editor holds as yes or no", () => {
		const checked = [{ code: "DANGLING_ZONE_VIEW", view: "lan", zone: "example.com." }];
		expect(live("lan", {}, checked, [{ ...view("lan"), recursion: "no" }])).toEqual([["DANGLING_ZONE_VIEW", "example.com."]]);
	});

	it("no zone of a stored name for a view that is only being added", () => {
		const checked = [{ code: "DANGLING_ZONE_VIEW", view: "gone", zone: "example.com." }];
		const out = liveWarnings({ draft: { name: "gone", sources: [], listeners: [] }, rows, defaultRow: null, publicRecursion: false, privateRanges: [], existing: false, checked });
		expect(out.filter((w) => w.zone)).toEqual([]);
	});

	it.each([
		["no check read yet", undefined],
		["an empty one", []],
		["one with a hole in it", [null]]
	])("nothing with %s", (_title, checked) => {
		expect(liveWarnings({ draft: { name: "lan", sources: [], listeners: [] }, rows, defaultRow: null, publicRecursion: false, privateRanges: [], checked }).filter((w) => w.zone)).toEqual([]);
	});
});

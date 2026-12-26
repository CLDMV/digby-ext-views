/**
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/views/field-fault.test.vitest.mjs
 */

/**
 * @fileoverview One function says whether a view's setting can be used (CLDMV/digby#148). The table is what a write
 * and a stored row answered before there was one, written down, so a changed code, text or field shows. The rows
 * after it are what the editor sends for a setting that can't be used.
 */

import { describe, expect, it } from "vitest";
import * as limits from "../../src/lib/limits.mjs";
import { validateViewWrite } from "../../src/lib/rules.mjs";
import { changedFields, draftFromRow } from "../../src/view/views/page.mjs";

const match = (over = {}) => ({ sources: ["10.0.10.0/24"], listeners: [], networks: [], ...over });
const row = (over = {}) => ({ id: "v1", rowVersion: 1, name: "lan", order: 10, match: match(), recursion: false, internal: false, transfers: false, blocking: null, description: null, ...over });

const answerOf = (run) => {
	try {
		run();
	} catch (err) {
		return [err.code, err.field, err.message];
	}
	return null;
};
const storedAnswer = (over) => answerOf(() => limits.normalizeStored(row(over)));
const writtenAnswer = (fields) => answerOf(() => validateViewWrite({ op: "update", id: "v1", fields }, row(), null, { rows: [row()], defaultRow: null, publicRecursion: true, privateRanges: ["10.0.0.0/8"], references: null }));

const order = (got) => ["BAD_ORDER", "order", `order is an integer 0..1000000, got ${got}`];
const object = ["BAD_VIEW", "match", "match is a plain object with sources, listeners and networks"];
const array = (key) => ["BAD_VIEW", "match", `match.${key} is an array`];
const listener = (got) => ["BAD_LISTENER", "match", `a listener is a name per the view-name grammar — got ${got}`];
const cidr = (message) => ["BAD_CIDR", "match", message];
const recursion = (got) => ["BAD_RECURSION", "recursion", `recursion is a boolean, got ${got}`];
const internal = (got) => ["BAD_INTERNAL", "internal", `internal is a boolean, got ${got}`];
const transfers = ["TRANSFERS_NOT_YET", "transfers", "transfers is slice 1 — it must be false for now"];
const blocking = ["BLOCKING_NOT_YET", "blocking", "blocking is slice 1 — it must be null for now"];
const description = ["BAD_DESCRIPTION", "description", "description is null, or at most 500 characters with no control character other than tab"];
const tooMany = ["TOO_MANY", "match", "at most 1024 sources and 32 listeners per view"];
const many = Array.from({ length: 33 }, (_, i) => `l${i}`);

/** [field, value, the stored row's answer, the write's answer when it differs] */
const TABLE = [
	["order", undefined, null],
	["order", 0, null],
	["order", 1_000_000, null],
	["order", 1_000_001, order("1000001")],
	["order", -1, order("-1")],
	["order", 70.5, order("70.5")],
	["order", "70", order('"70"')],
	["order", null, order("null")],
	["match", "x", object],
	["match", [], object],
	["match", null, array("sources"), object],
	["match", {}, array("sources"), null],
	["match", match({ sources: "x" }), array("sources")],
	["match", match({ listeners: 5 }), array("listeners")],
	["match", match({ networks: null }), array("networks")],
	["match", match({ networks: ["x"] }), ["NETWORKS_NOT_YET", "match", "match.networks is slice 4 — it must be empty for now"]],
	["match", match({ sources: [5] }), cidr("a source is a CIDR or an address, got 5")],
	["match", match({ sources: ["10.0.10.0/33"] }), cidr("the prefix /33 is longer than the family's 32")],
	["match", match({ sources: ["*", "10.0.10.0/24"] }), ["BAD_SOURCES", "match", '"*" is the only source when present — it stands for both /0s']],
	["match", match({ sources: ["10.0.10.1", "10.0.10.1/32"] }), ["DUPLICATE_SOURCE", "match", "10.0.10.1/32 appears twice in one view"]],
	["match", match({ listeners: ["A"] }), listener('"A"')],
	["match", match({ listeners: ["a", "a"] }), ["BAD_LISTENER", "match", "a listener appears twice in one view"]],
	["match", match({ listeners: many }), tooMany],
	["match", match({ sources: ["*"] }), null],
	["recursion", true, null],
	["recursion", undefined, recursion("undefined"), null],
	["recursion", "yes", recursion('"yes"')],
	["recursion", null, recursion("null")],
	["internal", undefined, internal("undefined"), null],
	["internal", 1, internal("1")],
	["transfers", undefined, null],
	["transfers", true, transfers],
	["transfers", null, transfers],
	["blocking", undefined, null],
	["blocking", "ads", blocking],
	["blocking", false, blocking],
	["description", undefined, null],
	["description", "a\tb", null],
	["description", "a".repeat(500), null],
	["description", "a".repeat(501), description],
	["description", "a\u0007b", description],
	["description", 5, description]
];

/** Two settings at once: the first in the fixed order is the one answered, the entry limits last. */
const PAIRS = [
	[{ order: -1, match: "x" }, order("-1"), object], // a write refuses a match that is no object before it merges
	[{ match: "x", recursion: "yes" }, object],
	[{ recursion: "yes", internal: 1 }, recursion('"yes"')],
	[{ internal: 1, transfers: true }, internal("1")],
	[{ transfers: true, blocking: "ads" }, transfers],
	[{ blocking: "ads", description: 5 }, blocking],
	[{ match: match({ listeners: many }), description: 5 }, description],
	[{ match: match({ listeners: many }), recursion: "yes" }, recursion('"yes"')]
];

describe("a write and a stored row answer as they did", () => {
	it.each(TABLE)("%s %j", (field, value, stored, ...written) => {
		expect(storedAnswer({ [field]: value })).toEqual(stored);
		expect(writtenAnswer({ [field]: value })).toEqual(written.length ? written[0] : stored);
	});

	it.each(PAIRS)("two at once %#", (over, stored, ...written) => {
		expect(storedAnswer(over)).toEqual(stored);
		expect(writtenAnswer(over)).toEqual(written.length ? written[0] : stored);
	});
});

describe("fieldFault", () => {
	it.each(TABLE)("says of %s %j what a stored row is refused for", (field, value, stored) => {
		const fault = limits.fieldFault(field, value);
		expect(fault && [fault.code, fault.field, fault.message]).toEqual(stored);
	});
});

describe("what the editor sends", () => {
	const unusable = [
		["order", "70", { order: 30 }],
		["match", match({ networks: ["x"] }), { match: match() }],
		["recursion", "yes", { recursion: false }],
		["internal", 1, { internal: false }],
		["transfers", true, { transfers: false }],
		["blocking", "ads", { blocking: null }],
		["description", "a\u0007b", { description: "ab" }],
		["description", 5, { description: null }],
		["description", "a".repeat(501), { description: "a".repeat(500) }]
	];
	const others = [{ order: 20 }];
	it.each(unusable)("for an unusable %s: %j, with nothing touched", (field, value, sent) => {
		const stored = row({ [field]: value });
		expect(changedFields(draftFromRow(stored), stored, { rows: [...others, stored] })).toEqual(sent);
	});

	it("is nothing for a healthy view", () => {
		expect(changedFields(draftFromRow(row()), row(), { rows: [row()] })).toEqual({});
	});

	it.each([
		["a description", { description: "a\u0007b" }, { description: "moved" }],
		["sources", { match: match({ sources: "x" }) }, { match: match() }]
	])("is nothing for %s repaired by another since it opened", (_title, damaged, repaired) => {
		const opened = row(damaged);
		const current = row(repaired);
		expect(changedFields(draftFromRow(opened), opened, { current, rows: [current] })).toEqual({});
	});

	it("is a match without networks, whatever the stored ones are", () => {
		const stored = row({ match: match({ networks: 5 }) });
		expect(changedFields(draftFromRow(stored), stored)).toEqual({ match: match() });
	});

	it("never ends a description with half a pair", () => {
		expect(limits.shownDescription(`${"x".repeat(499)}\u{1f600}`)).toBe("x".repeat(499));
	});

	it("is what the editor shows for a value damaged since it opened", () => {
		const opened = row({ recursion: true });
		const current = row({ recursion: "yes" });
		expect(changedFields(draftFromRow(opened), opened, { current, rows: [current] })).toEqual({ recursion: true });
	});

	it("opens on a match that is no object or whose lists are no lists", () => {
		for (const stored of [row({ match: "x" }), row({ match: { sources: 5, listeners: {} } })]) {
			expect(draftFromRow(stored)).toMatchObject({ sources: [], listeners: [] });
		}
	});
});

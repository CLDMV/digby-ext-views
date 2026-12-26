/**
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/views/row-shown.test.vitest.mjs
 */

/**
 * @fileoverview What a listed row draws, and the key its drawn content is kept under (CLDMV/digby#149): the key
 * changes with everything drawn, also where the row's version stays, as it does for an edit the server has not
 * answered.
 */

import { describe, expect, it, vi } from "vitest";
import { rowKey, rowShown } from "../../src/view/views/page.mjs";

const row = (over = {}) => ({ id: "v1", rowVersion: 3, name: "lan", order: 10, match: { sources: ["10.0.10.0/24"], listeners: ["udp-lan"], networks: [] }, recursion: true, internal: false, description: null, ...over });
const match = (over) => ({ sources: ["10.0.10.0/24"], listeners: ["udp-lan"], networks: [], ...over });
const keyOf = (stored, defaultRow = null, warnings = []) => rowKey(stored, rowShown(stored, defaultRow, warnings));

describe("what a row draws", () => {
	it("is its name, badges, sources, listeners and the number of its warnings", () => {
		expect(rowShown(row({ internal: true }), { view: "lan" }, [{ view: "lan", code: "OPEN_RESOLVER" }, { view: "other", code: "OPEN_RESOLVER" }])).toEqual({ name: "lan", badges: ["default", "internal"], sources: ["10.0.10.0/24"], listeners: ["udp-lan"], warnings: 1 });
		expect(rowShown(row({ match: "x" }), null, [])).toMatchObject({ sources: [], listeners: [] });
	});

	it.each([
		["sources", [row({ match: match({ sources: ["10.0.11.0/24"] }) })]],
		["listeners", [row({ match: match({ listeners: [] }) })]],
		["recursion", [row({ recursion: false })]],
		["internal", [row({ internal: true })]],
		["the name", [row({ name: "wan" })]],
		["the version", [row({ rowVersion: 4 })]],
		["the default", [row(), { view: "lan" }]],
		["a warning", [row(), null, [{ view: "lan", code: "OPEN_RESOLVER" }]]]
	])("has another key when %s differ", (_title, args) => {
		expect(keyOf(...args)).not.toBe(keyOf(row()));
	});

	it("has the same key when nothing drawn differs", () => {
		expect(keyOf(row({ description: "moved", order: 20 }), { view: "other" }, [{ view: "other", code: "OPEN_RESOLVER" }])).toBe(keyOf(row()));
	});

	it("reads each row of the largest list once for its key", () => {
		const rows = Array.from({ length: 64 }, (_, v) => row({ id: `v${v}`, match: match({ sources: Array.from({ length: 1024 }, (__, i) => `10.${v}.${i >> 8}.${i & 255}/32`) }) }));
		const text = rows.reduce((sum, r) => sum + JSON.stringify(r.match.sources).length, 0);
		const spy = vi.spyOn(JSON, "stringify");
		const keys = rows.map((r) => keyOf(r));
		const made = spy.mock.calls.length;
		spy.mockRestore();
		expect(made).toBe(64);
		expect(keys.reduce((sum, key) => sum + key.length, 0)).toBeLessThan(2 * text);
	});
});

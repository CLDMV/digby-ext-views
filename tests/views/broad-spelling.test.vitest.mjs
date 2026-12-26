/**
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/views/broad-spelling.test.vitest.mjs
 */

/**
 * @fileoverview With the public-recursion switch off, a broad source stored in another spelling is not "added" by the
 * next update of its view (CLDMV/digby#155).
 */

import { describe, expect, it } from "vitest";
import { validateViewWrite } from "../../src/lib/rules.mjs";

const row = (sources) => ({ id: "v-lan", rowVersion: 1, name: "lan", order: 10, match: { sources, listeners: [], networks: [] }, recursion: true, internal: true, transfers: false, blocking: null, description: null });
const update = (current, fields) => () => validateViewWrite({ op: "update", id: current.id, fields }, current, null, { rows: [current], defaultRow: null, publicRecursion: false, privateRanges: ["10.0.10.0/24"], references: null });
const sourcesOf = (sources) => ({ match: { sources, listeners: [], networks: [] } });
const refused = expect.objectContaining({ code: "PUBLIC_RECURSION_OFF", field: "recursion" });

const STORED = [
	["IPv6 in capitals", ["2001:DB8::/32"]],
	["IPv6 written out", ["2001:0db8:0000:0000:0000:0000:0000:0000/32"]],
	["the two /0s unmerged", ["0.0.0.0/0", "::/0"]],
	["another broad one beside it", ["10.0.0.0/16", "2001:DB8::/32"]]
];

describe("an update of a view with a broad source stored in another spelling", () => {
	it.each(STORED)("%s: a move and a new description go through", (_what, sources) => {
		const current = row(sources);
		expect(update(current, { order: 20 })).not.toThrow();
		expect(update(current, { description: "the office" })).not.toThrow();
	});

	it.each(STORED.filter(([what]) => !what.includes("/0s")))("%s: so does adding an unrelated narrow source", (_what, sources) => {
		expect(update(row(sources), sourcesOf([...sources, "10.0.10.5/32"]))).not.toThrow();
	});

	it("still refuses a broad source that is really added, another broad one held already", () => {
		const current = row(["2001:DB8::/32"]);
		expect(update(current, sourcesOf(["2001:db8::/32", "10.0.0.0/16"]))).toThrow(refused);
		expect(update(current, sourcesOf(["2001:db8::/32", "0.0.0.0/0"]))).toThrow(refused);
		expect(update(current, sourcesOf(["2001:db9::/32"]))).toThrow(refused);
	});

	it("refuses any address where only one half of it was held", () => {
		expect(update(row(["0.0.0.0/0"]), sourcesOf(["*"]))).toThrow(refused);
	});

	it("reads what it can of a list with an entry that can't be read", () => {
		const current = row(["2001:DB8::/32", "not a source"]);
		expect(update(current, sourcesOf(["2001:db8::/32"]))).not.toThrow();
		expect(update(current, sourcesOf(["2001:db8::/32", "10.0.0.0/16"]))).toThrow(refused);
	});
});

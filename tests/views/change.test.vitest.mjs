/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/views/change.test.vitest.mjs
 *	@Date: 2026-12-25T21:51:51-08:00 (1798264311)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-25T21:51:51-08:00 (1798264311)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview The views state after a planned change, and the classifier `check` builds from it (CLDMV/digby#113): what
 * `views.leaving` judges a change with. Rows B12 of the brief and the pure half of B2, B3, B9 and B11.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import * as check from "../../src/lib/check.mjs";
import { compileViews } from "../../src/lib/compile-run.mjs";
import { clearState } from "../../src/lib/state.mjs";

const load = () => import("../../src/lib/change.mjs");

const runtime = vi.hoisted(() => ({ self: null }));
vi.mock("@cldmv/rummage/runtime", () => ({
	get self() {
		return runtime.self;
	}
}));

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

const state = () => ({
	rows: [view("home", { sources: ["10.0.10.0/24"], internal: true, recursion: true }), view("public", { order: 100 })],
	defaultRow: { id: "id-default", key: "default", view: "public" },
	publicRecursion: false,
	privateRanges: ["10.0.0.0/8", "fe80::/10"]
});

const update = (fields, id = "id-home") => ({ type: "view", op: "update", id, fields });

const codeOf = async (change, held = state()) => {
	const { withChange } = await load();
	try {
		withChange(held, change);
	} catch (err) {
		return { code: err.code, field: err.field ?? null };
	}
	return null;
};

describe("withChange", () => {
	it("merges an update as the save does, and leaves what was handed in as it was", async () => {
		const { withChange } = await load();
		const held = state();
		const before = structuredClone(held);
		const after = withChange(held, update({ match: { listeners: ["lan"] } }));
		expect(after.rows[0]).toEqual({ ...before.rows[0], match: { sources: ["10.0.10.0/24"], listeners: ["lan"], networks: [] } });
		expect(held).toEqual(before);
		expect(after.rows).not.toBe(held.rows);
	});

	it("writes a new view in its canonical form, removes a deleted one, moves the default and sets the two settings", async () => {
		const { withChange } = await load();
		const held = state();
		const before = structuredClone(held);
		const made = withChange(held, { type: "view", op: "create", id: "id-guest", fields: { name: "guest", match: { sources: ["2001:DB8:20::/48"] } } });
		expect(made.rows.at(-1)).toEqual({ ...view("guest", { sources: ["2001:db8:20::/48"] }), order: made.rows.at(-1).order });
		expect(made.rows.at(-1).order).toBeGreaterThan(100);
		expect(withChange(held, { type: "view", op: "delete", id: "id-home" }).rows.map((row) => row.name)).toEqual(["public"]);
		// `home` serves recursion, so it can be the default only while the switch is on
		expect(withChange({ ...held, publicRecursion: true }, { type: "view-default", op: "update", id: "id-default", fields: { view: "home" } }).defaultRow).toEqual({ id: "id-default", key: "default", view: "home" });
		expect(withChange(held, { type: "setting", name: "privateRanges", value: ["10.0.10.0/24"] }).privateRanges).toEqual(["10.0.10.0/24"]);
		expect(withChange(held, { type: "setting", name: "publicRecursion", value: true }).publicRecursion).toBe(true);
		expect(held).toEqual(before);
	});

	it("takes a list in order, each change on the state the one before left", async () => {
		const { withChange } = await load();
		const after = withChange(state(), [
			{ type: "view", op: "create", id: "id-guest", fields: { name: "guest", order: 500 } },
			update({ order: 1 }, "id-guest"),
			{ type: "view-default", op: "update", id: "id-default", fields: { view: "guest" } }
		]);
		expect(after.rows.find((row) => row.name === "guest").order).toBe(1);
		expect(after.defaultRow.view).toBe("guest");
	});

	it("B9 refuses with the rule's own code what the save would refuse", async () => {
		expect(await codeOf(update({ order: -1 }))).toEqual({ code: "BAD_ORDER", field: "order" });
		expect(await codeOf(update({ internal: false }))).toEqual({ code: "PUBLIC_RECURSION_OFF", field: "recursion" });
		expect(await codeOf({ type: "view-default", op: "delete", id: "id-default" })).toEqual({ code: "DEFAULT_DELETE", field: "key" });
		expect(await codeOf({ type: "view-default", op: "update", id: "id-default", fields: { view: "gone" } })).toEqual({ code: "VIEW_NOT_FOUND", field: "view" });
	});

	it.each([
		["no change", undefined],
		["a change that is no object", "delete home"],
		["another type", { type: "zone", op: "delete", id: "id-home" }],
		["another op", { type: "view", op: "batch", id: "id-home" }],
		["another setting", { type: "setting", name: "other", value: 1 }],
		["a setting with no value", { type: "setting", name: "privateRanges" }],
		["the private ranges taken back", { type: "setting", name: "privateRanges", value: null }],
		["the switch taken back", { type: "setting", name: "publicRecursion", value: null }],
		["a switch that is neither on nor off", { type: "setting", name: "publicRecursion", value: "true" }],
		["a create with a stored id", { type: "view", op: "create", id: "id-home", fields: { name: "guest" } }],
		["an unknown id", update({ order: 2 }, "id-gone")],
		["an unknown id of a delete", { type: "view", op: "delete", id: "id-gone" }],
		["a delete with no id", { type: "view", op: "delete" }],
		["an unknown id of the default", { type: "view-default", op: "update", id: "id-gone", fields: { view: "home" } }],
		["fields that are no object", update("internal: false")],
		["no fields", { type: "view", op: "update", id: "id-home" }],
		["a list inside a list", [[update({ order: 2 })]]],
		["a list with one that can't be judged", [update({ order: 2 }), { type: "zone" }]]
	])("B9 says it can't judge %s", async (_title, change) => {
		expect(await codeOf(change)).toEqual({ code: "BAD_VIEW", field: "change" });
	});
});

/** mulberry32: the same seed gives the same run. */
const seeded = (seed) => () => {
	seed = (seed + 0x6d2b79f5) | 0;
	let n = Math.imul(seed ^ (seed >>> 15), 1 | seed);
	n = (n + Math.imul(n ^ (n >>> 7), 61 | n)) ^ n;
	return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
};

/** A store over the limits: more views than are kept, each with its own network, and one that would serve recursion to everyone. */
const crowded = () => ({
	rows: [view("open", { order: 1, sources: ["*"], recursion: true }), ...Array.from({ length: 70 }, (_, i) => view(`v${String(i).padStart(2, "0")}`, { order: 20 + i, sources: [`10.0.${i}.0/24`], internal: true, recursion: true }))],
	defaultRow: { id: "id-default", key: "default", view: "open" },
	publicRecursion: false,
	privateRanges: ["10.0.0.0/8"]
});

/** A store put together from a seed. */
const drawn = (random) => {
	const pick = (list) => list[Math.floor(random() * list.length)];
	const rows = Array.from({ length: Math.floor(random() * 6) }, (_, i) =>
		view(`n${i}`, {
			order: Math.floor(random() * 4),
			sources: pick([[], ["*"], ["10.0.0.0/8"], ["10.0.10.0/24"], ["10.0.10.0/25", "10.0.20.0/24"], ["2001:db8::/32"]]),
			listeners: pick([[], [], ["lan"]]),
			recursion: random() < 0.5,
			internal: random() < 0.5
		})
	);
	if (random() < 0.2) rows.push({ id: "id-bad", name: "Bad" });
	return {
		rows,
		defaultRow: random() < 0.8 ? { id: "id-default", key: "default", view: `n${Math.floor(random() * 6)}` } : null,
		publicRecursion: random() < 0.3,
		privateRanges: pick([["10.0.0.0/8"], ["10.0.10.0/24"], [], "none"])
	};
};

const address = (random) => (random() < 0.9 ? `10.0.${Math.floor(random() * 75)}.${Math.floor(random() * 256)}` : `2001:db8::${Math.floor(random() * 65535).toString(16)}`);

/** The classifier the real compile makes of a store. */
const compiled = async (held) => {
	clearState();
	const out = await compileViews({
		query: async (type) => (type === "view" ? held.rows : held.defaultRow ? [held.defaultRow] : []),
		readSetting: async (name) => held[name]
	});
	return { classify: out.snapshot.classify, warnings: out.warnings };
};

describe("checkViews and the classifier it builds", () => {
	beforeEach(() => clearState());

	it("B12 the check leaf gives the classifier to nobody", async () => {
		runtime.self = { host: { records: { query: async () => [], declared: async () => null } }, zones: undefined };
		const { setSettingsReader } = await import("../../src/lib/state.mjs");
		setSettingsReader(async () => null);
		const { default: leaf } = await import("../../src/api/views/check.mjs");
		expect(Object.keys(await leaf()).sort()).toEqual(["forwards", "id", "ok", "warnings"]);
	});

	it("B12 hands out the classifier the compile would make of the same store", async () => {
		const random = seeded(113);
		const stores = [crowded(), ...Array.from({ length: 200 }, () => drawn(random))];
		const seen = new Set();
		let asked = 0;
		for (const held of stores) {
			const { classify, warnings } = check.checkViews({ ...held, references: null });
			const real = await compiled(held);
			expect(warnings).toEqual(expect.arrayContaining(real.warnings));
			const times = asked === 0 ? 1000 : 20;
			for (let i = 0; i < times; i++) {
				const client = address(random);
				const listener = random() < 0.3 ? "lan" : null;
				const got = classify(client, listener);
				expect(got, `${client} on ${listener}`).toEqual(real.classify(client, listener));
				seen.add(`${got.view}|${got.internal}|${got.recursion}`);
				asked++;
			}
		}
		console.log(`[B12] ${stores.length} stores, ${asked} addresses, ${seen.size} different answers`);
		expect(seen.size).toBeGreaterThan(10);
	});
});

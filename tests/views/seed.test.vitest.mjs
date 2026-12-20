/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/views/seed.test.vitest.mjs
 *	@Date: 2026-12-01T05:20:08-08:00 (1796131208)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-20T15:09:30-08:00 (1797808170)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview The seed's shape and reach (CLDMV/digby#15 §6.6, §17.5): every `SEED_VIEWS` entry passes the rules,
 * the default and internal flags hold, each seeded CIDR's first host address lands in its view, and Tailscale's /48
 * beats `lan`'s `fc00::/7`. The suite compares against the IMPORTED `SEED_VIEWS` and never spells its literals
 * (§17.2). The literals in seed.mjs are the approved exception to the documentation-range rule; this suite adds none.
 */

import { describe, expect, it } from "vitest";
import { SEED_VIEWS, SEED_DEFAULT, seed } from "../../src/lib/seed.mjs";
import { buildClassifier, entryCount } from "../../src/lib/classifier.mjs";
import { validateViewWrite } from "../../src/lib/rules.mjs";
import { formatIPv4, formatIPv6, MASK4, MASK6, parseCidr } from "../../src/lib/cidr.mjs";

const DEPS = { rows: [], defaultRow: null, publicRecursion: false, privateRanges: [] };

describe("the seed views (§6.6)", () => {
	it("carries exactly the three seed views — the contract the composed suites compare against", () => {
		expect(SEED_VIEWS.map((view) => view.name)).toEqual(["public", "lan", "tailnet"]);
	});

	it("every SEED_VIEWS entry passes the rules with the switch off, an empty table and no other rows", () => {
		for (const view of SEED_VIEWS) {
			const out = validateViewWrite({ op: "create", fields: { ...view, match: { ...view.match } } }, null, null, DEPS);
			expect(out.name).toBe(view.name);
		}
	});

	it("public is the default, with recursion off; lan and tailnet are internal and recursive", () => {
		expect(SEED_DEFAULT).toBe("public");
		const byName = new Map(SEED_VIEWS.map((view) => [view.name, view]));
		expect(byName.get("public").recursion).toBe(false);
		expect(byName.get("public").internal).toBe(false);
		for (const name of ["lan", "tailnet"]) {
			expect(byName.get(name).internal).toBe(true);
			expect(byName.get(name).recursion).toBe(true);
		}
	});

	it("for each seeded CIDR, network + 1 lands in its view — computed with the lib's value form", () => {
		const built = buildClassifier({ views: SEED_VIEWS.map((view) => ({ ...view, effectiveRecursion: view.recursion === true })), defaultName: SEED_DEFAULT, privateTable: [] });
		for (const view of SEED_VIEWS) {
			for (const source of view.match.sources) {
				const cidr = parseCidr(source);
				const mask = cidr.family === 4 ? BigInt(MASK4(cidr.length)) : MASK6(cidr.length); // MASK4 is a Number

				const network = BigInt(cidr.value) & mask; // the v4 value form is a Number
				// The first HOST address: network + 1 — except a single-address source (/32, /128), whose only host
				// is the network address itself.
				const full = cidr.length === (cidr.family === 4 ? 32 : 128);
				const first = full ? network : network + 1n;
				const client = cidr.family === 4 ? formatIPv4(Number(first)) : formatIPv6(first); // the lib's text form of the value
				const out = built.classify(client, null);
				expect(out.view, `${source} + 1 (0x${first.toString(16)}) did not land in ${view.name}`).toBe(view.name);
			}
		}
	});

	it("Tailscale's /48 beats lan's fc00::/7 — the longest prefix wins", () => {
		const built = buildClassifier({ views: SEED_VIEWS.map((view) => ({ ...view, effectiveRecursion: view.recursion === true })), defaultName: SEED_DEFAULT, privateTable: [] });
		const tailnet = SEED_VIEWS.find((view) => view.name === "tailnet");
		const inside = parseCidr(tailnet.match.sources.find((source) => source.endsWith("/48")));
		const mask = MASK6(inside.length);
		const out = built.classify(formatIPv6((inside.value & mask) + 1n), null);
		expect(out.view).toBe("tailnet");
	});

	it("the seed fits the entry budget with room to spare", () => {
		const total = SEED_VIEWS.reduce((sum, view) => sum + entryCount(view), 0);
		expect(total).toBeLessThan(65_536);
	});
});

describe("the seed's applies (§6.6)", () => {
	it("two applies, each from a fresh read: views then the singleton; nothing to write answers wrote false", async () => {
		const applied = [];
		let made = [];
		const out = await seed({
			query: async (type) => (type === "view" ? made : []),
			apply: async (mutation) => {
				applied.push(mutation);
				if (mutation.recordType === "view") made = mutation.items.map((item) => ({ id: item.id, name: item.fields.name }));
			}
		});
		expect(out.wrote).toBe(true);
		expect(applied).toHaveLength(2);
		expect(applied[0]).toMatchObject({ recordType: "view", op: "batch" });
		expect(applied[0].items.map((item) => item.fields.name)).toEqual(SEED_VIEWS.map((view) => view.name));
		expect(applied[1]).toMatchObject({ recordType: "view-default", op: "create" });
		expect(applied[1].fields).toEqual({ key: "default", view: SEED_DEFAULT });

		// Nothing to write: rows exist for both.
		const populated = {
			view: SEED_VIEWS.map((view) => ({ id: view.name, name: view.name })),
			"view-default": [{ key: "default", view: SEED_DEFAULT }]
		};
		const out2 = await seed({ query: (type) => Promise.resolve(populated[type] ?? []), apply: async () => { throw new Error("the seed wrote with rows present"); } });
		expect(out2.wrote).toBe(false);
	});

	it("the second apply reads FRESH rows: a public view that only the first apply created still seeds the singleton", async () => {
		const applied = [];
		let views = [];
		const out = await seed({
			query: async (type) => (type === "view" ? views : []),
			apply: async (mutation) => {
				applied.push(mutation);
				if (mutation.recordType === "view") views = mutation.items.map((item) => ({ id: item.id, name: item.fields.name }));
			}
		});
		expect(out.wrote).toBe(true);
		expect(applied).toHaveLength(2); // the singleton followed, because the read saw the batch's rows
	});
});

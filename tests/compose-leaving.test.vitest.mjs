/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/compose-leaving.test.vitest.mjs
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
 * @fileoverview `views.leaving`, composed with the real server (CLDMV/digby#113): a planned change is judged before it is
 * written, by the server's own list of who asks. Rows B1 to B11 of the brief, and C11: who may run the command.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { composeTestHost } from "@cldmv/rummage/testing";
import { self } from "@cldmv/rummage/runtime";
import { UUID } from "@cldmv/rummage/uuid";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { storeDir, sqliteDir, serverDir, seedFixture, ANN, ACTIONS } from "./helpers/compose.mjs";

const fromServer = (file) => import(pathToFileURL(path.join(serverDir, "src", ...file.split("/"))).href);
// the same module instances the composed server runs on (see compose-push)
const serverState = await fromServer("lib/state.mjs");
const { startAskers, askersNow } = await fromServer("lib/askers-now.mjs");
const { createAskers } = await fromServer("lib/engine/askers.mjs");
const { parseAddress } = await fromServer("lib/engine/address.mjs");

let t;
/** The list the running server made at activate. */
let made;
let home;
let fixture;

/** A compile pass that starts after this call, and its push. A write's own notice can come in after that pass: wait for it, and go on until none is left. */
async function settled() {
	for (let pass = 0; pass < 5; pass++) {
		const done = t.api.views.compile();
		await t.scheduler.run("digby-ext-views.compile.changed");
		await done;
		await t.actions.idle();
		if (!(await t.api.views.status()).dirty) return;
	}
	throw new Error("the views were still changing after 5 passes");
}

const write = (recordType, op, id, fields) => t.as(ANN).invoke("records.apply", { recordType, op, id, fields });
const create = async (fields) => {
	const id = UUID.TB().toString();
	await write("view", "create", id, fields);
	return id;
};
const update = (fields, id = home) => ({ type: "view", op: "update", id, fields });
const setting = (name, value) => ({ type: "setting", name, value });
const store = (name, value) => t.storage.settings.set("digby.views", name, value);
const sources = (...list) => ({ match: { sources: list, listeners: [], networks: [] } });
const HOME_FIELDS = { name: "home", order: 10, ...sources("10.0.10.0/24"), recursion: true, internal: true };

/** `count` questions from an address, classified as the server's snapshot has it now. */
function ask(client, count, list = askersNow()) {
	const classified = serverState.current("views").classify(client, null);
	for (let i = 0; i < count; i++) list.asked(parseAddress(client), null, classified);
}

/** Everything a question must not touch. */
const held = async () => ({
	list: await t.api.views.list(),
	status: await t.api.views.status(),
	snapshot: serverState.current("views"),
	privateRanges: await t.storage.settings.get("digby.views", "privateRanges"),
	publicRecursion: await t.storage.settings.get("digby.views", "publicRecursion")
});

/** Ask who would leave, and see that asking changed nothing. */
async function leaving(change) {
	await settled();
	const before = await held();
	const out = await t.api.views.leaving(change);
	await settled();
	const after = await held();
	expect(after).toEqual(before);
	expect(after.snapshot).toBe(before.snapshot);
	return out;
}
const who = async (change) => (await leaving(change)).map((entry) => entry.address);

beforeAll(async () => {
	fixture = await seedFixture();
	t = await composeTestHost({
		ext: new URL("..", import.meta.url),
		packages: [storeDir, sqliteDir, serverDir],
		store: "sqlite",
		app: "digby",
		actions: ACTIONS,
		overrides: { "digby.views": { settings: { privateRanges: { default: fixture } } } }
	});
	await t.scheduler.run("digby-ext-views.compile.boot");
	await settled();
	made = askersNow();
	// the seed's view of every private address would catch whatever leaves the one under test
	const lan = (await t.api.views.list()).views.find((row) => row.name === "lan");
	await write("view", "delete", lan.id);
	home = await create(HOME_FIELDS);
	await settled();
}, 300_000);
afterAll(() => t?.close());

describe("the classifier a router page asks (P20j)", () => {
	const clients = ["10.0.10.1", "fe80::1", "2001:db8:0:1::1"];

	it("B1 says view, internal and recursion before any question, inside and not", async () => {
		const answers = async () => (await Promise.all(clients.map((client) => t.api.views.classify({ client })))).map(({ view, internal, recursion }) => ({ view, internal, recursion }));
		const inside = { view: "home", internal: true, recursion: true };
		const outside = { view: "public", internal: false, recursion: false };
		expect(await answers()).toEqual([inside, outside, outside]);
		await write("view", "update", home, sources("10.0.10.0/24", "fe80::/10", "2001:db8:0:1::/64"));
		await settled();
		expect(await answers()).toEqual([inside, inside, inside]);
		await write("view", "update", home, sources("10.0.30.0/24"));
		await settled();
		expect(await answers()).toEqual([outside, outside, outside]);
		await write("view", "update", home, sources("10.0.10.0/24"));
		await settled();
	});
});

describe("views.leaving (P20k)", () => {
	beforeEach(async () => {
		await settled();
		startAskers(createAskers({ near: () => true, views: () => serverState.current("views"), clock: { now: () => performance.now(), wall: () => Date.now() / 1000 } }));
		ask("10.0.10.1", 60);
		ask("10.0.10.2", 40);
	});

	it("B2 names the busy device a narrower view would drop, with where it stands before and after", async () => {
		expect(await leaving(update(sources("10.0.20.0/24")))).toEqual([
			{
				address: "10.0.10.1",
				listener: null,
				asked: 60,
				before: { view: "home", internal: true, recursion: true },
				after: { view: "public", internal: false, recursion: false }
			}
		]);
	});

	it("B3 sees a removed view, a cleared switch, a view in front and another order", async () => {
		expect(await who({ type: "view", op: "delete", id: home })).toEqual(["10.0.10.1"]);
		expect(await who([setting("publicRecursion", true), update({ internal: false })])).toEqual(["10.0.10.1"]);
		expect(await leaving(update({ recursion: false }))).toMatchObject([{ address: "10.0.10.1", after: { view: "home", internal: true, recursion: false } }]);
		expect(await who({ type: "view", op: "create", id: UUID.TB().toString(), fields: { name: "front", order: 1, ...sources("10.0.10.1/32") } })).toEqual(["10.0.10.1"]);
		const tie = UUID.TB().toString();
		expect(await who([{ type: "view", op: "create", id: tie, fields: { name: "tie", order: 500, ...sources("10.0.10.0/24") } }, update({ order: 1 }, tie)])).toEqual(["10.0.10.1"]);
	});

	it("B4 judges a change of the private ranges, which takes a view's recursion away", async () => {
		await write("view", "update", home, sources("10.0.0.0/8"));
		try {
			await store("privateRanges", ["10.0.10.0/24"]);
			expect((await t.api.views.check()).warnings).toContainEqual(expect.objectContaining({ code: "RECURSION_SUPPRESSED", view: "home" }));
			await store("privateRanges", fixture);
			expect(await leaving(setting("privateRanges", ["10.0.10.0/24"]))).toMatchObject([{ address: "10.0.10.1", after: { view: "home", internal: true, recursion: false } }]);
		} finally {
			await store("privateRanges", fixture);
			await write("view", "update", home, sources("10.0.10.0/24"));
		}
	});

	it("B5 names nobody for a change that moves nobody", async () => {
		expect(await leaving(update({ description: "the rooms" }))).toEqual([]);
		expect(await leaving(update(sources("10.0.10.0/24", "10.0.30.0/24")))).toEqual([]);
		expect(await leaving({ type: "view", op: "create", id: UUID.TB().toString(), fields: { name: "other", order: 1, match: { sources: ["10.0.10.0/24"], listeners: ["unused"], networks: [] } } })).toEqual([]);
	});

	it("B9 gives a refusal its code, says when it can't judge, and puts no device's address in either", async () => {
		/** The code of the refusal, once its whole text is seen to hold neither device. */
		const refusal = async (change) => {
			const err = await t.api.views.leaving(change).then(
				() => ({ code: "answered" }),
				(failed) => failed
			);
			expect(`${err.message} ${JSON.stringify(err)}`).not.toMatch(/10\.0\.10\.[12](?!\d|\/)/);
			return err.code;
		};
		expect(await refusal(update({ order: -1 }))).toBe("BAD_ORDER");
		for (const change of [undefined, setting("other", 1), update({ order: 2 }, UUID.TB().toString())]) {
			expect(await refusal(change)).toBe("BAD_VIEW");
		}
	});

	it("B10 fails when the server's leaf fails", async () => {
		const unwrap = t.fault("server.askers.leaving", { throw: new Error("the server is gone"), when: (_a, { caller }) => caller === "@cldmv/digby-ext-views" });
		try {
			await expect(t.api.views.leaving(update(sources("10.0.20.0/24")))).rejects.toThrow("the server is gone");
		} finally {
			unwrap();
		}
	});

	it("C11 answers the command to an administrator, a read-only one too, and names no address to anybody else", async () => {
		const change = update(sources("10.0.20.0/24"));
		for (const who of [ANN, { ...ANN, readOnly: true }]) {
			expect((await t.as(who).invoke("views.leaving", change)).map((entry) => entry.address), JSON.stringify(who)).toEqual(["10.0.10.1"]);
		}
		for (const who of [{ sub: "p_bo", email: "bo@example.com", deviceId: "d_bo", isAdmin: false, roles: [] }, null]) {
			const err = await t.as(who).invoke("views.leaving", change).then(
				() => ({ code: "answered" }),
				(failed) => failed
			);
			expect(err.code, JSON.stringify(who)).toBe("PERMISSION_DENIED");
			expect(`${err.message} ${JSON.stringify(err)}`).not.toMatch(/10\.0\.10\.[12](?!\d|\/)/);
		}
	});

	it("is not another extension's", async () => {
		await expect(t.run(async () => self.views.leaving(update(sources("10.0.20.0/24"))))).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
	});
});

describe("asked before the write, the server names the same device after it", () => {
	const ADDRESS = "10.0.10.7";
	const strangers = () => made.strangers().map(({ address, reason }) => ({ address, reason }));

	beforeAll(async () => {
		await settled();
		startAskers(made);
		ask(ADDRESS, 60, made);
	});

	it("B7 and B8 for a record write", async () => {
		const change = update(sources("10.0.20.0/24"));
		expect(await who(change)).toEqual([ADDRESS]);
		expect(strangers()).toEqual([]);
		await write("view", "update", home, sources("10.0.20.0/24"));
		await settled();
		expect(strangers()).toEqual([{ address: ADDRESS, reason: "outside" }]);
		expect(await who(change)).toEqual([]);
		await write("view", "update", home, sources("10.0.10.0/24"));
		await settled();
		expect(strangers()).toEqual([]);
	});

	it("B7 and B8 for the private ranges", async () => {
		await write("view", "update", home, sources("10.0.0.0/8"));
		try {
			const change = setting("privateRanges", ["10.0.10.0/24"]);
			expect(await who(change)).toEqual([ADDRESS]);
			await store("privateRanges", ["10.0.10.0/24"]);
			await settled();
			expect(strangers()).toEqual([{ address: ADDRESS, reason: "recursion" }]);
			expect(await who(change)).toEqual([]);
			await store("privateRanges", fixture);
			await settled();
			expect(strangers()).toEqual([]);
		} finally {
			await store("privateRanges", fixture);
			await write("view", "update", home, sources("10.0.10.0/24"));
		}
	});
});

describe("withChange beside the store", () => {
	const SHAPE = ["id", "name", "order", "match", "recursion", "internal", "transfers", "blocking", "description"];
	const shape = (row) => Object.fromEntries(SHAPE.map((key) => [key, row?.[key]]));

	it("B11 makes of 2,000 writes the row the store keeps, and refuses what it refuses", async () => {
		const { withChange } = await import("../src/lib/change.mjs");
		let seed = 158;
		const random = () => {
			seed = (seed + 0x6d2b79f5) | 0;
			let n = Math.imul(seed ^ (seed >>> 15), 1 | seed);
			n = (n + Math.imul(n ^ (n >>> 7), 61 | n)) ^ n;
			return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
		};
		const pick = (list) => list[Math.floor(random() * list.length)];
		const maybe = (key, value) => (random() < 0.4 ? { [key]: value } : {});
		const match = () => ({ ...maybe("sources", pick([[], ["*"], ["10.0.10.7/24"], ["10.0.0.0/8"], ["10.0.20.0/24", "10.0.20.0/24"], ["nothing"]])), ...maybe("listeners", pick([[], ["lan"], ["LAN!"]])) });
		const fields = () => ({
			...maybe("order", pick([0, 1, 5, 500, -1])),
			...maybe("match", pick([match(), match(), match(), "all"])),
			...maybe("recursion", random() < 0.5),
			...maybe("internal", random() < 0.5),
			...maybe("description", pick([null, "rooms", 7]))
		});

		const drawn = [];
		const outcomes = new Map();
		for (let step = 0; step < 2000; step++) {
			const { views, defaultRow } = await t.api.views.list();
			const state = { rows: views, defaultRow, publicRecursion: (await t.storage.settings.get("digby.views", "publicRecursion")) === true, privateRanges: fixture };
			const kind = pick(["create", "create", "update", "update", "update", "delete", "default", "switch"]);
			if (kind === "switch") {
				await store("publicRecursion", random() < 0.5);
				continue;
			}
			const target = pick(views);
			let change;
			if (kind === "create") change = { type: "view", op: "create", id: UUID.TB().toString(), fields: { name: `r${Math.floor(random() * 9)}`, ...fields() } };
			else if (kind === "default") change = { type: "view-default", op: "update", id: defaultRow.id, fields: { view: pick([...views.map((row) => row.name), "gone"]) } };
			else change = { type: "view", op: kind, id: target.id, ...(kind === "update" ? { fields: fields() } : {}) };
			drawn.push(Math.floor(random() * 1e9));

			const before = structuredClone(state);
			let next = null;
			let refused = null;
			try {
				next = withChange(state, change);
			} catch (err) {
				refused = err.code;
			}
			expect(state).toEqual(before);
			let kept = null;
			await write(change.type, change.op, change.id, change.fields).catch((err) => {
				kept = err.code ?? String(err);
			});
			// the rules for deleting belong to the write alone
			if (kind === "delete") {
				expect(refused).toBe(null);
				expect([null, "DEFAULT_DELETE"]).toContain(kept);
			} else {
				expect(kept, `${step}: ${JSON.stringify(change)}`).toBe(refused);
			}
			outcomes.set(`${kind}:${kept}`, (outcomes.get(`${kind}:${kept}`) ?? 0) + 1);
			if (kept !== null) continue;
			const after = await t.api.views.list();
			if (change.type === "view-default") expect(after.defaultRow.view).toBe(next.defaultRow.view);
			else expect(shape(after.views.find((row) => row.id === change.id))).toEqual(shape(next.rows.find((row) => row.id === change.id)));
			// room for new views: the pool of names is small
			expect(after.views.length).toBeLessThan(64);
		}
		const pairs = new Set(drawn.slice(1).map((value, i) => `${drawn[i]},${value}`));
		console.log(`[B11] ${drawn.length} writes, ${pairs.size} different neighbours, outcomes ${JSON.stringify([...outcomes])}`);
		expect(pairs.size).toBe(drawn.length - 1);
		expect(outcomes.size).toBeGreaterThan(12);
	}, 600_000);
});

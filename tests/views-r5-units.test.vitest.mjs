/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views-r5-units.test.vitest.mjs
 */

/**
 * @fileoverview The pieces under the page (CLDMV/digby#15 §6.3, §16): the classifier's fault clears after a good run,
 * a failed push is not reported as a failed rebuild, a stopped tick writes and announces nothing, the CIDR check
 * agrees with the parser, and the published package carries what its manifest uses.
 */

import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createTick } from "../src/lib/tick.mjs";
import { clearState, setStatus, snapshot, statusNow } from "../src/lib/state.mjs";
import { isCidrText, parseCidr } from "../src/lib/cidr.mjs";
import { noticeState, orderedRows, reorderWrites } from "../src/view/views/page.mjs";
import manifest from "../rummage.manifest.mjs";
import pkg from "../package.json" with { type: "json" };

/** A settled tick on a fake store, with the failures and the gates the rows switch on. */
async function rigTick() {
	clearState();
	const tables = new Map();
	const fail = { read: false, push: false };
	const gates = { read: null, push: null };
	const entered = { read: false, push: false };
	const calls = { status: 0, check: 0 };
	let clock = 0;
	const through = async (what) => {
		if (gates[what]) {
			entered[what] = true;
			await gates[what];
		}
		if (fail[what]) throw new Error(`the ${what} failed`);
	};
	const apply = async (mutation) => {
		for (const item of mutation.op === "batch" ? mutation.items.map((i) => ({ ...i, recordType: mutation.recordType })) : [mutation]) {
			const table = tables.get(item.recordType) ?? [];
			if (item.op === "create") table.push({ ...item.fields, id: item.id, rowVersion: 1 });
			tables.set(item.recordType, table);
		}
		return { status: "applied" };
	};
	const deps = {
		query: async (type) => {
			await through("read");
			return [...(tables.get(type) ?? [])];
		},
		apply,
		push: async (kind, snapshot) => {
			await through("push");
			return { ok: true, version: snapshot.version };
		},
		readSetting: async (name) => ({ privateRanges: ["10.0.10.0/24"], publicRecursion: false })[name],
		announceStatus: () => calls.status++,
		announceCheck: () => calls.check++,
		log: () => {},
		now: () => clock
	};
	const tick = createTick(deps);
	await tick.run();
	await tick.run();
	return {
		tick,
		/** The next activation's tick, on the same store. */
		again: () => createTick(deps),
		fail,
		gates,
		entered,
		calls,
		pass: () => (clock += 6000),
		addView: () => apply({ recordType: "view", op: "create", id: "x", fields: { name: "x", order: 90, match: { sources: ["10.0.10.0/28"], listeners: [], networks: [] }, recursion: false, internal: false, description: null } })
	};
}

describe("the classifier's fault", () => {
	it("clears after a good run, and the change is announced", async () => {
		const { tick, fail, calls, pass } = await rigTick();
		fail.read = true;
		tick.markDirty();
		await tick.run();
		expect(noticeState(statusNow()).fault).toBe(true);
		fail.read = false;
		pass();
		const announced = calls.status;
		await tick.run();
		expect(statusNow().lastFault).toBeNull();
		expect(noticeState(statusNow()).fault).toBe(false);
		expect(calls.status).toBeGreaterThan(announced);
		const idle = { ...calls };
		await tick.run();
		expect(calls, "an idle tick announces nothing").toEqual(idle);
	});

	it("is not shown for a failed push, which has its own notice", async () => {
		const { tick, fail, pass, addView } = await rigTick();
		fail.push = true;
		await addView();
		tick.markDirty();
		await tick.run();
		expect(statusNow().lastFault?.message).toContain("the push failed");
		expect(noticeState(statusNow())).toEqual({ fault: false, push: true });
		fail.push = false;
		pass();
		await tick.run();
		expect(noticeState(statusNow())).toEqual({ fault: false, push: false });
	});
});

describe("a tick stopped while a run is in flight", () => {
	/** Start a run, stop the tick while the run waits on the gate, then let it finish. */
	async function stopDuring(what, { failing }) {
		const rig = await rigTick();
		let open;
		rig.gates[what] = new Promise((ok) => (open = ok));
		rig.fail[what] = failing;
		if (what === "push") await rig.addView();
		rig.tick.markDirty();
		const run = rig.tick.run();
		for (let turn = 0; turn < 10_000 && !rig.entered[what]; turn++) await new Promise((ok) => setImmediate(ok));
		expect(rig.entered[what], "the run is waiting on the gate").toBe(true);
		rig.tick.stop();
		clearState();
		const calls = { ...rig.calls };
		const status = JSON.stringify(statusNow());
		open();
		await run;
		expect(JSON.stringify(statusNow()), "the status of the next activation is untouched").toBe(status);
		expect(rig.calls, "nothing is announced").toEqual(calls);
	}

	/** A settled tick whose next pass is waiting on its read. */
	async function heldRead() {
		const rig = await rigTick();
		let open;
		rig.gates.read = new Promise((ok) => (open = ok));
		rig.tick.markDirty();
		const run = rig.tick.run();
		for (let turn = 0; turn < 10_000 && !rig.entered.read; turn++) await new Promise((ok) => setImmediate(ok));
		expect(rig.entered.read, "the run is waiting on the gate").toBe(true);
		rig.gates.read = null; // the held reads stay held; later ones answer
		return { rig, run, open };
	}

	it("a read that succeeds after the stop and a new start writes nothing", async () => {
		const { rig, run, open } = await heldRead();
		rig.tick.stop();
		clearState();
		await rig.again().run();
		expect(snapshot(), "the new tick has compiled").not.toBeNull();
		// What the old pass would write differs from this, so a write of any of it shows.
		setStatus({ ...statusNow(), warnings: [{ code: "MARKER" }], dirty: true, pushPending: true });
		const status = JSON.stringify(statusNow());
		const built = snapshot();
		const calls = { ...rig.calls };
		open();
		await run;
		expect(JSON.stringify(statusNow()), "no warnings and no flags from the old pass").toBe(status);
		expect(snapshot(), "and no swap").toBe(built);
		expect(rig.calls, "nothing is announced").toEqual(calls);
	});

	it("stop() still writes its last status", async () => {
		const { rig, run, open } = await heldRead();
		expect(statusNow().dirty, "the status still says what the mark said").toBe(true);
		rig.tick.stop();
		expect(statusNow().dirty, "stop() wrote the flags as they stand: the pass had taken the mark").toBe(false);
		open();
		await run;
	});

	it("a read that fails after the stop writes nothing", () => stopDuring("read", { failing: true }));
	it("a push that answers after the stop writes nothing", () => stopDuring("push", { failing: false }));
	it("a push that fails after the stop writes nothing", () => stopDuring("push", { failing: true }));
});

describe("the numbers a move hands out", () => {
	/** Rows from `[id, order]` pairs. */
	const list = (...pairs) => pairs.map(([id, order]) => ({ id, name: id, order }));
	const names = (rows) => orderedRows(rows).map((row) => row.id);
	/** The rows as they are stored after these writes. */
	const stored = (rows, ...batches) => {
		const orders = new Map(batches.flat().map((write) => [write.id, write.order]));
		return rows.map((row) => (orders.has(row.id) ? { ...row, order: orders.get(row.id) } : row));
	};
	const written = (writes) => Object.fromEntries(writes.map((write) => [write.id, write.order]));

	it("two moves that get in each other's way write a common row", () => {
		// Anna has the view X, added just now; Ben's page does not have it yet.
		const anna = list(["A", 10], ["B", 20], ["D", 40], ["E", 50], ["X", 60]);
		const ben = list(["A", 10], ["B", 20], ["D", 40], ["E", 50]);
		expect(written(reorderWrites(anna, "X", 2)), "Anna puts X before D").toEqual({ X: 40, D: 50, E: 60 });
		expect(written(reorderWrites(ben, "A", 3)), "Ben moves A to the end").toEqual({ B: 10, D: 20, E: 40, A: 50 });
	});

	it("keeps the gaps between the numbers", () => {
		const rows = list(["a", 5], ["b", 7], ["c", 100], ["d", 101]);
		expect(written(reorderWrites(rows, "c", 1))).toEqual({ c: 7, b: 100 });
	});

	it("renumbers the whole list when two rows share a number or one has none", () => {
		expect(written(reorderWrites(list(["a", 5], ["b", 5], ["c", 40]), "c", 0))).toEqual({ c: 10, a: 20, b: 30 });
		expect(written(reorderWrites([{ id: "a", name: "a" }, { id: "b", name: "b", order: 25 }], "b", 0))).toEqual({ b: 10, a: 20 });
		expect(reorderWrites(list(["a", 5], ["b", 5]), "a", 0), "a move that changes nothing").toEqual([]);
	});

	it("keeps both moves, and every unmoved row, when two moves share no written row", () => {
		/** The list with `key` at `to`, as the person who moves it sees it. */
		const wanted = (rows, key, to) => {
			const ids = names(rows).filter((id) => id !== key);
			ids.splice(to, 0, key);
			return ids;
		};
		const without = (ids, ...gone) => ids.filter((id) => !gone.includes(id));
		/** 5000 pairs of moves, each planned by `plan`, from the same seed. */
		const walk = (plan) => {
			let seed = 0x2b15;
			const states = new Set(); // mulberry32's state: a repeat here would be the generator repeating
			let draws = 0;
			const random = () => {
				seed = (seed + 0x6d2b79f5) | 0;
				states.add(seed);
				draws += 1;
				let t = Math.imul(seed ^ (seed >>> 15), seed | 1);
				t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
				return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
			};
			const upTo = (n) => Math.floor(random() * n);
			const cases = new Set();
			const lost = [];
			for (let run = 0; run < 5000; run++) {
				let order = 0;
				const bens = list(...Array.from({ length: 4 + upTo(4) }, (_, i) => [`r${i}`, (order += random() < 0.75 ? 10 : 20)]));
				// Anna has one view more, added just now, which Ben's page does not have yet.
				const annas = [...bens, ...list(["x", order + 10])];
				const [anna, ben] = [annas, bens].map((rows) => {
					const key = rows[upTo(rows.length)].id;
					const to = upTo(rows.length);
					return { key, to, asked: wanted(rows, key, to), writes: plan(rows, key, to) };
				});
				const common = anna.writes.some((a) => ben.writes.some((b) => a.id === b.id));
				if (!anna.writes.length || !ben.writes.length || common) continue;
				cases.add(JSON.stringify([bens.map((row) => row.order), anna.key, anna.to, ben.key, ben.to]));
				const one = names(stored(stored(annas, anna.writes), ben.writes));
				const other = names(stored(stored(annas, ben.writes), anna.writes));
				expect(one, `run ${run}: the same list in either order`).toEqual(other);
				// Each list without the other person's moved row: it is as this person asked, so no unmoved row changed place either.
				const kept = [without(one, ben.key), without(one, anna.key, "x")];
				const asked = [without(anna.asked, ben.key), without(ben.asked, anna.key)];
				if (JSON.stringify(kept) !== JSON.stringify(asked)) lost.push(run);
			}
			expect(states.size, "the generator did not repeat").toBe(draws);
			return { cases: cases.size, lost };
		};

		const real = walk(reorderWrites);
		console.log(`two moves that share no written row: ${real.cases} different cases`);
		expect(real.lost, "both moves are kept").toEqual([]);
		expect(real.cases, "the run met pairs that share no row").toBeGreaterThan(50);
		// The fault the run has to find: the whole list renumbered 10, 20, 30 on every move.
		const renumber = (rows, key, to) => wanted(rows, key, to).flatMap((id, i) => (rows.find((row) => row.id === id).order === (i + 1) * 10 ? [] : [{ id, order: (i + 1) * 10 }]));
		expect(walk(renumber).lost.length, "the run finds a renumbering move").toBeGreaterThan(0);
	});
});

describe("isCidrText", () => {
	it("answers as parseCidr does", () => {
		for (const [text, ok] of [["10.0.0.0/8", true], ["10.0.10.1", true], ["2001:db8::/32", true], ["10.0.10.1/8", false], ["*", false], ["", false], [null, false], ["fe80::1%eth0", false], ["10.0.10.0/33", false], ["2001:db8::1/32", false], ["x", false]]) {
			expect(isCidrText(text), String(text)).toBe(ok);
			if (ok) expect(parseCidr(text).canonical).toBeTypeOf("string");
			else expect(() => parseCidr(text), String(text)).toThrow(expect.objectContaining({ code: "BAD_CIDR" }));
		}
	});
});

describe("the published package", () => {
	const root = new URL("../", import.meta.url);

	it("lists every folder the manifest and the exports use", () => {
		const folders = new Set([pkg.main, ...Object.values(pkg.exports)].map((target) => target.split("/")).filter((parts) => parts.length > 2).map((parts) => `${parts[1]}/`));
		if (manifest.i18n) folders.add("i18n/");
		if (manifest.records) folders.add("sql/");
		expect([...folders].sort()).toEqual(["i18n/", "sql/", "src/"]);
		for (const folder of folders) {
			const dir = fileURLToPath(new URL(folder, root));
			expect(existsSync(dir) && statSync(dir).isDirectory(), folder).toBe(true);
			expect(pkg.files, folder).toContain(folder);
		}
	});

	it("shows example addresses from 10.0.10.x in the page's empty fields", () => {
		const bundle = readFileSync(fileURLToPath(new URL("i18n/en-us.jsonv", root)), "utf8");
		expect(bundle).toContain('sourcesPlaceholder: "10.0.10.0/24"');
		expect(bundle).toContain('testerAddressPlaceholder: "10.0.10.10"');
	});
});

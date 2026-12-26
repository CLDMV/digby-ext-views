/**
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views-page-blocked-move.test.vitest.mjs
 */

/**
 * @fileoverview A move past a damaged view on the page (CLDMV/digby#156): nothing is written, the list keeps its order
 * and the page names the view. Also while offline.
 */

import { UUID } from "@cldmv/rummage/uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createViewsRig, keydown, names, part, rowOf, shown, until } from "./helpers/views-rig.mjs";

let rig;
/** Write fields into a stored row past every rule. */
const damage = (t, id, fields) => {
	const { data } = t.storage.raw.prepare(`SELECT data FROM store__records WHERE id = ?`).get(id);
	t.storage.raw.prepare(`UPDATE store__records SET data = ? WHERE id = ?`).run(JSON.stringify({ ...JSON.parse(data), ...fields }), id);
};
beforeAll(async () => {
	rig = await createViewsRig({
		boot: false,
		before: async ({ t, apply }) => {
			const ids = {};
			for (const [index, name] of ["alpha", "bravo", "carol", "delta"].entries()) {
				ids[name] = UUID.TB().toString();
				const answer = await apply({ recordType: "view", op: "create", id: ids[name], fields: { name, order: (index + 1) * 10, match: { sources: [`10.0.60.${index + 1}/32`], listeners: [], networks: [] }, recursion: false, internal: false, description: null } });
				if (answer.status !== "applied") throw new Error(`the view ${name} was not created: ${JSON.stringify(answer)}`);
			}
			damage(t, ids.bravo, { match: { sources: "10.0.60.2/32", listeners: [], networks: [] } });
		}
	});
	await until(() => names(rig.page).length === 4);
}, 300_000);
afterAll(() => rig?.close());

const START = ["alpha", "bravo", "carol", "delta"];
const local = () => (shown(part(rig.page, "views-notice-local")) ? part(rig.page, "views-notice-local").textContent : "");
const up = (name) => {
	const handle = rowOf(rig.page, name).querySelector(".hui-sortable__handle");
	handle.focus();
	keydown(handle, "ArrowUp");
};
const stopped = async () => {
	await until(() => local().includes("can't be moved past"));
	expect(local()).toContain('view "bravo" (number 2 in the list) can\'t be moved past until it\'s repaired or deleted');
	expect(rig.outbox()).toEqual([]);
	expect(names(rig.page)).toEqual(START);
	expect(rig.storedOrder()).toEqual(START);
};

describe("a move past a damaged view", () => {
	it("is not made, and the view is named", async () => {
		up("carol");
		await stopped();
		expect(document.querySelector(".hui-sortable__live"), "no move is announced").toBeNull();
	});

	it("that does not touch it works as before, and takes the notice away", async () => {
		up("delta");
		await until(() => rig.storedOrder().join() === "alpha,bravo,delta,carol" && rig.outbox().length === 0);
		expect(rig.storedOrder()).toEqual(["alpha", "bravo", "delta", "carol"]);
		await until(() => local() === "");
		expect(local()).toBe("");
		up("carol");
		await until(() => rig.storedOrder().join() === START.join() && rig.outbox().length === 0);
		await until(() => names(rig.page).join() === START.join());
	});

	it("is stopped offline too", async () => {
		rig.r.setOnline(false);
		up("bravo");
		await stopped();
		rig.r.setOnline(true);
	});

	it("loses its notice once the view is repaired", async () => {
		expect(local()).toContain("can't be moved past");
		const { id } = rig.rows("view").find((row) => row.name === "bravo");
		const answer = await rig.apply({ recordType: "view", op: "update", id, fields: { match: { sources: ["10.0.60.2/32"], listeners: [], networks: [] } } });
		expect(answer.status).toBe("applied");
		await rig.r.catchUp();
		await until(() => local() === "");
		expect(local()).toBe("");
	});
});

/**
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views-page-order-number.test.vitest.mjs
 */

/**
 * @fileoverview Views with orders that can't be used are moved on the page and the server takes the move
 * (CLDMV/digby#150). The damage is written into the store itself, which is the only way there is to get it.
 */

import { UUID } from "@cldmv/rummage/uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createViewsRig, keydown, names, rowOf, until } from "./helpers/views-rig.mjs";

/** [name, the stored order]. Each is a number and no two are the same: a text or a doubled one has the list renumbered without the fix too. */
const ORDERS = [["below", -1], ["sound", 10], ["halved", 70.5], ["over", 1_000_001]];

let rig;
beforeAll(async () => {
	rig = await createViewsRig({
		boot: false,
		before: async ({ t, apply }) => {
			for (const [index, [name, order]] of ORDERS.entries()) {
				const id = UUID.TB().toString();
				const answer = await apply({ recordType: "view", op: "create", id, fields: { name, order: index + 1, match: { sources: [`10.0.60.${index + 1}/32`], listeners: [], networks: [] }, recursion: false, internal: false, description: null } });
				if (answer.status !== "applied") throw new Error(`the view ${name} was not created: ${JSON.stringify(answer)}`);
				const { data } = t.storage.raw.prepare(`SELECT data FROM store__records WHERE id = ?`).get(id);
				t.storage.raw.prepare(`UPDATE store__records SET data = ? WHERE id = ?`).run(JSON.stringify({ ...JSON.parse(data), order }), id);
			}
		}
	});
	await until(() => names(rig.page).includes("over"));
}, 300_000);
afterAll(() => rig?.close());

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

describe("a move in a list with orders that can't be used", () => {
	it("is stored, and every view has a number of its own", async () => {
		const start = names(rig.page);
		const mover = start.at(-1);
		const wanted = [...start.slice(0, -2), mover, start.at(-2)];
		const handle = rowOf(rig.page, mover).querySelector(".hui-sortable__handle");
		handle.focus();
		keydown(handle, "ArrowUp");
		await until(() => same(rig.storedOrder(), wanted) && rig.outbox().length === 0);
		expect(rig.storedOrder()).toEqual(wanted);
		expect(rig.rows("view").map((row) => row.order).sort((a, b) => a - b)).toEqual(start.map((_, i) => (i + 1) * 10));
	});
});

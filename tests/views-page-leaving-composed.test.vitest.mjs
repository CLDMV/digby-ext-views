/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/views-page-leaving-composed.test.vitest.mjs
 *	@Date: 2026-12-25T22:10:04-08:00 (1798265404)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-25T22:10:04-08:00 (1798265404)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview The question with the real command and the real server behind it (CLDMV/digby#113, row C10): the server
 * counts who asks, the page asks before the save, and after it the server names the same address.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { UUID } from "@cldmv/rummage/uuid";
import { createViewsRig, until, names, part } from "./helpers/views-rig.mjs";
import { serverDir } from "./helpers/compose.mjs";
import { question, sentences, answerWith, sheetOpen, save, openEditor } from "./helpers/leaving-rig.mjs";

const fromServer = (file) => import(pathToFileURL(path.join(serverDir, "src", ...file.split("/"))).href);
// the same module instances the composed server runs on (see compose-leaving)
const serverState = await fromServer("lib/state.mjs");
const { askersNow } = await fromServer("lib/askers-now.mjs");
const { parseAddress } = await fromServer("lib/engine/address.mjs");

const ADDRESS = "10.0.10.7";
let rig;

async function settled() {
	const done = rig.t.api.views.compile();
	await rig.t.scheduler.run("digby-ext-views.compile.changed");
	await done;
}

beforeAll(async () => {
	rig = await createViewsRig({
		boot: false,
		before: async ({ t, apply }) => {
			const answer = await apply({ recordType: "view", op: "create", id: UUID.TB().toString(), fields: { name: "home", order: 10, match: { sources: ["10.0.10.0/24"], listeners: [], networks: [] }, recursion: true, internal: true, description: null } });
			if (answer.status !== "applied") throw new Error(`the view home was not created: ${JSON.stringify(answer)}`);
			await t.api.views.compile();
		}
	});
	await until(() => names(rig.page).includes("home"));
	await settled();
}, 300_000);
afterAll(() => rig?.close());

describe("the question, composed", () => {
	it("C10 asks about an address the server counted, and the server names it after Save anyway", async () => {
		const list = askersNow();
		const classified = serverState.current("views").classify(ADDRESS, null);
		expect(classified).toMatchObject({ view: "home", internal: true, recursion: true });
		for (let i = 0; i < 60; i++) list.asked(parseAddress(ADDRESS), null, classified);
		expect(list.strangers()).toEqual([]);

		await openEditor(rig.page, "home");
		part(document, "views-editor-recursion").querySelector("input").click();
		save();
		expect(await until(question), "the page asks").toBeTruthy();
		expect(sentences()).toEqual([`${ADDRESS} asked 60 questions in the last 10 minutes. After this change its view can't look up names on the internet, so they fail for every device behind it.`]);
		answerWith("Save anyway");
		await until(() => !sheetOpen());
		await until(() => rig.rows("view").find((row) => row.name === "home").recursion === false && rig.outbox().length === 0);
		await settled();
		expect(list.strangers().map(({ address, reason }) => ({ address, reason }))).toEqual([{ address: ADDRESS, reason: "recursion" }]);
	});
});

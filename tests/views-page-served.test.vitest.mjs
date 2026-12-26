/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/views-page-served.test.vitest.mjs
 *	@Date: 2026-12-25T22:30:18-08:00 (1798266618)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-25T22:30:18-08:00 (1798266618)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview The page's notices by what the server answers with (CLDMV/digby#159), on the composed host with a stubbed status.
 */

import { UUID } from "@cldmv/rummage/uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createViewsRig, names, notices, part, shown, until } from "./helpers/views-rig.mjs";

const fault = { message: "the store gave up", since: new Date().toISOString(), push: false };
let status = { id: "status", version: 1, served: 1, stuck: null, lastFault: null, push: null };
let rig;
beforeAll(async () => {
	rig = await createViewsRig({ stub: { "views.status": () => ({ ...status }) } });
	await until(() => names(rig.page).length >= 3);
}, 300_000);
afterAll(() => rig?.close());

let writes = 0;
const show = async (next) => {
	status = { ...status, ...next };
	const lan = rig.rows("view").find((row) => row.name === "lan");
	await rig.apply({ recordType: "view", op: "update", id: lan.id, fields: { description: `the office lan ${++writes} ${UUID.TB()}` } });
	await rig.t.scheduler.run("digby-ext-views.compile.changed");
	await rig.r.catchUp();
};

const SERVING = "the previous one is still serving";
const NONE = "doesn't answer any names";
const UNKNOWN = "can't tell whether it still answers";
const said = () => {
	const text = notices(rig.page).join(" ");
	return [SERVING, NONE, UNKNOWN].filter((part) => text.includes(part));
};
const stuckShown = () => shown(part(rig.page, "views-notice-stuck-unknown"));

const stuck = { since: new Date().toISOString() };

// every row gives the whole of what it is about, so that each also runs by itself
describe("the notices after a fault", () => {
	it.each([
		["a server with views", { served: 1, stuck: null, lastFault: fault }, [SERVING], false],
		["a server with none", { served: null, stuck: null, lastFault: fault }, [NONE], false],
		["no answer", { served: "unknown", stuck: null, lastFault: fault }, [UNKNOWN], false],
		["a hung run and no answer", { served: "unknown", stuck, lastFault: fault }, [UNKNOWN], true],
		["all well again", { served: 2, stuck: null, lastFault: null }, [], false]
	])("%s", async (_what, next, expected, hung) => {
		await show(next);
		await until(() => JSON.stringify(said()) === JSON.stringify(expected) && stuckShown() === hung);
		expect(said()).toEqual(expected);
		expect(stuckShown()).toBe(hung);
		if (hung) expect(notices(rig.page).join(" ")).not.toContain("The latest views weren't taken over");
	});
});

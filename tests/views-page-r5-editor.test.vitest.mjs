/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views-page-r5-editor.test.vitest.mjs
 */

/**
 * @fileoverview The editor's two lists and the classify tester (CLDMV/digby#15 §16): a change in one list keeps what is
 * typed in the other, and a run does not leave the last run's answer on screen.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createViewsRig, until, names, part, rowOf, buttonOf, keydown, typeInto } from "./helpers/views-rig.mjs";

let rig;
let runs = 0;
beforeAll(async () => {
	rig = await createViewsRig({
		publicRecursion: true,
		stub: {
			"views.classify": () => {
				if (++runs > 1) throw new Error("refused");
				return { view: "public", matched: { by: "default" }, shadowed: [], recursion: false, internal: false, isLan: false, version: 1 };
			}
		}
	});
	await until(() => names(rig.page).length >= 3);
}, 300_000);
afterAll(() => rig?.close());

const lists = () => [...document.querySelectorAll(".hui-sheet--open .hui-editable-list")];
const addTo = (index, value) => {
	const field = lists()[index].querySelector("input");
	field.focus();
	typeInto(field, value);
	keydown(field, "Enter");
};

describe("the editor's lists", () => {
	it("keep the text typed in one while the other changes", async () => {
		buttonOf(rowOf(rig.page, "public"), "Edit").click();
		await until(() => lists().length === 2);
		typeInto(lists()[0].querySelector("input"), "10.0.10");
		addTo(1, "udp-lab");
		await until(() => lists()[1]?.textContent.includes("udp-lab"));
		expect(lists()[0].querySelector("input").value, "the sources field").toBe("10.0.10");
		typeInto(lists()[1].querySelector("input"), "tcp");
		addTo(0, "10.0.10.0/24");
		await until(() => lists()[0]?.textContent.includes("10.0.10.0/24"));
		expect(lists()[1].querySelector("input").value, "the listeners field").toBe("tcp");
		document.querySelector(".hui-sheet--open").close?.("api");
	});
});

describe("the classify tester", () => {
	it("shows no old answer beside a run that fails", async () => {
		const address = part(rig.page, "views-tester-address");
		typeInto(address.querySelector?.("input") ?? address, "10.0.10.9");
		const run = part(rig.page, "views-tester-run").querySelector("button");
		const result = () => part(rig.page, "views-tester-result").textContent;
		run.click();
		await until(() => result().length > 0);
		expect(result()).toContain("public");
		// A button still busy from the first run ignores the click, so click until the second run starts.
		await until(() => {
			if (runs < 2) run.click();
			return runs === 2;
		});
		expect(runs).toBe(2);
		expect(result()).toBe("");
	});
});

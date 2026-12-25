/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/helpers/views-rig.mjs
 */

/**
 * @fileoverview The page rig with the app's own action handle: the real packages composed on sqlite, the views page
 * mounted, and every command going through rummage's actions client, as in the app (that is what draws a refused or
 * set-aside change on the page). It also gives a row a gate on the writes' answers and a read of the device's outbox,
 * so a row can wait for a real event instead of a delay. One renderer per process, so one setup per test file.
 */

import { composeTestHost, composeTestRenderer, installTestDom } from "@cldmv/rummage/testing";
import { UUID } from "@cldmv/rummage/uuid";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ANN, ACTIONS, serverDir, zonesDir, storeDir, sqliteDir, seedFixture } from "./compose.mjs";
import { orderedRows } from "../../src/view/views/page.mjs";
import { until, names } from "./page-rig.mjs";

export { until, names, shown, part } from "./page-rig.mjs";

const req = createRequire(import.meta.url);
const rummageDir = path.dirname(req.resolve("@cldmv/rummage/package.json"));

/**
 * @param {object} [options]
 * @param {boolean} [options.boot=true] - run the boot job (the seed views and the singleton)
 * @param {(rig: { t: object, apply: Function }) => Promise<void>} [options.before] - set up the store before the page
 * @param {boolean} [options.offline=false] - the device is offline before the page first opens
 * @param {object} [options.stub] - bus commands the page's transport answers itself
 * @param {boolean} [options.publicRecursion] - the setting, stored before the page opens
 */
export async function createViewsRig({ boot = true, before, offline = false, stub = {}, publicRecursion } = {}) {
	const dom = await installTestDom({ url: "http://digby.test/" });
	const t = await composeTestHost({ ext: new URL("../..", import.meta.url), packages: [storeDir, sqliteDir, serverDir, zonesDir], store: "sqlite", app: "digby", actions: ACTIONS, overrides: { "@cldmv/digby-ext-views": { settings: { privateRanges: { default: await seedFixture() } } } } });
	const apply = (mutation) => t.as(ANN).invoke("records.apply", { opId: UUID.TB().toString(), ...mutation });
	if (before) await before({ t, apply });
	if (boot) await t.scheduler.run("digby-ext-views.compile.boot");
	if (publicRecursion !== undefined) await t.storage.settings.set("digby.views", "publicRecursion", publicRecursion);
	const r = await composeTestRenderer(t, { identity: ANN, session: "x", stub });
	if (offline) r.setOnline(false);

	const { createActionsClient } = await import(pathToFileURL(path.join(rummageDir, "src/contract/actions-client.mjs")).href);
	const host = globalThis.host;
	const direct = host.ext.invoke;
	let gate = null;
	let open = null;
	const send = (id, ...args) => (id === "records.apply" && gate ? gate.then(() => direct(id, ...args)) : direct(id, ...args));
	const actions = createActionsClient({ invoke: (id, ...args) => send(id, ...args), subscribe: (f) => host.ext.onEvent(f), net: host.net, storage: null, autoReconcile: false });
	host.ext.invoke = (id, ...args) => actions.invoke([id, ...args], (full) => send(...full));
	host.actions = actions;

	const page = await r.render("views.main");
	const rows = (type) =>
		t.storage.raw
			.prepare(`SELECT id, row_version, data, deleted_at FROM store__records WHERE record_type = ?`)
			.all(type)
			.filter((row) => row.deleted_at === null)
			.map((row) => ({ id: row.id, rowVersion: row.row_version, ...JSON.parse(row.data) }));
	return {
		t,
		r,
		page,
		apply,
		rows,
		/** The stored view names in display order. */
		storedOrder: () => orderedRows(rows("view")).map((row) => row.name),
		/** The device's writes the server has not yet accepted. */
		outbox: () => (r.local.sqlite.prepare(`SELECT name FROM sqlite_master WHERE name = 'data_outbox'`).get() ? r.local.sqlite.prepare(`SELECT op_id FROM data_outbox`).all() : []),
		/** Hold every write's answer until the returned function is called. */
		hold() {
			gate = new Promise((ok) => (open = ok));
			return () => {
				gate = null;
				open();
			};
		},
		async close() {
			open?.(); // a row that failed while holding the writes must not hang the teardown
			await r?.dispose();
			await t?.close();
			await dom?.uninstall();
		}
	};
}

/** Four views and no default, public recursion off: `bravo` recurses, so it is refused as the default. */
export async function fourViews({ t, apply }) {
	for (const [name, recursion, order, source] of [["alpha", false, 10, "10.0.10.0/26"], ["bravo", true, 20, "10.0.10.64/26"], ["carol", false, 30, "10.0.10.128/26"], ["delta", false, 40, "10.0.10.192/27"]]) {
		// `bravo` can only be created with the switch on. It is set after `alpha`, so that the first create is made at once,
		// before the pass activation schedules can seed its own views.
		if (name === "bravo") await t.storage.settings.set("digby.views", "publicRecursion", true);
		const answer = await apply({ recordType: "view", op: "create", id: UUID.TB().toString(), fields: { name, order, match: { sources: [source], listeners: [], networks: [] }, recursion, internal: false, description: null } });
		if (answer.status !== "applied") throw new Error(`the view ${name} was not created: ${JSON.stringify(answer)}`);
	}
	await t.storage.settings.set("digby.views", "publicRecursion", false);
	await t.api.views.compile();
}

/** The row (li) that lists a view. */
export const rowOf = (page, name) => [...page.querySelectorAll(".views-row__name")].find((n) => n.textContent.trim() === name)?.closest("li");

/** The button with this text under an element. */
export const buttonOf = (root, text) => [...root.querySelectorAll("button")].find((b) => b.textContent.trim() === text);

export const keydown = (el, key) => el.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));

export const typeInto = (el, value) => {
	el.value = value;
	el.dispatchEvent(new window.Event("input", { bubbles: true }));
};

/** The default picker's parts. */
export const pickerControl = (page) => page.querySelector("[data-testid='views-default-picker'] .hui-select__control, [data-testid='views-default-picker'] [role='combobox']");
export const pickerText = (page) => (pickerControl(page)?.textContent ?? "").trim();
export const pickerOff = (page) => !!page.querySelector("[data-testid='views-default-picker'] .hui-select--disabled");
export const makeDefaultButtons = (page) => names(page).map((name) => buttonOf(rowOf(page, name), "Make default"));

/** Choose a view in the default picker. */
export async function pick(page, name) {
	pickerControl(page).click();
	const option = await until(() => [...document.querySelectorAll("[role='option']")].find((n) => n.textContent.trim() === name));
	if (!option) throw new Error(`the picker offers no ${name}`);
	option.click();
}

/** The texts of the notices on screen. */
export const notices = (page) => [...page.querySelectorAll(".hui-notice")].filter((n) => !n.hasAttribute("hidden")).map((n) => n.textContent.trim());

/** The record banner's text, "" while it shows none. */
export const bannerText = (page) => page.querySelector(".hui-record-banner:not([hidden])")?.textContent ?? "";

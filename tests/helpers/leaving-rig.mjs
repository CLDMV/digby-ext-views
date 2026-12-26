/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/helpers/leaving-rig.mjs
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
 * @fileoverview What the rows about the question before a save share (CLDMV/digby#113): a stand-in for the `views.leaving`
 * command, whose answer a row decides and can hold back, and the parts of the question and of the editor.
 */

import { buttonOf, names, part, rowOf, typeInto, keydown, until } from "./views-rig.mjs";

/** One busy address as `views.leaving` answers it: by default one that would stand outside afterwards. */
export const entry = (address, asked = 60, after = { view: "public", internal: false, recursion: false }) => ({
	address,
	listener: null,
	asked,
	before: { view: "home", internal: true, recursion: true },
	after
});

/**
 * The stand-in: `stub` goes to the rig, `asked` holds every change the page asked about since the last `say`, and `say` sets
 * how the next ones are answered.
 */
export function standIn() {
	let answer = () => [];
	const asked = [];
	return {
		asked,
		stub: {
			"views.leaving": (change) => {
				asked.push(change);
				return answer(change);
			}
		},
		say(fn) {
			answer = fn;
			asked.length = 0;
		}
	};
}

/** An answer the row gives when it wants to. */
export function held() {
	let give;
	const answer = new Promise((ok) => (give = ok));
	return { answer, give };
}

/** Let what has been answered reach the page. */
export async function delivered() {
	for (let i = 0; i < 20; i++) await new Promise((ok) => setImmediate(ok));
}

export const question = () => document.querySelector(".modal");
export const sentences = () => [...(question()?.querySelectorAll("p") ?? [])].map((p) => p.textContent);
export const answerWith = (label) => [...document.querySelectorAll(".modal button")].find((button) => button.textContent.trim() === label).click();

export const sheetOpen = () => document.querySelector(".hui-sheet--open");
/** A save the editor is still working on. */
export const saving = () => !!sheetOpen()?.querySelector("[aria-busy='true']");
export const save = () => sheetOpen().querySelector(".hui-sheet__save").click();

const inputIn = (node) => (node.matches("input") ? node : node.querySelector("input"));
export const description = () => inputIn(part(document, "views-editor-description"));

export async function openEditor(page, name) {
	await until(() => !sheetOpen());
	buttonOf(rowOf(page, name), "Edit").click();
	await until(() => sheetOpen() && part(document, "views-editor-description"));
	return sheetOpen();
}

/** A new view in the editor, filled in and not yet saved. */
export async function newView(page, name, source) {
	await until(() => !sheetOpen());
	buttonOf(page, "Add view").click();
	await until(() => sheetOpen() && part(document, "views-editor-name"));
	typeInto(inputIn(part(document, "views-editor-name")), name);
	const sources = await until(() => part(document, "views-editor-sources")?.querySelector("input"));
	sources.focus();
	typeInto(sources, source);
	keydown(sources, "Enter");
	await until(() => part(document, "views-editor-sources").textContent.includes(source));
}

export const viewNamed = (rig, name) => rig.rows("view").find((row) => row.name === name);
export const listed = (rig) => names(rig.page);

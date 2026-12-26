/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/views-page-leaving.test.vitest.mjs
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
 * @fileoverview The editor asks before it saves (CLDMV/digby#113): the question, what each answer to it does, and a save
 * that is never held up when the question has no answer. Rows C1, C2, C3, C5, C6, C7 and C9 of the brief.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createViewsRig, fourViews, until, names, notices, typeInto } from "./helpers/views-rig.mjs";
import { entry, standIn, held, delivered, question, sentences, answerWith, sheetOpen, saving, save, description, openEditor, newView, viewNamed, notifications, reopen, WHY_UNSAVED } from "./helpers/leaving-rig.mjs";

const server = standIn();
let rig;
let notified;
beforeAll(async () => {
	rig = await createViewsRig({ boot: false, before: fourViews, stub: server.stub });
	await until(() => names(rig.page).length === 4);
	notified = notifications(rig);
}, 300_000);
afterAll(() => rig?.close());

const UNCHECKED = "Couldn't check whether any device would lose its names.";
const OUTSIDE = (address, asked) => `${address} asked ${asked} questions in the last 10 minutes. After this change it counts as a stranger, and names on the internet fail for every device behind it.`;

const alpha = () => viewNamed(rig, "alpha");
/** What the store holds of alpha, and what the device still has to send. */
const stored = () => ({ rowVersion: alpha().rowVersion, description: alpha().description, unsent: rig.outbox().length });
const written = (text) => until(() => alpha().description === text && rig.outbox().length === 0);

/** Open alpha's editor, type a description and press Save. */
async function saveDescription(text) {
	await openEditor(rig.page, "alpha");
	typeInto(description(), text);
	save();
}

/** A save that goes through with no question. */
async function savedUnasked(text) {
	await saveDescription(text);
	expect(await until(() => !sheetOpen()), "the editor closes").toBeTruthy();
	expect(question()).toBe(null);
}

describe("the question before a save in the editor", () => {
	it("C1 names the address and how much it asked, and Cancel writes nothing and keeps what was typed", async () => {
		const before = stored();
		server.say(() => [entry("10.0.10.1")]);
		await saveDescription("the rooms");
		await until(question);
		expect(sentences()).toEqual([OUTSIDE("10.0.10.1", 60)]);
		expect(question().textContent).toContain("Some devices would lose their names");
		expect(server.asked).toEqual([{ type: "view", op: "update", id: alpha().id, fields: { description: "the rooms" } }]);
		expect(stored(), "nothing is written while the question is open").toEqual(before);
		answerWith("Cancel");
		await until(() => !question() && !saving());
		expect(stored()).toEqual(before);
		expect(sheetOpen()).toBeTruthy();
		expect(description().value).toBe("the rooms");
		expect(description().closest("[inert]"), "and takes typing again").toBe(null);
	});

	it("C2 writes once after Save anyway", async () => {
		const before = alpha().rowVersion;
		server.say(() => [entry("10.0.10.1")]);
		save();
		await until(question);
		answerWith("Save anyway");
		await until(() => !sheetOpen());
		await written("the rooms");
		expect(alpha().rowVersion).toBe(before + 1);
		expect(server.asked.length).toBe(1);
		expect(question()).toBe(null);
	});

	it("C3 asks nothing when nobody is named", async () => {
		server.say(() => []);
		await savedUnasked("upstairs");
		await written("upstairs");
		expect(alpha().description).toBe("upstairs");
		expect(server.asked.length).toBe(1);
		expect(notices(rig.page)).not.toContain(UNCHECKED);
	});

	it("does not ask about a save that writes nothing", async () => {
		const before = stored();
		server.say(() => [entry("10.0.10.1")]);
		await openEditor(rig.page, "alpha");
		save();
		expect(await until(() => !sheetOpen())).toBeTruthy();
		expect(server.asked).toEqual([]);
		expect(stored()).toEqual(before);
	});

	it("asks about a new view as it is written", async () => {
		server.say(() => []);
		await newView(rig.page, "echo", "10.0.10.224/27");
		save();
		await until(() => !sheetOpen());
		await until(() => viewNamed(rig, "echo") && rig.outbox().length === 0);
		const { match, recursion, internal } = viewNamed(rig, "echo");
		expect(server.asked).toMatchObject([{ type: "view", op: "create", fields: { name: "echo", match, recursion, internal } }]);
	});

	it("C9 says each case its own way, names three addresses and counts the rest", async () => {
		server.say(() => [
			entry("10.0.10.1", 51),
			entry("10.0.10.2", 70, { view: "alpha", internal: true, recursion: false }),
			entry("10.0.10.3", 80, { view: "public", internal: false, recursion: true }),
			entry("10.0.10.4"),
			entry("10.0.10.5"),
			entry("10.0.10.1", 90)
		]);
		await saveDescription("the hall");
		await until(question);
		expect(sentences()).toEqual([
			OUTSIDE("10.0.10.1", 90),
			"10.0.10.2 asked 70 questions in the last 10 minutes. After this change its view can't look up names on the internet, so they fail for every device behind it.",
			"10.0.10.3 asked 80 questions in the last 10 minutes. After this change it counts as a stranger: it can ask less at once and sees no private names.",
			"and 2 more"
		]);
		answerWith("Cancel");
		await until(() => !question() && !saving());
		await reopen(rig); // the page goes with its editor, so that the next row starts clean
	});

	it("C9 has a title of its own when everybody named keeps their names", async () => {
		server.say(() => [entry("10.0.10.3", 80, { view: "public", internal: false, recursion: true })]);
		await saveDescription("the attic");
		await until(question);
		expect(question().textContent).toContain("Some devices would count as strangers");
		expect(question().textContent).not.toContain("Some devices would lose their names");
		answerWith("Cancel");
		await until(() => !question() && !saving());
		await reopen(rig);
	});
});

describe("a question with no answer", () => {
	it("C5 offline, saves at once and says nothing about the check", async () => {
		server.say(() => [entry("10.0.10.1")]);
		rig.r.setOnline(false);
		await savedUnasked("offline");
		expect(server.asked).toEqual([]);
		expect(rig.outbox().length).toBeGreaterThan(0);
		expect(notices(rig.page)).not.toContain(UNCHECKED);
		rig.r.setOnline(true);
		await written("offline");
		expect(alpha().description).toBe("offline");
	});

	it("C5 when the command fails, saves and says it couldn't check, until a check works again", async () => {
		server.say(() => {
			throw new Error("refused");
		});
		await savedUnasked("refused");
		await written("refused");
		expect(alpha().description).toBe("refused");
		expect(notices(rig.page)).toContain(UNCHECKED);
		server.say(() => []);
		await savedUnasked("checked");
		await written("checked");
		expect(notices(rig.page)).not.toContain(UNCHECKED);
	});

	it("C5 for somebody who isn't an administrator, saves and says nothing about the check", async () => {
		server.say(() => {
			throw Object.assign(new Error("for administrators"), { code: "PERMISSION_DENIED" });
		});
		await savedUnasked("no administrator");
		await written("no administrator");
		expect(alpha().description).toBe("no administrator");
		expect(server.asked.length).toBe(1);
		expect(notices(rig.page)).not.toContain(UNCHECKED);
	});

	it("C5 when no answer comes, saves all the same, and an answer after that changes nothing", async () => {
		const late = held();
		server.say(() => late.answer);
		await savedUnasked("slow");
		await written("slow");
		expect(alpha().description).toBe("slow");
		expect(notices(rig.page)).toContain(UNCHECKED);
		const after = stored();
		late.give([entry("10.0.10.1")]);
		await delivered();
		expect(question()).toBe(null);
		expect(stored()).toEqual(after);
	});

	it("C6 asks once and writes once however often Save is pressed", async () => {
		const before = alpha().rowVersion;
		const slow = held();
		server.say(() => slow.answer);
		await saveDescription("twice");
		save();
		expect(description().closest("[inert]"), "the form takes nothing in while it asks").toBeTruthy();
		slow.give([entry("10.0.10.1")]);
		await until(question);
		save();
		await delivered();
		expect(server.asked.length).toBe(1);
		expect(document.querySelectorAll(".modal").length).toBe(1);
		answerWith("Save anyway");
		await until(() => !sheetOpen());
		await written("twice");
		expect(alpha().rowVersion).toBe(before + 1);
		expect(question()).toBe(null);
	});
});

describe("a page that is left before the save is through", () => {
	/** Press Save, leave the page while the server is asked, and only then let `answer` come. */
	async function leaveWhileAsking(text, answer) {
		notified.length = 0;
		const slow = held();
		server.say(() => slow.answer.then(answer));
		await saveDescription(text);
		await until(() => server.asked.length === 1);
		expect(server.asked.length, "the save is being asked about").toBe(1);
		rig.r.unmount(rig.page);
		slow.give();
		await delivered();
		expect(question(), "nobody is there to be asked").toBe(null);
	}
	beforeEach(async () => {
		if (!rig.page.isConnected) await reopen(rig);
	});

	it("C7 writes once when nobody is named", async () => {
		const before = alpha().rowVersion;
		await leaveWhileAsking("left, nobody named", () => []);
		await written("left, nobody named");
		expect(alpha()).toMatchObject({ description: "left, nobody named", rowVersion: before + 1 });
		expect(notified).toEqual([]);
	});

	it("C7 writes once when the check fails", async () => {
		const before = alpha().rowVersion;
		await leaveWhileAsking("left, not checked", () => {
			throw new Error("refused");
		});
		await written("left, not checked");
		expect(alpha()).toMatchObject({ description: "left, not checked", rowVersion: before + 1 });
		expect(notified).toEqual([]);
	});

	it("C7 writes nothing when devices are named, and a notification says so without an address", async () => {
		const before = stored();
		await leaveWhileAsking("left, devices named", () => [entry("10.0.10.1")]);
		expect(stored()).toEqual(before);
		expect(notified).toMatchObject([{ level: "warn", title: "The view “alpha” wasn't saved", message: WHY_UNSAVED }]);
		expect(JSON.stringify(notified)).not.toContain("10.0.10.1");
	});

	it("C7 still takes the answer to a question that was open already", async () => {
		const before = alpha().rowVersion;
		notified.length = 0;
		server.say(() => [entry("10.0.10.1")]);
		await saveDescription("left, asked before");
		expect(await until(question), "the page asks").toBeTruthy();
		rig.r.unmount(rig.page);
		answerWith("Save anyway");
		await written("left, asked before");
		expect(alpha()).toMatchObject({ description: "left, asked before", rowVersion: before + 1 });
		expect(question()).toBe(null);
		expect(notified).toEqual([]);
	});
});

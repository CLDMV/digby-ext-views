/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/views/names.test.vitest.mjs
 *	@Date: 2026-12-01T03:55:19-08:00 (1796126119)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-20T15:09:30-08:00 (1797808170)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview The view-name grammar at its edges (CLDMV/digby#15 §2.5, §17.5): 1 and 32 characters, a trailing
 * hyphen, uppercase, digit first; `all` reserved; `(fallback)` failing. The grammar itself ADMITS `all` — the
 * reserved rule is VR-3's, in rules.mjs — so this suite pins the regex and the two constants the rules and zones'
 * copies go by.
 */

import { describe, expect, it } from "vitest";
import { FALLBACK_VIEW_NAME, isViewName, RESERVED_VIEW_NAME, VIEW_NAME } from "../../src/lib/names.mjs";

describe("the view-name grammar (§2.5)", () => {
	it("accepts one character", () => {
		expect(isViewName("a")).toBe(true);
	});

	it("accepts 32 characters — the grammar's ceiling", () => {
		expect(isViewName("a".repeat(32))).toBe(true);
	});

	it("refuses 33 characters", () => {
		expect(isViewName("a".repeat(33))).toBe(false);
	});

	it("refuses a trailing hyphen", () => {
		expect(isViewName("lan-")).toBe(false);
	});

	it("accepts an interior hyphen", () => {
		expect(isViewName("udp-lan")).toBe(true);
	});

	it("refuses uppercase — refused, never folded (VR-2)", () => {
		expect(isViewName("LAN")).toBe(false);
		expect(isViewName("Lan")).toBe(false);
	});

	it("refuses a digit first", () => {
		expect(isViewName("1lan")).toBe(false);
	});

	it("accepts a digit after the first letter", () => {
		expect(isViewName("l2")).toBe(true);
	});

	it("refuses a leading hyphen and other punctuation", () => {
		expect(isViewName("-lan")).toBe(false);
		expect(isViewName("lan.dns")).toBe(false);
		expect(isViewName("")).toBe(false);
	});

	it("refuses a non-string", () => {
		expect(isViewName(undefined)).toBe(false);
		expect(isViewName(42)).toBe(false);
		expect(isViewName(null)).toBe(false);
	});

	it("the regex is exported unchanged, for zones' copies to be reviewed against", () => {
		expect(VIEW_NAME.source).toBe("^[a-z](?:[a-z0-9-]{0,30}[a-z0-9])?$");
	});

	it("all is the reserved name — the grammar admits it, VR-3 refuses it", () => {
		expect(RESERVED_VIEW_NAME).toBe("all");
		expect(isViewName("all")).toBe(true); // the grammar passes it; the RULE refuses it
	});

	it("(fallback) fails the grammar, so no record can ever take FALLBACK_VIEW's name", () => {
		expect(FALLBACK_VIEW_NAME).toBe("(fallback)");
		expect(isViewName(FALLBACK_VIEW_NAME)).toBe(false);
	});
});

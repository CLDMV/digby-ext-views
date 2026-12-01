/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/views/page-imports.test.vitest.mjs
 */

/**
 * @fileoverview The views page's import rules (CLDMV/digby#15 §2.5, §16): the page and its pure helper import the
 * grammar and the cidr lib through literal /src/ paths and the host-owned `@cldmv/rummage/browser` for lit-html —
 * never `rules.mjs` (the UI validates inline, the write validates on the record path) and never another
 * `@cldmv/rummage` subpath (the renderer import rule). The DOM wiring itself cannot run in the pod harness (no
 * browser); what the harness runs is this static guard plus the pure module's suite.
 */

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/** The file's CODE: block comments, line comments and strings-within-comments stripped, so a doc comment naming a
 * rule or the V5b plan is not read as the code carrying it. */
const codeOf = (text) => text
	.replace(/\/\*[\s\S]*?\*\//g, "")
	.split("\n")
	.map((line) => line.replace(/(^|\s)\/\/.*$/, "$1"))
	.join("\n");

describe("the views page's imports (§2.5)", () => {
	for (const file of ["src/view/views/main.mjs", "src/view/views/warnings.mjs"]) {
		it(`${file} imports no rules.mjs and no @cldmv/rummage subpath but /browser`, () => {
			const text = codeOf(readFileSync(path.join(root, file), "utf8"));
			expect(text).not.toMatch(/rules\.mjs/);
			const imports = [...text.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]);
			for (const spec of imports) {
				if (spec === "@cldmv/rummage/browser") continue;
				expect(spec, `${file} imports ${spec}`).toMatch(/^(\.\.?\/|node:)/);
			}
		});
	}

	it("main.mjs carries no delete action at all (V5b brings the delete dialog; a list row's entry remove is not a view delete)", () => {
		const text = codeOf(readFileSync(path.join(root, "src/view/views/main.mjs"), "utf8"));
		expect(text).not.toMatch(/views\.remove|deleteView|delete dialog/i);
	});
});

/**
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/catch-sites.test.vitest.mjs
 *	@Date: 2026-12-01T00:00:00-08:00
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-01T00:00:00-08:00
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview The views gate over src/'s catches (CLDMV/digby#15 §9.3 / §17.7): every catch either ALWAYS throws
 * (the simple rethrow shape — `throw toAnswer(err)` at a boundary qualifies, the syntax is a throw) or sits under an
 * explicit `// catch-exempt: <reason>` comment whose site is pinned in EXEMPT below. The checker
 * (`tests/helpers/catch-sites.mjs`) is zones' checker with the allowlist-gate machinery emptied (views' catches have
 * no parse allowlist to gate on); it parses every .mjs under src/ with Vite's exported `parseAst` — never a regex —
 * and collects every try/catch handler, every `.catch(fn)` and every `.then(ok, fn)` rejection handler however they
 * are written, plus every try whose `finally` returns, breaks or continues. The four exemptions are §9.3's own list.
 */

import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { checkSource, collectExempts, listSources } from "./helpers/catch-sites.mjs";

const SRC = fileURLToPath(new URL("../src", import.meta.url));
const files = listSources(SRC);

/**
 * The pinned exemption list — every `// catch-exempt:` comment src/ may carry, as file + function + the reason's own
 * words (§9.3's four, with the tick's exemption covering its two sites: the run's rejection handler and the push
 * handler, both "a fault, a refused seed, a failed push → status, backoff"). A new exemption must be added HERE and
 * reviewed.
 */
const EXEMPT = [
	{ file: "tick.mjs", fn: "run", label: "the tick's rejection handler (§9.3, exemption 1) — a fault (a rejected read, a refused seed, a failed push) keeps the last good snapshot serving, re-marks dirty, records the fault and sets the 5 s backoff." },
	{ file: "compile-run.mjs", fn: "compileViews", label: "the stored-row skip (§9.3, exemption 3) — a stored row that fails its shape rules is skipped with a BAD_STORED_VIEW warning and the rest of the views still compile." },
	{ file: "check.mjs", fn: "checkViews", label: "the stored-row skip (§9.3, exemption 3) — a stored row that fails its shape rules is skipped with a BAD_STORED_VIEW warning and the rest of the views still compile." },
	{ file: "cidr.mjs", fn: "isCidrText", label: "the parser-refusal probe (§9.3 kind 4's family) — an unparseable source text is a reported field message, never a fault; the predicate exists to tell the two apart without a try/catch at every call site." },
	{ file: "cidr.mjs", fn: "parsePrivateTable", label: "the private-range entry skip (§9.3, exemption 4) — a table entry the parser refuses is skipped with a BAD_PRIVATE_RANGE warning and the rest of the table parses." },
	{ file: "main.mjs", fn: "readStatus", label: "the page's status read (§9.3 kind 5) — a failed read renders the failure: the last drawn state stands (never reset to defaults) and a neutral \"status unavailable\" notice shows; the next watch tick re-reads." },
	{ file: "main.mjs", fn: "setDefault", label: "a refused default write renders on the picker's record banner (the singleton's recordId below) — the banner IS the failure shown; the flow continues so the next pick still runs." },
	{ file: "main.mjs", fn: "setDefault", label: "the same banner rendering for an refused update — the singleton's banner shows the reason." },
	{ file: "main.mjs", fn: "moveRow", label: "a refused move renders on the moved row's record banner (the row's recordHost above) — the banner IS the failure shown; the chain stays alive so a later drag still runs." },
	{ file: "main.mjs", fn: "runTester", label: "the tester's read (§9.3 kind 5) — a refused classify renders in the result slot as the answer the person running it sees." },
	{ file: "main.mjs", fn: "saveDraft", label: "the editor's write (§9.3 kind 5) — a refused save renders its reason above the sheet's footer and the form keeps (the record pattern)." },
	{ file: "main.mjs", fn: "render", label: "the page's first paint (§9.3 kind 5) — a failed read renders the failure: the drawn state stands, the \"status unavailable\" notice shows and the reason is logged; the next watch tick repaints." }
];

describe("the catch-sites gate (§9.3, §17.7)", () => {
	it("every catch in src/ always throws or carries a pinned catch-exempt reason", () => {
		const violations = [];
		for (const file of files) {
			const out = checkSource(path.basename(file), readFileSync(file, "utf8"), path.dirname(file));
			violations.push(...out.violations);
		}
		expect(violations).toEqual([]);
	});

	it("the pinned exemption list is exactly the exemptions src/ carries", () => {
		const found = collectExempts(files).map((entry) => ({ file: entry.file, fn: entry.fn, label: entry.label }));
		// Exact match on file + function + the whole reason: an unreviewed edit to a reason fails here. Both sides
		// are sorted (the helper walks files alphabetically; the pin keeps the §9.3 order).
		const key = (entry) => `${entry.file}|${entry.fn}|${entry.label}`;
		expect([...found].sort((a, b) => (key(a) < key(b) ? -1 : 1))).toEqual([...EXEMPT].sort((a, b) => (key(a) < key(b) ? -1 : 1)));
	});

	it("the checker's own shapes: an always-throw passes, a bare catch fails, a punctuation-only reason fails", () => {
		const passing = checkSource("a.mjs", "export function f() {\n\ttry {\n\t\tg();\n\t} catch (err) {\n\t\tthrow err;\n\t}\n}\n");
		expect(passing.violations).toEqual([]);
		const bare = checkSource("b.mjs", "export function f() {\n\ttry {\n\t\tg();\n\t} catch (err) {\n\t\tconsole.log(err);\n\t}\n}\n");
		expect(bare.violations).toHaveLength(1);
		const punct = checkSource("c.mjs", "export function f() {\n\t// catch-exempt: - - -\n\ttry {\n\t\tg();\n\t} catch (err) {\n\t\tconsole.log(err);\n\t}\n}\n");
		expect(punct.violations).toHaveLength(1);
	});

	it("a finally that returns is flagged whatever the handler does", () => {
		const out = checkSource("d.mjs", "export function f() {\n\ttry {\n\t\tg();\n\t} catch (err) {\n\t\tthrow err;\n\t} finally {\n\t\treturn 1;\n\t}\n}\n");
		expect(out.violations).toHaveLength(1);
	});
});

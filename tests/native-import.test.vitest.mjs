/**
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/native-import.test.vitest.mjs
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
 * @fileoverview The native-load guard (the V1–V3 r2 review's N1): every `src/lib/*.mjs` must import in PLAIN Node
 * — vitest turns a missing named import into `undefined`, so a dangling export only explodes when the libraries
 * are loaded natively (`node --input-type=module -e "await import(...)"`, exit 0). Also the import-graph walk (N2):
 * `check.mjs` is what the UI runs (§16), so its static import graph must never reach `rules.mjs` (which imports
 * the host's answer helper, §2.5) or any `@cldmv/rummage/*` module.
 */

import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import { createRequire } from "node:module";

/** Vite's `parseAst` — the same resolution the regex guard uses: this package's graph, else vitest's own
 * node_modules (vite is vitest's dependency, not this package's). */
const req = createRequire(import.meta.url);
let parseAst;
try {
	({ parseAst } = await import("vite"));
} catch {
	const viteEntry = req.resolve("vite", { paths: [path.dirname(req.resolve("vitest/package.json"))] });
	({ parseAst } = await import(pathToFileURL(viteEntry).href));
}

const LIB_DIR = fileURLToPath(new URL("../src/lib", import.meta.url));
const SRC_DIR = fileURLToPath(new URL("../src", import.meta.url));

/** Run one native import in a child Node; answers { code, stderr }. */
function nativeImport(file) {
	const spec = pathToFileURL(file).href;
	try {
		execFileSync(process.execPath, ["--input-type=module", "--eval", `await import(${JSON.stringify(spec)});`], {
			encoding: "utf8",
			stdio: ["ignore", "pipe", "pipe"]
		});
		return { code: 0, stderr: "" };
	} catch (err) {
		return { code: err.status ?? 1, stderr: String(err.stderr ?? err.message) };
	}
}

describe("the libraries load natively (N1)", () => {
	for (const file of readdirSync(LIB_DIR).filter((name) => name.endsWith(".mjs")).sort()) {
		it(`src/lib/${file} imports in plain node`, () => {
			const out = nativeImport(path.join(LIB_DIR, file));
			expect(out.code, `native import failed:\n${out.stderr}`).toBe(0);
		});
	}
});

/** The static import specifiers of one module, PARSED (the r2 review's should-fix: the old regex missed
 * `import "x"`, any `import()` not at line start, and told nothing about node:/bare specifiers). Vite's
 * `parseAst` walks the module: every `import`/`export … from` declaration's source and every dynamic
 * `import("literal")`. */
function importSpecifiers(file) {
	const specifiers = [];
	const walk = (node) => {
		if (!node || typeof node !== "object") return;
		if (node.type === "ImportDeclaration" || node.type === "ExportNamedDeclaration" || node.type === "ExportAllDeclaration") {
			if (node.source?.value != null) specifiers.push(String(node.source.value));
		}
		if (node.type === "ImportExpression" && node.source?.type === "Literal" && node.source.value != null) {
			specifiers.push(String(node.source.value));
		}
		for (const key of Object.keys(node)) {
			if (key === "type" || key === "start" || key === "end") continue;
			const value = node[key];
			if (value && typeof value === "object") walk(value);
			else if (Array.isArray(value)) for (const item of value) if (item && typeof item === "object") walk(item);
		}
	};
	walk(parseAst(readFileSync(file, "utf8")));
	return specifiers;
}

/** The import graph's VIOLATIONS for one module: a `@cldmv/*` specifier other than the browser surface, any
 * `node:` builtin, and any bare (non-relative) specifier — the page's graph must be views' own files plus
 * @cldmv/rummage/browser, nothing else (N2, §2.5). */
function violationsOf(specifiers) {
	return specifiers.filter((specifier) => {
		if (specifier === "@cldmv/rummage/browser") return false;
		if (specifier.startsWith("@cldmv/")) return true;
		if (specifier.startsWith("node:")) return true;
		if (specifier.startsWith("./") || specifier.startsWith("../")) return false;
		return true; // a bare specifier (a package import) is off the page's graph
	});
}

describe("the views page's import graph (N2, from src/view/views/main.mjs)", () => {
	it("the page's static import graph reaches only views' own pure libs and @cldmv/rummage/browser", () => {
		const seen = new Set();
		const stack = [path.join(SRC_DIR, "view", "views", "main.mjs")];
		const reached = [];
		while (stack.length > 0) {
			const file = stack.pop();
			if (seen.has(file)) continue;
			seen.add(file);
			for (const specifier of importSpecifiers(file)) {
				if (violationsOf([specifier]).length > 0) reached.push(`${file} → ${specifier}`);
				if (specifier.endsWith("rules.mjs")) reached.push(`${file} → ${specifier}`);
				if (specifier.startsWith(".")) {
					const resolved = path.resolve(path.dirname(file), specifier);
					if (resolved.startsWith(SRC_DIR) && !seen.has(resolved)) stack.push(resolved);
				}
			}
		}
		expect(reached, reached.join("\n")).toEqual([]);
	});
});

describe("check.mjs is host-free (N2)", () => {
	it("check.mjs's static import graph never reaches rules.mjs or @cldmv/rummage/*", () => {
		const seen = new Set();
		const stack = [path.join(SRC_DIR, "lib", "check.mjs")];
		const reached = [];
		while (stack.length > 0) {
			const file = stack.pop();
			if (seen.has(file)) continue;
			seen.add(file);
			for (const specifier of importSpecifiers(file)) {
				if (specifier.startsWith("@cldmv/rummage")) reached.push(`${file} → ${specifier}`);
				if (specifier.endsWith("rules.mjs")) reached.push(`${file} → ${specifier}`);
				if (specifier.startsWith(".")) {
					const resolved = path.resolve(path.dirname(file), specifier);
					if (resolved.startsWith(SRC_DIR) && !seen.has(resolved)) stack.push(resolved);
				}
			}
		}
		expect(reached, `check.mjs's import graph reaches the host:\n${reached.join("\n")}`).toEqual([]);
	});

	it("the walk is honest — rules.mjs's own graph DOES reach @cldmv/rummage", () => {
		const source = readFileSync(path.join(SRC_DIR, "lib", "rules.mjs"), "utf8");
		expect(importSpecifiers(path.join(SRC_DIR, "lib", "rules.mjs"))).toContain("@cldmv/rummage/answer");
		expect(source.length).toBeGreaterThan(0);
	});
});

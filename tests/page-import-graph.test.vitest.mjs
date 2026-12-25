/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /tests/page-import-graph.test.vitest.mjs
 */

/**
 * @fileoverview The views page's import graph (CLDMV/digby#15 §2.5, N2): from `src/view/views/main.mjs` the static
 * graph reaches only views' own pure files and `@cldmv/rummage/browser` — no other package, no `node:` builtin and
 * never `rules.mjs`. The walk PARSES every module (Vite's `parseAst`): every `import`/`export … from` source and
 * every `import()` — and a dynamic import whose specifier is not a literal is a violation too, since the walk
 * cannot follow it.
 */

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import path from "node:path";

const req = createRequire(import.meta.url);
let parseAst;
try {
	({ parseAst } = await import("vite"));
} catch {
	const viteEntry = req.resolve("vite", { paths: [path.dirname(req.resolve("vitest/package.json"))] });
	({ parseAst } = await import(pathToFileURL(viteEntry).href));
}

const SRC_DIR = fileURLToPath(new URL("../src", import.meta.url));

/** The specifiers of one module, parsed; a non-literal `import(expr)` is reported as `<dynamic>`. */
function importSpecifiers(source) {
	const specifiers = [];
	const walk = (node) => {
		if (!node || typeof node !== "object") return;
		if (Array.isArray(node)) {
			for (const item of node) walk(item);
			return;
		}
		if (node.type === "ImportDeclaration" || node.type === "ExportNamedDeclaration" || node.type === "ExportAllDeclaration") {
			if (node.source?.value != null) specifiers.push(String(node.source.value));
		}
		if (node.type === "ImportExpression") {
			specifiers.push(node.source?.type === "Literal" && node.source.value != null ? String(node.source.value) : "<dynamic>");
		}
		for (const key of Object.keys(node)) {
			if (key === "type" || key === "start" || key === "end") continue;
			walk(node[key]);
		}
	};
	walk(parseAst(source));
	return specifiers;
}

/** The specifiers the page's graph must not contain. */
function violationsOf(specifiers) {
	return specifiers.filter((specifier) => {
		if (specifier === "@cldmv/rummage/browser") return false;
		if (specifier === "<dynamic>") return true;
		if (specifier.endsWith("rules.mjs")) return true;
		if (specifier.startsWith("./") || specifier.startsWith("../")) return false;
		return true; // another package, a node: builtin or any bare specifier is off the page's graph
	});
}

describe("the views page's import graph (N2, from src/view/views/main.mjs)", () => {
	it("the page's static import graph reaches only views' own pure files and @cldmv/rummage/browser", () => {
		const seen = new Set();
		const stack = [path.join(SRC_DIR, "view", "views", "main.mjs")];
		const reached = [];
		while (stack.length > 0) {
			const file = stack.pop();
			if (seen.has(file)) continue;
			seen.add(file);
			for (const specifier of importSpecifiers(readFileSync(file, "utf8"))) {
				if (violationsOf([specifier]).length > 0) reached.push(`${file} → ${specifier}`);
				if (specifier.startsWith(".")) {
					const resolved = path.resolve(path.dirname(file), specifier);
					if (resolved.startsWith(SRC_DIR) && !seen.has(resolved)) stack.push(resolved);
				}
			}
		}
		expect(reached, reached.join("\n")).toEqual([]);
	});

	it("the walk's own shapes: a literal, a side-effect import and a non-literal import() are all seen", () => {
		const source = 'import "a"; import b from "b"; export * from "c"; const x = await import("d"); const y = await import(name);';
		expect(importSpecifiers(source)).toEqual(["a", "b", "c", "d", "<dynamic>"]);
		expect(violationsOf(["<dynamic>", "./x.mjs", "@cldmv/rummage/browser", "node:fs", "../lib/rules.mjs"])).toEqual(["<dynamic>", "node:fs", "../lib/rules.mjs"]);
	});
});

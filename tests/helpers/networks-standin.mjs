/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/helpers/networks-standin.mjs
 *	@Date: 2026-12-23T23:47:26-08:00 (1798098446)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-23T23:47:26-08:00 (1798098446)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview A stand-in for an extension that asks views something (CLDMV/digby#19). `networks` does not exist yet, so
 * the suite writes a minimal extension under a given package name, with three leaves that pass one call on each to views.
 * The call runs as that package, which is what `callers` in views' manifest grants or refuses.
 *
 * Written fresh into a scratch dir; the caller removes it when the host is done. `RUNTIME_IMPORT`/`linkRuntime` put the
 * framework runtime where the generated leaves' import resolves.
 */

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { RUNTIME_IMPORT, linkRuntime, scratchDir } from "@cldmv/rummage/testing";

/** A leaf that passes one call on to views. */
const leaf = (name, parameter) => `import { self } from ${RUNTIME_IMPORT};\n\nexport default async function ${name}(${parameter}) {\n\treturn self.views.${name}(${parameter});\n}\n`;

/**
 * Build the stand-in under a fresh scratch dir and return its directory (a `composeTestHost` `packages` entry).
 * @param {string} packageName - `@cldmv/digby-ext-<slug>`; its leaves mount at `<slug>`
 * @returns {string}
 */
export function writeStandin(packageName) {
	const slug = packageName.slice("@cldmv/digby-ext-".length);
	const dir = scratchDir(`${slug}-standin-`);
	linkRuntime(dir);
	const files = {
		"package.json": JSON.stringify({ name: packageName, version: "0.0.1", type: "module", private: true, main: `./src/api/${slug}/${slug}.mjs` }, null, "\t") + "\n",
		"rummage.manifest.mjs": `export default {\n\tprotocol: { version: "1.0" },\n\ti18n: { prefix: "${slug}" }\n};\n`,
		[`src/api/${slug}/${slug}.mjs`]: "export function activate() {}\n\nexport function deactivate() {}\n",
		[`src/api/${slug}/classify.mjs`]: leaf("classify", "what"),
		[`src/api/${slug}/snapshot.mjs`]: leaf("snapshot", ""),
		[`src/api/${slug}/removed.mjs`]: leaf("removed", "names")
	};
	for (const [rel, body] of Object.entries(files)) {
		mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
		writeFileSync(path.join(dir, rel), body);
	}
	return dir;
}

/**
 * Remove a stand-in built by {@link writeStandin}.
 * @param {string} dir
 */
export function removeStandin(dir) {
	rmSync(dir, { recursive: true, force: true });
}

/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/helpers/machines-standin.mjs
 *	@Date: 2026-12-24T01:31:41-08:00 (1798104701)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-24T01:31:41-08:00 (1798104701)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview A stand-in for an extension that reads the views list (CLDMV/digby#22). `machines` does not exist yet, so
 * the suite writes a minimal extension under a given package name: the stand-in of `networks-standin.mjs` with a fourth
 * leaf, which passes `list` on to views. The call runs as that package, which is what `callers` grants or refuses.
 */

import { writeFileSync } from "node:fs";
import path from "node:path";
import { RUNTIME_IMPORT } from "@cldmv/rummage/testing";
import { writeStandin as writeAsking, removeStandin } from "./networks-standin.mjs";

/**
 * Build the stand-in under a fresh scratch dir and return its directory (a `composeTestHost` `packages` entry).
 * @param {string} packageName - `@cldmv/digby-ext-<slug>`; its leaves mount at `<slug>`
 * @returns {string}
 */
export function writeStandin(packageName) {
	const slug = packageName.slice("@cldmv/digby-ext-".length);
	const dir = writeAsking(packageName);
	writeFileSync(path.join(dir, "src", "api", slug, "list.mjs"), `import { self } from ${RUNTIME_IMPORT};\n\nexport default async function list() {\n\treturn self.views.list();\n}\n`);
	return dir;
}

export { removeStandin };

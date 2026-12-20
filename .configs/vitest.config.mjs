/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: .configs/vitest.config.mjs
 *	@Date: 2026-11-22T00:35:46-08:00 (1795336546)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-20T15:09:26-08:00 (1797808166)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
import path from "node:path";

// Anchor the project root to the package directory so include/exclude work no matter what cwd vitest is invoked from.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export default defineConfig({
	root,
	test: {
		include: ["tests/**/*.test.vitest.mjs"],
		exclude: ["node_modules"],
		environment: "node",
		// Inline slothlet and rummage so composed leaves are attributed in coverage (see slothlet docs/TESTING.md).
		server: { deps: { inline: [/@cldmv\/slothlet/, /@cldmv\/rummage/] } },
		testTimeout: 30000,
		reporters: ["dot"],
		coverage: {
			// zones' shared coverage provider block (CLDMV/digby#15 §20.1): the v8 provider with slothlet's instance
			// query kept out of the coverage keys — the code that ran stays the map's source, so a leaf that imports
			// other files keeps its real per-line counts (see rummage docs/testing.md, "Coverage of composed leaves").
			provider: "custom",
			customProviderModule: fileURLToPath(import.meta.resolve("@cldmv/rummage/testing/coverage-provider")),
			include: ["src/**"],
			exclude: ["**/*.json", "**/.gitkeep"],
			reporter: ["text", "html", "json-summary", "json"]
		}
	}
});

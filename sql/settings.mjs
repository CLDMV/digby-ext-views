/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: sql/settings.mjs
 *	@Date: 2026-10-31T21:58:51-07:00 (1793509131)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-20T15:09:28-08:00 (1797808168)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * Settings schema for @cldmv/digby-ext-views. The canonical declaration of every
 * user-controllable + cross-extension-readable setting this extension
 * exposes. Read by the slothlet leaves at src/api/views/settings/*.mjs
 * (which wrap protectedGet/Set/List) and by the host's settings UI.
 *
 * Access policies per key:
 *   omitted / "public"   — any caller reads + writes (default)
 *   "readable"           — any caller reads, only the owner writes
 *   "private"            — only the owner reads + writes
 *   { read, write }      — per-axis booleans or allowlists
 *
 * Defaults live HERE — not as DB rows. A never-set setting returns its
 * declared default at read time. Resetting deletes the row; next read
 * returns the default again.
 *
 * Mirror each entry into manifest.contributes.settings (the VIEW leaf,
 * src/view/views/views.mjs) for back-compat with the legacy
 * settings-pages UI until it switches to reading from the slothlet leaves.
 */

export const settings = {
	// The private-range table (CLDMV/digby#15 §7.1): the app pins the one table (its own private-ranges.json) as
	// this setting's default with userControllable: false — the compile pass and `check` read it at every run.
	// `access: "readable"` because any caller may read it and only this extension writes it (and it never does):
	// without it, an outside caller could store a value that beats the app's pinned default and make every
	// address private. No settings-page control — the app pins it (§13); the shape is validated by the parser
	// (§4.5), capped at 256 entries.
	privateRanges: {
		type: "json",
		default: [],
		access: "readable",
		label: { i18nKey: "views.settings.privateRanges.label" },
		description: { i18nKey: "views.settings.privateRanges.description" }
	},
	// The public-recursion switch (§7.1): an administrator switch on views' settings page. The digby app pins
	// nothing for it, so it stays false — no non-LAN client gets recursion by accident (§3.5).
	publicRecursion: {
		type: "boolean",
		default: false,
		access: "readable",
		label: { i18nKey: "views.settings.publicRecursion.label" },
		description: { i18nKey: "views.settings.publicRecursion.description" },
		category: "security"
	}
};

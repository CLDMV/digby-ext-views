/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: src/lib/errors.mjs
 *	@Date: 2026-12-01T03:55:19-08:00 (1796126119)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-20T15:09:29-08:00 (1797808169)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview The views package's one error type, in the wire's `WireError` style and shaped like zones'
 * `ZoneError` (§15.3). Every refusal the rules, the CIDR parser and the classifier report is a `ViewError` with a
 * stable `code`; nothing else escapes the public functions. `ViewError` extends `Error` directly — a refusal that
 * crosses the composed boundary is recognized by its `code` through `rules.mjs`' `toAnswer`, which maps it to an
 * answer (a plain Error inside a record write is a code fault the journal parks, and a refusal must go back to the
 * caller). The extra context fields (`field`, `view`) say which input or record the refusal is about.
 */

/**
 * The views package's error codes, grouped by the rule that refuses (§15.1). Warnings are NOT here: they are
 * plain `{ code, … }` objects the pass and `check` report, never thrown.
 * @readonly
 * @enum {string}
 */
export const ViewErrorCode = Object.freeze({
	// The name (VR-1, VR-2, VR-3, VR-4, VR-5, VR-19, VR-22, VR-23)
	BAD_NAME: "BAD_NAME", // a create with no name, or a name that is not a string
	RESERVED_NAME: "RESERVED_NAME", // the name is "all" — zones' all-variants key (VR-3)
	NAME_IMMUTABLE: "NAME_IMMUTABLE", // an update changing the name (VR-4; to rename, create + remove)
	NAME_TAKEN: "NAME_TAKEN", // another live view holds the name (VR-5)
	VIEW_LIMIT: "VIEW_LIMIT", // a create when 64 live views exist (VR-19)
	DEFAULT_DELETE: "DEFAULT_DELETE", // the view the singleton names cannot be deleted (VR-22)
	VIEW_IN_USE: "VIEW_IN_USE", // a view zones reference cannot be deleted by a plain delete (VR-23)
	ZONES_UNAVAILABLE: "ZONES_UNAVAILABLE", // a delete while zones is installed but gives no answer (CLDMV/digby#94)
	// The shape (VR-6 .. VR-18, VR-20)
	BAD_ORDER: "BAD_ORDER", // order is not an integer 0..1_000_000 (VR-6)
	BAD_VIEW: "BAD_VIEW", // match is not a plain object, or its arrays are not arrays (VR-7)
	BAD_CIDR: "BAD_CIDR", // a source that neither parses nor is "*" (VR-8; parseCidr)
	BAD_SOURCES: "BAD_SOURCES", // "*" present beside another source (VR-9)
	DUPLICATE_SOURCE: "DUPLICATE_SOURCE", // the same canonical CIDR twice in one view (VR-10)
	BAD_LISTENER: "BAD_LISTENER", // a listener off the grammar, twice, or a non-string passed to classify (VR-11)
	NETWORKS_NOT_YET: "NETWORKS_NOT_YET", // match.networks is slice 4 and must be [] (VR-12)
	BAD_RECURSION: "BAD_RECURSION", // recursion is not a boolean (VR-13)
	BAD_INTERNAL: "BAD_INTERNAL", // internal is not a boolean (VR-14)
	TRANSFERS_NOT_YET: "TRANSFERS_NOT_YET", // transfers is slice 1 and must be false (VR-15)
	BLOCKING_NOT_YET: "BLOCKING_NOT_YET", // blocking is slice 1 and must be null (VR-16)
	BAD_DESCRIPTION: "BAD_DESCRIPTION", // description is neither null nor a clean string of at most 500 (VR-17)
	TOO_MANY: "TOO_MANY", // more than 1,024 sources or 32 listeners per view (VR-18), or the 65,536-entry budget (VR-20)
	// The public-recursion switch (VR-21, DR-4)
	PUBLIC_RECURSION_OFF: "PUBLIC_RECURSION_OFF", // a widening write that leaves the view public-recursive
	// The default singleton (DR-1 .. DR-5)
	BAD_DEFAULT: "BAD_DEFAULT", // the singleton's view is not a string (DR-1)
	DEFAULT_EXISTS: "DEFAULT_EXISTS", // a create when a live singleton exists (DR-2)
	VIEW_NOT_FOUND: "VIEW_NOT_FOUND", // the singleton names no live view (DR-3)
	// Classify
	NOT_COMPILED: "NOT_COMPILED", // classify before the first swap
	BAD_ADDRESS: "BAD_ADDRESS", // a client neither a string nor a 4/16-byte Uint8Array
	// Remove (V4)
	CONFIRM_REQUIRED: "CONFIRM_REQUIRED" // remove without confirm: true (remove step 3)
});

/**
 * Throw a {@link ViewError}. A small helper so the refusal paths stay one line (§15.3 names `refuse` beside the
 * class; the libraries are loaded natively too, where a dangling named import is a SyntaxError, not an undefined
 * binding — the r2 review's N1).
 * @param {string} code
 * @param {string} message
 * @param {{ field?: string, view?: string, cause?: unknown }} [context]
 * @returns {never}
 */
export function refuse(code, message, context) {
	throw new ViewError(code, message, context);
}

/**
 * An error raised by the views package (the rules, the CIDR parser, the classifier).
 *
 * @example
 * try { validateViewWrite(mutation, current, by, deps); } catch (err) { if (err instanceof ViewError && err.code === "BAD_CIDR") ... }
 */
export class ViewError extends Error {
	/**
	 * @param {string} code - one of {@link ViewErrorCode}
	 * @param {string} message - a human-readable description
	 * @param {{ field?: string, view?: string, cause?: unknown }} [context] - `field` names the input field the
	 *   refusal is about (the answer's `field`); `view` names the record when the code's own default field would
	 *   name the wrong one; `cause` carries a failure underneath the refusal
	 */
	constructor(code, message, context) {
		super(message, context?.cause !== undefined ? { cause: context.cause } : undefined);
		this.name = "ViewError";
		/** @type {string} one of {@link ViewErrorCode} */
		this.code = code;
		/** @type {string|undefined} the input field the refusal is about */
		this.field = context?.field;
		/** @type {string|undefined} the record the refusal is about, when the code's default field would name the wrong one */
		this.view = context?.view;
	}
}

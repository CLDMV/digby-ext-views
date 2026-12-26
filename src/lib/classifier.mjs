/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: src/lib/classifier.mjs
 *	@Date: 2026-12-01T03:55:20-08:00 (1796126120)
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
 * @fileoverview The compiled classifier (CLDMV/digby#15 §4): pure, browser-safe, no `node:` imports — the
 * fingerprint's `node:crypto` lives in V4's `compile-run.mjs` (§5). `buildClassifier` builds the listener and
 * listener-agnostic tables, resolves every table cell's winner at build time, and freezes a `ResultPair` per entry
 * — `{ lan, wan }`, identical but for `isLan` — so a classify call allocates nothing on the IPv4 path and the same
 * client hits the same frozen object (the parse allocates one small object per call; the lookup itself allocates
 * nothing on the IPv4 path). The lookup (§4.7) merges the two tables' descending prefix-length lists,
 * probing the listener table first at equal length (the listener tiebreak), and falls through to the default
 * view's pair, or `FALLBACK_VIEW`'s when there is no usable default. The build collects the warnings of §4.8 and
 * exports the fingerprint input of §5.
 */

import { contains, key, parseCidr, parseClient } from "./cidr.mjs";
import { ViewError } from "./errors.mjs";
import { compareViews, isAnySources, listOf } from "./limits.mjs";

/** The build's warning messages (§4.8, §15.2's `{ code, …, message }` shape). */
const MESSAGE = {
	SHADOWED_SOURCE: (w) => `"${w.source}" in view "${w.view}" loses an exact tie to "${w.winner}"${w.listener ? ` on listener "${w.listener}"` : ""} — only the winner serves it`,
	REDUNDANT_SOURCE: (w) => `"${w.source}" is inside "${w.covering}" in the same view — it never wins`,
	UNREACHABLE_VIEW: (w) => (w.reason === "NO_SOURCES" ? `the view has no sources and is not the default — it matches nothing` : `every source loses an exact tie — the view matches nothing`),
	IPV6_ONLY_LISTENER: (w) => `the view's sources are all IPv6 — a mapped IPv4 client on its listeners never matches`
};

/** The fallback answer when nothing matches and there is no usable default (§4.6). Its name fails the grammar, so
 * no record can ever take it; `order: Infinity` loses every comparison it could enter. */
export const FALLBACK_VIEW = Object.freeze({ name: "(fallback)", order: Infinity, recursion: false, internal: false, builtin: true });

/** The shared empty length list the lookup merges against (module scope, frozen once). */
const EMPTY = Object.freeze([]);

/**
 * `entryCount(v)` (§4.3): `s × max(1, l)` — `s` is 2 for a `["*"]` list, else the source count (0 when empty); `l`
 * is the listener count. The 65,536-entry budget (VR-20) counts these. A stored list that is not one counts as empty
 * (CLDMV/digby#154): a write adds up every stored view, damaged ones too.
 * @param {{ match?: { sources?: string[], listeners?: string[] } }} v
 * @returns {number}
 */
export function entryCount(v) {
	const sources = listOf(v?.match?.sources);
	const s = isAnySources(sources) ? 2 : sources.length;
	const l = listOf(v?.match?.listeners).length;
	return s * Math.max(1, l);
}

/** One family's tables: the distinct prefix lengths, descending, and a Map per length indexed by the masked key. */
function newFamilyTables(maxLen) {
	return { lengths: [], byLen: new Array(maxLen + 1) };
}

/** Insert one candidate into the table cell for (family, len, key); the cell's winner is resolved when sealed. */
function insert(T, family, len, keyValue, candidate) {
	if (T.byLen[len] === undefined) {
		T.byLen[len] = new Map();
		T.lengths.push(len);
	}
	const cell = T.byLen[len].get(keyValue);
	if (cell === undefined) T.byLen[len].set(keyValue, [candidate]);
	else cell.push(candidate);
}

/** Sort a table's lengths descending, then each cell's candidates by `(order, name)`: the first wins, the rest are
 * its shadowed list. The winner's `ResultPair` is frozen here, once, with the shadowed names in it, and every
 * loser is reported (a SHADOWED_SOURCE is an exact tie lost inside ONE table, §4.8) through `onShadowed`. */
function seal(T, buildPair, onShadowed) {
	T.lengths.sort((a, b) => b - a);
	for (const len of T.lengths) {
		for (const [keyValue, cell] of T.byLen[len]) {
			cell.sort(compareViews);
			const winner = cell[0];
			const losers = cell.slice(1);
			const shadowed = losers.map((loser) => loser.name);
			T.byLen[len].set(keyValue, { winner, pair: buildPair(winner, shadowed) });
			for (const loser of losers) onShadowed(loser, winner);
		}
	}
	return T;
}

/** The `ResultPair` for one entry (§4.6): two frozen objects identical but for `isLan`; for an internal view both
 * slots are the same object, because its clients are LAN whatever their address. */
function pairFor(view, matched, shadowed) {
	const base = {
		view: view.name,
		recursion: view.effectiveRecursion === true,
		internal: view.internal === true,
		matched: Object.freeze({ by: matched.by, source: matched.source ?? null, listener: matched.listener ?? null }),
		shadowed: Object.freeze(shadowed)
	};
	if (view.internal === true) {
		const one = Object.freeze({ ...base, isLan: true });
		return { lan: one, wan: one };
	}
	return { lan: Object.freeze({ ...base, isLan: true }), wan: Object.freeze({ ...base, isLan: false }) };
}

/** The listener table for one listener, created on first use. */
function listenerFamilyTables(listenerTables, listener) {
	let tables = listenerTables.get(listener);
	if (tables === undefined) {
		tables = { 4: newFamilyTables(32), 6: newFamilyTables(128) };
		listenerTables.set(listener, tables);
	}
	return tables;
}

/** The canonical sources of a view, or the two /0 entries the `*` token stands for. The build's inputs are
 * normalized rows — `normalizeStored` refused a bad source before the build saw it — so a parse failure here is a
 * bug and throws, per §6.4 step 8 ("a buildClassifier throw is a bug"). */
function sourcesOf(view) {
	const sources = view.match?.sources ?? [];
	return sources.map((source) => (source === "*" ? [{ family: 4, value: 0, length: 0, canonical: "*" }, { family: 6, value: 0n, length: 0, canonical: "*" }] : [parseCidr(source)])).flat();
}

/**
 * Build the classifier (§4.4): pure over the normalized rows (each carrying its `effectiveRecursion`) and the
 * parsed private table (§4.5). Returns `{ classify, warnings, entries }`; the tables are reachable only through
 * the closure and the returned object is frozen.
 * @param {{ views: object[], defaultName: string|null, privateTable: object[] }} input
 * @returns {{ classify: (client: string|Uint8Array, listener?: string|null) => object, warnings: object[], entries: number }}
 */
export function buildClassifier({ views, defaultName, privateTable }) {
	const all = Array.isArray(views) ? views : [];
	const defaultNameOrNull = defaultName ?? null;
	const listenerTables = new Map();
	const agnostic = { 4: newFamilyTables(32), 6: newFamilyTables(128) };
	const warnings = [];
	let entries = 0;

	// The tables: one entry per listener × source for views with listeners, one per source for views without (§4.4).
	/** Per view name: how many cells it entered, and how many of them it lost. */
	const cells = new Map();
	const enter = (name) => cells.set(name, { inserted: (cells.get(name)?.inserted ?? 0) + 1, lost: cells.get(name)?.lost ?? 0 });
	const lose = (name) => cells.set(name, { inserted: cells.get(name)?.inserted ?? 0, lost: (cells.get(name)?.lost ?? 0) + 1 });

	for (const view of all) {
		const sources = view.match?.sources ?? [];
		const listeners = view.match?.listeners ?? [];
		for (const parsed of sourcesOf(view)) {
			const targets = listeners.length === 0 ? [null] : listeners;
			for (const listener of targets) {
				const tables = listener === null ? agnostic : listenerFamilyTables(listenerTables, listener);
				const canonical = parsed.canonical;
				insert(tables[parsed.family], parsed.family, parsed.length, key(parsed, parsed.length), { name: view.name, order: view.order ?? 0, view, source: canonical, listener });
				entries += 1;
				enter(view.name);
			}
		}
	}
	// The winners are known: seal each table (its pairs built per entry, with the listener the view filtered on
	// where there is one), then warn every losing candidate — a SHADOWED_SOURCE is an exact tie lost inside ONE
	// table (§4.8). A listener view beating a listener-agnostic view on the same CIDR is the designed tiebreak and
	// is not warned: the two tables never meet here.
	const shadowSeen = new Set();
	const shadowed = (loser, winner, listener) => {
		lose(loser.name);
		const warning = { code: "SHADOWED_SOURCE", view: loser.name, source: loser.source, winner: winner.name, ...(listener !== null ? { listener } : {}) };
		// A `*` view ties in BOTH families' cells; the two warnings are identical, so one is kept (the r1 review's nit).
		const dedupeKey = JSON.stringify(warning);
		if (shadowSeen.has(dedupeKey)) return;
		shadowSeen.add(dedupeKey);
		warning.message = MESSAGE.SHADOWED_SOURCE(warning);
		warnings.push(warning);
	};
	for (const [listener, tables] of listenerTables) {
		for (const family of [4, 6]) {
			seal(
				tables[family],
				(winner, names) => pairFor(winner.view, { by: "source", source: winner.source, listener }, names),
				(loser, winner) => shadowed(loser, winner, listener)
			);
		}
	}
	for (const family of [4, 6]) {
		seal(
			agnostic[family],
			(winner, names) => pairFor(winner.view, { by: "source", source: winner.source, listener: null }, names),
			(loser, winner) => shadowed(loser, winner, null)
		);
	}

	// REDUNDANT_SOURCE (§4.8): a CIDR nested inside another CIDR of the same view.
	for (const view of all) {
		const sources = view.match?.sources ?? [];
		const parsed = sources.map((source) => (source === "*" ? null : parseCidr(source)));
		for (let i = 0; i < parsed.length; i++) {
			if (parsed[i] === null) continue;
			for (let j = 0; j < parsed.length; j++) {
				if (i === j || parsed[j] === null) continue;
				if (contains(parsed[j], parsed[i])) {
					const warning = { code: "REDUNDANT_SOURCE", view: view.name, source: sources[i], covering: sources[j] };
					warning.message = MESSAGE.REDUNDANT_SOURCE(warning);
					warnings.push(warning);
					break;
				}
			}
		}
	}

	// UNREACHABLE_VIEW (§4.8): a non-default view with empty sources (NO_SOURCES), or one whose every entry lost
	// an exact tie in its table (ALL_SHADOWED). The default view is never NO_SOURCES — empty sources are its
	// normal state.
	for (const view of all) {
		const sources = view.match?.sources ?? [];
		if (sources.length === 0) {
			if (view.name !== defaultNameOrNull) {
				const warning = { code: "UNREACHABLE_VIEW", view: view.name, reason: "NO_SOURCES" };
				warning.message = MESSAGE.UNREACHABLE_VIEW(warning);
				warnings.push(warning);
			}
			continue;
		}
		const record = cells.get(view.name);
		if (record && record.inserted > 0 && record.lost >= record.inserted) {
			const warning = { code: "UNREACHABLE_VIEW", view: view.name, reason: "ALL_SHADOWED" };
			warning.message = MESSAGE.UNREACHABLE_VIEW(warning);
			warnings.push(warning);
		}
	}

	// IPV6_ONLY_LISTENER (§4.8): a view with listeners whose sources are all IPv6 — it never matches a mapped IPv4
	// client arriving on a dual-stack listener, because a mapped client classifies as IPv4.
	for (const view of all) {
		const sources = view.match?.sources ?? [];
		const listeners = view.match?.listeners ?? [];
		if (listeners.length > 0 && sources.length > 0 && sources.every((source) => source !== "*" && parseCidr(source).family === 6)) {
			const warning = { code: "IPV6_ONLY_LISTENER", view: view.name };
			warning.message = MESSAGE.IPV6_ONLY_LISTENER(warning);
			warnings.push(warning);
		}
	}

	// The private table (§4.4): one FamilyTables whose values are true, used only by isPrivate.
	const privateTables = { 4: newFamilyTables(32), 6: newFamilyTables(128) };
	for (const entry of privateTable ?? []) {
		insert(privateTables[entry.family], entry.family, entry.length, key(entry, entry.length), true);
	}
	seal(privateTables[4], () => null, () => {}); // a no-op: parsePrivateTable de-duplicates, but a hand-built table may not
	seal(privateTables[6], () => null, () => {});

	/** Is the client inside the private table? At most D_p masked-key probes (§4.7). */
	function isPrivate(a) {
		const T = privateTables[a.family];
		for (const len of T.lengths) {
			if (T.byLen[len].get(key(a, len))) return true;
		}
		return false;
	}

	// The default view's fall-through pair, or the fallback's when there is no usable default (§4.6).
	const defaultView = defaultNameOrNull !== null ? all.find((v) => v.name === defaultNameOrNull) : undefined;
	const fallthrough = defaultView ? pairFor(defaultView, { by: "default" }, []) : pairFor(FALLBACK_VIEW, { by: "fallback" }, []);

	/**
	 * Classify one client (§4.7).
	 * @param {string|Uint8Array} client
	 * @param {string|null|undefined} listener
	 * @returns {object} the frozen result
	 * @throws {ViewError} `BAD_ADDRESS` for a client that is not an address, `BAD_LISTENER` for a non-string listener
	 */
	function classify(client, listener) {
		const a = parseClient(client); // throws ViewError BAD_ADDRESS
		if (listener !== null && listener !== undefined && typeof listener !== "string") {
			throw new ViewError("BAD_LISTENER", "the listener is a name or null", { field: "listener" });
		}
		const t1 = listener == null ? undefined : listenerTables.get(listener)?.[a.family];
		const t2 = agnostic[a.family];
		const lan = isPrivate(a);
		const L1 = t1?.lengths ?? EMPTY;
		const L2 = t2.lengths;
		let i = 0;
		let j = 0;
		while (i < L1.length || j < L2.length) {
			// Merge the two descending length lists; at equal length the listener table is probed first.
			const len = Math.max(L1[i] ?? -1, L2[j] ?? -1);
			if (L1[i] === len) {
				const cell = t1.byLen[len].get(key(a, len));
				if (cell) return lan ? cell.pair.lan : cell.pair.wan;
				i++;
			}
			if (L2[j] === len) {
				const cell = t2.byLen[len].get(key(a, len));
				if (cell) return lan ? cell.pair.lan : cell.pair.wan;
				j++;
			}
		}
		return lan ? fallthrough.lan : fallthrough.wan;
	}

	return Object.freeze({ classify, warnings: Object.freeze(warnings), entries });
}

/**
 * The fingerprint input (§5): the exact list `compile-run.mjs` hashes — the default view's name or null, the
 * canonical sorted private-table entries that survived parsing, and per surviving view sorted by name
 * `[name, order, effectiveRecursion, internal, sorted canonical sources (or ["*"]), sorted listeners]`.
 * @param {string|null} defaultName
 * @param {object[]} views - the surviving normalized rows, each with its `effectiveRecursion`
 * @param {object[]} privateEntries - the parsed private table
 * @returns {Array}
 */
export function fingerprintInput(defaultName, views, privateEntries) {
	const all = Array.isArray(views) ? views : [];
	const sortedViews = [...all].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
	return [
		defaultName ?? null,
		[...(privateEntries ?? [])].map((entry) => entry.canonical).sort(),
		...sortedViews.map((view) => {
			const sources = view.match?.sources ?? [];
			return [
				view.name,
				view.order,
				view.effectiveRecursion === true,
				view.internal === true,
				[...sources].sort(),
				[...(view.match?.listeners ?? [])].sort()
			];
		})
	];
}

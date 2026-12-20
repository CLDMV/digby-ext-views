/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: tests/helpers/reference.mjs
 *	@Date: 2026-12-01T03:55:20-08:00 (1796126120)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-20T15:09:30-08:00 (1797808170)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview The property test's reference classifier (CLDMV/digby#15 §17.5): it shares NO code with `src/` —
 * its own parser (only the forms the generator emits: dotted IPv4, full-form IPv6 groups, the `::ffff:` mapped
 * form, `::`), bit-mask containment, and a sort by `(-length, listenerHit, order, name)` with `*` as both /0s and
 * empty sources matching nothing. It answers `{ view, isLan }` or null for a client it cannot parse.
 */

/** Parse a dotted IPv4 or null. */
function parse4(text) {
	const parts = text.split(".");
	if (parts.length !== 4) return null;
	let value = 0;
	for (const part of parts) {
		if (!/^[0-9]{1,3}$/.test(part) || Number(part) > 255) return null;
		value = value * 256 + Number(part);
	}
	return value;
}

/** Parse the IPv6 forms the generator and the fixture emit: full 8-group text, `::`-compressed text (at most one
 * `::`, standing for at least one zero group), the mapped `::ffff:` forms, and `::` alone. The compression handling
 * is written here from the RFC — the reference shares no code with `src/`, and a compressed source it cannot parse
 * makes LAN-by-address disagree with a correct classifier (the r2 review's N3). */
function parse6(text) {
	if (text === "::") return 0n;
	const mapped = text.match(/^::ffff:(.+)$/);
	if (mapped) {
		const tailText = mapped[1];
		let tail = 0n;
		if (tailText.includes(".")) {
			const v4 = parse4(tailText);
			if (v4 === null) return null;
			tail = BigInt(v4);
		} else {
			const groups = tailText.split(":");
			if (groups.length > 4 || groups.some((group) => !/^[0-9a-fA-F]{1,4}$/.test(group))) return null;
			for (const group of groups) tail = (tail << 16n) | BigInt(parseInt(group, 16));
		}
		return (0xffffn << 32n) | tail;
	}
	if (text.includes(":::")) return null;
	const halves = text.split("::");
	if (halves.length > 2) return null;
	const groupsOf = (side) => (side === undefined || side.length === 0 ? [] : side.split(":"));
	const left = groupsOf(halves[0]);
	const right = groupsOf(halves[1]);
	const groups = [...left, ...right];
	for (const group of groups) {
		if (!/^[0-9a-fA-F]{1,4}$/.test(group)) return null;
	}
	const missing = 8 - groups.length;
	if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
	let value = 0n;
	for (const group of left) value = (value << 16n) | BigInt(parseInt(group, 16));
	value <<= BigInt(missing * 16);
	for (const group of right) value = (value << 16n) | BigInt(parseInt(group, 16));
	return value;
}

/** Parse a client: a string (with an optional %zone stripped; mapped becomes IPv4) or a 4/16-byte Uint8Array. */
export function parseClientReference(input) {
	if (typeof input === "string") {
		const text = input.includes("%") ? input.slice(0, input.indexOf("%")) : input;
		if (text.includes(":")) {
			const value = parse6(text);
			if (value === null) return null;
			if (value >> 32n === 0xffffn) return { family: 4, value: Number(value & 0xffffffffn) };
			return { family: 6, value };
		}
		const value = parse4(text);
		return value === null ? null : { family: 4, value };
	}
	if (input instanceof Uint8Array) {
		if (input.length === 4) return { family: 4, value: input[0] * 16777216 + input[1] * 65536 + input[2] * 256 + input[3] };
		if (input.length === 16) {
			let value = 0n;
			for (const byte of input) value = (value << 8n) | BigInt(byte);
			if (value >> 32n === 0xffffn) return { family: 4, value: Number(value & 0xffffffffn) };
			return { family: 6, value };
		}
	}
	return null;
}

/** Parse a source the generator emits: "*", "0.0.0.0/0", "::/0", a dotted CIDR, a full-form IPv6 CIDR, or the
 * mapped form. Returns { family, value, length } or null. */
export function parseSourceReference(text) {
	if (text === "*") return { family: 4, value: 0, length: 0, any: true };
	if (text === "0.0.0.0/0") return { family: 4, value: 0, length: 0 };
	if (text === "::/0") return { family: 6, value: 0n, length: 0 };
	const slash = text.lastIndexOf("/");
	const addr = slash === -1 ? text : text.slice(0, slash);
	const length = slash === -1 ? null : Number(text.slice(slash + 1));
	if (addr.includes(":")) {
		const value = parse6(addr);
		if (value === null) return null;
		if (value >> 32n === 0xffffn && length !== null && length >= 96) {
			return { family: 4, value: Number(value & 0xffffffffn), length: length - 96 };
		}
		return { family: 6, value, length: length ?? 128 };
	}
	const value = parse4(addr);
	if (value === null) return null;
	return { family: 4, value, length: length ?? 32 };
}

/** Does the source contain the client? Bit-mask containment, computed independently of src/. */
function contains(source, client) {
	if (source.family !== client.family) return false;
	const bits = client.family === 4 ? 32n : 128n;
	const shift = bits - BigInt(source.length);
	const clientValue = BigInt(client.value);
	const sourceValue = BigInt(source.value);
	if (shift <= 0n) return clientValue === sourceValue;
	return (clientValue >> shift) === (sourceValue >> shift);
}

/**
 * The reference classify: the winner is the matching view with the lowest key `(-length, listenerHit, order, name)`;
 * nothing matching falls to the default, then the fallback.
 * @param {{ views: object[], defaultName: string|null, privateRanges: string[] }} config
 * @param {string|Uint8Array} client
 * @param {string|null} listener
 * @returns {{ view: string, isLan: boolean }|null} null when the client does not parse
 */
export function referenceClassify(config, client, listener) {
	const a = parseClientReference(client);
	if (a === null) return null;
	// The private table: every range that contains the client makes it LAN by address.
	const isPrivate = config.privateRanges.some((text) => {
		const range = parseSourceReference(text);
		return range !== null && contains(range, a);
	});
	const candidates = [];
	for (const view of config.views) {
		const sources = view.match?.sources ?? [];
		if (sources.length === 0) continue; // empty sources match nothing
		let best = -1;
		for (const text of sources) {
			const source = parseSourceReference(text);
			if (source === null) continue;
			const matchesAny = source.any === true || contains({ ...source, any: undefined }, a);
			if (!matchesAny) continue;
			if (source.length > best) best = source.length;
		}
		if (best < 0) continue;
		const listeners = view.match?.listeners ?? [];
		if (listeners.length > 0 && (listener == null || !listeners.includes(listener))) continue;
		candidates.push({ view, length: best, listenerHit: listeners.includes(listener) ? 0 : 1 });
	}
	candidates.sort((x, y) => (y.length - x.length) || (x.listenerHit - y.listenerHit) || (x.view.order - y.view.order) || (x.view.name < y.view.name ? -1 : 1));
	const winner = candidates[0]?.view ?? config.views.find((v) => v.name === config.defaultName) ?? null;
	if (winner === null) return { view: "(fallback)", isLan: isPrivate };
	return { view: winner.name, isLan: isPrivate || winner.internal === true };
}

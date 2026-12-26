/**
 *
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: src/view/views/main.mjs
 *	@Date: 2026-10-31T21:58:51-07:00 (1793509131)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-12-20T15:09:29-08:00 (1797808169)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /src/view/views/main.mjs
 */

/**
 * @fileoverview The views page (CLDMV/digby#15 §16, rebuilt by the r2 review): the ordered list, the editor with live
 * warnings, the default picker and the classify tester. Every control is a `ui.*` primitive and every primitive slot
 * takes NODES (a lit template inside a node slot renders as [object Object] — the r2 review's must-fix 3); the page
 * assembles them with plain DOM, so no lit is needed at all. Every label a primitive stringifies is resolved through
 * the composed i18n (`mount.i18n.t`) or the primitive's own `*Key` option — never a raw key, never an English
 * literal. The read path is §8.3's: both record types are registered with sources over `views.list`, then the page
 * `query`s before it `watch`es, and every watch rides `mount.subscriptions` (CLDMV/rummage#277). The editor is the
 * sheet's record pattern (`view` + `edit`, `recordId` for the banner); the default picker's `select` is built once
 * and updated with `setOptions`/`setValue`; the stateless lists rebuild inside held containers; the page patches in
 * place — the sortable's row content Nodes are cached by id:rowVersion and what each row draws, so an unchanged row is re-parented
 * instead of redrawn (the redraw guard). The delete dialog is NOT here — V5b brings it; nothing on this page
 * deletes. The inline validation imports `names.mjs`, `cidr.mjs` and the host-free `check.mjs` through literal /src/
 * paths — never `rules.mjs` (§2.5).
 */

import { orderedRows, reorderWrites, moveBlocker, draftFromRow, changedFields, defaultWrite, noticeState, rowShown, rowKey, splitWarnings, looseWords, listenerOptions, testerFields, editorWarnings, leavingLines, leavingTitle } from "./page.mjs";
import { validateDraft, liveWarnings } from "./warnings.mjs";
import { isAnySources, listOf, nameFault, numberedViews, orderWriteFault, settingsFault } from "../../lib/limits.mjs";
import { isNameTaken } from "../../lib/names.mjs";

/** How long a keystroke waits before the live warnings rebuild (§16). */
const WARN_DEBOUNCE_MS = 300;

/** How long a save waits for the server to say which devices would lose their names. After that it goes ahead. */
const LEAVING_WAIT_MS = 2000;

/** Why the server gives no answer without the page saying so: the app itself says that it is offline, and only an
 * administrator is told about devices, so anybody else has nothing to be told. */
const LEAVING_QUIET = new Set(["offline", "PERMISSION_DENIED"]);

/** Counts the choices of a default view. It outlives the page: a choice still being asked about when somebody leaves must
 * not overwrite the one they make after coming back. */
let choices = 0;

/** The record types are declared ONCE per renderer session (the data facade's own rule — declare types in
 * activate, never per render; the r2 review's nit): a re-register on every open of the page would pile sources. */
let registeredTypes = false;

/**
 * The render leaf, composed at ext.<app>.views.main.render. The second argument is the view MOUNT (§ rummage
 * view-mount.mjs): the context's surfaces (ui, data, i18n, ext) plus the mount's subscriptions, signal, onRefresh
 * and redraw — the watches go through mount.subscriptions so a page refresh re-reads them and they die with the view.
 * @param {HTMLElement} host — the shell-provided mount element
 * @param {object} ctx — the extension's own context (captured at activate): the surfaces (ui, data, ext, i18n)
 * @param {object} mount — the view mount (subscriptions, signal, onRefresh — rummage view-mount.mjs)
 */
export function render(host, ctx, mount) {
	// The surfaces come from the CONTEXT (captured at activate — the mount face carries none of them); the mount
	// carries only the lifetime: subscriptions, signal, onRefresh. The closures below (the sources, the watchers,
	// the editor) run after the factory returned, so everything they touch is captured HERE, into locals.
	const ui = ctx.ui;
	const i18n = ctx.i18n;
	const t = (key, params) => i18n.t(`views.${key}`, params);

	// ---- the watched state; every watcher repaints only what changed ----
	let rows = [];
	let rowsSettled = false; // read, or failed to: until then it is not known which warnings name no listed view
	let defaultRow = null;
	let publicRecursion = false;
	let privateRanges = [];
	let status = null;
	let checkWarnings = []; // views.check's answer, for the list's badges and warning counts
	let stoppedBy = null; // the id of the view a refused move's notice names
	let checkForwards = null; // and its forward zones, for the editor
	let defaultPendingId = null; // the first create's minted id, until the watch confirms the singleton (the race fix)
	let editorRefs = null;
	let warnTimer = 0;

	// THE READ PATH (§8.3): the sources over views.list, then query before watch. Without a source the facade
	// answers only this session's own writes and the list is empty forever. The types are declared ONCE per
	// session (guarded above) — never again on a re-render. The transport is the page's own,
	// window.host.ext.invoke, and it is called INSIDE each source (the audit's data layer).
	if (!registeredTypes) {
		ctx.data.register("view", { source: async () => (await globalThis.host.ext.invoke("views.list")).views });
		ctx.data.register("view-default", { source: async () => {
			const answer = await globalThis.host.ext.invoke("views.list");
			return answer.defaultRow ? [answer.defaultRow] : [];
		} });
		registeredTypes = true;
	}

	// The local notice (§9.3 kind 5): every failure keeps its own entry and a later success of the same kind clears
	// it, so a transient failure never stays on screen for the page's life (the r3 review's F3).
	const problems = new Map();
	const raise = (key, text) => {
		problems.delete(key); // re-raised: it moves to the end, so the newest failure's text is the one shown
		problems.set(key, text);
		localNotice.setText(text);
		localNotice.setVisible(true);
	};
	const settle = (key) => {
		problems.delete(key);
		if (problems.size === 0) localNotice.setVisible(false);
		else localNotice.setText([...problems.values()].pop());
	};

	// One apply per type, shared by the first read and the watch: it takes the fresh answer, clears the part's own
	// failure and repaints only what the type feeds.
	const applyRows = (next) => {
		rows = numberedViews(next); // one made offline shows where the server will put it
		settle("read:view");
		rowsSettled = true;
		paintList();
		paintLoose();
		paintDefault(); // a view added later reaches the picker (the r2 review's Q5)
		paintTester(); // and the tester's listener set may have changed with it
		editorRefs?.recheck(); // an open editor says whether its row can be used
		// The named view has been repaired or deleted.
		if (stoppedBy && !rows.some((row) => row.id === stoppedBy && orderWriteFault(row))) settle("move");
	};
	const applyDefault = (next) => {
		defaultRow = Array.isArray(next) ? next[0] ?? null : null;
		if (defaultRow) defaultPendingId = null; // the singleton is confirmed — an empty tick keeps the minted id
		settle("read:default");
		paintDefault();
		paintList(); // the default badge follows the singleton (the r2 review's Q4)
	};
	// THE STATE TYPES (§8.2, §8.3): each announcement carries the fresh read, patched in place — NO re-read after a
	// write: the write's own record watch repaints, and the server announces when the pass has consumed it.
	const applyStatus = (next) => {
		status = Array.isArray(next) ? next[0] ?? null : next ?? null;
		statusNotice.setVisible(false);
		paintStatus();
	};
	const applyCheck = (next) => {
		const row = Array.isArray(next) ? next[0] ?? null : next ?? null;
		checkWarnings = Array.isArray(row?.warnings) ? row.warnings : [];
		checkForwards = row?.forwards;
		checkNotice.setVisible(false);
		paintList(); // the warning counts and the suppressed badge follow the check
		paintLoose();
		editorRefs?.recheck(); // what the check says of zones is part of an open editor's warnings
	};

	const readText = (part, err) => t("readFailed", { part: t(`part.${part}`), code: err?.code ?? "UNKNOWN" });

	// Nothing is listed then, so every warning of a view is shown above the list.
	const failRows = (err) => {
		raise("read:view", readText("views", err));
		rowsSettled = true;
		paintLoose();
	};

	const applySettings = (next) => {
		if (!next?.length) return raise("read:settings", readText("settings", { code: "offline" })); // offline and never read: both rows always exist
		for (const row of next) {
			if (row?.key === "publicRecursion") publicRecursion = row.value === true;
			if (row?.key === "privateRanges") privateRanges = row.value;
		}
		settle("read:settings");
		editorRefs?.recheck(); // an open editor judged its draft by the settings before these
	};

	// §8.3: query BEFORE watch — the watch never fires on subscribe, so the first paint needs the query's answer.
	// Each type reads and paints on its own (the r3 review's F2): one failed read leaves the others drawn, and only
	// its own part says it failed.
	const pull = async () => {
		const reads = [
			{ type: "view", apply: applyRows, fail: failRows },
			{ type: "view-default", apply: applyDefault, fail: (err) => raise("read:default", readText("default", err)) },
			{ type: "view-status", apply: applyStatus, fail: () => statusNotice.setVisible(true) },
			{ type: "view-check", apply: applyCheck, fail: () => checkNotice.setVisible(true) },
			{ type: "host.settings", scopeId: "digby.views", apply: applySettings, fail: (err) => raise("read:settings", readText("settings", err)) }
		];
		// Each read is applied the moment it answers: a slow or failed one holds nothing else back.
		const land = async (read) => {
			const [result] = await Promise.allSettled([ctx.data.query(read.type, { scopeId: read.scopeId ?? "" })]);
			if (result.status === "fulfilled") read.apply(result.value);
			else read.fail(result.reason);
		};
		const outcomes = await Promise.allSettled(reads.map(land));
		// The parts whose read failed still get their first paint (empty): the tester and the picker are drawn.
		const paints = await Promise.allSettled([paintTester, paintDefault, paintList, paintStatus].map(async (paint) => paint()));
		// A paint that threw is not a failed read: it shows here, after every part had its turn, until the list draws again.
		if ([...outcomes, ...paints].some((outcome) => outcome.status === "rejected")) raise("paint", t("paintFailed"));
	};

	mount.subscriptions.push(
		ctx.data.watch("view", { scopeId: "" }, applyRows),
		ctx.data.watch("view-default", { scopeId: "" }, applyDefault),
		ctx.data.watch("view-status", { scopeId: "" }, applyStatus),
		ctx.data.watch("view-check", { scopeId: "" }, applyCheck),
		// The settings scope is the package's own: digby.views (the r2 review's P5 — "views" is no extension). The
		// values ride RAW: parsePrivateTable reports NOT_A_LIST itself, so no coercion here hides a bad table.
		ctx.data.watch("host.settings", { scopeId: "digby.views" }, applySettings)
	);

	// ---- the page skeleton: header, notices, status, list, picker, tester ----
	const root = document.createElement("div");
	root.className = "hui-page views-view";
	host.appendChild(root);

	const faultNotice = ui.notice({ textKey: "views.lastFaultNotice", tone: "warn" });
	const pushNotice = ui.notice({ textKey: "views.pushNotice", tone: "warn" });
	const servedNotices = { none: ui.notice({ textKey: "views.noneNotice", tone: "warn" }), unknown: ui.notice({ textKey: "views.unknownNotice", tone: "warn" }) };
	const stuckNotices = { stuck: ui.notice({ textKey: "views.stuckNotice", tone: "warn" }), "stuck-start": ui.notice({ textKey: "views.stuckStartNotice", tone: "warn" }), "stuck-unknown": ui.notice({ textKey: "views.stuckUnknownNotice", tone: "warn" }) };
	const statusNotice = ui.notice({ textKey: "views.statusUnavailable", tone: "neutral" });
	const checkNotice = ui.notice({ textKey: "views.checkUnavailable", tone: "neutral" });
	// §9.3 kind 5: a renderer read's or write's LOCAL rejection shows here — a page notice whose text is an i18n
	// key chosen by the rejection's code. The last drawn state stands; nothing resets, nothing swallows.
	const localNotice = ui.notice({ tone: "warn" });
	faultNotice.setVisible(false);
	pushNotice.setVisible(false);
	for (const notice of Object.values(servedNotices)) notice.setVisible(false);
	for (const [reason, notice] of Object.entries(stuckNotices)) {
		notice.setVisible(false);
		notice.dataset.testid = `views-notice-${reason}`;
	}
	statusNotice.setVisible(false);
	checkNotice.setVisible(false);
	localNotice.setVisible(false);
	statusNotice.dataset.testid = "views-notice-status";
	checkNotice.dataset.testid = "views-notice-check";
	localNotice.dataset.testid = "views-notice-local";

	// A write's LOCAL rejection (§9.3 kind 5): the text is chosen by the rejection's code. The reads' failures use
	// `raise` directly (their own part names what failed); a later success clears either.
	const pageNotice = (err, key = "write") => {
		const code = err?.code ?? "UNKNOWN";
		const noticeKey = `notice.${code}`;
		const text = t(noticeKey, { code });
		raise(key, text === `views.${noticeKey}` ? t("notice.fallback", { code }) : text);
	};

	const header = ui.pageHeader({
		titleKey: "views.displayName",
		primary: { labelKey: "views.addView", onClick: () => openEditor(null) }
	});

	// The warnings of no listed view (CLDMV/digby#123): one notice each, above the list.
	const looseEl = document.createElement("div");
	looseEl.dataset.testid = "views-loose-warnings";
	const listEl = document.createElement("div");
	listEl.dataset.testid = "views-list";
	const defaultEl = document.createElement("div");
	defaultEl.dataset.testid = "views-default-picker";
	const testerEl = document.createElement("div");
	testerEl.dataset.testid = "views-tester";

	root.appendChild(header);
	root.appendChild(faultNotice);
	root.appendChild(pushNotice);
	root.append(...Object.values(servedNotices));
	root.append(...Object.values(stuckNotices));
	root.appendChild(statusNotice);
	root.appendChild(checkNotice);
	root.appendChild(localNotice);
	root.appendChild(looseEl);
	const statusEl = document.createElement("div");
	statusEl.dataset.testid = "views-status";
	root.appendChild(statusEl);
	root.appendChild(listEl);
	root.appendChild(defaultEl);
	root.appendChild(testerEl);

	// ---- the warnings of no listed view, in the check's own words. A notice that stays is not touched, so it is not
	// read out again; a new one is an alert.
	const looseNotices = new Map(); // text and which of the same text → its notice
	const paintLoose = () => {
		if (!root.isConnected) return;
		const { loose } = splitWarnings(checkWarnings, rows);
		const seen = new Map();
		const wanted = new Map();
		for (const warning of rowsSettled ? loose : loose.filter((w) => typeof w.view !== "string")) {
			const own = looseWords(warning);
			const message = own ? t(own.key, own.values) : warning.message;
			const text = typeof warning.view === "string" ? t("looseWarningOfView", { view: warning.view, message }) : message;
			const count = (seen.get(text) ?? 0) + 1;
			seen.set(text, count);
			wanted.set(`${count}:${text}`, text);
		}
		for (const [key, node] of [...looseNotices]) {
			if (wanted.has(key)) continue;
			node.remove();
			looseNotices.delete(key);
		}
		for (const [key, text] of wanted) {
			if (looseNotices.has(key)) continue;
			const node = ui.notice({ text, tone: "warn" });
			looseNotices.set(key, node);
			looseEl.appendChild(node);
		}
	};

	// ---- the ordered list: row content cached by what it draws (patches, never redraws) ----
	const rowNodes = new Map();
	let drawn = new WeakMap(); // a row → what it draws and its key, worked out once a paint
	const drawnOf = (row) => {
		let of = drawn.get(row);
		if (of) return of;
		const shown = rowShown(row, defaultRow, checkWarnings);
		drawn.set(row, (of = { shown, key: rowKey(row, shown) }));
		return of;
	};

	const rowContent = (row) => {
		const { shown, key } = drawnOf(row);
		let node = rowNodes.get(key);
		if (node) return node;
		node = document.createElement("div");
		node.className = "views-row__content";
		// §16's row: the name leads, then the badges, then the source/listener chips. The name is a BOUND label
		// (ui.label, kind "view", ref the row's id) — a rename on another device re-draws it in place.
		node.appendChild(ui.label({ kind: "view", ref: row.id, value: shown.name, className: "views-row__name" }));
		for (const code of shown.badges) {
			node.appendChild(ui.badge({ textKey: `views.badge.${code}`, variant: code === "default" ? "info" : code === "recursion-suppressed" ? "warn" : "neutral" }));
		}
		node.appendChild(ui.chipGroup({
			compact: true,
			items: [
				...shown.sources.map((s) => ({ id: `s:${s}`, label: s })),
				// §16: an i18n-labelled chip per listener — the label is the key's text, the value the listener.
				...shown.listeners.map((l) => ({ id: `l:${l}`, label: t("listenerChip", { listener: l }) }))
			]
		}));
		if (shown.warnings > 0) node.appendChild(ui.badge({ text: String(shown.warnings), variant: "warn", tooltipKey: "views.warnCountTooltip" }));
		rowNodes.set(key, node);
		nodeRowId.set(node, row.id);
		return node;
	};

	let sortable = null;
	let listIds = null; // the id sequence the list currently shows (the in-place patch's membership check)
	const nodeRowId = new Map(); // a content node → the row id it was built for (the in-place patch's li lookup)
	const paintList = () => {
		if (!root.isConnected) return;
		drawn = new WeakMap(); // the default and the check's warnings may have changed
		const ordered = orderedRows(rows);
		const idSeq = ordered.map((row) => row.id);
		// The cache keeps only the nodes the list shows NOW: a row's older versions and a gone row's nodes go once the
		// paint has used them (the patch below still needs the old node to find its li).
		const dropStale = () => {
			const live = new Set(ordered.map((row) => drawnOf(row).key));
			for (const key of [...rowNodes.keys()]) {
				if (live.has(key)) continue;
				const stale = rowNodes.get(key);
				if (stale) nodeRowId.delete(stale);
				rowNodes.delete(key);
			}
		};
		// PATCH IN PLACE (the redraw rule): when the rows are the SAME SET, the existing lis move into the new order
		// (a re-parent is a move, never a removal) and a changed row swaps its content node — one removal per changed
		// row, a keyed patch. Only a membership change rebuilds the list (data leaving and arriving).
		const sameMembership = sortable && listIds && listIds.length === idSeq.length
			&& [...listIds].sort().join("|") === [...idSeq].sort().join("|");
		if (sameMembership) {
			const liOf = new Map();
			for (const li of [...sortable.children]) {
				const content = li.querySelector(".views-row__content");
				const id = content ? nodeRowId.get(content) : null;
				if (id) liOf.set(id, li);
			}
			const focused = document.activeElement;
			const shown = [...liOf.values()];
			for (const [index, row] of ordered.entries()) {
				const li = liOf.get(row.id);
				if (!li) continue;
				if (shown[index] !== li) {
					sortable.insertBefore(li, shown[index]);
					shown.splice(shown.indexOf(li), 1);
					shown.splice(index, 0, li);
				}
				const fresh = rowContent(row);
				const current = li.querySelector(".views-row__content");
				if (current !== fresh) current.replaceWith(fresh);
			}
			if (sortable.contains(focused)) focused.focus(); // a moved row's control drops the focus; for any other this does nothing
			listIds = idSeq;
			dropStale();
			settle("paint");
			return;
		}
		// A membership change rebuilds the whole list: rummage's sortableList has no keyed update, so the rebuild loses
		// the scroll position and the focus (a keyed update is a rummage gap).
		const fresh = ui.sortableList({
			items: ordered,
			key: (row) => row.id,
			itemLabel: (row) => row.name,
			emptyText: t("noViews"),
			onMove: ({ key, to }) => moveRow(key, to.index),
			// A keyboard step that is refused must not be announced as a move.
			onStep: (key, delta) => blockedMove(key, orderedRows(rows).findIndex((row) => row.id === key) + delta),
			render: (row) => {
				// The row body: the CACHED content Node (the same element object re-parented — the redraw guard
				// counts a re-parent as a move, never a redraw) wrapped in a recordHost (a refused move renders
				// the not-saved mark on the row) plus the row actions (Edit, Make default — parity on both
				// platforms: always visible, no menu primitive needed).
				const body = document.createElement("div");
				body.className = "views-row__body";
				ui.recordHost({ node: body, recordId: row.id });
				body.appendChild(rowContent(row));
				body.appendChild(ui.button({ labelKey: "views.rowEdit", size: "sm", onClick: () => openEditor(row) }));
				const makeDefault = ui.button({ labelKey: "views.rowMakeDefault", size: "sm", onClick: () => setDefault(row.name) });
				makeDefault.dataset.testid = "views-row-default";
				body.appendChild(makeDefault);
				return body;
			}
		});
		if (sortable) {
			sortable.dispose(); // tears down a drag still in flight
			sortable.remove();
		}
		sortable = fresh;
		listEl.replaceChildren(sortable);
		listIds = idSeq;
		dropStale();
		settle("paint");
	};

	// A move is one batch: the device's copy and the list show the whole new order at once, before the next key press
	// (a press reads its target from the DOM), and never a half-moved one. The plan finds the from-row BY KEY
	// (reorderWrites); the primitive reads the row's live place from the DOM at event time (rummage#1236), so
	// `to.index` is the true target and the primitive announces the move.
	// Says why a move is not made, when one is not; nothing is sent then, so the list keeps its order.
	const blockedMove = (key, toIndex) => {
		const blocker = moveBlocker(rows, reorderWrites(rows, key, toIndex));
		if (blocker === null) return false;
		stoppedBy = blocker.id;
		raise("move", t("moveBlocked", { view: blocker.view }));
		return true;
	};
	const moveRow = (key, toIndex) => {
		if (blockedMove(key, toIndex)) return;
		const items = reorderWrites(rows, key, toIndex).map((write) => ({ op: "update", id: write.id, fields: { order: write.order } }));
		// catch-exempt: the move writes' LOCAL rejection (§9.3 kind 5) — a page notice keyed by the code; the state stands; a server refusal never reaches a facade write (the row's record banner shows it).
		return ctx.data.write("view", { scopeId: "", op: "batch", items }).then(() => {
			settle("write");
			settle("move");
		}, (err) => pageNotice(err));
	};

	// ---- the default picker: one select, updated with setOptions and setValue; the singleton's record banner is
	// MOUNTED for the page's life (§16, the r2 review's Q3): a server refusal of a default write shows on it
	// ("not saved: …", cleared by the framework when the change settles), and a facade write RESOLVES on the
	// local write — no write handler can ever see a server refusal, so the banner, bound to the record, is what
	// shows it. The banner is rebuilt only when the singleton's id changes; never appended per failure.
	let picker = null;
	let bannerEl = null;
	let bannerFor = null;
	// Why the default cannot be changed yet, as the notice's key, or null. It is the device's own create that the server
	// has not accepted: not answered yet, or set aside for an administrator.
	const lockedBy = () => {
		if (!defaultRow || defaultRow.rowVersion) return null;
		return defaultRow.$action?.state === "on-hold" ? "defaultSetAside" : "defaultWaiting";
	};
	const lockNotice = ui.notice({ tone: "neutral" });
	const paintDefault = () => {
		if (!root.isConnected) return;
		const options = orderedRows(rows).map((row) => ({ value: row.name, label: row.name }));
		if (!picker) {
			picker = ui.select({
				options,
				value: defaultRow?.view ?? "",
				placeholder: t("defaultPickerPlaceholder"),
				ariaLabel: t("defaultPickerLabel"),
				onChange: (view) => setDefault(view)
			});
			defaultEl.replaceChildren(ui.formRow({ label: t("defaultPickerLabel"), control: picker }), lockNotice);
		} else {
			picker.setOptions(options);
			picker.setValue(defaultRow?.view ?? "");
		}
		// A second pick made before the server has accepted the first create would be a write on a record it may still
		// refuse, so the picker and every row's Make default are off until then; the notice says why.
		const lock = lockedBy();
		picker.setDisabled(!!lock);
		for (const button of sortable?.querySelectorAll("[data-testid='views-row-default']") ?? []) button.setDisabled(!!lock);
		if (lock) lockNotice.setText(t(lock));
		lockNotice.setVisible(!!lock);
		const bannerId = defaultRow?.id ?? defaultPendingId;
		if (!bannerId) {
			// The singleton is gone (deleted out from under the page, or never created): the banner bound to the
			// dead record would linger pointing at nothing — remove it until a singleton exists again.
			bannerEl?.remove();
			bannerEl = null;
			bannerFor = null;
			return;
		}
		if (bannerFor !== bannerId) {
			bannerEl?.remove();
			bannerEl = ui.recordBanner({ recordId: bannerId });
			defaultEl.appendChild(bannerEl);
			bannerFor = bannerId;
		}
	};

	// ---- before a save: which devices would be without the internet ----
	const leavingBody = (named) => {
		const body = document.createElement("div");
		for (const { key, params } of leavingLines(named)) {
			const line = document.createElement("p");
			line.textContent = t(key, params);
			body.appendChild(line);
		}
		return body;
	};

	/**
	 * Whether to go on with a save. It asks the person only when the server names devices; when there is no answer to be had,
	 * the save goes ahead. Leaving the page doesn't take a save back. Only the question can't be asked then, so when devices
	 * are named nothing is written, and a notification says so.
	 * @param {object} change - what is about to be written, as `views.leaving` takes it
	 * @param {string} view - the view's name, for that notification
	 * @param {() => boolean} [replaced] - whether a newer choice has taken its place
	 */
	const mayLeave = async (change, view, replaced = () => false) => {
		settle("leaving");
		let timer;
		const late = new Promise((done) => (timer = setTimeout(done, LEAVING_WAIT_MS, null)));
		const [answer] = await Promise.allSettled([Promise.race([ctx.data.online("views.leaving", change), late])]);
		clearTimeout(timer);
		if (replaced()) return false;
		const named = answer.status === "fulfilled" ? answer.value : null;
		if (!Array.isArray(named)) {
			if (!LEAVING_QUIET.has(answer.reason?.code)) raise("leaving", t("leaving.unchecked"));
			return true;
		}
		if (named.length === 0) return true;
		if (!root.isConnected) {
			// No address in it: a notification is kept on the device.
			ctx.notifications.notify({ level: "warn", title: t(`leaving.unsaved.${change.type}`, { view }), message: t("leaving.unsaved.why"), source: t("displayName") });
			return false;
		}
		const yes = await ctx.extensions.get("modal").confirm(leavingBody(named), { title: t(leavingTitle(named)), confirmLabel: t("leaving.confirm"), cancelLabel: t("leaving.cancel") });
		return yes && !replaced();
	};

	// Only the last default chosen is written: one still being asked about is dropped.
	const setDefault = async (view) => {
		const choice = ++choices;
		const replaced = () => choice !== choices;
		if (!(await mayLeave({ type: "view-default", ...defaultWrite(defaultRow, view) }, view, replaced))) {
			if (!replaced()) paintDefault(); // the picker shows the stored view again
			return;
		}
		const write = defaultWrite(defaultRow, view);
		const records = ctx.data.records("view-default", { scopeId: "" });
		// The watch lands a create's row before `create` returns, so the next pick already sees it as `defaultRow`. The
		// kept id is for the banner only: once a create is refused there is no record to update.
		const written = write.op === "create" ? records.create(write.fields) : records.update(write.id, write.fields);
		if (write.op === "create") defaultPendingId = written.id;
		// catch-exempt: the default write's LOCAL rejection (§9.3 kind 5) — a page notice keyed by the code; a server refusal never reaches a facade write (the singleton's mounted record banner shows it).
		written.then(() => settle("write"), (err) => pageNotice(err));
	};


	// ---- the classify tester ----
	let testerRefs = null;
	const testerAddress = ui.textInput({ placeholder: t("testerAddressPlaceholder"), kind: "address", onInput: (v) => (testerRefs.address = v) });
	testerAddress.dataset.testid = "views-tester-address";
	const listenerSlot = document.createElement("div");
	listenerSlot.dataset.testid = "views-tester-listener";
	const resultSlot = document.createElement("div");
	resultSlot.dataset.testid = "views-tester-result";
	const runSlot = document.createElement("div");
	runSlot.dataset.testid = "views-tester-run";

	const paintTester = () => {
		if (!root.isConnected) return;
		const options = listenerOptions(rows).map((o) => ({ value: o, label: o }));
		if (testerRefs) {
			// The combobox is built ONCE: a changed listener set swaps its options in place (rummage#1211) — the field
			// keeps whatever it shows, and no onChange fires.
			testerRefs.combobox.setOptions(options);
			return;
		}
		const combobox = ui.combobox({ options, value: "", placeholder: t("testerListenerPlaceholder"), allowCustom: true });
		testerRefs = { combobox, address: "" };
		listenerSlot.replaceChildren(combobox);
		const card = ui.card({
			title: t("testerTitle"),
			body: (function body() {
				const wrap = document.createElement("div");
				wrap.appendChild(ui.formRow({ label: t("testerAddressLabel"), control: testerAddress }));
				wrap.appendChild(ui.formRow({ label: t("testerListenerLabel"), control: listenerSlot }));
				wrap.appendChild(runSlot);
				wrap.appendChild(resultSlot);
				return wrap;
			})()
		});
		testerEl.replaceChildren(card);
		runSlot.replaceChildren(ui.actionButton({ labelKey: "views.testerRun", run: runTester }));
	};

	const runTester = async () => {
		resultSlot.replaceChildren(); // the last answer is not this run's
		// §8.3: the tester is a declared ONLINE operation, called through the facade — an offline call rejects at
		// once with the standard offline state the action button renders. NO catch here: the actionButton owns the
		// failed run (§9.3 kind 5's exclusions — the tester is not a page notice).
		const answer = await ctx.data.online("views.classify", { client: testerRefs.address, listener: testerRefs.combobox.getValue() || null });
		resultSlot.replaceChildren(ui.fieldGrid({
			items: testerFields(answer).map((f) => ({ label: t(f.labelKey), value: f.bool ? t(f.value ? "yes" : "no") : String(f.value ?? "") }))
		}));
	};

	/** The row the editor is on, as it is stored now. */
	const storedRow = (refs) => rows.find((r) => r.id === refs.row.id) ?? refs.row;
	/** What saving an existing view sends: only what changed or can't be used — never a whole-row overwrite. */
	const fieldsToSave = (refs) => changedFields(refs.draft, refs.row, { current: storedRow(refs), rows });

	// ---- the editor sheet: the record pattern (view + edit, recordId for the banner) ----
	const openEditor = (row) => {
		// The row's buttons capture the row as it was at build; the CURRENT row (a later watch tick may have bumped
		// its rowVersion) is what the editor must read and CAS against.
		row = row == null ? null : rows.find((r) => r.id === row.id) ?? row;
		const existing = row != null;
		const draft = draftFromRow(row);
		const nameInput = ui.textInput({ value: draft.name, readOnly: existing, kind: "name", onInput: (v) => { draft.name = v; scheduleWarnings(); } });
		nameInput.dataset.testid = "views-editor-name";
		const descriptionInput = ui.textInput({ value: draft.description, onInput: (v) => (draft.description = v) });
		descriptionInput.dataset.testid = "views-editor-description";
		const recursionToggle = ui.toggle({ label: t("recursionToggle"), checked: draft.recursion, onChange: (v) => { draft.recursion = v; scheduleWarnings(); } });
		recursionToggle.dataset.testid = "views-editor-recursion";
		const internalToggle = ui.toggle({ label: t("internalToggle"), checked: draft.internal, onChange: (v) => { draft.internal = v; scheduleWarnings(); } });
		internalToggle.dataset.testid = "views-editor-internal";
		const anyToggle = ui.toggle({ label: t("anySourceToggle"), checked: isAnySources(draft.sources), onChange: (v) => {
			// `*` replaces the list's entries and the sources list is DISABLED while it is on (§16): shown, inert,
			// through the primitive's own setDisabled (rummage#1210).
			draft.sources = v ? ["*"] : [];
			rebuildSources();
			scheduleWarnings();
		} });
		anyToggle.dataset.testid = "views-editor-any";
		const sourcesHost = document.createElement("div");
		sourcesHost.dataset.testid = "views-editor-sources";
		const listenersHost = document.createElement("div");
		const warnNotice = ui.notice({ tone: "warn" });
		warnNotice.setVisible(false);
		warnNotice.dataset.testid = "views-editor-warnings";
		let warned = ""; // the notice is read out when written, so only a change is
		const refs = { draft, existing, row, nameInput, descriptionInput, recursionToggle, internalToggle, anyToggle, sourcesHost, listenersHost, warnNotice };
		editorRefs = refs;

		const rebuildSources = () => {
			// The lists are stateless (no setItems): each rebuilds inside its held container when the draft's list
			// changes. The sources list is disabled while the `*` toggle is on.
			const sourcesList = ui.editableList({
				items: [...refs.draft.sources],
				placeholder: t("sourcesPlaceholder"),
				addLabelKey: "views.sourcesAdd",
				emptyTextKey: "views.sourcesEmpty",
				onAdd: (v) => { refs.draft.sources.push(v); rebuildSources(); scheduleWarnings(); },
				onRemove: (v) => { refs.draft.sources = refs.draft.sources.filter((s) => s !== v); rebuildSources(); scheduleWarnings(); }
			});
			sourcesList.setDisabled(isAnySources(refs.draft.sources));
			sourcesHost.replaceChildren(sourcesList);
		};
		const rebuildListeners = () => {
			listenersHost.replaceChildren(ui.editableList({
				items: [...refs.draft.listeners],
				placeholder: t("listenersPlaceholder"),
				addLabelKey: "views.listenersAdd",
				emptyTextKey: "views.listenersEmpty",
				onAdd: (v) => { refs.draft.listeners.push(v); rebuildListeners(); scheduleWarnings(); },
				onRemove: (v) => { refs.draft.listeners = refs.draft.listeners.filter((l) => l !== v); rebuildListeners(); scheduleWarnings(); }
			}));
		};

		const scheduleWarnings = () => {
			clearTimeout(warnTimer);
			warnTimer = setTimeout(rebuildWarnings, WARN_DEBOUNCE_MS);
		};

		const rebuildWarnings = () => {
			if (!root.isConnected || editorRefs !== refs) return;
			const taken = isNameTaken(rows, refs.draft.name, !refs.existing);
			const field = validateDraft(refs.draft, { name: !refs.existing, taken });
			const messages = [...field.name, ...field.sources, ...field.listeners].map((f) => t(`field.${f.code}`, f.params));
			const live = editorWarnings(liveWarnings({ draft: refs.draft, rows, defaultRow, publicRecursion, privateRanges, existing: refs.existing, checked: checkWarnings, forwards: checkForwards }), refs.draft.name);
			const current = refs.existing ? storedRow(refs) : null;
			// what a save sends, and never that it will be taken: the server judges it by more than the settings
			const damaged = current && !nameFault(current.name) && settingsFault(current).fault ? [t(settingsFault({ ...current, ...fieldsToSave(refs) }).fault ? "damagedChange" : "damagedSave")] : [];
			const lines = [...damaged, ...messages, ...live.map((w) => t(`warning.${w.code}${w.reason ? `.${w.reason}` : ""}`, { view: w.view ?? refs.draft.name, ...w }))];
			const text = lines.join(" ");
			if (text !== warned) warnNotice.setText((warned = text));
			warnNotice.setVisible(lines.length > 0);
		};

		refs.recheck = rebuildWarnings;

		// The sheet's body is NODES assembled from the primitives — never a template (the r2 review's must-fix 3).
		const body = document.createElement("div");
		body.className = "views-editor";
		body.appendChild(ui.formRow({ label: t("nameLabel"), control: nameInput }));
		body.appendChild(ui.formRow({ label: t("descriptionLabel"), control: descriptionInput }));
		body.appendChild(ui.formRow({ label: "", control: recursionToggle, inline: true }));
		body.appendChild(ui.formRow({ label: "", control: internalToggle, inline: true }));
		body.appendChild(ui.formRow({ label: "", control: anyToggle, inline: true }));
		const sourcesWrap = document.createElement("div");
		sourcesWrap.className = "views-editor__sources";
		sourcesWrap.appendChild(sourcesHost);
		sourcesWrap.appendChild(warnNotice);
		body.appendChild(sourcesWrap);
		body.appendChild(ui.formRow({ label: t("listenersLabel"), control: listenersHost }));

		const sheet = ui.sheet({
			title: existing ? draft.name : t("addView"),
			recordId: existing ? row.id : undefined,
			// The editor IS the form (the design's editor sheet): it opens straight in edit mode (the record
			// pattern's `edit(sheet) => ({ body, save })`; a create has no recordId). The record banner shows a
			// refused save on the record it names.
			mode: "edit",
			edit: () => ({ body, save: () => saveDraft(sheet) })
		});
		refs.body = body;
		refs.sheet = sheet; // dispose closes it (the r2 review's should-fix)
		sheet.open();
		rebuildSources();
		rebuildListeners();
		rebuildWarnings();
		return sheet;
	};

	const saveDraft = async (sheet) => {
		const refs = editorRefs;
		// The name checks: an update skips them (the row owns its name); a create reports an empty name as
		// REQUIRED_NAME and a name a stored row holds as NAME_TAKEN (the r2 review's should-fixes — the old
		// code skipped the empty name and silently did nothing, and merged the draft into the row it would
		// overwrite). `taken` is the page's fact: only a create can collide, with a watched row's name.
		const taken = isNameTaken(rows, refs.draft.name, !refs.existing);
		const field = validateDraft(refs.draft, { name: !refs.existing, taken });
		if (field.name.length > 0 || field.sources.length > 0 || field.listeners.length > 0) {
			const messages = [...field.name, ...field.sources, ...field.listeners].map((f) => t(`field.${f.code}`, f.params));
			sheet.setError(new Error(messages.join(" ")));
			return false; // the form keeps, the reason above the footer
		}
		const records = ctx.data.records("view", { scopeId: "" });
		// NO catch: the write's rejection propagates to the sheet, whose save contract keeps the form open with
		// the reason (§9.3 kind 5's exclusions — the editor's save is not a page notice). A server refusal never
		// reaches this promise (a facade write resolves on the local write) — the sheet's record banner shows it.
		// What is asked about is what is written.
		const change = refs.existing
			? { type: "view", op: "update", id: refs.row.id, fields: fieldsToSave(refs) }
			: { type: "view", op: "create", fields: { name: refs.draft.name, description: refs.draft.description === "" ? null : refs.draft.description, match: { networks: [], sources: [...refs.draft.sources], listeners: [...refs.draft.listeners] }, recursion: refs.draft.recursion, internal: refs.draft.internal } };
		if (refs.existing && Object.keys(change.fields).length === 0) return true;
		// The form takes nothing in while the answer is on its way: what was typed then would not be in `change`.
		refs.body.toggleAttribute("inert", true);
		const go = await mayLeave(change, refs.draft.name);
		refs.body.toggleAttribute("inert", false);
		if (!go) return false; // the form keeps what was typed
		if (refs.existing) await records.update(change.id, change.fields);
		else await records.create(change.fields);
		return true;
	};

	// ---- the status chips ----
	const paintStatus = () => {
		const state = noticeState(status);
		faultNotice.setVisible(state.fault && !state.served && !state.stuck);
		for (const [views, notice] of Object.entries(servedNotices)) notice.setVisible(state.served === views && !state.stuck);
		pushNotice.setVisible(state.push && !state.stuck);
		for (const [reason, notice] of Object.entries(stuckNotices)) notice.setVisible(state.stuck === reason);
		if (!status) {
			statusEl.replaceChildren();
			return;
		}
		statusEl.replaceChildren(
			ui.chipGroup({
				compact: true,
				items: [
					{ id: "version", label: t("versionChip", { version: status.version ?? 0 }) },
					...(status.push ? [{ id: "push", label: state.push ? t("pushFailed") : t("versionChip", { version: status.push.version ?? "" }) }] : [])
				]
			})
		);
	};

	// The first paint: query every type (the sources pull through views.list), then the watches take over. The
	// watches made inside the factory are adopted by the mount (pushed above); this pull is the query §8.3 wants
	// before the first watch tick. A failed read is shown by its own part (see `pull`).
	pull();

	// A page refresh re-reads the scopes this mount holds (CLDMV/rummage#277) — the watches re-pull; the paints
	// here re-render from what the watches answer.
	mount.onRefresh?.(async () => {
		paintList();
		paintLoose();
		paintDefault();
		paintStatus();
	});

	return {
		dispose() {
			clearTimeout(warnTimer);
			// The open editor sheet closes with the page (the r2 review's should-fix: the old dispose closed
			// nothing, and editorRefs = null then made a later Save throw on the stale refs).
			editorRefs?.sheet?.close?.("api");
			editorRefs = null;
			sortable?.dispose();
			rowNodes.clear();
			nodeRowId.clear();
		}
	};
}

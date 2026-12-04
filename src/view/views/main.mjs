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
 * place — the sortable's row content Nodes are cached by id:rowVersion and warning hash, so a data change re-parents
 * them instead of redrawing (the redraw guard). The delete dialog is NOT here — V5b brings it; nothing on this page
 * deletes. The inline validation imports `names.mjs`, `cidr.mjs` and the host-free `check.mjs` through literal /src/
 * paths — never `rules.mjs` (§2.5).
 */

import { orderedRows, reorderWrites, draftFromRow, changedFields, defaultWrite, noticeState, badgeCodes, warnCount, listenerOptions, testerFields, editorWarnings } from "./page.mjs";
import { validateDraft, liveWarnings } from "./warnings.mjs";

/** How long a keystroke waits before the live warnings rebuild (§16). */
const WARN_DEBOUNCE_MS = 300;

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
	const data = ctx.data;
	// The ext transport is the page's own: window.host.ext.invoke (the renderer doc's name for it) — the composed
	// context carries no `ext` surface (the r2 round's probe showed it undefined on both the mount and the context).
	const extInvoke = (...args) => globalThis.host.ext.invoke(...args);
	const i18n = ctx.i18n;
	const t = (key, params) => i18n.t(`views.${key}`, params);

	// ---- the watched state; every watcher repaints only what changed ----
	let rows = [];
	let defaultRow = null;
	let publicRecursion = false;
	let privateRanges = [];
	let status = null;
	let checkWarnings = []; // views.check's answer, for the list's badges and warning counts
	let defaultPendingId = null; // the first create's minted id, until the watch confirms the singleton (the race fix)
	let editorRefs = null;
	let warnTimer = 0;

	// THE READ PATH (§8.3): the sources over views.list, then query before watch. Without a source the facade
	// answers only this session's own writes and the list is empty forever. The types are declared ONCE per
	// session (guarded above) — never again on a re-render.
	if (!registeredTypes) {
		data.register("view", { source: async () => (await extInvoke("views.list")).views });
		data.register("view-default", { source: async () => {
			const answer = await extInvoke("views.list");
			return answer.defaultRow ? [answer.defaultRow] : [];
		} });
		registeredTypes = true;
	}

	// §8.3: query BEFORE watch — the watch never fires on subscribe, so the first paint needs the query's answer.
	// The status and the check are STATE TYPES (§8.2): the same query-before-watch, one row each.
	const pull = async () => {
		rows = await data.query("view", { scopeId: "" });
		const defaults = await data.query("view-default", { scopeId: "" });
		defaultRow = defaults[0] ?? null;
		const statusRows = await data.query("view-status", { scopeId: "" });
		status = statusRows[0] ?? null;
		const checkRows = await data.query("view-check", { scopeId: "" });
		checkWarnings = Array.isArray(checkRows[0]?.warnings) ? checkRows[0].warnings : [];
	};

	mount.subscriptions.push(
		data.watch("view", { scopeId: "" }, (next) => {
			rows = Array.isArray(next) ? next : [];
			paintList();
			paintDefault(); // a view added later reaches the picker (the r2 review's Q5)
			paintTester(); // and the tester's listener set may have changed with it
		}),
		data.watch("view-default", { scopeId: "" }, (next) => {
			defaultRow = Array.isArray(next) ? next[0] ?? null : null;
			defaultPendingId = null;
			paintDefault();
			paintList(); // the default badge follows the singleton (the r2 review's Q4)
		}),
		// THE STATE TYPES (§8.2, §8.3): each announcement carries the fresh read, patched in place — NO re-read
		// after a write: the write's own record watch repaints, and the server announces when the pass has
		// consumed it (a swap, a fault, a push result, lastFault clearing / every pass).
		data.watch("view-status", { scopeId: "" }, (next) => {
			status = Array.isArray(next) ? next[0] ?? null : next ?? null;
			paintStatus();
		}),
		data.watch("view-check", { scopeId: "" }, (next) => {
			const row = Array.isArray(next) ? next[0] ?? null : next ?? null;
			checkWarnings = Array.isArray(row?.warnings) ? row.warnings : [];
			paintList(); // the warning counts and the suppressed badge follow the check
		}),
		// The settings scope is the package's own: digby.views (the r2 review's P5 — "views" is no extension). The
		// values ride RAW: parsePrivateTable reports NOT_A_LIST itself, so no coercion here hides a bad table.
		data.watch("host.settings", { scopeId: "digby.views" }, (next) => {
			for (const row of Array.isArray(next) ? next : []) {
				if (row?.key === "publicRecursion") publicRecursion = row.value === true;
				if (row?.key === "privateRanges") privateRanges = row.value;
			}
			paintList();
		})
	);

	// ---- the page skeleton: header, notices, status, list, picker, tester ----
	const root = document.createElement("div");
	root.className = "hui-page views-view";
	host.appendChild(root);

	const faultNotice = ui.notice({ textKey: "views.lastFaultNotice", tone: "warn" });
	const pushNotice = ui.notice({ textKey: "views.pushNotice", tone: "warn" });
	const statusNotice = ui.notice({ textKey: "views.statusUnavailable", tone: "neutral" });
	// §9.3 kind 5: a renderer read's or write's LOCAL rejection shows here — a page notice whose text is an i18n
	// key chosen by the rejection's code. The last drawn state stands; nothing resets, nothing swallows.
	const localNotice = ui.notice({ tone: "warn" });
	faultNotice.setVisible(false);
	pushNotice.setVisible(false);
	statusNotice.setVisible(false);
	localNotice.setVisible(false);

	// The keyboard reorder's screen-reader announcement (the primitive's wording, the TRUE position — onStep
	// returning true silences the primitive's own announcement, whose position was the stale build-time index).
	let _live = null;
	const announceMove = (name, position, count) => {
		if (!_live || !_live.isConnected) {
			_live = document.createElement("div");
			_live.className = "hui-sortable__live";
			_live.setAttribute("aria-live", "polite");
			_live.setAttribute("role", "status");
			document.body.appendChild(_live);
		}
		_live.textContent = "";
		requestAnimationFrame(() => (_live.textContent = t("movedAnnouncement", { item: name, position, count })));
	};

	const pageNotice = (err) => {
		const code = err?.code ?? String(err?.message ?? err);
		const key = `notice.${code}`;
		const text = t(key, { code });
		localNotice.setText(text === `views.${key}` ? t("notice.fallback", { code }) : text);
		localNotice.setVisible(true);
	};

	const header = ui.pageHeader({
		titleKey: "views.displayName",
		primary: { labelKey: "views.addView", onClick: () => openEditor(null) }
	});

	const listEl = document.createElement("div");
	listEl.dataset.testid = "views-list";
	const defaultEl = document.createElement("div");
	defaultEl.dataset.testid = "views-default-picker";
	const testerEl = document.createElement("div");
	testerEl.dataset.testid = "views-tester";

	root.appendChild(header);
	root.appendChild(faultNotice);
	root.appendChild(pushNotice);
	root.appendChild(statusNotice);
	root.appendChild(localNotice);
	const statusEl = document.createElement("div");
	statusEl.dataset.testid = "views-status";
	root.appendChild(statusEl);
	root.appendChild(listEl);
	root.appendChild(defaultEl);
	root.appendChild(testerEl);

	// ---- the ordered list: row content cached by id:rowVersion + warnings (patches, never redraws) ----
	const rowNodes = new Map();
	const rowKeyOf = (row) => `${row.id}:${row.rowVersion}:${warnCount(row, checkWarnings)}:${badgeCodes(row, defaultRow, checkWarnings).join(",")}`;

	const rowContent = (row) => {
		const key = rowKeyOf(row);
		let node = rowNodes.get(key);
		if (node) return node;
		node = document.createElement("div");
		node.className = "views-row__content";
		// §16's row: the name leads, then the badges, then the source/listener chips. The name is a BOUND label
		// (ui.label, kind "view", ref the row's id) — a rename on another device re-draws it in place.
		node.appendChild(ui.label({ kind: "view", ref: row.id, value: row.name, className: "views-row__name" }));
		for (const code of badgeCodes(row, defaultRow, checkWarnings)) {
			node.appendChild(ui.badge({ textKey: `views.badge.${code}`, variant: code === "default" ? "info" : code === "recursion-suppressed" ? "warn" : "neutral" }));
		}
		node.appendChild(ui.chipGroup({
			compact: true,
			items: [
				...(row.match?.sources ?? []).map((s) => ({ id: `s:${s}`, label: s })),
				// §16: an i18n-labelled chip per listener — the label is the key's text, the value the listener.
				...(row.match?.listeners ?? []).map((l) => ({ id: `l:${l}`, label: t("listenerChip", { listener: l }) }))
			]
		}));
		const count = warnCount(row, checkWarnings);
		if (count > 0) node.appendChild(ui.badge({ text: String(count), variant: "warn", tooltipKey: "views.warnCountTooltip" }));
		rowNodes.set(key, node);
		nodeRowId.set(node, row.id);
		return node;
	};

	let sortable = null;
	let lastFocusKey = null;
	let listIds = null; // the id sequence the list currently shows (the in-place patch's membership check)
	const nodeRowId = new Map(); // a content node → the row id it was built for (the in-place patch's li lookup)
	const paintList = (focusKey) => {
		if (!root.isConnected) return;
		lastFocusKey = focusKey ?? null;
		const ordered = orderedRows(rows);
		const idSeq = ordered.map((row) => row.id);
		for (const key of [...rowNodes.keys()]) {
			if (ordered.some((row) => row.id === key.split(":")[0])) continue;
			const stale = rowNodes.get(key);
			if (stale) nodeRowId.delete(stale); // the node's row is gone — its li lookup entry goes with it
			rowNodes.delete(key);
		}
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
			for (const row of ordered) {
				const li = liOf.get(row.id);
				if (!li) continue;
				sortable.appendChild(li);
				const fresh = rowContent(row);
				const current = li.querySelector(".views-row__content");
				if (current !== fresh) current.replaceWith(fresh);
				if (lastFocusKey === row.id) li.querySelector(".hui-sortable__handle")?.focus();
			}
			listIds = idSeq;
			return;
		}
		const fresh = ui.sortableList({
			items: ordered,
			key: (row) => row.id,
			itemLabel: (row) => row.name,
			focusKey: lastFocusKey,
			emptyText: t("noViews"),
			onMove: ({ key, to, via }) => moveRow(key, to.index, via),
			onStep: (key, delta) => {
				// The KEYBOARD move runs HERE, before the primitive's own move: the primitive would report the row's
				// build-time index, which is stale the moment the page patches in place (the r2 review's Q2 — a
				// second keyboard move of the same row moved the wrong row). Returning true says handled: the
				// primitive neither moves nor announces, and this page's own paint re-anchors the focus. The
				// screen-reader announcement is OURS then too — the primitive's said the stale position; announce
				// the TRUE one (the row's name at its new 1-based index, the primitive's own wording).
				const ordered = orderedRows(rows);
				const from = ordered.findIndex((row) => row.id === key);
				if (from < 0) return true;
				const to = from + delta;
				if (to < 0 || to >= ordered.length) return true; // a step past the end: nothing to move
				announceMove(ordered[from].name, to + 1, ordered.length);
				moveRow(key, to, "keyboard");
				return true;
			},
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
				body.appendChild(ui.button({ labelKey: "views.rowMakeDefault", size: "sm", onClick: () => setDefault(row.name) }));
				return body;
			}
		});
		if (sortable) sortable.remove();
		sortable = fresh;
		listEl.replaceChildren(sortable);
		listIds = idSeq;
	};

	// The moves serialize through a promise chain, so a second drag cannot interleave with a first one still
	// writing. The plan finds the from-row BY KEY (reorderWrites) — the primitive's captured index is never
	// trusted; the drop's `to.index` is read fresh from the DOM at drop time. What the page cannot fix: the
	// primitive's own no-op check swallows a real drop whose DOM target equals the row's build-time index before
	// onMove fires at all — PENDING on the rummage primitive fix (CLDMV/rummage#1236).
	let moveChain = Promise.resolve();
	const moveRow = (key, toIndex, via) => {
		moveChain = moveChain.then(async () => {
			const records = data.records("view", { scopeId: "" });
			for (const write of reorderWrites(rows, key, toIndex)) {
				await records.update(write.id, { order: write.order });
			}
			// The keyboard move keeps the moved row's handle focused after the re-render (§16).
			if (via === "keyboard") paintList(key);
		// catch-exempt: the move writes' LOCAL rejection (§9.3 kind 5) — a page notice keyed by the code; the state stands, the chain stays alive; a server refusal never reaches a facade write (the row's record banner shows it).
		}).catch((err) => {
			pageNotice(err);
			paintList();
		});
		return moveChain;
	};

	// ---- the default picker: one select, updated with setOptions and setValue; the singleton's record banner is
	// MOUNTED for the page's life (§16, the r2 review's Q3): a server refusal of a default write shows on it
	// ("not saved: …", cleared by the framework when the change settles), and a facade write RESOLVES on the
	// local write — no write handler can ever see a server refusal, so the banner, bound to the record, is what
	// shows it. The banner is rebuilt only when the singleton's id changes; never appended per failure.
	let picker = null;
	let bannerEl = null;
	let bannerFor = null;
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
			defaultEl.replaceChildren(ui.formRow({ label: t("defaultPickerLabel"), control: picker }));
		} else {
			picker.setOptions(options);
			picker.setValue(defaultRow?.view ?? "");
		}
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

	const setDefault = (view) => {
		const write = defaultWrite(defaultRow, defaultPendingId, view);
		const records = data.records("view-default", { scopeId: "" });
		// The race fix (the r2 review's should-fix): the first create's minted id is kept and the next pick updates
		// it, until the watch confirms the singleton. The server's unique key is only the backstop.
		const written = write.op === "create"
			? records.create(write.fields).then((created) => {
				defaultPendingId = created.id;
			})
			: records.update(write.id, write.fields);
		// catch-exempt: the default write's LOCAL rejection (§9.3 kind 5) — a page notice keyed by the code; a server refusal never reaches a facade write (the singleton's mounted record banner shows it).
		written.catch((err) => pageNotice(err));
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
		const options = listenerOptions(rows);
		if (testerRefs) {
			// The combobox has no setOptions (CLDMV/rummage#1211): the held slot rebuilds it only when the SET
			// changes — never on every paint.
			const same = options.length === testerRefs.options.length && options.every((o, i) => o === testerRefs.options[i]);
			if (same) return;
			testerRefs.combobox.remove();
		}
		const combobox = ui.combobox({ options: options.map((o) => ({ value: o, label: o })), value: "", placeholder: t("testerListenerPlaceholder"), allowCustom: true, onChange: (v) => (testerRefs.listener = v) });
		const previous = testerRefs;
		testerRefs = { options, combobox, listener: previous?.listener ?? "", address: previous?.address ?? "" };
		listenerSlot.replaceChildren(combobox);
		if (!testerEl.childElementCount) {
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
		}
	};

	const runTester = async () => {
		// §8.3: the tester is a declared ONLINE operation, called through the facade — an offline call rejects at
		// once with the standard offline state the action button renders. NO catch here: the actionButton owns the
		// failed run (§9.3 kind 5's exclusions — the tester is not a page notice).
		const answer = await data.online("views.classify", { client: testerRefs.address, listener: testerRefs.listener || null });
		resultSlot.replaceChildren(ui.fieldGrid({
			items: testerFields(answer).map((f) => ({ label: t(f.labelKey), value: f.bool ? t(f.value ? "yes" : "no") : String(f.value ?? "") }))
		}));
	};

	// ---- the editor sheet: the record pattern (view + edit, recordId for the banner) ----
	const openEditor = (row) => {
		// The row's buttons capture the row as it was at build; the CURRENT row (a later watch tick may have bumped
		// its rowVersion) is what the editor must read and CAS against.
		row = row == null ? null : rows.find((r) => r.id === row.id) ?? row;
		const existing = row != null;
		const draft = draftFromRow(row);
		const nameInput = ui.textInput({ value: draft.name, readOnly: existing, kind: "name", onInput: (v) => (draft.name = v) });
		nameInput.dataset.testid = "views-editor-name";
		const descriptionInput = ui.textInput({ value: draft.description, onInput: (v) => (draft.description = v) });
		descriptionInput.dataset.testid = "views-editor-description";
		const recursionToggle = ui.toggle({ label: t("recursionToggle"), checked: draft.recursion, onChange: (v) => { draft.recursion = v; scheduleWarnings(); } });
		recursionToggle.dataset.testid = "views-editor-recursion";
		const internalToggle = ui.toggle({ label: t("internalToggle"), checked: draft.internal, onChange: (v) => { draft.internal = v; scheduleWarnings(); } });
		const anyToggle = ui.toggle({ label: t("anySourceToggle"), checked: draft.sources.length === 1 && draft.sources[0] === "*", onChange: (v) => {
			// The disable waits on the filed gap (CLDMV/rummage#1210): until editableList learns `disabled`, the
			// toggle CLEARS the list and the rebuild leaves it inert-empty; no hand-rolled greying.
			draft.sources = v ? ["*"] : [];
			rebuildLists();
			scheduleWarnings();
		} });
		anyToggle.dataset.testid = "views-editor-any";
		const sourcesHost = document.createElement("div");
		sourcesHost.dataset.testid = "views-editor-sources";
		const listenersHost = document.createElement("div");
		const warnNotice = ui.notice({ tone: "warn" });
		warnNotice.setVisible(false);
		warnNotice.dataset.testid = "views-editor-warnings";
		const refs = { draft, existing, row, nameInput, descriptionInput, recursionToggle, internalToggle, anyToggle, sourcesHost, listenersHost, warnNotice };
		editorRefs = refs;

		const rebuildLists = () => {
			// The lists are stateless (no setItems): each rebuilds inside its held container when the draft's list
			// changes. The `*` toggle leaves the sources list empty (and disabled, once CLDMV/rummage#1210 lands).
			sourcesHost.replaceChildren(ui.editableList({
				items: [...refs.draft.sources],
				placeholder: t("sourcesPlaceholder"),
				addLabelKey: "views.sourcesAdd",
				emptyTextKey: "views.sourcesEmpty",
				onAdd: (v) => { refs.draft.sources.push(v); rebuildLists(); scheduleWarnings(); },
				onRemove: (v) => { refs.draft.sources = refs.draft.sources.filter((s) => s !== v); rebuildLists(); scheduleWarnings(); }
			}));
			listenersHost.replaceChildren(ui.editableList({
				items: [...refs.draft.listeners],
				placeholder: t("listenersPlaceholder"),
				addLabelKey: "views.listenersAdd",
				emptyTextKey: "views.listenersEmpty",
				onAdd: (v) => { refs.draft.listeners.push(v); rebuildLists(); scheduleWarnings(); },
				onRemove: (v) => { refs.draft.listeners = refs.draft.listeners.filter((l) => l !== v); rebuildLists(); scheduleWarnings(); }
			}));
		};

		const scheduleWarnings = () => {
			clearTimeout(warnTimer);
			warnTimer = setTimeout(rebuildWarnings, WARN_DEBOUNCE_MS);
		};

		const rebuildWarnings = () => {
			if (!root.isConnected || editorRefs !== refs) return;
			const field = validateDraft(refs.draft, { name: !refs.existing });
			const messages = [...field.name, ...field.sources, ...field.listeners].map((f) => t(`field.${f.code}`, f.params));
			const live = editorWarnings(liveWarnings({ draft: refs.draft, rows, defaultRow, publicRecursion, privateRanges }), refs.draft.name);
			const lines = [...messages, ...live.map((w) => t(`warning.${w.code}${w.reason ? `.${w.reason}` : ""}`, { view: w.view ?? refs.draft.name, ...w }))];
			warnNotice.setText(lines.join(" "));
			warnNotice.setVisible(lines.length > 0);
		};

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
		refs.sheet = sheet; // dispose closes it (the r2 review's should-fix)
		sheet.open();
		rebuildLists();
		rebuildWarnings();
		return sheet;
	};

	const saveDraft = async (sheet) => {
		const refs = editorRefs;
		// The name checks: an update skips them (the row owns its name); a create reports an empty name as
		// REQUIRED_NAME and a name a stored row holds as NAME_TAKEN (the r2 review's should-fixes — the old
		// code skipped the empty name and silently did nothing, and merged the draft into the row it would
		// overwrite). `taken` is the page's fact: only a create can collide, with a watched row's name.
		const taken = !refs.existing && rows.some((row) => row?.name === refs.draft.name);
		const field = validateDraft(refs.draft, { name: !refs.existing, taken });
		if (field.name.length > 0 || field.sources.length > 0 || field.listeners.length > 0) {
			const messages = [...field.name, ...field.sources, ...field.listeners].map((f) => t(`field.${f.code}`, f.params));
			sheet.setError(new Error(messages.join(" ")));
			return false; // the form keeps, the reason above the footer
		}
		const records = data.records("view", { scopeId: "" });
		// NO catch: the write's rejection propagates to the sheet, whose save contract keeps the form open with
		// the reason (§9.3 kind 5's exclusions — the editor's save is not a page notice). A server refusal never
		// reaches this promise (a facade write resolves on the local write) — the sheet's record banner shows it.
		if (refs.existing) {
			const fields = changedFields(refs.draft, refs.row); // only what changed — never a whole-row overwrite
			if (Object.keys(fields).length > 0) await records.update(refs.row.id, fields);
		} else {
			await records.create({ name: refs.draft.name, description: refs.draft.description === "" ? null : refs.draft.description, match: { networks: [], sources: [...refs.draft.sources], listeners: [...refs.draft.listeners] }, recursion: refs.draft.recursion, internal: refs.draft.internal });
		}
		return true;
	};

	// ---- the status chips ----
	const paintStatus = () => {
		const state = noticeState(status);
		faultNotice.setVisible(state.fault);
		pushNotice.setVisible(state.push);
		if (!status) return;
		statusEl.replaceChildren(
			ui.chipGroup({
				compact: true,
				items: [
					{ id: "version", label: t("versionChip", { version: status.version ?? 0 }) },
					...(status.push ? [{ id: "push", label: status.push.ok === false ? t("pushFailed") : t("versionChip", { version: status.push.version ?? "" }) }] : [])
				]
			})
		);
	};

	// The first paint: query both scopes (the sources pull through views.list), then the watches take over.
	// The watches made inside the factory are adopted by the mount (pushed above); this async pull is the query
	// §8.3 wants before the first watch tick.
	pull()
		.then(() => {
			paintTester();
			paintList();
			paintDefault();
			paintStatus();
		})
		// catch-exempt: the page's state reads (§9.3 kind 5) — a failed read renders the failure: the drawn state stands, the "status unavailable" notice shows and the kind-5 notice names the code; the next announcement repaints.
		.catch((err) => {
			pageNotice(err);
			statusNotice.setVisible(true);
		});

	// A page refresh re-reads the scopes this mount holds (CLDMV/rummage#277) — the watches re-pull; the paints
	// here re-render from what the watches answer.
	mount.onRefresh?.(async () => {
		paintList();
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
			rowNodes.clear();
			nodeRowId.clear();
		}
	};
}

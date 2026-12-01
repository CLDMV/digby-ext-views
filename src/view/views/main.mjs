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
/** How long a watch tick waits before the status is re-read (a write settles → the watch fires → one re-read). */
const STATUS_DEBOUNCE_MS = 150;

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
	let statusTimer = 0;

	// THE READ PATH (§8.3): the sources over views.list, then query before watch. Without a source the facade
	// answers only this session's own writes and the list is empty forever.
	data.register("view", { source: async () => (await extInvoke("views.list")).views });
	data.register("view-default", { source: async () => {
		const answer = await extInvoke("views.list");
		return answer.defaultRow ? [answer.defaultRow] : [];
	} });

	const scheduleStatus = () => {
		clearTimeout(statusTimer);
		statusTimer = setTimeout(() => {
			readStatus();
		}, STATUS_DEBOUNCE_MS);
	};

	// §8.3: query BEFORE watch — the watch never fires on subscribe, so the first paint needs the query's answer.
	const pull = async () => {
		rows = await data.query("view", { scopeId: "" });
		const defaults = await data.query("view-default", { scopeId: "" });
		defaultRow = defaults[0] ?? null;
	};

	mount.subscriptions.push(
		data.watch("view", { scopeId: "" }, (next) => {
			rows = Array.isArray(next) ? next : [];
			paintList();
			scheduleStatus(); // a write settles → its watch fires → one re-read of the status (not a local resolve)
		}),
		data.watch("view-default", { scopeId: "" }, (next) => {
			defaultRow = Array.isArray(next) ? next[0] ?? null : null;
			defaultPendingId = null;
			paintDefault();
			scheduleStatus();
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
	faultNotice.setVisible(false);
	pushNotice.setVisible(false);
	statusNotice.setVisible(false);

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
	const statusEl = document.createElement("div");
	statusEl.dataset.testid = "views-status";
	root.appendChild(statusEl);
	root.appendChild(listEl);
	root.appendChild(defaultEl);
	root.appendChild(testerEl);

	// ---- the status read (§9.3 kind 5): a failed read RENDERS the failure ----
	const readStatus = async () => {
		try {
			const next = await extInvoke("views.status");
			const check = await extInvoke("views.check");
			status = next;
			checkWarnings = Array.isArray(check?.warnings) ? check.warnings : [];
			statusNotice.setVisible(false);
		// catch-exempt: the page's status read (§9.3 kind 5) — a failed read renders the failure: the last drawn state stands (never reset to defaults) and a neutral "status unavailable" notice shows; the next watch tick re-reads.
		} catch {
			statusNotice.setVisible(true);
		}
		paintStatus();
	};

	// ---- the ordered list: row content cached by id:rowVersion + warnings (patches, never redraws) ----
	const rowNodes = new Map();
	const rowKeyOf = (row) => `${row.id}:${row.rowVersion}:${warnCount(row, checkWarnings)}:${badgeCodes(row, defaultRow, checkWarnings).join(",")}`;

	const rowContent = (row) => {
		const key = rowKeyOf(row);
		let node = rowNodes.get(key);
		if (node) return node;
		node = document.createElement("div");
		node.className = "views-row__content";
		// §16's row: the name leads, then the badges, then the source/listener chips.
		const name = document.createElement("div");
		name.className = "views-row__name";
		name.textContent = row.name;
		node.appendChild(name);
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
		for (const key of [...rowNodes.keys()]) if (!ordered.some((row) => row.id === key.split(":")[0])) rowNodes.delete(key);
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
			onMove: ({ key, from, to, via }) => moveRow(key, from.index, to.index, via),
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
	// writing; a rejected write rejects the chain, which onMove surfaces — never swallowed.
	let moveChain = Promise.resolve();
	const moveRow = (key, fromIndex, toIndex, via) => {
		moveChain = moveChain.then(async () => {
			const records = data.records("view", { scopeId: "" });
			for (const write of reorderWrites(rows, fromIndex, toIndex)) {
				await records.update(write.id, { order: write.order });
			}
			// The keyboard move keeps the moved row's handle focused after the re-render (§16).
			if (via === "keyboard") paintList(key);
		// catch-exempt: a refused move renders on the moved row's record banner (the row's recordHost above) — the banner IS the failure shown; the chain stays alive so a later drag still runs.
		}).catch((err) => {
			console.error("[views] a move was refused:", err);
			paintList();
		});
		return moveChain;
	};

	// ---- the default picker: one select, updated with setOptions and setValue ----
	let picker = null;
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
	};

	const setDefault = (view) => {
		const write = defaultWrite(defaultRow, defaultPendingId, view);
		const records = data.records("view-default", { scopeId: "" });
		if (write.op === "create") {
			// The race fix (the r2 review's should-fix): the first create's minted id is kept and the next pick
			// updates it, until the watch confirms the singleton. The server's unique key is only the backstop.
			// catch-exempt: a refused default write renders on the picker's record banner (the singleton's recordId below) — the banner IS the failure shown; the flow continues so the next pick still runs.
			records.create(write.fields).then((created) => {
				defaultPendingId = created.id;
			}, () => paintDefaultBanner());
		} else {
			// catch-exempt: the same banner rendering for an refused update — the singleton's banner shows the reason.
			records.update(write.id, write.fields).catch(() => paintDefaultBanner());
		}
	};

	// The picker's record banner: the singleton's recordId, so a refused default write (PUBLIC_RECURSION_OFF,
	// VIEW_NOT_FOUND) shows on the field (§16, the r2 review's should-fix).
	const paintDefaultBanner = () => {
		const bannerId = defaultRow?.id ?? defaultPendingId;
		defaultEl.querySelector(".views-default__banner")?.remove();
		if (bannerId) defaultEl.appendChild(ui.recordBanner({ recordId: bannerId }));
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
		try {
			const answer = await extInvoke("views.classify", { client: testerRefs.address, listener: testerRefs.listener || null });
			resultSlot.replaceChildren(ui.fieldGrid({
				items: testerFields(answer).map((f) => ({ label: t(f.labelKey), value: f.bool ? t(f.value ? "yes" : "no") : String(f.value ?? "") }))
			}));
			// catch-exempt: the tester's read (§9.3 kind 5) — a refused classify renders in the result slot as the answer the person running it sees.
		} catch (err) {
			resultSlot.replaceChildren(ui.notice({ text: String(err?.message ?? err), tone: "warn" }));
		}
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
		sheet.open();
		rebuildLists();
		rebuildWarnings();
		return sheet;
	};

	const saveDraft = async (sheet) => {
		const refs = editorRefs;
		const field = validateDraft(refs.draft, { name: !refs.existing });
		if (field.name.length > 0 || field.sources.length > 0 || field.listeners.length > 0) {
			const messages = [...field.name, ...field.sources, ...field.listeners].map((f) => t(`field.${f.code}`, f.params));
			sheet.setError(new Error(messages.join(" ")));
			return false; // the form keeps, the reason above the footer
		}
		const records = data.records("view", { scopeId: "" });
		try {
			if (refs.existing) {
				const fields = changedFields(refs.draft, refs.row); // only what changed — never a whole-row overwrite
				if (Object.keys(fields).length > 0) await records.update(refs.row.id, fields);
			} else {
				if (!refs.draft.name) return false; // inline-validated above; the empty name keeps the form
				await records.create({ name: refs.draft.name, description: refs.draft.description === "" ? null : refs.draft.description, match: { networks: [], sources: [...refs.draft.sources], listeners: [...refs.draft.listeners] }, recursion: refs.draft.recursion, internal: refs.draft.internal });
			}
			// catch-exempt: the editor's write (§9.3 kind 5) — a refused save renders its reason above the sheet's footer and the form keeps (the record pattern).
		} catch (err) {
			sheet.setError(err);
			return false;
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
					{ id: "version", label: `v${status.version ?? 0}` },
					...(status.push ? [{ id: "push", label: status.push.ok === false ? t("pushFailed") : `v${status.push.version ?? ""}` }] : [])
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
			readStatus();
		})
		// catch-exempt: the page's first paint (§9.3 kind 5) — a failed read renders the failure: the drawn state stands, the "status unavailable" notice shows and the reason is logged; the next watch tick repaints.
		.catch((err) => {
			console.error("[views] the first paint failed:", err);
			statusNotice.setVisible(true);
		});

	// A page refresh re-reads the scopes this mount holds (CLDMV/rummage#277).
	mount.onRefresh?.(async () => {
		paintList();
		paintDefault();
		await readStatus();
	});

	return {
		dispose() {
			clearTimeout(warnTimer);
			clearTimeout(statusTimer);
			editorRefs = null;
			rowNodes.clear();
		}
	};
}

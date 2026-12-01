/*
 *	@Project: @cldmv/digby-ext-views
 *	@Filename: /src/view/views/main.mjs
 */

/**
 * @fileoverview The views page (CLDMV/digby#15 §16): the ordered list, the editor with live warnings, the default
 * picker and the classify tester, built from `ctx.ui.*` primitives with lit-html for structure, updating in place.
 * The delete dialog is NOT here — V5b brings it (§16's delete section); nothing on this page deletes.
 * The inline validation imports `names.mjs`, `cidr.mjs` and the host-free `check.mjs` through literal /src/ paths —
 * never `rules.mjs` (§2.5); the reads go through `ctx.ext.invoke`, the writes through `ctx.data.records`, and the
 * settings through `ctx.data`'s `host.settings` type. Every string is an i18n key.
 */

import { html, render as litRender } from "@cldmv/rummage/browser";
import { isViewName } from "../../lib/names.mjs";
import { parseCidr } from "../../lib/cidr.mjs";
import { checkViews } from "../../lib/check.mjs";
import { liveWarnings, validateDraft } from "./warnings.mjs";

/** How long a keystroke waits before the live warnings rebuild (§16). */
const WARN_DEBOUNCE_MS = 300;
/** The order step a move writes (§16: steps of 10). */
const ORDER_STEP = 10;

/**
 * The render leaf, composed at ext.<app>.views.main.render.
 * @param {HTMLElement} host — the shell-provided mount element
 * @param {object} ctx — the scoped renderer context
 */
export function render(host, ctx) {
	const ui = ctx.ui;
	const t = (key) => ({ i18n: { key: `views.${key}` } });

	// The watched state; every watcher repaints only what changed.
	let rows = [];
	let defaultRow = null;
	let publicRecursion = false;
	let privateRanges = [];
	let status = null;
	let checkWarnings = []; // views.check's answer, keyed per view name for the list's warning counts

	const off = [];
	off.push(ctx.data.watch("view", { scopeId: "" }, (next) => {
		rows = Array.isArray(next) ? next : [];
		paintList();
	}));
	off.push(ctx.data.watch("view-default", { scopeId: "" }, (next) => {
		defaultRow = Array.isArray(next) ? next[0] ?? null : null;
		paintDefault();
	}));
	off.push(ctx.data.watch("host.settings", { scopeId: "views" }, (next) => {
		for (const row of Array.isArray(next) ? next : []) {
			if (row?.key === "publicRecursion") publicRecursion = row.value === true;
			if (row?.key === "privateRanges") privateRanges = Array.isArray(row.value) ? row.value : [];
		}
		paintList();
	}));

	// ---- the page skeleton ----
	const root = document.createElement("div");
	root.className = "hui-page views-view";
	host.appendChild(root);

	const faultNotice = ui.notice({ tone: "warn", text: t("lastFaultNotice") });
	const pushNotice = ui.notice({ tone: "warn", text: t("pushNotice") });
	faultNotice.hidden = true;
	pushNotice.hidden = true;

	const header = ui.pageHeader({
		title: t("displayName"),
		primary: { label: t("addView"), onClick: () => openEditor(null) }
	});

	const listEl = document.createElement("div");
	const defaultEl = document.createElement("div");
	const testerEl = document.createElement("div");

	litRender(html`
		${header}
		${faultNotice}
		${pushNotice}
		<div class="views-view__status" data-testid="views-status"></div>
		<div class="views-view__list">${listEl}</div>
		<div class="views-view__default">${defaultEl}</div>
		<div class="views-view__tester">${testerEl}</div>
	`, root);

	const statusEl = root.querySelector("[data-testid='views-status']");

	const readStatus = async () => {
		try {
			status = await ctx.ext.invoke("views.status");
		// catch-exempt: the page's status read (§16) — a read that fails (the page opened before the first pass compiled, or the leaf is refused) leaves the page drawn with nothing new to show; the next write's readStatus re-reads.
		} catch {
			status = null;
		}
		try {
			const check = await ctx.ext.invoke("views.check");
			checkWarnings = Array.isArray(check?.warnings) ? check.warnings : [];
		// catch-exempt: the page's check read (§16) — the same page-level read failure: the list keeps its last badges and the next read retries.
		} catch {
			checkWarnings = [];
		}
		paintStatus();
		paintList();
	};

	// ---- the ordered list (§16) ----
	let sortable = null;
	const badgesOf = (row) => {
		const out = [];
		if (defaultRow?.view === row.name) out.push(ui.badge({ text: t("badgeDefault"), variant: "info" }));
		if (row.internal === true) out.push(ui.badge({ text: t("badgeInternal"), variant: "neutral" }));
		if (row.recursion !== true) out.push(ui.badge({ text: t("badgeRecursionOff"), variant: "neutral" }));
		if (checkWarnings.some((w) => w.code === "RECURSION_SUPPRESSED" && w.view === row.name)) out.push(ui.badge({ text: t("badgeRecursionSuppressed"), variant: "warn" }));
		return out;
	};

	const paintList = () => {
		if (!root.isConnected) return;
		if (sortable) { sortable.remove(); sortable = null; }
		const ordered = [...rows].sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
		sortable = ui.sortableList({
			items: ordered,
			key: (row) => row.id,
			itemLabel: (row) => row.name,
			emptyText: t("noViews"),
			onMove: ({ key, from, to }) => moveRow(key, from.index, to.index),
			render: (row) => {
				const chips = ui.chipGroup({
					compact: true,
					items: [
						...(row.match?.sources ?? []).map((s) => ({ id: `s:${s}`, label: s })),
						...(row.match?.listeners ?? []).map((l) => ({ id: `l:${l}`, label: l }))
					]
				});
				return ui.listItem({
					primary: row.name,
					secondary: [html`${badgesOf(row)}`, html`${chips}`, html`${warnCountOf(row)}`],
					onClick: () => openEditor(row)
				});
			}
		});
		listEl.replaceChildren(sortable);
	};

	const warnCountOf = (row) => {
		const count = checkWarnings.filter((w) => w.view === row.name).length;
		return count > 0 ? ui.badge({ text: `${count}`, variant: "warn", tooltip: t("warnCountTooltip") }) : "";
	};

	// A move rewrites the moved rows' order in steps of 10 (§16): the rows between shift by one step. Order only
	// affects ties, so a transient order is harmless, and §3.5 is transition-based, so a reorder of a suppressed
	// view is never refused.
	const moveRow = async (key, fromIndex, toIndex) => {
		const ordered = [...rows].sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
		const moved = ordered[fromIndex];
		if (!moved || moved.id !== key) return;
		ordered.splice(toIndex, 0, ...ordered.splice(fromIndex, 1));
		const records = ctx.data.records("view", { scopeId: "" });
		for (let i = 0; i < ordered.length; i++) {
			if (ordered[i].order !== (i + 1) * ORDER_STEP) await records.update(ordered[i].id, { order: (i + 1) * ORDER_STEP });
		}
		await readStatus();
	};

	// ---- the default picker (§16, §8.3) ----
	let picker = null;
	const paintDefault = () => {
		if (!root.isConnected) return;
		if (picker) { picker.remove(); picker = null; }
		const options = [...rows].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map((row) => ({ value: row.name, label: row.name }));
		picker = ui.formRow({
			label: t("defaultPickerLabel"),
			control: ui.select({
				options,
				value: defaultRow?.view ?? "",
				placeholder: t("defaultPickerPlaceholder"),
				ariaLabel: t("defaultPickerLabel"),
				onChange: (view) => setDefault(view)
			})
		});
		defaultEl.replaceChildren(picker);
	};

	const setDefault = async (view) => {
		const records = ctx.data.records("view-default", { scopeId: "" });
		if (defaultRow?.id) await records.update(defaultRow.id, { view });
		else await records.create({ view });
		await readStatus();
	};

	// ---- the editor sheet (§16) ----
	let sheet = null;
	let warnTimer = 0;
	let warnNotice = null;

	const editorFields = (draft, created) => {
		const nameInput = ui.textInput({ value: draft.name, readOnly: created, kind: "name", onChange: (v) => { draft.name = v; onDraftChange(); } });
		const descriptionInput = ui.textInput({ value: draft.description ?? "", onChange: (v) => { draft.description = v; onDraftChange(); } });
		const recursionToggle = ui.toggle({ label: t("recursionToggle"), checked: draft.recursion === true, onChange: (v) => { draft.recursion = v; onDraftChange(); } });
		const internalToggle = ui.toggle({ label: t("internalToggle"), checked: draft.internal === true, onChange: (v) => { draft.internal = v; onDraftChange(); } });
		const sourcesToggle = ui.toggle({ label: t("anySourceToggle"), checked: draft.sources.length === 1 && draft.sources[0] === "*", onChange: (v) => { draft.sources = v ? ["*"] : []; onDraftChange(); paintEditorSources(); } });
		const sourcesList = ui.editableList({
			items: draft.sources,
			placeholder: t("sourcesPlaceholder"),
			addLabel: t("sourcesAdd"),
			emptyText: t("sourcesEmpty"),
			onAdd: (v) => { draft.sources.push(v); onDraftChange(); paintEditorSources(); },
			onRemove: (v) => { draft.sources = draft.sources.filter((s) => s !== v); onDraftChange(); paintEditorSources(); }
		});
		const listenersList = ui.editableList({
			items: draft.listeners,
			placeholder: t("listenersPlaceholder"),
			addLabel: t("listenersAdd"),
			emptyText: t("listenersEmpty"),
			onAdd: (v) => { draft.listeners.push(v); onDraftChange(); paintEditorSources(); },
			onRemove: (v) => { draft.listeners = draft.listeners.filter((l) => l !== v); onDraftChange(); paintEditorSources(); }
		});
		warnNotice = ui.notice({ tone: "warn" });
		warnNotice.hidden = true;
		return { nameInput, descriptionInput, recursionToggle, internalToggle, sourcesToggle, sourcesList, listenersList, warnNotice, sourcesHost: sourcesList, listenersHost: listenersList };
	};

	let editorRefs = null;
	const paintEditorSources = () => {
		// The lists are stateless: the caller owns items, so a toggle that clears the sources re-renders them.
		if (!editorRefs) return;
		editorRefs.sourcesHost.setItems?.(editorRefs.draft.sources);
		editorRefs.listenersHost.setItems?.(editorRefs.draft.listeners);
	};

	const onDraftChange = () => {
		clearTimeout(warnTimer);
		warnTimer = setTimeout(rebuildWarnings, WARN_DEBOUNCE_MS);
	};

	const rebuildWarnings = () => {
		if (!editorRefs || !root.isConnected) return;
		const { draft } = editorRefs;
		const field = validateDraft(draft, { name: editorRefs.created === false });
		const messages = [...field.name, ...field.sources, ...field.listeners];
		const live = liveWarnings({ draft, rows, defaultRow, publicRecursion, privateRanges });
		const lines = [...messages, ...live.map((w) => w.message)];
		warnNotice.setText(lines.join(" "));
		warnNotice.hidden = lines.length === 0;
	};

	const openEditor = (row) => {
		const created = row != null;
		const draft = {
			name: row?.name ?? "",
			description: row?.description ?? "",
			sources: [...(row?.match?.sources ?? [])],
			listeners: [...(row?.match?.listeners ?? [])],
			recursion: row?.recursion === true,
			internal: row?.internal === true
		};
		const f = editorFields(draft, created);
		editorRefs = { ...f, draft, created };
		sheet = ui.sheet({
			title: created ? draft.name : t("addView"),
			mode: "edit",
			body: html`
				${ui.formRow({ label: t("nameLabel"), control: f.nameInput })}
				${ui.formRow({ label: t("descriptionLabel"), control: f.descriptionInput })}
				${ui.formRow({ label: "", control: f.recursionToggle, inline: true })}
				${ui.formRow({ label: "", control: f.internalToggle, inline: true })}
				${ui.formRow({ label: "", control: f.sourcesToggle, inline: true })}
				<div class="views-editor__sources">
					${f.sourcesList}
					${f.warnNotice}
				</div>
				${ui.formRow({ label: t("listenersLabel"), control: f.listenersList })}
			`,
			save: async () => {
				const field = validateDraft(draft, { name: created === false });
				if (field.name.length > 0 || field.sources.length > 0 || field.listeners.length > 0) return false;
				const records = ctx.data.records("view", { scopeId: "" });
				const fields = { name: draft.name, description: draft.description, match: { sources: [...draft.sources], listeners: [...draft.listeners] }, recursion: draft.recursion, internal: draft.internal };
				if (created) await records.update(row.id, fields);
				else await records.create(fields);
				await readStatus();
				return true;
			}
		});
		sheet.open();
		rebuildWarnings();
	};

	// ---- the classify tester (§16) ----
	const paintTester = () => {
		if (!root.isConnected || testerEl.childElementCount > 0) return;
		let address = "";
		let listener = "";
		const resultGrid = document.createElement("div");
		const addressInput = ui.textInput({ placeholder: t("testerAddressPlaceholder"), kind: "address", onChange: (v) => (address = v) });
		const listenerOptions = [...new Set(rows.flatMap((row) => row.match?.listeners ?? []))].map((l) => ({ value: l, label: l }));
		const listenerInput = ui.combobox({ options: listenerOptions, value: "", placeholder: t("testerListenerPlaceholder"), allowCustom: true, onChange: (v) => (listener = v) });
		const run = async () => {
			const answer = await ctx.ext.invoke("views.classify", { client: address, listener: listener || null });
			const grid = ui.fieldGrid({
				items: [
					{ label: t("testerView"), value: answer?.view ?? "" },
					{ label: t("testerMatchedBy"), value: answer?.matched?.by ?? "" },
					{ label: t("testerSource"), value: answer?.matched?.source ?? "" },
					{ label: t("testerListener"), value: answer?.matched?.listener ?? "" },
					{ label: t("testerShadowed"), value: (Array.isArray(answer?.shadowed) ? answer.shadowed : []).join(", ") },
					{ label: t("testerRecursion"), value: answer?.recursion === true ? t("yes") : t("no") },
					{ label: t("testerInternal"), value: answer?.internal === true ? t("yes") : t("no") },
					{ label: t("testerIsLan"), value: answer?.isLan === true ? t("yes") : t("no") },
					{ label: t("testerVersion"), value: String(answer?.version ?? "") }
				]
			});
			resultGrid.replaceChildren(grid);
		};
		const card = ui.card({
			title: t("testerTitle"),
			body: html`
				${ui.formRow({ label: t("testerAddressLabel"), control: addressInput })}
				${ui.formRow({ label: t("testerListenerLabel"), control: listenerInput })}
				${ui.actionButton({ label: t("testerRun"), run })}
				<div data-testid="views-classify-result">${resultGrid}</div>
			`
		});
		testerEl.replaceChildren(card);
		// The listener pool grows with the rows: re-read the combobox's options in place.
		off.push({ dispose: () => {} });
	};

	const paintStatus = () => {
		if (!statusEl) return;
		faultNotice.hidden = !status?.lastFault;
		pushNotice.hidden = !(status?.push && status.push.ok === false);
		statusEl.replaceChildren(
			ui.chipGroup({
				compact: true,
				items: [
					{ id: "version", label: `v${status?.version ?? 0}` },
					...(status?.push ? [{ id: "push", label: status.push.ok === false ? t("pushFailed") : `v${status.push.version ?? ""}` }] : [])
				]
			})
		);
	};

	paintTester();
	readStatus();

	return {
		dispose() {
			clearTimeout(warnTimer);
			for (const o of off) (typeof o === "function" ? o : o.dispose)?.();
			sheet?.close?.();
		}
	};
}

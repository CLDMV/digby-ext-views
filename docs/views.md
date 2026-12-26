# `views` extension

> Views — built on @cldmv/rummage.

| | |
|---|---|
| **id** | `views` |
| **node half** | `src/api/views/` → `ext.<app>.views.*` |
| **renderer half** | `src/view/views/` (composed; folder presence opts in) |
| **required** | no |
| **activation** | `onStartup` |
| **soft deps** | — |

## What it does

The views page lists the views in order, edits them and picks the default one; when two people move views at the same time, part of one move can be left out without a notice (CLDMV/rummage#1366).

Before a save, the editor warns if a view that a forward zone names would have no recursion. It takes those zones from the `forwards` list of `views.check` (`{ view, zone }`, or null when zones gave no answer).

A view with a stored setting that can't be used is left out. Saving it in the editor sends the values shown in place of what can't be used, and a place in the order that can't be used becomes the last one. That is a save like any other: the server can refuse it. Where a value shown can't be used either, the editor says to change it first. A view whose name can't be used has to be removed and made again. An update over the API that leaves another setting unusable is still accepted (except `match`, which every update must leave usable), so they can be repaired one at a time, and `views.check` and the list say the view stays left out until all are right.

A move that would write a view with a damaged `match` or name is not sent, as the server would refuse it; the page names that view and the list keeps its order. Nothing is numbered around it: repair or delete it first.

## The sectional layout

Both halves are slothlet trees mounted at `ext.<app>.views` — the node tree on the
ext-host, the view tree on the renderer's composed instance. Sibling leaves reach each other
through `self`; other extensions reach you through `self.ext.<app>.<slug>.*` (permission-
gated); shared non-leaf code lives in `src/lib/` (directly importable, shared across
instances). Remember the EXTENT RULE: `self`/scoped bindings only dereference inside a call
that entered through the composed api — capture what a stored closure needs during
`activate()`/your render (`context.own` is your own composed node, handed to you).

## Public API

What `context.extensions.get("views")` returns. Document each method.

### `leaving(change)` (CLDMV/digby#113)

Says which busy devices would stop counting as inside (in an internal view that may use recursion) if a change were saved. It has to be asked before the write: afterwards those devices are outside already, and the answer is empty. It writes nothing and leaves the compiled snapshot alone.

`change` is one of these, or a list of them taken in order:

- `{ type: "view", op: "create" | "update", id, fields }`, judged by the rules of the write, so merged as the save would merge it
- `{ type: "view", op: "delete", id }` (the rules for deleting are left to the write)
- `{ type: "view-default", op, id, fields }`
- `{ type: "setting", name, value }`, where `name` is `privateRanges` or `publicRecursion`. Taking a stored value back (`null`) can't be judged: the app may have a default of its own, and the host tells it only while nothing is stored

The answer is the server's (`server.askers.leaving`): a list of `{ address, listener, asked, before, after }`, at most 64, with `before` and `after` as `{ view, internal, recursion }`. A change the write rules refuse is refused with the same code. Anything else that can't be judged, an unknown `id` included, is `BAD_VIEW` on `change`; it is never answered with an empty list. The leaf is views' own: not public, and with no gate. Its answer holds devices' addresses, so what a person can reach is another leaf, the command `views.leaving`, which answers only an administrator (a read-only one too) and refuses everybody else with `PERMISSION_DENIED`.

#### When the page asks

The page asks before it saves in the view editor and before it takes another default view. If the server names busy devices, a question lists up to three of them and how many more there are, with "Save anyway" and "Cancel". Cancel writes nothing: the editor keeps what was typed, and the default picker goes back to the stored view.

While the editor waits for the answer, its form takes no input.

The question never holds up a save. When the device is offline, the command is refused or fails, or nothing has answered after 2 seconds, the save goes ahead. The page then says that it couldn't check, but not when it is offline, and not to somebody who isn't an administrator.

Leaving the page doesn't take a save back. If the answer comes after that and names nobody, or none comes, the change is written. If it names devices, nothing is written, because nobody can be asked any more, and a notification says so. A question that is already open can still be answered. Of two choices of a default view only the last is written, also when the page was left and opened again in between.

The page doesn't ask before a view is moved, which shows at once and is taken back with one key, and can't ask before `privateRanges` or `publicRecursion` is changed, which happens on the settings page.

## Removing a view and zones (CLDMV/digby#94)

A removal asks zones which zones use the view. If zones is not installed, the removal goes through; a zones that rummage could not load at all (a broken manifest, a missing required extension, a platform it is not for) counts as not installed, because the host has no way to tell the two apart. If zones is installed but gives no list (it is switched off, not available in this app, blocked, or still starting), the removal is refused with `ZONES_UNAVAILABLE` on `name` and nothing is written; if it is switched off, switch it on, and remove the view again once zones is running. An app that marks zones as not available therefore refuses every removal but keeps the stored records whole. A call to zones that fails also fails the removal, with that failure's own error. The default view is still refused `DEFAULT_DELETE` first. `check()` is only a report: when an installed zones gives no list it cannot make the `DANGLING_ZONE_VIEW` and `FORWARD_VIEW_NO_RECURSION` reports, and says so with the warning `ZONES_UNAVAILABLE` (CLDMV/digby#96); without zones installed there is no such warning.

## Leaves open to one caller

### `removed(names)` (CLDMV/digby#76)

Returns the names among `names` that have been removed: a deleted `view` record carries the name and no live one does. A removal leaves a tombstone that keeps its fields and is never pruned, so the answer holds until a view with that name is created again. A name that never existed is not returned. The leaf reads the store, never the compiled snapshot, and a failed read fails the call.

Only `@cldmv/digby-ext-zones` may call it (`callers: { removed: [...] }` in the manifest; it is not in `public`). Zones calls it inside a save's own action for the view names the save adds, and refuses the save with `VIEW_REMOVED` when one was removed. With views not installed or switched off there is no leaf and zones saves as before.

### `classify(what)` (CLDMV/digby#19)

Says which view an address belongs to. It answers two questions for `networks`: is the router in an inside view, and is a second DNS server outside.

`what` is `{ client, listener }`: `client` is the address as text or as 4 or 16 octets, and `listener` is a listener name or null (null sees only the views tied to no listener). The answer is `{ view, recursion, internal, isLan, matched: { by, source, listener }, shadowed, version }`, where `version` is that of the compiled snapshot it was read from.

It refuses with `NOT_COMPILED` before the first compile, `BAD_ADDRESS` for a client that isn't an address and `BAD_LISTENER` for a listener that is neither a string nor null.

Of the other extensions, only `@cldmv/digby-ext-networks` may call the leaf (`callers: { classify: [...] }` in the manifest; it is not in `public`). The grant covers the leaf only. The same answer is also registered as the `views.classify` command, which the client and any extension can invoke. It isn't the hot path: the server classifies each query with the function in the snapshot pushed to it, and never calls this leaf.

### `list()` (CLDMV/digby#22)

Returns `{ views, default, defaultRow }`: `views` is the stored view rows sorted by `order`, then name; `default` is the name of the default view, or null; `defaultRow` is the row that holds it, with at least its `id` and `view`, or null. The leaf reads the store, never the compiled snapshot, so a change shows with the next call.

`default` is null until the first compile pass has written the default views. If that pass finds views in the store but none named `public`, it stays null until an administrator picks a default. Clients that match no view then get the built-in `(fallback)` view, which isn't in `views`.

Of the other extensions, only `@cldmv/digby-ext-machines` may call the leaf (`callers: { list: [...] }` in the manifest; it is not in `public`). The grant covers the leaf only. The same answer is also registered as the `views.list` command, which the client and any extension can invoke. `machines` writes device names into views the administrator chooses, so it has to know which views exist and which one is the default: the default view is what strangers get, so no device name goes there.

### `findings()` (CLDMV/digby#18)

Says what is wrong with views, as a finished list; an empty list means nothing is. It answers from memory: no request, no read, no write. Each entry is `{ code, subject, weight, since, reason, values, link }`, and `link` is `views`. The texts are under `views.finding.<name>.page`, `.message` and `.steps`, one per reason; a message has no placeholder.

`views.push` (subject `views`) is there while the last run of the compile tick failed: the views couldn't be read, built or stored, or the server didn't take them. It starts with the first failure and ends with the next run that succeeds. `since` is the time of the first failure in a row. `values.error` is the failure's text, cut to 500 characters. `reason` is `start` while the server has no views, and `weight` is then `outage`, because the server answers every question with an error. While it has views `weight` is `risk`, because the state before the change still applies, and `reason` is `push` when the server refused the views and `compile` otherwise. Whether it has them is asked of the server (`server.snapshot.served`, CLDMV/digby#159), so a restart of views alone doesn't read as a server without views. It is asked only while there is a failed or stuck run to report, once a second, with a second to answer. Without an answer `reason` is `unknown` and `weight` `risk`. A change that is still waiting to be compiled isn't a finding.

A run that has been open for more than 60 s is stuck, mostly on a store that does not answer. No later run starts beside it, so changes aren't taken over until it ends; it isn't cut off. `views.push` then has the `reason` `stuck` (`weight` `risk`), `stuck-start` (`outage`) while the server has no views at all, or `stuck-unknown` (`risk`) when it gave no answer, `since` is when the run began and `values` is empty. It stands in place of an earlier failure's entry and goes when the run ends. The views page says the same. Restarting views or Digby is the repair.

`views.skipped` (one per view, `subject` is the record's id, or `unknown` for a row without one) is there while a compile leaves a stored view out: `reason` `damaged` for a view that fails its rules, `limit` for one beyond the 64 views or the 65,536 entries. `values` is `{ id, name, rule }` (`name` is the id for a view without a usable name), `weight` is `risk`. `since` is the first compile that left it out. It ends with the first compile that no longer does; a view that breaks again later counts anew. While the store can't be read or the views can't be built, the last list stays.

Only `@cldmv/digby-ext-health` may call the leaf (`callers: { findings: [...] }` in the manifest; it is not in `public`), and there is no command of it.

## Commands

`manifest.contributes.commands` — list each id + what it does.

## Contributes

Views (with target slots), settings, action types, source types.

## Settings

`manifest.settings` — id, type, default, what it controls.

## Notes / gotchas

Anything non-obvious.

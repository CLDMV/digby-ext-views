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

TODO: describe the user-facing behaviour and where it shows up in the shell.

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

## Leaves open to one caller

### `removed(names)` (CLDMV/digby#76)

Returns the names among `names` that have been removed: a deleted `view` record carries the name and no live one does. A removal leaves a tombstone that keeps its fields and is never pruned, so the answer holds until a view with that name is created again. A name that never existed is not returned. The leaf reads the store, never the compiled snapshot, and a failed read fails the call.

Only `@cldmv/digby-ext-zones` may call it (`callers: { removed: [...] }` in the manifest; it is not in `public`). Zones calls it inside a save's own action for the view names the save adds, and refuses the save with `VIEW_REMOVED` when one was removed. With views not installed or switched off there is no leaf and zones saves as before.

## Commands

`manifest.contributes.commands` — list each id + what it does.

## Contributes

Views (with target slots), settings, action types, source types.

## Settings

`manifest.settings` — id, type, default, what it controls.

## Notes / gotchas

Anything non-obvious.

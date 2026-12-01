#!/usr/bin/env bash
# The V4a review's REQUIRED red round: five mutations against the tip, each applied, run, and RESTORED (the pod copy
# has no .git — save and restore the file bytes with cp/mv, never git).
set -u
mut() { # $1 label, $2 file, $3 old, $4 new, $5... suite files
	local label="$1" file="$2" old="$3" new="$4"; shift 4
	cp "$file" "$file.red-bak" || { echo "MUTATION $label: BACKUP-FAIL"; return; }
	if ! node -e '
		const fs = require("fs");
		const [file, old, ne] = process.argv.slice(1);
		let s = fs.readFileSync(file, "utf8");
		if (!s.includes(old)) { console.error("APPLY-FAIL: the anchor is missing in " + file); process.exit(3); }
		fs.writeFileSync(file, s.replace(old, ne));
	' "$file" "$old" "$new"; then
		echo "MUTATION $label: APPLY-FAIL (exit 3)"
		mv "$file.red-bak" "$file"
		return
	fi
	node tests/run-vitest.mjs "$@" > tmp/red-suite.log 2>&1
	local rc=$?
	if [ "$rc" -ne 0 ]; then echo "MUTATION $label: RED (exit $rc)"; grep -a "FAIL " tmp/red-suite.log | head -3; else echo "MUTATION $label: STILL-GREEN (exit 0) — THE GUARD IS VACUOUS"; fi
	mv "$file.red-bak" "$file"
}

mut2() { # $1 label, $2 file, $3 old1, $4 new1, $5 old2, $6 new2, $7... suite files — two replacements, one run
	local label="$1" file="$2" old1="$3" new1="$4" old2="$5" new2="$6"; shift 6
	cp "$file" "$file.red-bak" || { echo "MUTATION $label: BACKUP-FAIL"; return; }
	if ! node -e '
		const fs = require("fs");
		const [file, o1, n1, o2, n2] = process.argv.slice(1);
		let s = fs.readFileSync(file, "utf8");
		for (const [o, n] of [[o1, n1], [o2, n2]]) {
			if (!s.includes(o)) { console.error("APPLY-FAIL: the anchor is missing in " + file + ": " + o.slice(0, 40)); process.exit(3); }
			s = s.replace(o, n);
		}
		fs.writeFileSync(file, s);
	' "$file" "$old1" "$new1" "$old2" "$new2"; then
		echo "MUTATION $label: APPLY-FAIL (exit 3)"
		mv "$file.red-bak" "$file"
		return
	fi
	node tests/run-vitest.mjs "$@" > tmp/red-suite.log 2>&1
	local rc=$?
	if [ "$rc" -ne 0 ]; then echo "MUTATION $label: RED (exit $rc)"; grep -a "FAIL " tmp/red-suite.log | head -3; else echo "MUTATION $label: STILL-GREEN (exit 0) — THE GUARD IS VACUOUS"; fi
	mv "$file.red-bak" "$file"
}

mkdir -p tmp
echo "=== the tip, no mutations: the full suite"
npm test > tmp/red-full.log 2>&1
echo "NPM-TEST-EXIT:$?"
grep -aE "^ Test Files|^      Tests" tmp/red-full.log | tail -2
echo "--- the failing test's block (the log's tail):"
tail -c 4500 tmp/red-full.log

echo "=== M1: drop the data:changed mark -> compose-push's write test"
mut "M1-data:changed" "src/api/views/views.mjs" \
	'if (frame?.type === "view" || frame?.type === "view-default") tickState.markDirty();' \
	'void frame; // MUTATION M1: the mark is dropped' \
	tests/compose-push.test.vitest.mjs

echo "=== the settings mark -> compose-push's flip test"
mut "M-settings-mark" "src/api/views/views.mjs" \
	'if (key === "privateRanges" || key === "publicRecursion") tickState.markDirty();' \
	'void key; // MUTATION: the settings mark is dropped' \
	tests/compose-push.test.vitest.mjs

echo "=== M2: a no-op push -> compose-push's server readback"
mut "M2-noop-push" "src/lib/tick.mjs" \
	'const answer = await push("views", out.snapshot);' \
	'const answer = { version: out.snapshot.version }; // MUTATION M2: the push never happens' \
	tests/compose-push.test.vitest.mjs

echo "=== M4: no inFlight guard -> the P2 single-flight test"
mut "M4-single-flight" "src/lib/tick.mjs" \
	'if (inFlight) return Promise.resolve();' \
	'' \
	tests/views/tick.test.vitest.mjs

echo "=== no stopped checks (the swap's and the push's) -> the deactivate test"
mut2 "M-stopped" "src/lib/tick.mjs" \
	'if (out.swapped && !stopped) {' \
	'if (out.swapped) { // MUTATION: the swap ignores stop' \
	'if (!stopped && pushPending && out.snapshot) {' \
	'if (pushPending && out.snapshot) { // MUTATION: the push ignores stop' \
	tests/views/tick.test.vitest.mjs

echo "=== red round done; every mutation restored"
for f in src/api/views/views.mjs src/lib/tick.mjs; do [ -f "$f.red-bak" ] && echo "RESTORE-MISSED: $f"; done
echo "RESTORE-CHECK-DONE"

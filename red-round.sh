#!/usr/bin/env bash
# The V4a r2 review's red round: seven mutations against the tip, each applied, run, and RESTORED (the pod copy has
# no .git — save and restore the file bytes with cp/mv, never git). Every step's exit code is echoed; a mutation
# "records red" when its targeted suite exits non-zero.
set -u
mkdir -p tmp

cat > tmp/mutate.cjs <<'NODEEOF'
// Usage: node tmp/mutate.cjs <file> <pairs.json>
// pairs.json: [["old", "new"], ...] — every old must occur EXACTLY once in the file.
const fs = require("fs");
const [file, pairsPath] = process.argv.slice(2);
const pairs = JSON.parse(fs.readFileSync(pairsPath, "utf8"));
let s = fs.readFileSync(file, "utf8");
for (const [old, ne] of pairs) {
	const n = s.split(old).length - 1;
	if (n !== 1) { console.error(`APPLY-FAIL: ${JSON.stringify(old.slice(0, 50))} occurs ${n} times in ${file}`); process.exit(3); }
	s = s.replace(old, ne);
}
fs.writeFileSync(file, s);
NODEEOF

mut() { # $1 label, $2 file, $3 pairs.json, $4... suite files
	local label="$1" file="$2" pairs="$3"; shift 3
	cp "$file" "$file.red-bak" || { echo "MUTATION $label: BACKUP-FAIL"; return; }
	if ! node tmp/mutate.cjs "$file" "$pairs"; then
		echo "MUTATION $label: APPLY-FAIL (exit 3)"
		mv "$file.red-bak" "$file"
		return
	fi
	node tests/run-vitest.mjs "$@" > tmp/red-suite.log 2>&1
	local rc=$?
	if [ "$rc" -ne 0 ]; then echo "MUTATION $label: RED (exit $rc)"; grep -a "FAIL " tmp/red-suite.log | head -3; else echo "MUTATION $label: STILL-GREEN (exit 0) — THE GUARD IS VACUOUS"; fi
	mv "$file.red-bak" "$file"
}

echo "=== the tip, no mutations: the full suite"
npm test > tmp/red-full.log 2>&1
echo "TIP-EXIT:$?"
grep -aE "^ Test Files|^      Tests" tmp/red-full.log | tail -2

cat > tmp/m1.json <<'EOF'
[["if (frame?.type === \"view\" || frame?.type === \"view-default\") tickState.markDirty();", "void frame; // MUTATION M1: the mark is dropped"]]
EOF
echo "=== M1: drop the data:changed mark -> compose-push's write test"
mut "M1-data:changed" "src/api/views/views.mjs" tmp/m1.json tests/compose-push.test.vitest.mjs

cat > tmp/ms.json <<'EOF'
[["if (key === \"privateRanges\" || key === \"publicRecursion\") tickState.markDirty();", "void key; // MUTATION MS: the settings mark is dropped"]]
EOF
echo "=== MS: drop the settings mark -> compose-push's flip test"
mut "MS-settings-mark" "src/api/views/views.mjs" tmp/ms.json tests/compose-push.test.vitest.mjs

cat > tmp/m2.json <<'EOF'
[["const answer = await push(\"views\", out.snapshot);", "const answer = { version: out.snapshot.version }; // MUTATION M2: the push never happens"]]
EOF
echo "=== M2: a no-op push -> compose-push's server readback"
mut "M2-noop-push" "src/lib/tick.mjs" tmp/m2.json tests/compose-push.test.vitest.mjs

cat > tmp/m4.json <<'EOF'
[["if (inFlight) return Promise.resolve();", ""]]
EOF
echo "=== M4: no inFlight guard -> the P2 single-flight test"
mut "M4-single-flight" "src/lib/tick.mjs" tmp/m4.json tests/views/tick.test.vitest.mjs

cat > tmp/m5-tick.json <<'EOF'
[
	["if (!stopped) sync(); // a stopped tick's flags belong to no activation — the re-activate cleared the state", "sync(); // MUTATION M5: the stopped tick syncs anyway"],
	["isStopped: () => stopped", "isStopped: undefined // MUTATION M5"],
	["if (pushPending && out.snapshot) {", "if (pushPending && out.snapshot) { // MUTATION M5: the push ignores stop"],
	["if (stopped) return Promise.reject(new Error(\"views: the compile tick was stopped before the pass ran\"));", ""]]
EOF
cat > tmp/m5-compile.json <<'EOF'
[["if (isStopped?.()) return { swapped: false, snapshot: previous, warnings };", ""]]
EOF
echo "=== M5: every stopped check removed -> the stop tests"
cp src/lib/tick.mjs src/lib/tick.mjs.red-bak
cp src/lib/compile-run.mjs src/lib/compile-run.mjs.red-bak
if node tmp/mutate.cjs src/lib/tick.mjs tmp/m5-tick.json && node tmp/mutate.cjs src/lib/compile-run.mjs tmp/m5-compile.json; then
	node tests/run-vitest.mjs tests/views/tick.test.vitest.mjs > tmp/red-suite.log 2>&1
	rc=$?
	if [ "$rc" -ne 0 ]; then echo "MUTATION M5-stopped-everywhere: RED (exit $rc)"; grep -a "FAIL " tmp/red-suite.log | head -3; else echo "MUTATION M5-stopped-everywhere: STILL-GREEN — VACUOUS"; fi
else
	echo "MUTATION M5-stopped-everywhere: APPLY-FAIL"
fi
mv src/lib/tick.mjs.red-bak src/lib/tick.mjs
mv src/lib/compile-run.mjs.red-bak src/lib/compile-run.mjs

cat > tmp/m6.json <<'EOF'
[["\twhile (total > ENTRY_LIMIT && kept.length > 1) {\n\t\tconst dropped = kept.pop(); // never the default: it sorts first\n\t\ttotal -= entryCount(dropped);\n\t\twarnings.push({ code: \"TOO_MANY\", id: dropped.id, message: \"the row is outside the 65,536-entry budget and is skipped\" });\n\t}", "\t// MUTATION M6: the budget drop is gone"]]
EOF
echo "=== M6: the entry-budget drop removed -> the budget tests"
mut "M6-budget" "src/lib/compile-run.mjs" tmp/m6.json tests/views/tick.test.vitest.mjs tests/views/check.test.vitest.mjs

echo "=== red round done; every mutation restored"
for f in src/api/views/views.mjs src/lib/tick.mjs src/lib/compile-run.mjs; do [ -f "$f.red-bak" ] && echo "RESTORE-MISSED: $f"; done
echo "RESTORE-CHECK-DONE"

#!/usr/bin/env bash
# The M5 re-run: the stopped checks, with anchors that occur exactly once each.
set -u
mkdir -p tmp
cat > tmp/mutate.cjs <<'NODEEOF'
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

cat > tmp/m5b.json <<'EOF'
[["if (isStopped?.()) return { swapped: false, snapshot: previous, warnings };", ""]]
EOF
echo "=== M5b: the swap guard removed -> the stop tests"
mut "M5b-swap-guard" "src/lib/compile-run.mjs" tmp/m5b.json tests/views/tick.test.vitest.mjs

cat > tmp/m5c.json <<'EOF'
[
	["if (!stopped) sync(); // a stopped tick's flags belong to no activation — the re-activate cleared the state", "sync(); // MUTATION M5: the stopped tick syncs anyway"],
	["staleFrom: lastSwapped, isStopped: () => stopped }", "staleFrom: lastSwapped } // MUTATION M5: no isStopped to the pass"],
	["await seed({ query, apply, isStopped: () => stopped });", "await seed({ query, apply }); // MUTATION M5: no isStopped to the seed"],
	["if (!stopped && pushPending && out.snapshot) {", "if (pushPending && out.snapshot) { // MUTATION M5: the push ignores stop"],
	["if (stopped) return Promise.reject(new Error(\"views: the compile tick was stopped before the pass ran\"));", ""]]
EOF
echo "=== M5c: the tick's own stopped checks removed -> the stop tests"
mut "M5c-tick-checks" "src/lib/tick.mjs" tmp/m5c.json tests/views/tick.test.vitest.mjs

echo "=== done; every mutation restored"
for f in src/lib/compile-run.mjs src/lib/tick.mjs; do [ -f "$f.red-bak" ] && echo "RESTORE-MISSED: $f"; done
echo "RESTORE-CHECK-DONE"

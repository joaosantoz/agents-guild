failed=0
for n in 1 2 3 4 5 6 7 8 9 10; do
  began=$(date +%s); node --test --test-timeout=20000 tests/changed-command.test.ts tests/ending.test.ts > trial/one.txt 2>&1; code=$?
  echo "run $n: code $code, $(( $(date +%s) - began )) s, $(grep -E '^ℹ (pass|fail)' trial/one.txt | tr '\n' ' ')"; [ $code = 0 ] || { failed=$((failed+1)); grep -A12 "✖" trial/one.txt | head -40; }
  echo "left alive: $(ps -axo pid,command | grep 'scripts/changed.ts' | grep -vc grep)"
done
echo "$failed of 10 failed"; [ $failed = 0 ]

# Runs the whole suite as the workflow does, and says the number of the runner, of the file of the command and of the commands it starts.
( while :; do ps -axo pid,ppid,command | grep -E "node --test|changed-command.test|scripts/changed.ts" | grep -v grep | cut -c1-150; sleep 1; done ) > trial/ps.txt & watcher=$!
npm run check > trial/check.txt 2>&1; code=$?
kill $watcher
sort -u trial/ps.txt | head -40
grep -E "^ℹ|^✖" trial/check.txt | head -30
exit $code

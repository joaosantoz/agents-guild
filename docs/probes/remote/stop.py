import fcntl, json, os, pty, shlex, struct, subprocess, sys, tempfile, termios, threading, time

via, cut, start = sys.argv[1:4]
CREATED = ".config/herdr-core/config.toml agent.sh received"
if os.environ.get("MAY_STOP_AND_OVERWRITE") != "yes":
    sys.exit("This test stops the machine that it reaches and writes its hc configuration. Run it against a throwaway VM, with MAY_STOP_AND_OVERWRITE=yes.")
look = f'for file in {CREATED}; do [ -e "$file" ] && echo "$file"; done; echo checked'
found = subprocess.run([*shlex.split(via), look], capture_output=True, text=True, timeout=30).stdout.split()
if found != ["checked"]:
    sys.exit(f"Nothing was changed. The machine has files that this test would overwrite, or it can't be reached: {found}")
AGENT = "printf '\\033]7501;state=working:app=x\\033\\\\'; sleep 1; printf '\\033]7501;state=idle:app=x\\033\\\\'; exec cat >> \"$1\"\n"
root = tempfile.mkdtemp(prefix="hc-probe.", dir="/tmp")
for name in ("home", "state", "run"):
    os.mkdir(f"{root}/{name}", 0o700)
environment = {"HOME": f"{root}/home", "XDG_STATE_HOME": f"{root}/state", "XDG_RUNTIME_DIR": f"{root}/run", "HC_SESSION": "probe", "PATH": os.environ["PATH"], "TERM": "xterm-256color", "SHELL": "/bin/sh"}
started = time.time()


def say(text):
    print(f"{time.time() - started:6.1f}s {text}", flush=True)


def hc(*options):
    result = subprocess.run(["hc", *options], capture_output=True, text=True, env=environment, timeout=90)
    return (result.stdout or result.stderr).strip()


def remote(command, text=None):
    return subprocess.run([*shlex.split(via), command], input=text, capture_output=True, text=True, timeout=30).stdout


def machine():
    return ",".join(found["state"] for found in json.loads(hc("machine", "ls", "--json"))["machines"])


def listed():
    return [f"{found['address']} {found['state']} {(found.get('status') or {}).get('state')}" for found in json.loads(hc("ls", "--json"))["terminals"]]


def shell(command):
    subprocess.run(command, shell=True, check=True, capture_output=True, timeout=90)


def watch_events(events):
    for line in events.stdout:
        event = json.loads(line)
        params = event.get("params", {})
        kind = params.get("type") or event.get("method", "snapshot")
        if kind != "heartbeat":
            say(f"event {kind} {params.get('state') or ''} {params.get('address') or ''}".rstrip())


def type_without_enter(address):
    child, terminal = pty.fork()
    if child == 0:
        os.execvpe("hc", ["hc", "attach", address], environment)
    fcntl.ioctl(terminal, termios.TIOCSWINSZ, struct.pack("HHHH", 25, 90, 0, 0))

    def drain():
        try:
            while os.read(terminal, 65536):
                pass
        except OSError:
            return

    threading.Thread(target=drain, daemon=True).start()
    time.sleep(3)
    os.write(terminal, b"typed text ")
    time.sleep(0.5)


def watch(seconds, until=None):
    seen = None
    end = time.time() + seconds
    while time.time() < end and (seen is None or until is None or f"machine {until}," not in seen):
        now = f"machine {machine()}, ls {listed()}"
        if now != seen:
            say(now)
            seen = now
        time.sleep(2)


def wait_for(send):
    output, _ = send.communicate()
    say(f"the send ended with code {send.returncode} {output.strip()}")


say(hc("machine", "add", "--via", via, "--name", "vm", "--session", "probe", "--install", "--json"))
remote("mkdir -p ~/.config/herdr-core; echo 'draft_wait = 30' > ~/.config/herdr-core/config.toml; cat > agent.sh", AGENT)
time.sleep(3)
opened = json.loads(hc("run", "--bg", "--json", "--no-parent", "--on", "vm", "--", "/bin/sh", "agent.sh", "received"))
address = opened["address"]
say(f"agent at {address}")
events = subprocess.Popen(["hc", "events", "--json"], stdout=subprocess.PIPE, text=True, env=environment)
threading.Thread(target=watch_events, args=(events,), daemon=True).start()
type_without_enter(address)
send = subprocess.Popen(["hc", "send", "--json", "--", address, "MESSAGE"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, env=environment)
say("the send starts, and waits for the typed text")
threading.Thread(target=wait_for, args=(send,), daemon=True).start()
time.sleep(2)
shell(cut)
say("the machine is stopped")
watch(90)
say(f"get while stopped: {hc('get', '--json', address)}")
say(f"a send while stopped: {hc('send', '--json', '--', address, 'WHILE-STOPPED')}")
shell(start)
say("the machine is started")
watch(400, "connected")
watch(10)
say(f"get after: {hc('get', '--json', address)}")
say(f"a send to the old address after: {hc('send', '--json', '--', address, 'AFTER')}")
time.sleep(3)
say(f"the agent received {remote('cat received 2>/dev/null')!r}")
events.kill()
remote(f"rm -f {CREATED}")
hc("machine", "rm", "vm")
hc("server", "stop")
print(f"private folder {root}", flush=True)
os._exit(0)

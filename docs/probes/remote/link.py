import fcntl, json, os, pty, signal, struct, subprocess, sys, termios, threading, time

scenario = sys.argv[1]
AGENT = "printf '\\033]7501;state=working:app=x\\033\\\\'; sleep 1; printf '\\033]7501;state=idle:app=x\\033\\\\'; exec cat > \"$1\"\n"
started = time.time()


def say(text):
    print(f"  {time.time() - started:5.1f}s {text}", flush=True)


def hc(*options):
    result = subprocess.run(["hc", *options], capture_output=True, text=True)
    return (result.stdout or result.stderr).strip()


def remote(command, text=None):
    return subprocess.run(["ssh", "vm", command], input=text, capture_output=True, text=True).stdout


def process(pattern):
    return int(subprocess.run(["pgrep", "-u", "root", "-f", "-o", pattern], capture_output=True, text=True).stdout)


def watch_events():
    for line in events.stdout:
        event = json.loads(line)
        say(f"hc events: {event.get('params', {}).get('type') or event.get('method', 'snapshot')}")
    say(f"hc events ended with code {events.wait()}")


def drain(terminal):
    try:
        while os.read(terminal, 65536):
            pass
    except OSError:
        return


def type_without_enter(address):
    child, terminal = pty.fork()
    if child == 0:
        os.execvp("hc", ["hc", "attach", address])
    fcntl.ioctl(terminal, termios.TIOCSWINSZ, struct.pack("HHHH", 25, 90, 0, 0))
    threading.Thread(target=drain, args=(terminal,), daemon=True).start()
    time.sleep(3)
    os.write(terminal, b"typed text ")
    time.sleep(0.5)


def wait_for(send):
    output, _ = send.communicate()
    say(f"the send ended with code {send.returncode} {output.strip()}")


hc("machine", "add", "vm", "--name", "remote", "--install", "--json")
remote("mkdir -p ~/.config/herdr-core; echo 'draft_wait = 8' > ~/.config/herdr-core/config.toml; cat > agent.sh", AGENT)
address = json.loads(hc("run", "--bg", "--json", "--no-parent", "--on", "remote", "--", "/bin/sh", "/home/vm/agent.sh", "/home/vm/received"))["address"]
events = subprocess.Popen(["hc", "events", "--json"], stdout=subprocess.PIPE, text=True)
threading.Thread(target=watch_events, daemon=True).start()
type_without_enter(address)
link = process("ssh -S .*connect")
send = subprocess.Popen(["hc", "send", "--json", "--", address, "MESSAGE"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
say("the send starts, and waits for the typed text")
threading.Thread(target=wait_for, args=(send,), daemon=True).start()
time.sleep(1)
if scenario == "killed":
    send.kill()
if scenario == "frozen":
    os.kill(link, signal.SIGSTOP)
    say("the connection freezes")
    time.sleep(1)
    send.kill()
if scenario == "cut":
    os.kill(link, signal.SIGKILL)
    say("the connection is cut")
if scenario == "core":
    os.kill(process("hc serve"), signal.SIGKILL)
    say("the local core is killed")
if scenario == "unreachable":
    subprocess.run("pkill -9 -o -x sshd; pkill -9 -f sshd-session", shell=True)
    say("the other computer can't be reached")
time.sleep(12)
if scenario == "unreachable":
    say(f"hc ls: {hc('ls', '--json')}")
    subprocess.run(["/usr/sbin/sshd"])
    say("the other computer is back")
    time.sleep(10)
say(f"the agent received {remote('cat received')!r}")
events.kill()
os._exit(0)

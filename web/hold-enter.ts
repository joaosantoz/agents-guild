// A held Enter repeats the press, and the focus can go meanwhile to another button or to a field that sends.
export function holdEnter(event: KeyboardEvent): void {
  if (event.key !== "Enter") return;
  if (event.repeat) return event.preventDefault();
  const letGo = new AbortController();
  const options = { capture: true, signal: letGo.signal };
  document.addEventListener("keydown", (later) => {
    if (later.key !== "Enter") return;
    if (later.repeat) later.preventDefault();
    else letGo.abort();
  }, options);
  document.addEventListener("keyup", ({ key }) => key === "Enter" && letGo.abort(), options);
}

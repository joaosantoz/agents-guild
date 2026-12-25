const swallow = (event: Event): void => event.stopImmediatePropagation();

// The browser gives the focus back as soon as a dialog closes, but says that it closed a little later. A key in between would open the same dialog again, and the late event would then close it. So the page hears it at once, and never hears the late event.
export function closeAtOnce(dialog: HTMLDialogElement | null): void {
  if (!dialog?.open) return;
  dialog.close();
  dialog.dispatchEvent(new Event("close"));
  dialog.addEventListener("close", swallow, { capture: true, once: true });
}

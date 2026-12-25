// The browser gives the focus back as soon as a dialog closes, but says that it closed a little later. A key in between would ask the same question again, and the late event would then close it. So the page hears it at once, and the late event finds no question.
export function closeAtOnce(dialog: HTMLDialogElement | null): void {
  if (!dialog?.open) return;
  dialog.close();
  dialog.dispatchEvent(new Event("close"));
}

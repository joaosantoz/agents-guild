// Enter that is held presses the button again and again, and each press would undo the one before.
export function ignoreRepeat(event: { readonly repeat: boolean; readonly preventDefault: () => void }): void {
  if (event.repeat) event.preventDefault();
}

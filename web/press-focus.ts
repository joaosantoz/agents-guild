type Part<Other> = { readonly contains: (other: Other | null) => boolean };
type Press = { readonly wasPrevented: boolean; readonly clicks: number };

// Who keeps the focus in a field prevents the press. A click by the keyboard has no clicks to count, and its focus is already there.
export function takesFocus<Target extends Part<Target>>(button: Target, active: Target | null, body: Target, { wasPrevented, clicks }: Press): boolean {
  if (wasPrevented || clicks === 0 || active === button) return false;
  return active === null || active === body || active.contains(button);
}

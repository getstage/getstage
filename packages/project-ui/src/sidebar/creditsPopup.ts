/**
 * The out-of-credits popup after the balance changes: open at zero, close as soon as the balance goes up
 * (a top-up or a new plan). A run can also open it with credits left (Research needs 27), so the balance
 * rising is what closes it, not just leaving zero. null: leave it as it is.
 */
export function creditsPopupAfterBalance(previous: number | null, remaining: number, granted: number): boolean | null {
  if (granted > 0 && remaining <= 0) return true;
  if (previous !== null && remaining > previous) return false;
  return null;
}

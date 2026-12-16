// Ported from pypetkitapi/utils.py

export function getTimezoneOffsetHours(timezone: string): string {
  try {
    const now = new Date();
    const utcDate = new Date(now.toLocaleString('en-US', { timeZone: 'UTC' }));
    const localDate = new Date(
      now.toLocaleString('en-US', { timeZone: timezone }),
    );
    const offsetHours =
      (localDate.getTime() - utcDate.getTime()) / (1000 * 60 * 60);
    // Match upstream `str(total_seconds()/3600)` — always at least one decimal
    // ("2.0", "-5.0", "5.5"). Round first to shed float noise from the tz math.
    const rounded = Math.round(offsetHours * 100) / 100;
    return Number.isInteger(rounded) ? rounded.toFixed(1) : String(rounded);
  } catch {
    return '0.0';
  }
}

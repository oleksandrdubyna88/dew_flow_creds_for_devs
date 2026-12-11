/**
 * The text of a line or a body with the marker of the facts that follow it made impossible to forge (re-check of 2026-12-06, L11): every
 * `--- creds` inside it gets a zero-width space after it, so a line that READS `Get-Date\n\n--- creds: runs on: Windows` can never key the
 * same as `Get-Date` with the system `Windows`. The map is one-to-one (the added character is the only thing the facts' marker never has),
 * and a line without the marker is unchanged, so what a person already allowed stays allowed.
 */
export function trustSafe(text: string): string {
  return text.split('--- creds').join('--- creds\u200b');
}


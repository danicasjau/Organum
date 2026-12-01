/**
 * Browser downloads that land in the browser's download panel (Chrome's
 * downloads bubble / bar) instead of opening a tab.
 */

/** Start a download of a same-origin URL that answers with Content-Disposition: attachment. */
export function downloadUrl(url: string, filename?: string): void {
  const a = document.createElement('a');
  a.href = url;
  // The server's Content-Disposition name wins; this is only a fallback.
  a.download = filename ?? '';
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** Save an in-memory Blob as a file. */
export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoking right away can cancel the download in some browsers.
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** RFC 4180 CSV with a UTF-8 BOM (so Excel shows accents), formula-injection safe. */
export function toCsvText(header: ReadonlyArray<string>, rows: ReadonlyArray<ReadonlyArray<unknown>>): string {
  const esc = (v: unknown) => {
    const raw = v === null || v === undefined ? '' : String(v);
    const safe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
    return /[",\n\r;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return [header, ...rows].map((r) => r.map(esc).join(',')).join('\r\n') + '\r\n';
}

export function downloadCsv(
  filename: string,
  header: ReadonlyArray<string>,
  rows: ReadonlyArray<ReadonlyArray<unknown>>,
): void {
  downloadBlob(filename, new Blob(['﻿', toCsvText(header, rows)], { type: 'text/csv;charset=utf-8' }));
}

export function dateStampForFile(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
}

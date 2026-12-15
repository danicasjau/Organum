/** Pastel colours of Gantt bars. Names match backend app/core/palette.py and `--pastel-<name>`. */
export const PASTELS = [
  'white',
  'rose',
  'peach',
  'butter',
  'mint',
  'sage',
  'sky',
  'periwinkle',
  'lavender',
  'sand',
] as const;

export type PastelName = (typeof PASTELS)[number];

export const DEFAULT_PASTEL: PastelName = 'white';

export function isPastel(v: unknown): v is PastelName {
  return typeof v === 'string' && (PASTELS as readonly string[]).includes(v);
}

export function pastelLabel(name: PastelName): string {
  return name.charAt(0).toUpperCase() + name.slice(1);
}

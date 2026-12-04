// Small helpers for the test-photo scripts (no network, no model).
export interface PhotoRow { race: string; age: string; gender: string; url: string; idx: number }

/** Takes up to `perGroup` rows from each race group, so every skin tone is tested the same amount. */
export function balanced(rows: PhotoRow[], perGroup: number): PhotoRow[] {
  const groups = new Map<string, PhotoRow[]>();
  for (const r of rows) groups.set(r.race, [...(groups.get(r.race) ?? []), r]);
  return [...groups.values()].flatMap((g) => g.slice(0, perGroup));
}

const clean = (s: string) => s.replace(/[^A-Za-z0-9+-]+/g, '_').replace(/^_+|_+$/g, '');
export const fileNameFor = (r: PhotoRow): string => `ff-${r.idx}__race-${clean(r.race)}__age-${clean(r.age)}__${clean(r.gender)}.jpg`;

/** Reads race, age and gender back from a file name made by fileNameFor. Unknown names give "unlabelled". */
export function parseName(file: string): { race: string; age: string; gender: string } {
  const m = /__race-([^_]+(?:_[^_]+)*)__age-([^_]+(?:_[^_]+)*)__([^.]+)\./.exec(file);
  return m ? { race: m[1]!.replace(/_/g, ' '), age: m[2]!.replace(/_/g, ' '), gender: m[3]! } : { race: 'unlabelled', age: '-', gender: '-' };
}

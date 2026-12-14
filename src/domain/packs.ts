import { round3 } from "./money";

export type ProductType = "bulk" | "teabag";

export interface PackSize {
  code: string;
  name: string;
  productType: ProductType;
  /** Net tea per pack, in kg. For tea bags: bags per carton x grams per bag. */
  netKg: number;
  /** Packing material and labour per pack. */
  costPerUnit: number;
  /** Outer volume of one pack in m³, and its gross weight with packaging. */
  cbmPerUnit: number;
  grossKg: number;
}

/**
 * Standard pack sizes for version 1. The sack sizes are placeholders until the
 * business confirms them; they live in the database and can be edited in Settings.
 */
export const DEFAULT_PACK_SIZES: PackSize[] = [
  { code: "SACK-25", name: "Paper sack 25 kg", productType: "bulk", netKg: 25, costPerUnit: 1.1, cbmPerUnit: 0.05, grossKg: 25.3 },
  { code: "SACK-50", name: "Paper sack 50 kg", productType: "bulk", netKg: 50, costPerUnit: 1.6, cbmPerUnit: 0.09, grossKg: 50.4 },
  { code: "SACK-60", name: "Paper sack 60 kg", productType: "bulk", netKg: 60, costPerUnit: 1.8, cbmPerUnit: 0.105, grossKg: 60.5 },
  { code: "SACK-65", name: "Paper sack 65 kg", productType: "bulk", netKg: 65, costPerUnit: 1.9, cbmPerUnit: 0.115, grossKg: 65.5 },
  {
    code: "TB-100x2G",
    name: "Tea bags 100 x 2 g, carton of 24 boxes",
    productType: "teabag",
    netKg: teaBagCartonKg(24, 100, 2),
    costPerUnit: 9.5,
    cbmPerUnit: 0.062,
    grossKg: 6.1,
  },
];

export function teaBagCartonKg(boxesPerCarton: number, bagsPerBox: number, gramsPerBag: number) {
  return round3((boxesPerCarton * bagsPerBox * gramsPerBag) / 1000);
}

export function kgForUnits(units: number, packNetKg: number) {
  return round3(units * packNetKg);
}

/** Whole packs needed to supply at least `kg`. */
export function unitsForKg(kg: number, packNetKg: number) {
  if (packNetKg <= 0) throw new Error("Pack size must be above 0 kg");
  return Math.ceil(round3(kg / packNetKg));
}

export function containersFor(kg: number, containerKg: number) {
  return containerKg > 0 ? Math.round((kg / containerKg) * 100) / 100 : 0;
}

/** Round to 2 decimals (money). */
export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
/** Round to 3 decimals (kilograms). */
export const round3 = (n: number) => Math.round((n + Number.EPSILON) * 1000) / 1000;
/** Round to 4 decimals (cost per kg, ratios). */
export const round4 = (n: number) => Math.round((n + Number.EPSILON) * 10000) / 10000;

/** Kilograms are compared with a tolerance of one gram. */
export const KG_EPSILON = 0.001;

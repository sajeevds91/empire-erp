/*
 * Local testing switch: with SKIP_LOGIN=1 in .env.local, nobody has to sign in.
 * Every visitor is treated as the first active director, who can use "View as"
 * to see each team's screens or a customer's portal. It never works in a
 * production build, so it can't reach a deployed site. Remove the line to
 * turn sign-in back on.
 */
export function loginSkipped(): boolean {
  return process.env.SKIP_LOGIN === "1" && process.env.NODE_ENV !== "production";
}

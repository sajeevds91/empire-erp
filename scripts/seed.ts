import { getDb } from "@/db/client";
import { seedDemo } from "@/demo/seed";
import { countUsers, createUser } from "@/services/users";

/**
 * npm run db:seed
 * Adds the demo company (once, dated around today) and, if nobody can sign in
 * yet, the first director: from ADMIN_EMAIL / ADMIN_PASSWORD if set, otherwise
 * with a random password printed here once.
 */
async function main() {
  const db = await getDb();
  const r = await seedDemo(db);
  console.log(r.skipped ? "Demo data already present; left as is." : "Demo data added.");
  if ((await countUsers(db)) === 0) {
    const email = process.env.ADMIN_EMAIL ?? "director@empire.local";
    const { password } = await createUser(db, {
      email,
      name: process.env.ADMIN_NAME ?? "Director",
      role: "director",
      password: process.env.ADMIN_PASSWORD,
    });
    console.log(`First director: ${email}`);
    if (!process.env.ADMIN_PASSWORD) console.log(`One-time password: ${password}  (you'll choose your own at first sign-in)`);
  }
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

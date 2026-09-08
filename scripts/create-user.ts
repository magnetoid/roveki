/**
 * Create a staff user account.
 *
 * Usage:
 *   pnpm user:create --email a@b.com --password secret [--role admin|sales|support] [--name "Full Name"]
 *
 * Targets Neon when DATABASE_URL is set, else local PGlite. Role defaults to admin.
 */
import { createUser, getUserByEmail, isRole, ROLES, type Role } from "@/lib/auth/users";
import { closeDb } from "@/db";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const email = arg("email");
  const password = arg("password");
  const name = arg("name") ?? null;
  const role = arg("role") ?? "admin";

  if (!email || !password) {
    console.error(
      'Usage: pnpm user:create --email a@b.com --password secret [--role admin|sales|support] [--name "Full Name"]',
    );
    process.exit(1);
  }
  if (!isRole(role)) {
    console.error(`Invalid role "${role}". One of: ${ROLES.join(", ")}`);
    process.exit(1);
  }
  if (await getUserByEmail(email)) {
    console.error(`A user with email ${email} already exists.`);
    process.exit(1);
  }

  const user = await createUser({ email, password, name, role: role as Role });
  console.log(`✓ created user #${user.id}: ${user.email} (${user.role})`);
  await closeDb();
}

main().catch((err) => {
  console.error("✗ create-user failed:", err);
  process.exit(1);
});

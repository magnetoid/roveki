import { defineConfig } from "drizzle-kit";

// Migrations are plain Postgres SQL and run on both PGlite and Neon.
// drizzle-kit targets Neon when DATABASE_URL is set, else local PGlite.
const databaseUrl = process.env.DATABASE_URL;

export default defineConfig({
  schema: "./src/db/schema/index.ts",
  out: "./drizzle",
  dialect: "postgresql",
  // camelCase columns in the schema map to snake_case in Postgres.
  casing: "snake_case",
  ...(databaseUrl
    ? { dbCredentials: { url: databaseUrl } }
    : { driver: "pglite", dbCredentials: { url: process.env.PGLITE_DIR ?? "./.pgdata" } }),
});

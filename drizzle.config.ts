import { defineConfig } from "drizzle-kit";

// Sert uniquement à générer les fichiers de migration SQL (npm run db:generate).
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
});

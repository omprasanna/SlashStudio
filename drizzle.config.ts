try {
  process.loadEnvFile(".env.local");
} catch {
  // .env.local is optional when DATABASE_URL is provided by the environment.
}
try {
  process.loadEnvFile(".env");
} catch {
  // .env is optional when DATABASE_URL is provided by the environment.
}

import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dbCredentials: {
    url: process.env.DATABASE_URL!,
  },
});

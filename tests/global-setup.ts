import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

export const TEST_DB = process.env.TEST_DATABASE_URL ?? "postgres://leadapp:leadapp@localhost:5432/leadengine_test";

export default async function setup() {
  const sql = postgres(TEST_DB, { max: 1, onnotice: () => {} });
  await migrate(drizzle(sql), { migrationsFolder: "./drizzle" });
  await sql.end();
}

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

const url = process.env.DATABASE_URL ?? "postgres://leadapp:leadapp@localhost:5432/leadengine";

const g = globalThis as unknown as { __pg?: ReturnType<typeof postgres> };
// `prepare: false` keeps the client compatible with Supabase's transaction pooler.
export const sqlClient = g.__pg ?? postgres(url, { max: 10, prepare: false, onnotice: () => {} });
if (process.env.NODE_ENV !== "production") g.__pg = sqlClient;

export const db = drizzle(sqlClient, { schema });
export type DB = typeof db;
export { schema };

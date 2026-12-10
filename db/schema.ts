import { bigint, integer, jsonb, pgTable, text } from "drizzle-orm/pg-core";

export const events = pgTable("carpool_events", {
  id: text().primaryKey(),
  name: text().notNull(),
  date: text().notNull(),
  updated: bigint({ mode: "number" }).notNull(),
  rev: integer().notNull(),
  plan: jsonb().notNull(),
});

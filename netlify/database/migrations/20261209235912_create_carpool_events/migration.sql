CREATE TABLE "carpool_events" (
	"id" text PRIMARY KEY,
	"name" text NOT NULL,
	"date" text NOT NULL,
	"updated" bigint NOT NULL,
	"rev" integer NOT NULL,
	"plan" jsonb NOT NULL
);

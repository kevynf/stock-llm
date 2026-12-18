CREATE TABLE "app"."boards" (
	"id" text PRIMARY KEY NOT NULL,
	"revision" integer NOT NULL,
	"tiles" jsonb DEFAULT '[]'::jsonb NOT NULL
);

import "dotenv/config";

export const config = {
  databaseUrl: process.env.DATABASE_URL || undefined,
  pgliteDir: process.env.PGLITE_DIR || ".pglite",
  port: Number(process.env.PORT || 8080),
  evalTokenEnabled: (process.env.EVAL_TOKEN_ENABLED ?? "true") !== "false",
};

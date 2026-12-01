// Prints a comment/whitespace-insensitive md5 per public.agent_* function, from PGlite,
// for comparison with the same query against production (drift check after apply).
import { createRequire } from "node:module"; import fs from "node:fs"; import path from "node:path"; import os from "node:os";
import { fileURLToPath } from "node:url";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const { PGlite } = createRequire(path.join(os.homedir(), ".cache/lo-pglite/package.json"))("@electric-sql/pglite");
const db = new PGlite();
await db.exec(fs.readFileSync(path.join(HERE, "pglite-stub.sql"), "utf8"));
await db.exec(fs.readFileSync(path.join(HERE, "../../supabase/migrations/20261201203230_aoa00_agent_platform.sql"), "utf8"));
export const HASH_SQL = `select json_object_agg(p.oid::regprocedure::text, md5(regexp_replace(regexp_replace(p.prosrc, '--[^\\n]*', '', 'g'), '\\s+', '', 'g')) order by 1) h
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'agent\\_%'`;
console.log(JSON.stringify((await db.query(HASH_SQL)).rows[0].h));

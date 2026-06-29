const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const databasePath = path.resolve(process.env.DATABASE_PATH || path.join(__dirname, "data", "fitnova.db"));
const db = new DatabaseSync(databasePath);
const integrity = db.prepare("PRAGMA integrity_check").get().integrity_check;
if (integrity !== "ok") {
  db.close();
  throw new Error(`Database integrity check failed: ${integrity}`);
}

const counts = Object.fromEntries(
  ["users", "leads", "payments", "memberships", "audit_logs", "email_outbox"].map((table) => [
    table,
    db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count,
  ]),
);
db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
db.close();

console.log(JSON.stringify({ database: databasePath, integrity, counts }));

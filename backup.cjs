const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const root = __dirname;
const source = path.resolve(process.env.DATABASE_PATH || path.join(root, "data", "fitnova.db"));
const backupDir = path.resolve(process.env.BACKUP_DIR || path.join(root, "backups"));
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const destination = path.join(backupDir, `fitnova-${stamp}.db`);

fs.mkdirSync(backupDir, { recursive: true });
if (!fs.existsSync(source)) throw new Error(`Database not found: ${source}`);

const db = new DatabaseSync(source);
db.exec(`VACUUM INTO '${destination.replaceAll("'", "''")}'`);
db.close();

const retentionDays = Number(process.env.BACKUP_RETENTION_DAYS || 30);
const cutoff = Date.now() - retentionDays * 86400 * 1000;
for (const file of fs.readdirSync(backupDir)) {
  const filePath = path.join(backupDir, file);
  if (file.startsWith("fitnova-") && fs.statSync(filePath).mtimeMs < cutoff) fs.unlinkSync(filePath);
}

console.log(`Backup created: ${destination}`);

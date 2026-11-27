import Database from "better-sqlite3";
import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const db = new Database(path.join(here, "../data.sqlite"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
db.pragma("busy_timeout = 5000");

db.exec(`
CREATE TABLE IF NOT EXISTS trainings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  date TEXT NOT NULL,
  hours INTEGER NOT NULL DEFAULT 3,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS registrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  training_id INTEGER NOT NULL REFERENCES trainings(id),
  full_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  organization TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved')),
  certificate_code TEXT UNIQUE,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(training_id, email)
);
CREATE TABLE IF NOT EXISTS admins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  full_name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  organization TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_login TEXT
);
CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  admin_id INTEGER,
  admin_email TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
`);

function ensureColumn(table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all().map(item => item.name);
  if (!columns.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

// Backward-compatible migrations: existing SQLite databases remain usable.
ensureColumn("trainings", "capacity", "INTEGER NOT NULL DEFAULT 0");
ensureColumn("trainings", "location", "TEXT NOT NULL DEFAULT ''");
ensureColumn("trainings", "registration_open", "INTEGER NOT NULL DEFAULT 1");
ensureColumn("registrations", "checkin_token", "TEXT");
ensureColumn("registrations", "checked_in", "INTEGER NOT NULL DEFAULT 0");
ensureColumn("registrations", "checked_in_at", "TEXT");
ensureColumn("registrations", "user_id", "INTEGER");
// Online video training: the course clip, and each learner's watch progress.
ensureColumn("trainings", "video_url", "TEXT NOT NULL DEFAULT ''");
ensureColumn("trainings", "video_duration", "REAL NOT NULL DEFAULT 0");
ensureColumn("registrations", "video_position", "REAL NOT NULL DEFAULT 0");
ensureColumn("registrations", "video_max", "REAL NOT NULL DEFAULT 0");
ensureColumn("registrations", "video_completed", "INTEGER NOT NULL DEFAULT 0");
ensureColumn("registrations", "video_completed_at", "TEXT");
ensureColumn("registrations", "video_updated_at", "TEXT");
ensureColumn("trainings", "organizer_name", "TEXT NOT NULL DEFAULT ''");
// The organizer's title (นาย, ดร. ...) is kept apart from the name, because the signature line shows the name only.
if (!db.prepare("PRAGMA table_info(trainings)").all().some(c => c.name === "organizer_prefix")) {
  ensureColumn("trainings", "organizer_prefix", "TEXT NOT NULL DEFAULT ''");
  // One-time split of titles that were typed into the name field before this column existed (longest first).
  const prefixes = ["ผศ.ดร.", "รศ.ดร.", "ศ.ดร.", "ผศ.", "รศ.", "ศ.", "ดร.", "นางสาว", "นาง", "นาย", "น.ส.", "อาจารย์", "อ."];
  const update = db.prepare("UPDATE trainings SET organizer_prefix = ?, organizer_name = ? WHERE id = ?");
  for (const row of db.prepare("SELECT id, organizer_name FROM trainings WHERE organizer_name <> ''").all()) {
    const name = row.organizer_name.trim();
    const prefix = prefixes.find(p => name.startsWith(p) && name.length > p.length);
    if (prefix) update.run(prefix, name.slice(prefix.length).trim(), row.id);
  }
}
// Site-wide key/value settings (e.g. the director's name and signature printed on every certificate).
db.exec(`CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '')`);
ensureColumn("admins", "name", "TEXT NOT NULL DEFAULT ''");
ensureColumn("admins", "role", "TEXT NOT NULL DEFAULT 'admin'");
ensureColumn("admins", "active", "INTEGER NOT NULL DEFAULT 1");
ensureColumn("admins", "created_at", "TEXT NOT NULL DEFAULT ''");
ensureColumn("admins", "last_login", "TEXT");

db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_registrations_checkin_token ON registrations(checkin_token) WHERE checkin_token IS NOT NULL;`);

const missingTokens = db.prepare("SELECT id FROM registrations WHERE checkin_token IS NULL OR checkin_token = ''").all();
const setToken = db.prepare("UPDATE registrations SET checkin_token = ? WHERE id = ?");
for (const row of missingTokens) setToken.run(crypto.randomBytes(24).toString("hex"), row.id);

if (db.prepare("SELECT COUNT(*) AS count FROM trainings").get().count === 0) {
  const insert = db.prepare(`INSERT INTO trainings (title, description, date, hours, capacity, location, registration_open)
    VALUES (?, ?, ?, ?, ?, ?, 1)`);
  insert.run("การพัฒนาเว็บไซต์ด้วย React", "เรียนรู้ Component, State และการสร้างเว็บแอปพลิเคชันสมัยใหม่", "2026-11-15", 6, 40, "ห้องปฏิบัติการคอมพิวเตอร์");
  insert.run("พื้นฐาน Internet of Things ด้วย ESP32", "เรียนรู้การเชื่อมต่อเซนเซอร์และควบคุมอุปกรณ์ IoT", "2026-11-22", 4, 35, "ห้องเรียน IoT");
  insert.run("ทักษะดิจิทัลเพื่อการทำงาน", "เพิ่มทักษะการใช้เครื่องมือดิจิทัลและการทำงานร่วมกัน", "2026-12-05", 3, 60, "ห้องประชุมใหญ่");
}

db.prepare("UPDATE admins SET created_at = CURRENT_TIMESTAMP WHERE created_at = ''").run();

const adminEmail = (process.env.ADMIN_EMAIL || "admin@example.com").trim().toLowerCase();
const adminPassword = process.env.ADMIN_PASSWORD || "Admin123!";
const existingAdmin = db.prepare("SELECT id FROM admins WHERE email = ?").get(adminEmail);
if (!existingAdmin) {
  db.prepare("INSERT INTO admins (email, password_hash, name, role, active) VALUES (?, ?, ?, 'admin', 1)")
    .run(adminEmail, bcrypt.hashSync(adminPassword, 12), "ผู้ดูแลระบบหลัก");
} else {
  db.prepare("UPDATE admins SET role = 'admin' WHERE id = ?").run(existingAdmin.id);
}

export default db;

import "dotenv/config";
import express from "express";
import cors from "cors";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import nodemailer from "nodemailer";
import db from "./db.js";

const app = express();
const PORT = Number(process.env.PORT || 4000);
const SECRET = process.env.JWT_SECRET || "development-only-change-me";
const here = path.dirname(fileURLToPath(import.meta.url));
const clientDist = path.resolve(here, "../../client/dist");
app.disable("x-powered-by");
// Signature images are sent as data URLs, so the certificate settings route accepts a larger body.
app.use("/api/admin/certificate-settings", express.json({ limit: "1mb" }));
app.use(express.json({ limit: "150kb" }));

const allowedOrigins = (process.env.CLIENT_ORIGIN || "http://localhost:5173,http://127.0.0.1:5173")
  .split(",").map(value => value.trim()).filter(Boolean);
const privateLanOrigin = /^https?:\/\/(localhost|127\.0\.0\.1|10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(1[6-9]|2\d|3[01])(?:\.\d{1,3}){2})(:\d+)?$/;
app.use(cors({ origin(origin, callback) {
  if (!origin || allowedOrigins.includes(origin) || (process.env.NODE_ENV !== "production" && privateLanOrigin.test(origin))) return callback(null, true);
  return callback(new Error("Origin is not allowed by CORS"));
} }));

const mailer = process.env.SMTP_HOST ? nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: Number(process.env.SMTP_PORT || 587),
  secure: String(process.env.SMTP_SECURE || "false") === "true",
  auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS || "" } : undefined
}) : null;

const clean = value => typeof value === "string" ? value.trim() : "";
const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[char]);
const publicBaseUrl = () => (process.env.PUBLIC_BASE_URL || "").replace(/\/$/, "");
function absoluteUrl(req, pathname) {
  const forwardedHost = clean(req.get("x-forwarded-host"));
  const forwardedProto = clean(req.get("x-forwarded-proto"));
  const inferredBase = forwardedHost ? `${forwardedProto || req.protocol}://${forwardedHost}` : `${req.protocol}://${req.get("host")}`;
  const base = publicBaseUrl() || inferredBase;
  return `${base}${pathname}`;
}
async function sendEmail({ to, subject, html }) {
  if (!mailer || !to) return false;
  try {
    await mailer.sendMail({ from: process.env.SMTP_FROM || process.env.SMTP_USER, to, subject, html });
    return true;
  } catch (error) {
    console.error("Email delivery failed:", error.message);
    return false;
  }
}
function audit(admin, action, detail = "") {
  db.prepare("INSERT INTO audit_logs (admin_id, admin_email, action, detail) VALUES (?, ?, ?, ?)")
    .run(admin?.id || null, admin?.email || "system", action, String(detail).slice(0, 1000));
}
function requireAdmin(req, res, next) {
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  try {
    if (!token) throw new Error("missing token");
    const decoded = jwt.verify(token, SECRET);
    // User tokens share the signing secret, so never let one act as an admin token.
    if (decoded.type === "user") throw new Error("not an admin token");
    const current = db.prepare("SELECT id, email, name, role, active FROM admins WHERE id = ?").get(decoded.id);
    if (!current || !current.active) return res.status(401).json({ error: "บัญชีนี้ถูกปิดใช้งานหรือไม่มีอยู่แล้ว" });
    req.admin = current;
    next();
  } catch {
    res.status(401).json({ error: "เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่" });
  }
}
function requireUser(req, res, next) {
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  try {
    if (!token) throw new Error("missing token");
    const decoded = jwt.verify(token, SECRET);
    if (decoded.type !== "user") throw new Error("not a user token");
    const current = db.prepare("SELECT id, full_name, email, phone, organization, active FROM users WHERE id = ?").get(decoded.id);
    if (!current || !current.active) return res.status(401).json({ error: "บัญชีนี้ถูกปิดใช้งานหรือไม่มีอยู่แล้ว กรุณาเข้าสู่ระบบใหม่" });
    req.user = current;
    next();
  } catch {
    res.status(401).json({ error: "กรุณาเข้าสู่ระบบก่อนใช้งาน" });
  }
}
const signUserToken = user => jwt.sign({ id: user.id, email: user.email, type: "user" }, SECRET, { expiresIn: "7d" });
const publicUser = user => ({ id: user.id, full_name: user.full_name, email: user.email, phone: user.phone, organization: user.organization });
function requireOwner(req, res, next) {
  if (req.admin?.role !== "admin") return res.status(403).json({ error: "เฉพาะผู้ดูแลระบบหลักเท่านั้นที่ใช้ฟังก์ชันนี้ได้" });
  next();
}
// Course clips must be a YouTube link or a direct video file, because the training player
// has to control playback (no skipping ahead, resume position) and can only do that for these.
function youtubeId(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^(www|m)\./, "");
    if (host === "youtu.be") { const id = u.pathname.slice(1).split("/")[0]; return /^[\w-]{11}$/.test(id) ? id : null; }
    if (host === "youtube.com" || host === "youtube-nocookie.com") {
      const v = u.searchParams.get("v");
      if (v && /^[\w-]{11}$/.test(v)) return v;
      const m = u.pathname.match(/\/(embed|shorts|live|v)\/([\w-]{11})/);
      return m ? m[2] : null;
    }
  } catch {}
  return null;
}
function validVideoUrl(url) {
  if (!url) return true;
  if (url.length > 500 || !/^https?:\/\//i.test(url)) return false;
  if (youtubeId(url)) return true;
  try { return /\.(mp4|webm|ogg|ogv|mov|m4v)$/i.test(new URL(url).pathname); } catch { return false; }
}

function validateTraining(body) {
  const title = clean(body?.title);
  const description = clean(body?.description);
  const date = clean(body?.date);
  const hours = Number(body?.hours);
  const capacity = Number(body?.capacity ?? 0);
  const location = clean(body?.location);
  const videoUrl = clean(body?.video_url);
  const organizerName = clean(body?.organizer_name);
  const organizerPrefix = clean(body?.organizer_prefix);
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(`${date}T00:00:00Z`)) && new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date;
  if (!title || title.length > 180) return { error: "กรุณากรอกชื่อหลักสูตร (ไม่เกิน 180 ตัวอักษร)" };
  if (description.length > 1200) return { error: "รายละเอียดหลักสูตรต้องไม่เกิน 1,200 ตัวอักษร" };
  if (!validDate) return { error: "กรุณาระบุวันที่อบรมให้ถูกต้อง" };
  if (!Number.isInteger(hours) || hours < 1 || hours > 100) return { error: "จำนวนชั่วโมงต้องเป็นจำนวนเต็มตั้งแต่ 1 ถึง 100 ชั่วโมง" };
  if (!Number.isInteger(capacity) || capacity < 0 || capacity > 100000) return { error: "จำนวนรับต้องเป็นจำนวนเต็มตั้งแต่ 0 ถึง 100,000 (0 คือไม่จำกัด)" };
  if (location.length > 180) return { error: "สถานที่อบรมต้องไม่เกิน 180 ตัวอักษร" };
  if (organizerName.length > 160) return { error: "ชื่อผู้จัดอบรมต้องไม่เกิน 160 ตัวอักษร" };
  if (organizerPrefix.length > 60) return { error: "คำนำหน้าชื่อผู้จัดอบรมต้องไม่เกิน 60 ตัวอักษร" };
  if (!validVideoUrl(videoUrl)) return { error: "ลิงก์คลิปต้องเป็นลิงก์ YouTube หรือไฟล์วิดีโอโดยตรง (.mp4, .webm, .ogg) ที่ขึ้นต้นด้วย http:// หรือ https://" };
  return { value: { title, description, date, hours, capacity, location, videoUrl, organizerName, organizerPrefix, registrationOpen: body?.registration_open === false || body?.registration_open === 0 ? 0 : 1 } };
}

app.get("/api/health", (_req, res) => res.json({ ok: true, service: "SkillUp API", timestamp: new Date().toISOString() }));

// ---- User accounts (sign up / log in) ----
app.post("/api/auth/register", (req, res) => {
  const fullName = clean(req.body?.fullName);
  const email = clean(req.body?.email).toLowerCase();
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  const phone = clean(req.body?.phone).slice(0, 40);
  const organization = clean(req.body?.organization).slice(0, 160);
  if (!fullName || fullName.length > 160) return res.status(400).json({ error: "กรุณากรอกชื่อ-นามสกุล (ไม่เกิน 160 ตัวอักษร)" });
  if (!/^\S+@\S+\.\S+$/.test(email) || email.length > 180) return res.status(400).json({ error: "กรุณากรอกอีเมลให้ถูกต้อง" });
  if (password.length < 8 || password.length > 128) return res.status(400).json({ error: "รหัสผ่านต้องมี 8 ถึง 128 ตัวอักษร" });
  if (db.prepare("SELECT id FROM admins WHERE email = ?").get(email)) return res.status(409).json({ error: "อีเมลนี้มีบัญชีอยู่แล้ว กรุณาเข้าสู่ระบบ" });
  try {
    const result = db.prepare("INSERT INTO users (full_name, email, password_hash, phone, organization) VALUES (?, ?, ?, ?, ?)")
      .run(fullName, email, bcrypt.hashSync(password, 12), phone, organization);
    const user = db.prepare("SELECT * FROM users WHERE id = ?").get(result.lastInsertRowid);
    db.prepare("UPDATE users SET last_login = CURRENT_TIMESTAMP WHERE id = ?").run(user.id);
    res.status(201).json({ message: "สมัครสมาชิกสำเร็จ", kind: "user", token: signUserToken(user), user: publicUser(user) });
  } catch (error) {
    if (String(error).includes("UNIQUE")) return res.status(409).json({ error: "อีเมลนี้มีบัญชีอยู่แล้ว กรุณาเข้าสู่ระบบ" });
    console.error(error);
    res.status(500).json({ error: "ไม่สามารถสมัครสมาชิกได้" });
  }
});
// Single login for everyone: admin/staff accounts are checked first, then regular users.
// The response's `kind` tells the client which session to store.
app.post("/api/auth/login", (req, res) => {
  const email = clean(req.body?.email).toLowerCase();
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  const admin = db.prepare("SELECT * FROM admins WHERE email = ?").get(email);
  if (admin && admin.active && bcrypt.compareSync(password, admin.password_hash)) {
    db.prepare("UPDATE admins SET last_login = CURRENT_TIMESTAMP WHERE id = ?").run(admin.id);
    const token = jwt.sign({ id: admin.id, email: admin.email, role: admin.role, type: "admin" }, SECRET, { expiresIn: "8h" });
    audit(admin, "LOGIN", "เข้าสู่ระบบ");
    return res.json({ kind: "admin", token, admin: { email: admin.email, name: admin.name, role: admin.role } });
  }
  const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email);
  if (!user || !user.active || !bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({ error: "อีเมลหรือรหัสผ่านไม่ถูกต้อง" });
  }
  db.prepare("UPDATE users SET last_login = CURRENT_TIMESTAMP WHERE id = ?").run(user.id);
  res.json({ kind: "user", token: signUserToken(user), user: publicUser(user) });
});
app.get("/api/auth/me", requireUser, (req, res) => res.json(publicUser(req.user)));

app.get("/api/trainings", requireUser, (_req, res) => {
  const rows = db.prepare(`SELECT t.id, t.title, t.description, t.date, t.hours, t.capacity, t.location, t.registration_open,
    CASE WHEN t.video_url <> '' THEN 1 ELSE 0 END AS has_video,
    COUNT(r.id) AS registration_count,
    CASE WHEN t.capacity > 0 THEN MAX(t.capacity - COUNT(r.id), 0) ELSE NULL END AS seats_left
    FROM trainings t LEFT JOIN registrations r ON r.training_id = t.id
    GROUP BY t.id ORDER BY t.date ASC`).all();
  res.json(rows);
});

// Creates a registration for the logged-in user. Name and email always come from the account,
// so users can only register themselves. Stores a private, unguessable token for QR attendance.
function createRegistration(req, trainingId, body = {}) {
  const phone = (body.phone === undefined ? req.user.phone : clean(body.phone)).slice(0, 40);
  const organization = (body.organization === undefined ? req.user.organization : clean(body.organization)).slice(0, 160);
  const token = crypto.randomBytes(24).toString("hex");
  try {
    // Re-check availability and insert in one transaction so concurrent requests cannot overbook a course.
    const saved = db.transaction(() => {
      const training = db.prepare("SELECT * FROM trainings WHERE id = ?").get(trainingId);
      if (!training) return { error: "ไม่พบหลักสูตรนี้", status: 404 };
      if (!training.registration_open) return { error: "หลักสูตรนี้ปิดรับสมัครแล้ว", status: 409 };
      const registered = db.prepare("SELECT COUNT(*) AS count FROM registrations WHERE training_id = ?").get(trainingId).count;
      if (training.capacity > 0 && registered >= training.capacity) return { error: "หลักสูตรนี้มีผู้สมัครครบจำนวนแล้ว", status: 409 };
      const result = db.prepare(`INSERT INTO registrations (training_id, full_name, email, phone, organization, checkin_token, user_id)
        VALUES (?, ?, ?, ?, ?, ?, ?)`).run(trainingId, req.user.full_name, req.user.email, phone, organization, token, req.user.id);
      return { training, result };
    })();
    if (saved.error) return saved;
    const attendancePath = `/checkin/${token}`;
    const attendanceEmailUrl = absoluteUrl(req, attendancePath);
    void sendEmail({
      to: req.user.email,
      subject: `ยืนยันการลงทะเบียน: ${saved.training.title}`,
      html: `<div style="font-family:Arial,sans-serif;line-height:1.7"><h2>ลงทะเบียนสำเร็จ</h2><p>สวัสดีคุณ ${escapeHtml(req.user.full_name)}</p><p>หลักสูตร: <b>${escapeHtml(saved.training.title)}</b><br>วันที่: ${escapeHtml(saved.training.date)}<br>สถานที่: ${escapeHtml(saved.training.location || "โปรดติดตามประกาศ")}</p><p>เก็บลิงก์นี้ไว้สำหรับเช็กชื่อในวันอบรม: <a href="${attendanceEmailUrl}">${attendanceEmailUrl}</a></p></div>`
    });
    return { ...saved, token, attendancePath };
  } catch (error) {
    if (String(error).includes("UNIQUE")) return { error: "บัญชีของคุณลงทะเบียนหลักสูตรนี้แล้ว", status: 409, duplicate: true };
    console.error(error);
    return { error: "ไม่สามารถบันทึกข้อมูลได้", status: 500 };
  }
}

app.post("/api/registrations", requireUser, (req, res) => {
  const trainingId = Number(req.body?.trainingId);
  if (!Number.isSafeInteger(trainingId) || trainingId < 1) return res.status(400).json({ error: "กรุณาเลือกหลักสูตร" });
  const saved = createRegistration(req, trainingId, req.body || {});
  if (saved.error) return res.status(saved.status).json({ error: saved.error });
  // Return a relative path so the client browser creates the QR using the same IP/domain it opened.
  res.status(201).json({ message: "ลงทะเบียนสำเร็จ", registrationId: saved.result.lastInsertRowid, attendanceUrl: saved.attendancePath, checkinToken: saved.token, hasVideo: Boolean(saved.training.video_url), emailNotificationConfigured: Boolean(mailer) });
});

// The logged-in user's own registrations, used to show "continue" / "certificate" buttons.
app.get("/api/my/registrations", requireUser, (req, res) => {
  const rows = db.prepare(`SELECT r.training_id, r.status, r.certificate_code, r.checkin_token, r.video_max, r.video_completed, t.video_duration
    FROM registrations r JOIN trainings t ON t.id = r.training_id WHERE r.email = ?`).all(req.user.email);
  res.json(rows);
});

// ---- Online video training ----
// Watch progress is reported by the browser, so the server limits how far the "furthest watched"
// point may advance: never faster than real time since the last report (plus a small margin).
// This stops a learner from jumping to the end by editing requests.
const findRegistration = (email, trainingId) => db.prepare("SELECT * FROM registrations WHERE email = ? AND training_id = ?").get(email, trainingId);
const learnPayload = (training, reg) => ({
  training: { id: training.id, title: training.title, description: training.description, date: training.date, hours: training.hours, video_url: training.video_url, video_duration: training.video_duration },
  progress: { position: reg.video_position, max: reg.video_max, completed: Boolean(reg.video_completed) },
  certificateCode: reg.status === "approved" ? reg.certificate_code : null
});
// Certificates are issued automatically (no admin approval): when the learner finishes the clip,
// or, for on-site courses without a clip, when they are checked in.
function issueCertificate(reg, training, reason = "ดูคลิปอบรมจบ") {
  if (reg.status === "approved" && reg.certificate_code) return reg.certificate_code;
  const code = reg.certificate_code || `SK-${new Date().getFullYear()}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
  db.prepare("UPDATE registrations SET status = 'approved', certificate_code = ? WHERE id = ?").run(code, reg.id);
  audit(null, "AUTO_ISSUE_CERTIFICATE", `${reg.full_name} / ${training.title} / ${code} (${reason})`);
  return code;
}
// Approval was removed, so give certificates to anyone who already qualified under the old flow.
for (const reg of db.prepare(`SELECT r.* FROM registrations r JOIN trainings t ON t.id = r.training_id
  WHERE r.status = 'pending' AND (r.video_completed = 1 OR (t.video_url = '' AND r.checked_in = 1))`).all()) {
  issueCertificate(reg, db.prepare("SELECT * FROM trainings WHERE id = ?").get(reg.training_id), "ออกย้อนหลังเมื่อยกเลิกการอนุมัติ");
}
function issueOnCheckin(registrationId) {
  const reg = db.prepare("SELECT * FROM registrations WHERE id = ?").get(registrationId);
  const training = reg && db.prepare("SELECT * FROM trainings WHERE id = ?").get(reg.training_id);
  if (training && !training.video_url) issueCertificate(reg, training, "เช็กชื่อเข้าอบรม");
}

// Opening the course clip registers the user first if they have not registered yet.
app.post("/api/learn/:trainingId/start", requireUser, (req, res) => {
  const trainingId = Number(req.params.trainingId);
  if (!Number.isSafeInteger(trainingId) || trainingId < 1) return res.status(400).json({ error: "รหัสหลักสูตรไม่ถูกต้อง" });
  const training = db.prepare("SELECT * FROM trainings WHERE id = ?").get(trainingId);
  if (!training) return res.status(404).json({ error: "ไม่พบหลักสูตรนี้" });
  if (!training.video_url) return res.status(409).json({ error: "หลักสูตรนี้ยังไม่มีคลิปอบรมออนไลน์" });
  let reg = findRegistration(req.user.email, trainingId);
  let newlyRegistered = false;
  if (!reg) {
    const saved = createRegistration(req, trainingId);
    if (saved.error && !saved.duplicate) return res.status(saved.status).json({ error: saved.error });
    reg = findRegistration(req.user.email, trainingId);
    newlyRegistered = !saved.error;
  }
  // Each viewing session starts the real-time clock again.
  db.prepare("UPDATE registrations SET video_updated_at = ? WHERE id = ?").run(new Date().toISOString(), reg.id);
  res.json({ ...learnPayload(training, reg), newlyRegistered });
});

app.post("/api/learn/:trainingId/progress", requireUser, (req, res) => {
  const trainingId = Number(req.params.trainingId);
  const training = db.prepare("SELECT * FROM trainings WHERE id = ?").get(trainingId);
  const reg = training && findRegistration(req.user.email, trainingId);
  if (!reg) return res.status(404).json({ error: "ไม่พบข้อมูลการลงทะเบียนหลักสูตรนี้" });
  const reported = Number(req.body?.position);
  const duration = Number(req.body?.duration);
  if (!Number.isFinite(reported) || reported < 0) return res.status(400).json({ error: "ข้อมูลเวลาไม่ถูกต้อง" });

  if (Number.isFinite(duration) && duration > 0 && duration < 86400 && duration > training.video_duration) {
    db.prepare("UPDATE trainings SET video_duration = ? WHERE id = ?").run(duration, training.id);
    training.video_duration = duration;
  }
  const now = Date.now();
  const last = Date.parse(reg.video_updated_at || "") || now;
  const allowance = Math.max(0, (now - last) / 1000) * 1.1 + 6;
  let max = reg.video_completed ? Math.max(reg.video_max, training.video_duration) : Math.max(reg.video_max, Math.min(reported, reg.video_max + allowance));
  if (training.video_duration > 0) max = Math.min(max, training.video_duration);
  const position = Math.min(reported, max);

  let completed = Boolean(reg.video_completed);
  let certificateCode = reg.status === "approved" ? reg.certificate_code : null;
  if (!completed && req.body?.ended === true && training.video_duration > 0 && max >= training.video_duration - 5) {
    completed = true;
    db.prepare("UPDATE registrations SET video_completed = 1, video_completed_at = CURRENT_TIMESTAMP WHERE id = ?").run(reg.id);
    certificateCode = issueCertificate(reg, training);
  }
  db.prepare("UPDATE registrations SET video_position = ?, video_max = ?, video_updated_at = ? WHERE id = ?")
    .run(completed && req.body?.ended === true ? 0 : position, max, new Date(now).toISOString(), reg.id);
  res.json({ position, max, completed, certificateCode });
});

app.get("/api/checkin/:token", (req, res) => {
  const row = db.prepare(`SELECT r.full_name, r.checked_in, r.checked_in_at, t.title AS training_title, t.date
    FROM registrations r JOIN trainings t ON t.id = r.training_id WHERE r.checkin_token = ?`).get(req.params.token);
  if (!row) return res.status(404).json({ error: "ไม่พบ QR Code เช็กชื่อ หรือ URL ไม่ถูกต้อง" });
  res.json(row);
});
app.post("/api/checkin/:token", (req, res) => {
  const row = db.prepare("SELECT id, checked_in FROM registrations WHERE checkin_token = ?").get(req.params.token);
  if (!row) return res.status(404).json({ error: "ไม่พบ QR Code เช็กชื่อ" });
  if (row.checked_in) return res.json({ message: "เช็กชื่อเรียบร้อยแล้ว", checkedIn: true, already: true });
  db.prepare("UPDATE registrations SET checked_in = 1, checked_in_at = CURRENT_TIMESTAMP WHERE id = ?").run(row.id);
  issueOnCheckin(row.id);
  res.json({ message: "เช็กชื่อเข้าอบรมสำเร็จ", checkedIn: true, already: false });
});

app.post("/api/admin/login", (req, res) => {
  const email = clean(req.body?.email).toLowerCase();
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  const admin = db.prepare("SELECT * FROM admins WHERE email = ?").get(email);
  if (!admin || !admin.active || !bcrypt.compareSync(password, admin.password_hash)) {
    return res.status(401).json({ error: "อีเมลหรือรหัสผ่านไม่ถูกต้อง หรือบัญชีถูกปิดใช้งาน" });
  }
  db.prepare("UPDATE admins SET last_login = CURRENT_TIMESTAMP WHERE id = ?").run(admin.id);
  const token = jwt.sign({ id: admin.id, email: admin.email, role: admin.role, type: "admin" }, SECRET, { expiresIn: "8h" });
  audit(admin, "LOGIN", "เข้าสู่ระบบ");
  res.json({ token, email: admin.email, name: admin.name, role: admin.role });
});

app.get("/api/admin/me", requireAdmin, (req, res) => res.json(req.admin));
app.post("/api/admin/change-password", requireAdmin, (req, res) => {
  const currentPassword = String(req.body?.currentPassword || "");
  const newPassword = String(req.body?.newPassword || "");
  const row = db.prepare("SELECT password_hash FROM admins WHERE id = ?").get(req.admin.id);
  if (!bcrypt.compareSync(currentPassword, row.password_hash)) return res.status(400).json({ error: "รหัสผ่านปัจจุบันไม่ถูกต้อง" });
  if (newPassword.length < 10) return res.status(400).json({ error: "รหัสผ่านใหม่ต้องมีอย่างน้อย 10 ตัวอักษร" });
  db.prepare("UPDATE admins SET password_hash = ? WHERE id = ?").run(bcrypt.hashSync(newPassword, 12), req.admin.id);
  audit(req.admin, "CHANGE_PASSWORD", "เปลี่ยนรหัสผ่านของตนเอง");
  res.json({ message: "เปลี่ยนรหัสผ่านแล้ว กรุณาเข้าสู่ระบบใหม่ในอุปกรณ์อื่นด้วย" });
});

app.get("/api/admin/dashboard", requireAdmin, (_req, res) => {
  const stats = {
    trainings: db.prepare("SELECT COUNT(*) AS n FROM trainings").get().n,
    registrations: db.prepare("SELECT COUNT(*) AS n FROM registrations").get().n,
    pending: db.prepare("SELECT COUNT(*) AS n FROM registrations WHERE status = 'pending'").get().n,
    approved: db.prepare("SELECT COUNT(*) AS n FROM registrations WHERE status = 'approved'").get().n,
    checkedIn: db.prepare("SELECT COUNT(*) AS n FROM registrations WHERE checked_in = 1").get().n,
    certificateCount: db.prepare("SELECT COUNT(*) AS n FROM registrations WHERE certificate_code IS NOT NULL").get().n
  };
  const monthly = db.prepare(`SELECT strftime('%Y-%m', created_at) AS month, COUNT(*) AS count
    FROM registrations WHERE created_at >= datetime('now','-5 months','start of month')
    GROUP BY strftime('%Y-%m', created_at) ORDER BY month`).all();
  const courses = db.prepare(`SELECT t.id, t.title, COUNT(r.id) AS registrations,
    SUM(CASE WHEN r.checked_in = 1 THEN 1 ELSE 0 END) AS checked_in,
    SUM(CASE WHEN r.status = 'approved' THEN 1 ELSE 0 END) AS approved
    FROM trainings t LEFT JOIN registrations r ON r.training_id = t.id
    GROUP BY t.id ORDER BY registrations DESC, t.date ASC LIMIT 6`).all();
  res.json({ stats, monthly, courses, emailConfigured: Boolean(mailer) });
});

app.get("/api/admin/trainings", requireAdmin, (_req, res) => {
  const rows = db.prepare(`SELECT t.id, t.title, t.description, t.date, t.hours, t.capacity, t.location, t.registration_open, t.video_url, t.organizer_prefix, t.organizer_name,
    COUNT(r.id) AS registration_count, SUM(CASE WHEN r.checked_in = 1 THEN 1 ELSE 0 END) AS attendance_count,
    SUM(CASE WHEN r.video_completed = 1 THEN 1 ELSE 0 END) AS video_completed_count
    FROM trainings t LEFT JOIN registrations r ON r.training_id = t.id
    GROUP BY t.id ORDER BY t.date ASC, t.id DESC`).all();
  res.json(rows);
});
app.post("/api/admin/trainings", requireAdmin, (req, res) => {
  const checked = validateTraining(req.body);
  if (checked.error) return res.status(400).json({ error: checked.error });
  const t = checked.value;
  const result = db.prepare(`INSERT INTO trainings (title, description, date, hours, capacity, location, registration_open, video_url, organizer_prefix, organizer_name)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(t.title, t.description, t.date, t.hours, t.capacity, t.location, t.registrationOpen, t.videoUrl, t.organizerPrefix, t.organizerName);
  audit(req.admin, "CREATE_TRAINING", `${t.title} (#${result.lastInsertRowid})`);
  res.status(201).json({ message: "เพิ่มหลักสูตรเรียบร้อยแล้ว", id: result.lastInsertRowid });
});
app.patch("/api/admin/trainings/:id", requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: "รหัสหลักสูตรไม่ถูกต้อง" });
  if (!db.prepare("SELECT id FROM trainings WHERE id = ?").get(id)) return res.status(404).json({ error: "ไม่พบหลักสูตรนี้" });
  const checked = validateTraining(req.body);
  if (checked.error) return res.status(400).json({ error: checked.error });
  const t = checked.value;
  const currentCount = db.prepare("SELECT COUNT(*) AS n FROM registrations WHERE training_id = ?").get(id).n;
  if (t.capacity > 0 && t.capacity < currentCount) return res.status(409).json({ error: `จำนวนรับใหม่ต้องไม่น้อยกว่าจำนวนผู้สมัครปัจจุบัน (${currentCount} คน)` });
  // A new clip has a different length, so forget the length learned from the old one.
  db.prepare(`UPDATE trainings SET title=?, description=?, date=?, hours=?, capacity=?, location=?, registration_open=?, organizer_prefix=?, organizer_name=?,
    video_duration = CASE WHEN video_url = ? THEN video_duration ELSE 0 END, video_url=? WHERE id=?`)
    .run(t.title, t.description, t.date, t.hours, t.capacity, t.location, t.registrationOpen, t.organizerPrefix, t.organizerName, t.videoUrl, t.videoUrl, id);
  audit(req.admin, "UPDATE_TRAINING", `${t.title} (#${id})`);
  res.json({ message: "บันทึกการแก้ไขหลักสูตรเรียบร้อยแล้ว" });
});
app.delete("/api/admin/trainings/:id", requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: "รหัสหลักสูตรไม่ถูกต้อง" });
  const course = db.prepare("SELECT id, title FROM trainings WHERE id = ?").get(id);
  if (!course) return res.status(404).json({ error: "ไม่พบหลักสูตรนี้" });
  const count = db.prepare("SELECT COUNT(*) AS count FROM registrations WHERE training_id = ?").get(id).count;
  if (count > 0) return res.status(409).json({ error: `ลบไม่ได้ เพราะมีผู้ลงทะเบียนแล้ว ${count} คน` });
  db.prepare("DELETE FROM trainings WHERE id = ?").run(id);
  audit(req.admin, "DELETE_TRAINING", `${course.title} (#${id})`);
  res.json({ message: "ลบหลักสูตรเรียบร้อยแล้ว" });
});

app.get("/api/admin/registrations", requireAdmin, (_req, res) => {
  const rows = db.prepare(`SELECT r.id, r.full_name, r.email, r.phone, r.organization, r.status,
    r.certificate_code, r.checkin_token, r.checked_in, r.checked_in_at, r.created_at,
    r.video_max, r.video_completed, r.video_completed_at,
    t.id AS training_id, t.title AS training_title, t.date AS training_date, t.hours,
    t.video_duration, CASE WHEN t.video_url <> '' THEN 1 ELSE 0 END AS has_video
    FROM registrations r JOIN trainings t ON t.id = r.training_id ORDER BY r.created_at DESC`).all();
  res.json(rows);
});
app.patch("/api/admin/registrations/:id/checkin", requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const result = db.prepare("UPDATE registrations SET checked_in = 1, checked_in_at = COALESCE(checked_in_at, CURRENT_TIMESTAMP) WHERE id = ?").run(id);
  if (!result.changes) return res.status(404).json({ error: "ไม่พบรายการลงทะเบียน" });
  issueOnCheckin(id);
  audit(req.admin, "CHECK_IN", `registration #${id}`);
  res.json({ message: "เช็กชื่อเข้าอบรมเรียบร้อยแล้ว" });
});
app.patch("/api/admin/registrations/:id/undo-checkin", requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const result = db.prepare("UPDATE registrations SET checked_in = 0, checked_in_at = NULL WHERE id = ?").run(id);
  if (!result.changes) return res.status(404).json({ error: "ไม่พบรายการลงทะเบียน" });
  audit(req.admin, "UNDO_CHECK_IN", `registration #${id}`);
  res.json({ message: "ยกเลิกการเช็กชื่อแล้ว" });
});
// All certificates issued to the logged-in account.
app.get("/api/my/certificates", requireUser, (req, res) => {
  const rows = db.prepare(`SELECT r.training_id, r.full_name, r.certificate_code, t.title, t.date, t.hours, t.organizer_prefix, t.organizer_name
    FROM registrations r JOIN trainings t ON t.id = r.training_id
    WHERE r.email = ? AND r.status = 'approved' AND r.certificate_code IS NOT NULL
    ORDER BY t.date DESC, r.id DESC`).all(req.user.email);
  res.json(rows);
});

// Users can only look up certificates registered under their own account email.
app.get("/api/certificates/verify", requireUser, (req, res) => {
  const email = req.user.email;
  const trainingId = Number(req.query.trainingId);
  if (!Number.isSafeInteger(trainingId)) return res.status(400).json({ error: "กรุณาเลือกหลักสูตร" });
  const row = db.prepare(`SELECT r.full_name, r.email, r.status, r.certificate_code,
    t.title, t.date, t.hours, t.organizer_prefix, t.organizer_name FROM registrations r JOIN trainings t ON t.id = r.training_id
    WHERE r.email = ? AND r.training_id = ?`).get(email, trainingId);
  if (!row) return res.status(404).json({ error: "ไม่พบข้อมูลการลงทะเบียนของบัญชีคุณในหลักสูตรที่เลือก" });
  if (row.status !== "approved") return res.status(403).json({ error: "ยังไม่ได้รับเกียรติบัตรหลักสูตรนี้ กรุณาอบรมให้ครบก่อน" });
  res.json(row);
});
app.get("/api/certificates/code/:code", (req, res) => {
  const code = clean(req.params.code).toUpperCase();
  const row = db.prepare(`SELECT r.full_name, r.certificate_code, r.status, t.title, t.date, t.hours
    FROM registrations r JOIN trainings t ON t.id = r.training_id
    WHERE r.certificate_code = ?`).get(code);
  if (!row || row.status !== "approved") return res.status(404).json({ error: "ไม่พบเกียรติบัตรนี้ หรือถูกเพิกถอนแล้ว" });
  res.json({ valid: true, ...row });
});

app.get("/api/admin/users", requireAdmin, requireOwner, (_req, res) => {
  res.json(db.prepare("SELECT id, name, email, role, active, created_at, last_login FROM admins ORDER BY role, name").all());
});
app.post("/api/admin/users", requireAdmin, requireOwner, (req, res) => {
  const name = clean(req.body?.name);
  const email = clean(req.body?.email).toLowerCase();
  const password = String(req.body?.password || "");
  const role = req.body?.role === "admin" ? "admin" : "staff";
  if (!name || name.length > 120 || !/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ error: "กรุณากรอกชื่อและอีเมลให้ถูกต้อง" });
  if (password.length < 10) return res.status(400).json({ error: "รหัสผ่านต้องมีอย่างน้อย 10 ตัวอักษร" });
  // The shared login checks admins first, so one email must never exist in both tables.
  if (db.prepare("SELECT id FROM users WHERE email = ?").get(email)) return res.status(409).json({ error: "อีเมลนี้ถูกใช้เป็นบัญชีผู้เข้าอบรมแล้ว กรุณาใช้อีเมลอื่น" });
  try {
    const result = db.prepare("INSERT INTO admins (name, email, password_hash, role, active) VALUES (?, ?, ?, ?, 1)")
      .run(name, email, bcrypt.hashSync(password, 12), role);
    audit(req.admin, "CREATE_ADMIN_USER", `${email} (${role})`);
    res.status(201).json({ message: "เพิ่มบัญชีผู้ดูแลเรียบร้อยแล้ว", id: result.lastInsertRowid });
  } catch (error) {
    if (String(error).includes("UNIQUE")) return res.status(409).json({ error: "อีเมลนี้มีบัญชีอยู่แล้ว" });
    throw error;
  }
});
app.patch("/api/admin/users/:id", requireAdmin, requireOwner, (req, res) => {
  const id = Number(req.params.id);
  const user = db.prepare("SELECT * FROM admins WHERE id = ?").get(id);
  if (!user) return res.status(404).json({ error: "ไม่พบบัญชีนี้" });
  const name = req.body?.name === undefined ? user.name : clean(req.body.name);
  const role = req.body?.role === "admin" ? "admin" : req.body?.role === "staff" ? "staff" : user.role;
  const active = req.body?.active === undefined ? user.active : req.body.active ? 1 : 0;
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  if (!name || name.length > 120) return res.status(400).json({ error: "กรุณากรอกชื่อที่ถูกต้อง" });
  if (user.id === req.admin.id && (active === 0 || role !== "admin")) return res.status(400).json({ error: "ไม่สามารถปิดใช้งานหรือลดสิทธิ์บัญชีของตัวเองได้" });
  if (password && password.length < 10) return res.status(400).json({ error: "รหัสผ่านใหม่ต้องมีอย่างน้อย 10 ตัวอักษร" });
  const adminCount = db.prepare("SELECT COUNT(*) AS n FROM admins WHERE role='admin' AND active=1").get().n;
  if (user.role === "admin" && user.active && (role !== "admin" || active === 0) && adminCount <= 1) return res.status(409).json({ error: "ต้องมีผู้ดูแลระบบหลักที่ใช้งานได้อย่างน้อย 1 บัญชี" });
  db.prepare(`UPDATE admins SET name=?, role=?, active=?, password_hash=CASE WHEN ?='' THEN password_hash ELSE ? END WHERE id=?`)
    .run(name, role, active, password, password ? bcrypt.hashSync(password, 12) : "", id);
  audit(req.admin, "UPDATE_ADMIN_USER", `${user.email} (${role}, active=${active})`);
  res.json({ message: "บันทึกบัญชีเรียบร้อยแล้ว" });
});
app.delete("/api/admin/users/:id", requireAdmin, requireOwner, (req, res) => {
  const id = Number(req.params.id);
  const user = db.prepare("SELECT * FROM admins WHERE id = ?").get(id);
  if (!user) return res.status(404).json({ error: "ไม่พบบัญชีนี้" });
  if (user.id === req.admin.id) return res.status(400).json({ error: "ไม่สามารถลบบัญชีที่กำลังใช้งานอยู่ได้" });
  const adminCount = db.prepare("SELECT COUNT(*) AS n FROM admins WHERE role='admin' AND active=1").get().n;
  if (user.role === "admin" && user.active && adminCount <= 1) return res.status(409).json({ error: "ไม่สามารถลบผู้ดูแลระบบหลักคนสุดท้ายได้" });
  db.prepare("DELETE FROM admins WHERE id=?").run(id);
  audit(req.admin, "DELETE_ADMIN_USER", user.email);
  res.json({ message: "ลบบัญชีเรียบร้อยแล้ว" });
});

// Learner accounts: admins can view them and set a new password for a learner.
app.get("/api/admin/members", requireAdmin, requireOwner, (_req, res) => {
  res.json(db.prepare(`SELECT u.id, u.full_name, u.email, u.phone, u.organization, u.active, u.created_at, u.last_login,
    (SELECT COUNT(*) FROM registrations r WHERE r.email = u.email) AS registration_count
    FROM users u ORDER BY u.created_at DESC, u.id DESC`).all());
});
app.patch("/api/admin/members/:id/password", requireAdmin, requireOwner, (req, res) => {
  const id = Number(req.params.id);
  const member = db.prepare("SELECT id, email FROM users WHERE id = ?").get(id);
  if (!member) return res.status(404).json({ error: "ไม่พบบัญชีผู้เข้าอบรมนี้" });
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  if (password.length < 8 || password.length > 128) return res.status(400).json({ error: "รหัสผ่านใหม่ต้องมี 8 ถึง 128 ตัวอักษร" });
  db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(bcrypt.hashSync(password, 12), id);
  audit(req.admin, "RESET_MEMBER_PASSWORD", member.email);
  res.json({ message: `เปลี่ยนรหัสผ่านของ ${member.email} เรียบร้อยแล้ว` });
});

// ---- Certificate settings: the director's name, title and signature image on every certificate ----
const CERT_SETTING_KEYS = ["director_name", "director_title", "director_signature"];
const CERT_SETTING_DEFAULTS = { director_name: "", director_title: "ผู้อำนวยการ SkillUp Academy", director_signature: "" };
function readCertificateSettings() {
  const out = { ...CERT_SETTING_DEFAULTS };
  for (const row of db.prepare(`SELECT key, value FROM settings WHERE key IN (${CERT_SETTING_KEYS.map(() => "?").join(",")})`).all(...CERT_SETTING_KEYS)) out[row.key] = row.value;
  return out;
}
// Public: certificates (including the public verify page) need these to render.
app.get("/api/certificate-settings", (_req, res) => res.json(readCertificateSettings()));
app.get("/api/admin/certificate-settings", requireAdmin, requireOwner, (_req, res) => res.json(readCertificateSettings()));
app.put("/api/admin/certificate-settings", requireAdmin, requireOwner, (req, res) => {
  const name = clean(req.body?.director_name);
  const title = clean(req.body?.director_title);
  const signature = typeof req.body?.director_signature === "string" ? req.body.director_signature : "";
  if (name.length > 160) return res.status(400).json({ error: "ชื่อผู้อำนวยการต้องไม่เกิน 160 ตัวอักษร" });
  if (title.length > 160) return res.status(400).json({ error: "ตำแหน่งต้องไม่เกิน 160 ตัวอักษร" });
  // Only small PNG/JPEG/WebP images, stored as data URLs (never an external link).
  if (signature && (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(signature) || signature.length > 700000)) {
    return res.status(400).json({ error: "ไฟล์ลายเซ็นต้องเป็นรูป PNG, JPG หรือ WebP ขนาดไม่เกินประมาณ 500KB" });
  }
  const save = db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
  db.transaction(() => { save.run("director_name", name); save.run("director_title", title || CERT_SETTING_DEFAULTS.director_title); save.run("director_signature", signature); })();
  audit(req.admin, "UPDATE_CERTIFICATE_SETTINGS", `ผู้อำนวยการ: ${name || "-"} / ลายเซ็น: ${signature ? "มี" : "ไม่มี"}`);
  res.json({ message: "บันทึกการตั้งค่าเกียรติบัตรเรียบร้อยแล้ว", settings: readCertificateSettings() });
});

app.get("/api/admin/audit", requireAdmin, requireOwner, (_req, res) => {
  res.json(db.prepare("SELECT id, admin_email, action, detail, created_at FROM audit_logs ORDER BY id DESC LIMIT 150").all());
});

app.use("/api", (_req, res) => res.status(404).json({ error: "ไม่พบ API ที่เรียก" }));
app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(500).json({ error: "เกิดข้อผิดพลาดภายในเซิร์ฟเวอร์" });
});

// Production mode serves the built React app from the same origin/port.
app.use(express.static(clientDist));
app.get(/^\/(?!api\/).*/, (_req, res, next) => {
  res.sendFile(path.join(clientDist, "index.html"), error => { if (error) next(); });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`SkillUp server listening on http://0.0.0.0:${PORT}`);
  console.log(mailer ? "SMTP notifications: configured" : "SMTP notifications: not configured (optional)");
});

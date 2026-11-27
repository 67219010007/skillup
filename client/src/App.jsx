import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Routes, Route, Link, NavLink, Navigate, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  Award, BookOpen, CalendarDays, CheckCircle2, Download, GraduationCap, LogOut,
  ShieldCheck, Users, Clock3, Search, ArrowUpRight, Plus, Trash2, Pencil, Save, X,
  MapPin, UsersRound, LayoutDashboard, QrCode, FileSpreadsheet, UserCog,
  ClipboardCheck, BarChart3, RefreshCw, KeyRound, Copy, CircleX, Settings,
  Activity, ChevronRight, LogIn, UserPlus, UserRound, House, Menu, Hourglass,
  History, CircleCheckBig, BadgeCheck, PlayCircle, Lock, RotateCcw, Video, Link2
} from "lucide-react";
import TrainingPlayer, { formatTime } from "./TrainingPlayer.jsx";
import html2canvas from "html2canvas";
import { jsPDF } from "jspdf";
import { QRCodeSVG } from "qrcode.react";
import * as XLSX from "xlsx";
import { request, USER_TOKEN_KEY, USER_LOGOUT_EVENT } from "./api";

const dateTH = value => value ? new Date(`${value}T00:00:00`).toLocaleDateString("th-TH", { day:"numeric", month:"long", year:"numeric" }) : "ไม่ระบุวันที่";
const dateTimeTH = value => value ? new Date(`${String(value).replace(" ", "T")}Z`).toLocaleString("th-TH", { dateStyle:"medium", timeStyle:"short" }) : "—";
const dateShortTH = value => value ? new Date(`${value}T00:00:00`).toLocaleDateString("th-TH", { day:"numeric", month:"short", year:"2-digit" }) : "ไม่ระบุวันที่";
const fullUrl = path => `${window.location.origin}${path}`;
function todayISO() { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); }

// ---- Course helpers shared by the catalogue pages ----
const isFull = t => t.capacity > 0 && t.registration_count >= t.capacity;
const isClosed = t => !t.registration_open || isFull(t);
const seatsText = t => t.capacity > 0 ? `เหลือ ${Math.max(0, t.capacity - t.registration_count)} / ${t.capacity} ที่` : `สมัครแล้ว ${t.registration_count} คน`;
const COURSE_VIEWS = {
  all: { label: "หลักสูตรทั้งหมด", icon: BookOpen, test: () => true, sort: (a, b) => b.date.localeCompare(a.date) },
  open: { label: "เปิดรับสมัคร", icon: CircleCheckBig, test: t => !isClosed(t) && t.date >= todayISO(), sort: (a, b) => a.date.localeCompare(b.date) },
  upcoming: { label: "กำลังจะมาถึง", icon: Hourglass, test: t => t.date >= todayISO(), sort: (a, b) => a.date.localeCompare(b.date) },
  past: { label: "ผ่านมาแล้ว", icon: History, test: t => t.date < todayISO(), sort: (a, b) => b.date.localeCompare(a.date) }
};
const filterCourses = (list, view, query = "") => {
  const v = COURSE_VIEWS[view] || COURSE_VIEWS.all;
  const q = query.trim().toLowerCase();
  return list.filter(t => v.test(t) && (!q || `${t.title} ${t.description} ${t.location || ""}`.toLowerCase().includes(q))).sort(v.sort);
};
function useTrainings() {
  const [trainings, setTrainings] = useState([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => { request("/trainings").then(data => { setTrainings(data); setError(""); }).catch(e => setError(e.message)).finally(() => setLoading(false)); }, []);
  return { trainings, error, loading };
}
async function copyText(value) {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(value); return; }
  } catch {}
  window.prompt("คัดลอกลิงก์นี้", value);
}

// ---- User authentication ----
const AuthContext = createContext(null);
const useAuth = () => useContext(AuthContext);
const readUserToken = () => { try { return localStorage.getItem(USER_TOKEN_KEY); } catch { return null; } };
const readAdminToken = () => { try { return localStorage.getItem("adminToken"); } catch { return null; } };

function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [adminSignedIn, setAdminSignedIn] = useState(Boolean(readAdminToken()));
  const [checking, setChecking] = useState(Boolean(readUserToken()));
  useEffect(() => {
    if (readUserToken()) request("/auth/me").then(setUser).catch(() => setUser(null)).finally(() => setChecking(false));
    const onLogout = () => setUser(null);
    window.addEventListener(USER_LOGOUT_EVENT, onLogout);
    return () => window.removeEventListener(USER_LOGOUT_EVENT, onLogout);
  }, []);
  // One login form serves both account types; the server's `kind` decides which session is stored.
  // Only one kind of session at a time, so a learner never sees admin pages and vice versa.
  function signIn(result) {
    if (result.kind === "admin") { try { localStorage.removeItem(USER_TOKEN_KEY); localStorage.setItem("adminToken", result.token); } catch {} setUser(null); setAdminSignedIn(true); return; }
    try { localStorage.removeItem("adminToken"); localStorage.setItem(USER_TOKEN_KEY, result.token); } catch {} setAdminSignedIn(false); setUser(result.user);
  }
  function signOut() { try { localStorage.removeItem(USER_TOKEN_KEY); } catch {} setUser(null); }
  function signOutAdmin() { try { localStorage.removeItem("adminToken"); } catch {} setAdminSignedIn(false); }
  return <AuthContext.Provider value={{ user, adminSignedIn, checking, signIn, signOut, signOutAdmin }}>{children}</AuthContext.Provider>;
}

function RequireUser({ children }) {
  const { user, adminSignedIn, checking } = useAuth();
  const location = useLocation();
  if (checking) return <main className="page"><div className="empty-state">กำลังตรวจสอบการเข้าสู่ระบบ...</div></main>;
  if (!user && adminSignedIn) return <Navigate to="/admin" replace/>;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }}/>;
  return children;
}

function LoginPage() {
  const { user, adminSignedIn, signIn } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = location.state?.from || "/";
  const [form, setForm] = useState({ email: "", password: "" });
  const [notice, setNotice] = useState(location.state?.notice || null);
  const [loading, setLoading] = useState(false);
  if (user) return <Navigate to={from === "/admin" ? "/" : from} replace/>;
  if (adminSignedIn) return <Navigate to="/admin" replace/>;
  async function submit(e) {
    e.preventDefault(); setLoading(true); setNotice(null);
    try {
      const result = await request("/auth/login", { method: "POST", body: JSON.stringify(form) });
      signIn(result);
      // Admins/staff go to the control center; regular users go back to the page they wanted.
      navigate(result.kind === "admin" ? "/admin" : (from === "/admin" ? "/" : from), { replace: true });
    }
    catch (error) { setNotice({ type: "error", text: error.message }); }
    finally { setLoading(false); }
  }
  return <main className="auth-screen"><div className="auth-brand"><Brand/></div><div className="login-card">
    <div className="login-icon"><LogIn size={28}/></div><div className="eyebrow dark">SKILLUP LOGIN</div>
    <h1>เข้าสู่ระบบ</h1><p>สำหรับผู้เข้าอบรมและผู้ดูแลระบบ · ระบบจะพาไปยังหน้าที่ตรงกับบัญชีของคุณโดยอัตโนมัติ</p>
    <form onSubmit={submit}>
      <label>อีเมล<input type="email" autoComplete="email" value={form.email} onChange={e=>setForm({...form,email:e.target.value})} placeholder="name@example.com" required/></label>
      <label>รหัสผ่าน<input type="password" autoComplete="current-password" value={form.password} onChange={e=>setForm({...form,password:e.target.value})} placeholder="กรอกรหัสผ่าน" required/></label>
      <Notice notice={notice}/>
      <button className="submit-button" disabled={loading}>{loading?"กำลังเข้าสู่ระบบ...":"เข้าสู่ระบบ"}<ArrowUpRight size={18}/></button>
    </form>
    <div className="auth-switch">ยังไม่มีบัญชี? <Link to="/register" state={{ from }}>สมัครสมาชิก</Link></div>
  </div></main>;
}

function SignupPage() {
  const { user, signIn } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = location.state?.from || "/";
  const [form, setForm] = useState({ fullName: "", email: "", phone: "", organization: "", password: "", confirmPassword: "" });
  const [notice, setNotice] = useState(null);
  const [loading, setLoading] = useState(false);
  if (user) return <Navigate to={from} replace/>;
  const update = e => setForm(current => ({ ...current, [e.target.name]: e.target.value }));
  async function submit(e) {
    e.preventDefault(); setNotice(null);
    if (form.password !== form.confirmPassword) { setNotice({ type: "error", text: "รหัสผ่านและการยืนยันรหัสผ่านไม่ตรงกัน" }); return; }
    setLoading(true);
    try {
      const { confirmPassword, ...payload } = form;
      signIn(await request("/auth/register", { method: "POST", body: JSON.stringify(payload) }));
      navigate(from, { replace: true });
    } catch (error) { setNotice({ type: "error", text: error.message }); }
    finally { setLoading(false); }
  }
  return <main className="auth-screen"><div className="auth-brand"><Brand/></div><div className="login-card signup-card">
    <div className="login-icon"><UserPlus size={28}/></div><div className="eyebrow dark">CREATE ACCOUNT</div>
    <h1>สมัครสมาชิก</h1><p>สร้างบัญชีผู้ใช้เพื่อเริ่มลงทะเบียนอบรมกับ SkillUp</p>
    <form onSubmit={submit}>
      <label>ชื่อ - นามสกุล <b>*</b><input name="fullName" autoComplete="name" value={form.fullName} onChange={update} placeholder="ชื่อ นามสกุล (ใช้พิมพ์บนเกียรติบัตร)" maxLength="160" required/></label>
      <label>อีเมล <b>*</b><input type="email" name="email" autoComplete="email" value={form.email} onChange={update} placeholder="name@example.com" required/></label>
      <div className="field-row">
        <label>เบอร์โทรศัพท์<input name="phone" autoComplete="tel" value={form.phone} onChange={update} placeholder="08X-XXX-XXXX" maxLength="40"/></label>
        <label>หน่วยงาน / สถานศึกษา<input name="organization" value={form.organization} onChange={update} placeholder="ถ้ามี" maxLength="160"/></label>
      </div>
      <div className="field-row">
        <label>รหัสผ่าน <b>*</b><input type="password" name="password" autoComplete="new-password" minLength="8" maxLength="128" value={form.password} onChange={update} placeholder="อย่างน้อย 8 ตัวอักษร" required/></label>
        <label>ยืนยันรหัสผ่าน <b>*</b><input type="password" name="confirmPassword" autoComplete="new-password" minLength="8" maxLength="128" value={form.confirmPassword} onChange={update} placeholder="กรอกอีกครั้ง" required/></label>
      </div>
      <Notice notice={notice}/>
      <button className="submit-button" disabled={loading}>{loading?"กำลังสร้างบัญชี...":"สมัครสมาชิก"}<ArrowUpRight size={18}/></button>
    </form>
    <div className="auth-switch">มีบัญชีอยู่แล้ว? <Link to="/login" state={{ from }}>เข้าสู่ระบบ</Link></div>
  </div></main>;
}

function Brand({ compact = false }) {
  return <span className={`brand${compact ? " compact" : ""}`}><span className="brand-icon"><GraduationCap size={compact ? 20 : 26}/></span><span className="brand-text">SkillUp<small>E-TRAINING PORTAL</small></span></span>;
}

// Left navigation, fixed on desktop and a slide-out drawer on small screens.
function Sidebar({ open, onClose }) {
  const location = useLocation();
  const view = new URLSearchParams(location.search).get("view") || "all";
  const isActive = (path, v) => location.pathname === path && (v === undefined || view === v);
  const Item = ({ to, icon: Icon, label, active, sub }) => <li><Link to={to} className={`side-link${active ? " active" : ""}${sub ? " sub" : ""}`} onClick={onClose}>{Icon && <Icon size={17}/>}<span>{label}</span></Link></li>;
  return <>
    <div className={`sidebar-backdrop${open ? " show" : ""}`} onClick={onClose} aria-hidden="true"/>
    <aside className={`sidebar${open ? " open" : ""}`} aria-label="เมนูหลัก">
      <div className="sidebar-logo"><Link to="/" onClick={onClose} title="หน้าแรก"><Brand/></Link><button type="button" className="sidebar-close" onClick={onClose} aria-label="ปิดเมนู"><X size={20}/></button></div>
      <nav className="sidebar-menu">
        <ul>
          <Item to="/" icon={House} label="หน้าแรก" active={isActive("/")}/>
          <Item to="/courses" icon={BookOpen} label="หลักสูตรทั้งหมด" active={isActive("/courses", "all")}/>
          <Item to="/certificate" icon={Award} label="เกียรติบัตรของฉัน" active={isActive("/certificate")}/>
        </ul>
        <div className="side-divider"/>
        <div className="side-heading">หมวดหมู่</div>
        <ul>
          {["open", "upcoming", "past"].map(v => <Item key={v} to={`/courses?view=${v}`} label={COURSE_VIEWS[v].label} active={isActive("/courses", v)} sub/>)}
        </ul>
        <div className="side-divider"/>
        <ul>
          <Item to="/verify" icon={BadgeCheck} label="ตรวจสอบเกียรติบัตร" active={location.pathname.startsWith("/verify")}/>
        </ul>
      </nav>
      <div className="sidebar-foot">
        <small>SkillUp: More than just training.</small>
      </div>
    </aside>
  </>;
}

// Top bar: menu toggle (mobile), course search, and account actions.
function Topbar({ onMenu }) {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [q, setQ] = useState("");
  useEffect(() => { if (location.pathname === "/courses") setQ(new URLSearchParams(location.search).get("q") || ""); }, [location]);
  function search(e) { e.preventDefault(); const params = new URLSearchParams(); if (q.trim()) params.set("q", q.trim()); navigate(`/courses${params.toString() ? `?${params}` : ""}`); }
  return <header className="topbar">
    <button type="button" className="menu-toggle" onClick={onMenu} aria-label="เปิดเมนู"><Menu size={22}/></button>
    <Link to="/" className="topbar-brand"><Brand compact/></Link>
    <form className="topbar-search" onSubmit={search} role="search"><Search size={16}/><input type="search" value={q} onChange={e=>setQ(e.target.value)} placeholder="ค้นหาหลักสูตร..." aria-label="ค้นหาหลักสูตร"/></form>
    <div className="topbar-actions">
      {user
        ? <div className="user-chip"><span className="avatar">{(user.full_name || "?").trim().charAt(0)}</span><span className="user-name">{user.full_name}</span><button type="button" onClick={()=>{signOut();navigate("/login");}} title="ออกจากระบบ" aria-label="ออกจากระบบ"><LogOut size={16}/></button></div>
        : <><Link to="/register" className="btn btn-outline"><UserPlus size={15}/><span>สมัครสมาชิก</span></Link><Link to="/login" className="btn btn-primary"><LogIn size={15}/><span>เข้าสู่ระบบ</span></Link></>}
    </div>
  </header>;
}

function Footer() {
  return <footer className="site-footer"><div><Brand compact/><p>ระบบลงทะเบียนอบรม เช็กชื่อด้วย QR Code และออกเกียรติบัตรออนไลน์ที่ตรวจสอบได้</p></div><div className="footer-links"><Link to="/courses">หลักสูตรทั้งหมด</Link><Link to="/verify">ตรวจสอบเกียรติบัตร</Link><Link to="/certificate">เกียรติบัตรของฉัน</Link></div><small>© {new Date().getFullYear()} SkillUp E-Training Portal · สงวนลิขสิทธิ์</small></footer>;
}
function Notice({ notice }) { return notice ? <div className={`notice ${notice.type}`} role="status">{notice.type === "success" ? <CheckCircle2 size={18}/> : <ShieldCheck size={18}/>}<span>{notice.text}</span></div> : null; }
function QRBlock({ value, size = 116, title }) {
  return <div className="qr-block"><QRCodeSVG value={value} size={size} level="H" includeMargin/><div>{title && <b>{title}</b>}<small>สแกน QR Code เพื่อเปิดลิงก์</small></div></div>;
}

const COVER_THEMES = ["navy", "blue", "red", "teal", "indigo", "slate"];
function CourseCover({ t, large = false }) {
  const theme = COVER_THEMES[t.id % COVER_THEMES.length];
  return <div className={`course-cover cover-${theme}${large ? " large" : ""}`}>
    <div className="cover-pattern" aria-hidden="true"/>
    <div className="cover-content"><span className="cover-icon"><BookOpen size={large ? 34 : 24}/></span><span className="cover-code">SKILLUP COURSE · #{String(t.id).padStart(4, "0")}</span>{t.location && <span className="cover-title"><MapPin size={large ? 15 : 12}/> {t.location}</span>}</div>
    {isClosed(t) ? <span className="cover-badge closed">{isFull(t) ? "เต็มแล้ว" : "ปิดรับสมัคร"}</span> : t.date >= todayISO() && <span className="cover-badge">เปิดรับสมัคร</span>}
  </div>;
}

function CourseCard({ t }) {
  const closed = isClosed(t);
  return <article className="course-card"><Link to={`/courses/${t.id}`} className="course-card-link" title="คลิกดูรายละเอียด">
    <CourseCover t={t}/>
    <div className="course-card-body">
      <h3>{t.title}</h3>
      <p>{t.description || "ไม่มีรายละเอียดหลักสูตร"}</p>
      <div className="course-chips">{t.has_video ? <span className="chip chip-video"><PlayCircle size={12}/> คลิปอบรมออนไลน์</span> : null}<span className="chip"><Clock3 size={12}/> ความยาว {t.hours} ชั่วโมง</span><span className="chip"><CalendarDays size={12}/> {dateShortTH(t.date)}</span></div>
    </div>
    <div className="course-card-foot"><span className="seat-info"><UsersRound size={14}/>{seatsText(t)}</span><b className={closed ? "price closed" : "price"}>{closed ? "ปิดรับ" : "ฟรี"}</b></div>
  </Link></article>;
}

function CourseRow({ title, items, view, empty }) {
  return <section className="course-row">
    <div className="row-head"><h2>{title}</h2>{view && <Link to={`/courses?view=${view}`} className="btn btn-light btn-sm">ดูเพิ่มเติม</Link>}</div>
    {items.length ? <div className="course-grid">{items.map(t => <CourseCard key={t.id} t={t}/>)}</div> : <div className="empty-state">{empty}</div>}
  </section>;
}

function Home() {
  const { user } = useAuth();
  const { trainings, error, loading } = useTrainings();
  const open = filterCourses(trainings, "open");
  const upcoming = filterCourses(trainings, "upcoming").filter(t => isClosed(t));
  const past = filterCourses(trainings, "past");
  return <main className="page">
    <section className="welcome-banner">
      <div><span className="welcome-kicker">ยินดีต้อนรับ</span><h1>สวัสดี, {user?.full_name}</h1><p>เลือกหลักสูตรที่สนใจ ลงทะเบียนออนไลน์ เช็กชื่อด้วย QR Code และดาวน์โหลดเกียรติบัตรได้ทันทีเมื่อผ่านการอบรม</p>
        <div className="welcome-actions"><Link to="/courses?view=open" className="btn btn-accent">ดูหลักสูตรที่เปิดรับ <ArrowUpRight size={16}/></Link><Link to="/certificate" className="btn btn-ghost-light"><Award size={16}/> เกียรติบัตรของฉัน</Link></div></div>
      <div className="welcome-stats"><div><b>{trainings.length}</b><small>หลักสูตรทั้งหมด</small></div><div><b>{open.length}</b><small>เปิดรับสมัคร</small></div><div><b>{past.length}</b><small>จัดอบรมแล้ว</small></div></div>
    </section>
    {error && <Notice notice={{ type: "error", text: error }}/>}
    {loading ? <div className="course-grid">{[0,1,2,3].map(i => <div className="course-card skeleton" key={i}/>)}</div> : <>
      <CourseRow title="หลักสูตร / เปิดรับสมัคร" items={open.slice(0, 8)} view="open" empty="ยังไม่มีหลักสูตรที่เปิดรับสมัครในขณะนี้"/>
      {upcoming.length > 0 && <CourseRow title="หลักสูตร / กำลังจะมาถึง (ปิดรับสมัครแล้ว)" items={upcoming.slice(0, 4)} view="upcoming"/>}
      <CourseRow title="หลักสูตร / จัดอบรมไปแล้ว" items={past.slice(0, 4)} view="past" empty="ยังไม่มีหลักสูตรที่จัดอบรมไปแล้ว"/>
    </>}
  </main>;
}

function CoursesPage() {
  const { trainings, error, loading } = useTrainings();
  const [params, setParams] = useSearchParams();
  const view = COURSE_VIEWS[params.get("view")] ? params.get("view") : "all";
  const q = params.get("q") || "";
  const list = filterCourses(trainings, view, q);
  const setView = v => { const next = new URLSearchParams(params); v === "all" ? next.delete("view") : next.set("view", v); setParams(next); };
  return <main className="page">
    <div className="page-title"><h1>{COURSE_VIEWS[view].label}</h1><p>{q ? <>ผลการค้นหา “{q}” · </> : null}พบ {list.length} หลักสูตร</p></div>
    <div className="view-tabs">{Object.entries(COURSE_VIEWS).map(([key, v]) => <button key={key} type="button" className={view === key ? "active" : ""} onClick={() => setView(key)}><v.icon size={15}/> {v.label}</button>)}</div>
    {error && <Notice notice={{ type: "error", text: error }}/>}
    {loading ? <div className="course-grid">{[0,1,2,3].map(i => <div className="course-card skeleton" key={i}/>)}</div>
      : list.length ? <div className="course-grid">{list.map(t => <CourseCard key={t.id} t={t}/>)}</div>
      : <div className="empty-state"><Search size={22}/><span>ไม่พบหลักสูตรที่ตรงกับเงื่อนไข</span></div>}
  </main>;
}

function CourseDetailPage() {
  const { id } = useParams();
  const { trainings, error, loading } = useTrainings();
  const t = trainings.find(x => String(x.id) === id);
  const [mine, setMine] = useState(null);
  const [registering, setRegistering] = useState(false);
  const [registerError, setRegisterError] = useState("");
  const loadMine = useCallback(() => request("/my/registrations").then(rows => setMine(rows.find(r => String(r.training_id) === id) || null)).catch(() => {}), [id]);
  useEffect(() => { loadMine(); }, [loadMine]);
  async function register() {
    setRegistering(true); setRegisterError("");
    try { await request("/registrations", { method: "POST", body: JSON.stringify({ trainingId: Number(id) }) }); await loadMine(); }
    catch (e) { setRegisterError(e.message); }
    finally { setRegistering(false); }
  }
  if (loading) return <main className="page"><div className="empty-state">กำลังโหลดข้อมูลหลักสูตร...</div></main>;
  if (!t) return <main className="page"><Notice notice={{ type: "error", text: error || "ไม่พบหลักสูตรที่ต้องการ" }}/><Link to="/courses" className="btn btn-light">กลับไปหน้าหลักสูตรทั้งหมด</Link></main>;
  const closed = isClosed(t);
  const related = filterCourses(trainings, "open").filter(x => x.id !== t.id).slice(0, 4);
  return <main className="page">
    <nav className="breadcrumb"><Link to="/">หน้าแรก</Link><ChevronRight size={14}/><Link to="/courses">หลักสูตรทั้งหมด</Link><ChevronRight size={14}/><span>{t.title}</span></nav>
    <div className="detail-layout">
      <div className="detail-main">
        <CourseCover t={t} large/>
        <h1>{t.title}</h1>
        <div className="course-chips"><span className="chip"><Clock3 size={13}/> ความยาว {t.hours} ชั่วโมง</span><span className="chip"><CalendarDays size={13}/> {dateTH(t.date)}</span>{t.location && <span className="chip"><MapPin size={13}/> {t.location}</span>}</div>
        <section className="detail-section"><h2>รายละเอียดหลักสูตร</h2><p>{t.description || "ไม่มีรายละเอียดหลักสูตร"}</p></section>
        <section className="detail-section"><h2>สิ่งที่จะได้รับ</h2><ul className="benefit-list"><li><CheckCircle2 size={17}/> QR Code ส่วนตัวสำหรับเช็กชื่อในวันอบรม</li><li><CheckCircle2 size={17}/> เกียรติบัตร PDF พร้อมรหัสและ QR สำหรับตรวจสอบ</li><li><CheckCircle2 size={17}/> บันทึกชั่วโมงการอบรม {t.hours} ชั่วโมง</li></ul></section>
      </div>
      <aside className="detail-side"><div className="side-card">
        <div className="side-price"><b className={closed ? "price closed" : "price"}>{closed ? "ปิดรับสมัคร" : "ฟรี"}</b>{!closed && <small>ไม่มีค่าใช้จ่าย</small>}</div>
        <dl className="info-list"><div><dt><CalendarDays size={15}/> วันที่อบรม</dt><dd>{dateTH(t.date)}</dd></div><div><dt><Clock3 size={15}/> ระยะเวลา</dt><dd>{t.hours} ชั่วโมง</dd></div><div><dt><MapPin size={15}/> สถานที่</dt><dd>{t.location || "ไม่ระบุ"}</dd></div><div><dt><UsersRound size={15}/> ที่นั่ง</dt><dd>{t.capacity > 0 ? seatsText(t) : "ไม่จำกัดจำนวน"}</dd></div></dl>
        <CourseAction t={t} mine={mine} closed={closed} onRegister={register} registering={registering} registerError={registerError}/>
      </div></aside>
    </div>
    {related.length > 0 && <CourseRow title="หลักสูตรอื่นที่เปิดรับสมัคร" items={related} view="open"/>}
  </main>;
}

// The main button on a course page. Courses with a clip open the training player straight away
// (the player registers the user); other courses register with one click on this page.
function CourseAction({ t, mine, closed, onRegister, registering, registerError }) {
  if (t.has_video) {
    if (mine?.video_completed) return <div className="action-stack">
      <div className="done-note"><CheckCircle2 size={16}/> คุณอบรมหลักสูตรนี้เสร็จสิ้นแล้ว</div>
      <Link to={`/certificate?course=${t.id}`} className="btn cert-view-btn btn-block"><Award size={16}/> ดูเกียรติบัตร</Link>
      <Link to={`/learn/${t.id}`} className="btn btn-outline btn-block"><RotateCcw size={15}/> ดูคลิปอบรมอีกครั้ง</Link>
    </div>;
    if (mine) {
      const pct = mine.video_duration > 0 ? Math.min(100, Math.round(mine.video_max / mine.video_duration * 100)) : 0;
      return <div className="action-stack"><div className="mini-progress"><span>ความคืบหน้า</span><b>{pct}%</b><i><em style={{ width: `${pct}%` }}/></i></div><Link to={`/learn/${t.id}`} className="btn btn-primary btn-block"><PlayCircle size={17}/> {pct > 0 ? "อบรมต่อจากเดิม" : "เริ่มอบรม"}</Link></div>;
    }
    if (closed) return <span className="btn btn-block btn-disabled">{isFull(t) ? "ที่นั่งเต็มแล้ว" : "ปิดรับสมัครแล้ว"}</span>;
    return <div className="action-stack"><Link to={`/learn/${t.id}`} className="btn btn-primary btn-block"><PlayCircle size={17}/> ลงทะเบียนหลักสูตรนี้</Link><small className="action-hint">กดแล้วเริ่มดูคลิปอบรมได้ทันที · ดูจบรับเกียรติบัตรอัตโนมัติ</small></div>;
  }
  // On-site course: one click registers with the account's details; the check-in QR is shown here.
  if (mine) return <div className="action-stack">
    {mine.status === "approved"
      ? <Link to={`/certificate?course=${t.id}`} className="btn cert-view-btn btn-block"><Award size={16}/> ดูเกียรติบัตร</Link>
      : <><div className="done-note"><CheckCircle2 size={16}/> ลงทะเบียนแล้ว · แสดง QR นี้เพื่อเช็กชื่อในวันอบรม</div>{mine.checkin_token && <QRBlock value={fullUrl(`/checkin/${mine.checkin_token}`)} size={140} title="QR CHECK-IN"/>}<small className="action-hint">เมื่อเช็กชื่อแล้ว ระบบจะออกเกียรติบัตรให้อัตโนมัติ</small></>}
  </div>;
  if (closed) return <span className="btn btn-block btn-disabled">{isFull(t) ? "ที่นั่งเต็มแล้ว" : "ปิดรับสมัครแล้ว"}</span>;
  return <div className="action-stack"><button type="button" className="btn btn-primary btn-block" onClick={onRegister} disabled={registering}>{registering ? "กำลังลงทะเบียน..." : <>ลงทะเบียนหลักสูตรนี้ <ArrowUpRight size={16}/></>}</button>{registerError && <Notice notice={{ type: "error", text: registerError }}/>}</div>;
}

// Online training page: registers on first open, plays the clip without skipping ahead,
// resumes from the saved position, and shows the certificate button once the clip is finished.
function LearnPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const [progress, setProgress] = useState({ max: 0, duration: 0 });
  const [saveState, setSaveState] = useState("");
  const startedRef = useRef(false);
  useEffect(() => {
    if (startedRef.current) return; // React StrictMode runs effects twice in development.
    startedRef.current = true;
    request(`/learn/${id}/start`, { method: "POST" })
      .then(d => { setData(d); setDone(d.progress.completed); setProgress({ max: d.progress.max, duration: d.training.video_duration }); })
      .catch(e => setError(e.message));
  }, [id]);
  const report = useCallback(async ({ position, duration, ended, keepalive }) => {
    setSaveState("saving");
    try {
      const r = await request(`/learn/${id}/progress`, { method: "POST", body: JSON.stringify({ position, duration, ended }), keepalive });
      setProgress({ max: r.max, duration });
      setSaveState("saved");
      if (r.completed && ended) { setDone(true); setShowDone(true); }
      return r;
    } catch (e) { setSaveState("error"); throw e; }
  }, [id]);

  if (error) return <main className="page narrow"><Notice notice={{ type: "error", text: error }}/><Link to={`/courses/${id}`} className="btn btn-light">กลับไปหน้ารายละเอียดหลักสูตร</Link></main>;
  if (!data) return <main className="page"><div className="empty-state">กำลังเตรียมคลิปอบรม...</div></main>;
  const t = data.training;
  const pct = done ? 100 : progress.duration > 0 ? Math.min(100, Math.round(progress.max / progress.duration * 100)) : 0;
  return <main className="page learn-page">
    <nav className="breadcrumb"><Link to="/">หน้าแรก</Link><ChevronRight size={14}/><Link to={`/courses/${t.id}`}>{t.title}</Link><ChevronRight size={14}/><span>ห้องอบรมออนไลน์</span></nav>
    {data.newlyRegistered && <Notice notice={{ type: "success", text: "ลงทะเบียนสำเร็จ เริ่มอบรมได้ทันที" }}/>}
    <div className="learn-layout">
      <div className="learn-main">
        <div className="player-frame">
          <TrainingPlayer src={t.video_url} startAt={done ? 0 : data.progress.position} initialMax={data.progress.max} unlocked={done} onReport={report}/>
          {showDone && <div className="done-overlay" role="dialog" aria-label="อบรมเสร็จสิ้น">
            <div className="done-card">
              <div className="done-icon"><CheckCircle2 size={42}/></div>
              <h2>อบรมเสร็จสิ้น</h2>
              <p>ยินดีด้วย! คุณดูคลิปหลักสูตร “{t.title}” ครบถ้วนแล้ว ระบบออกเกียรติบัตรให้เรียบร้อย</p>
              <div className="done-actions"><Link to={`/certificate?course=${t.id}`} className="btn cert-view-btn"><Award size={16}/> ดูเกียรติบัตร</Link><button type="button" className="btn btn-ghost-light" onClick={() => setShowDone(false)}><RotateCcw size={15}/> ดูคลิปอีกครั้ง</button></div>
            </div>
          </div>}
        </div>
        <h1 className="learn-title">{t.title}</h1>
        {t.description && <p className="learn-desc">{t.description}</p>}
      </div>
      <aside className="learn-side">
        <div className="side-card">
          <h3><Video size={18}/> สถานะการอบรม</h3>
          <div className="big-progress"><div className="ring" style={{ "--p": pct }}><b>{pct}%</b></div><div><b>{done ? "อบรมเสร็จสิ้น" : pct > 0 ? "กำลังอบรม" : "ยังไม่เริ่ม"}</b><small>{done ? "ได้รับเกียรติบัตรแล้ว" : progress.duration > 0 ? `ดูแล้ว ${formatTime(progress.max)} จาก ${formatTime(progress.duration)}` : "กดเล่นเพื่อเริ่มอบรม"}</small></div></div>
          {done
            ? <Link to={`/certificate?course=${t.id}`} className="btn cert-view-btn btn-block"><Award size={16}/> ดูเกียรติบัตร</Link>
            : <ul className="rule-list"><li><Lock size={14}/> ไม่สามารถกรอข้ามคลิปได้ (ย้อนกลับได้)</li><li><History size={14}/> ระบบบันทึกเวลาที่ดูไว้อัตโนมัติ ออกแล้วกลับมาดูต่อจากเดิมได้</li><li><Award size={14}/> ดูคลิปจนจบเพื่อรับเกียรติบัตรทันที</li></ul>}
          <div className={`save-state ${saveState}`}>{saveState === "saving" ? "กำลังบันทึกความคืบหน้า..." : saveState === "saved" ? "บันทึกความคืบหน้าแล้ว" : saveState === "error" ? "บันทึกไม่สำเร็จ กรุณาตรวจสอบอินเทอร์เน็ต" : " "}</div>
          <button type="button" className="btn btn-light btn-block" onClick={() => navigate(`/courses/${t.id}`)}>ออกจากห้องอบรม</button>
        </div>
      </aside>
    </div>
  </main>;
}

function VerifyLookupPage() {
  const navigate = useNavigate();
  const [code, setCode] = useState("");
  return <main className="page narrow"><div className="page-title center"><h1>ตรวจสอบเกียรติบัตร</h1><p>กรอกรหัสเกียรติบัตร (Certificate ID) ที่อยู่ด้านล่างของเอกสาร หรือสแกน QR Code บนเกียรติบัตร</p></div>
    <form className="panel lookup-form" onSubmit={e=>{e.preventDefault(); if (code.trim()) navigate(`/verify/${encodeURIComponent(code.trim())}`);}}><label>รหัสเกียรติบัตร<input value={code} onChange={e=>setCode(e.target.value)} placeholder="เช่น SK-2026-XXXXXXXX" required/></label><button className="submit-button"><Search size={17}/> ตรวจสอบ</button></form>
  </main>;
}

// The certificate is drawn on a fixed A4-landscape canvas (297 x 210 mm at 96 dpi), so the PDF is
// always exactly one A4 page. On screen the canvas is scaled down to fit the available width.
const CERT_W = 1123, CERT_H = 794;
const CornerOrnament = ({ className }) => <svg className={`cert-corner ${className}`} viewBox="0 0 120 120" aria-hidden="true">
  <path d="M6 114V30C6 16 16 6 30 6h84" fill="none" stroke="#b08d4f" strokeWidth="3"/>
  <path d="M18 114V40c0-12 10-22 22-22h74" fill="none" stroke="#d4bd8c" strokeWidth="1.5"/>
  <path d="M30 30c14 0 22 8 22 22-10-2-20-12-22-22zM30 30c0 14 8 22 22 22" fill="#c9a961" opacity=".85"/>
  <circle cx="30" cy="30" r="5" fill="#0d2b4e"/>
</svg>;
function SealBadge() {
  const points = Array.from({ length: 48 }, (_, i) => { const a = (i / 48) * Math.PI * 2, r = i % 2 ? 54 : 60; return `${60 + r * Math.cos(a)},${60 + r * Math.sin(a)}`; }).join(" ");
  return <svg className="cert-seal" viewBox="0 0 120 120" aria-hidden="true">
    <polygon points={points} fill="#c9a961"/>
    <circle cx="60" cy="60" r="47" fill="#0d2b4e"/>
    <circle cx="60" cy="60" r="42" fill="none" stroke="#c9a961" strokeWidth="1.5" strokeDasharray="2 3"/>
    <text x="60" y="48" textAnchor="middle" fontFamily="Cinzel, serif" fontSize="10" fontWeight="700" fill="#e8d4a2" letterSpacing="1.5">SKILLUP</text>
    <text x="60" y="68" textAnchor="middle" fontFamily="Cinzel, serif" fontSize="17" fontWeight="700" fill="#fff">★</text>
    <text x="60" y="84" textAnchor="middle" fontFamily="Cinzel, serif" fontSize="8" fontWeight="700" fill="#e8d4a2" letterSpacing="1.2">CERTIFIED</text>
  </svg>;
}
// Shrinks an uploaded signature to at most 900 x 300 px PNG and turns its near-white background
// transparent, so a photo or scan of a signature sits cleanly on the certificate paper.
function prepareSignature(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const ratio = Math.min(1, 900 / img.width, 300 / img.height);
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.width * ratio)); canvas.height = Math.max(1, Math.round(img.height * ratio));
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const px = ctx.getImageData(0, 0, canvas.width, canvas.height);
        for (let i = 0; i < px.data.length; i += 4) {
          const light = Math.min(px.data[i], px.data[i + 1], px.data[i + 2]);
          if (light > 225) px.data[i + 3] = 0; else if (light > 190) px.data[i + 3] = Math.round(px.data[i + 3] * (225 - light) / 35);
        }
        ctx.putImageData(px, 0, 0);
        resolve(canvas.toDataURL("image/png"));
      } catch (error) { reject(error); } finally { URL.revokeObjectURL(url); }
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("bad image")); };
    img.src = url;
  });
}
function useCertificateSettings() {
  const [settings, setSettings] = useState(null);
  useEffect(() => { request("/certificate-settings").then(setSettings).catch(() => setSettings({})); }, []);
  return settings;
}
function CertificatePreview({ data, certificateRef, settings }) {
  const verifyUrl = fullUrl(`/verify/${encodeURIComponent(data.certificate_code)}`);
  const frameRef = useRef(null);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const el = frameRef.current; if (!el) return;
    const fit = () => setScale(Math.min(1, el.clientWidth / CERT_W));
    fit();
    const ro = new ResizeObserver(fit); ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return <div className="cert-frame" ref={frameRef} style={{ height: CERT_H * scale }}>
    <div className="cert-scale" style={{ transform: `scale(${scale})`, width: CERT_W }}>
      <div className="cert" ref={certificateRef} style={{ width: CERT_W, height: CERT_H }}>
        <div className="cert-band">
          <div className="cert-inner">
            <CornerOrnament className="tl"/><CornerOrnament className="tr"/><CornerOrnament className="bl"/><CornerOrnament className="br"/>
            <div className="cert-watermark" aria-hidden="true"><GraduationCap size={330} strokeWidth={0.6}/></div>
            <div className="cert-top">
              <div className="cert-emblem"><GraduationCap size={30}/></div>
              <div className="cert-org">SKILLUP ACADEMY<small>E-TRAINING PORTAL</small></div>
            </div>
            <h2 className="cert-title">เกียรติบัตร</h2>
            <div className="cert-subtitle"><i/>CERTIFICATE OF COMPLETION<i/></div>
            <p className="cert-text">ขอมอบเกียรติบัตรฉบับนี้ไว้เพื่อแสดงว่า</p>
            <div className="cert-name">{data.full_name}</div>
            <div className="cert-divider"><i/><b>◆</b><i/></div>
            <p className="cert-text">ได้ผ่านการอบรมหลักสูตร</p>
            <div className="cert-course">“{data.title}”</div>
            <div className="cert-facts">
              <div><small>วันที่อบรม</small><b>{dateTH(data.date)}</b></div>
              <div><small>ระยะเวลาการอบรม</small><b>{data.hours} ชั่วโมง</b></div>
              <div><small>ผลการอบรม</small><b>ผ่านการอบรม</b></div>
            </div>
            <p className="cert-wish">ขออวยพรให้นำความรู้ที่ได้รับไปพัฒนาตนเองและเจริญก้าวหน้าสืบไป</p>
            <div className="cert-footer">
              <div className="cert-verify"><QRCodeSVG value={verifyUrl} size={62} level="M" bgColor="#fffdf6" fgColor="#0d2b4e"/><b>สแกนเพื่อตรวจสอบ</b><span>{data.certificate_code}</span></div>
              <div className="cert-sign"><span className="cert-sign-mark">{data.organizer_name && <span className="cert-sign-script">{data.organizer_name}</span>}</span><span className="cert-sign-line"/>{data.organizer_name && <span className="cert-sign-name">( {`${data.organizer_prefix || ""}${data.organizer_name}`} )</span>}<b>ผู้จัดโครงการอบรม</b></div>
              <SealBadge/>
              <div className="cert-sign"><span className="cert-sign-mark">{settings?.director_signature && <img src={settings.director_signature} alt=""/>}</span><span className="cert-sign-line"/>{settings?.director_name && <span className="cert-sign-name">( {settings.director_name} )</span>}<b>{settings?.director_title || "ผู้อำนวยการ SkillUp Academy"}</b></div>
              <div/>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>;
}

// Lists every certificate of the logged-in account; "ดูเกียรติบัตร" opens it below for PDF download.
function CertificatePage() {
  const [searchParams] = useSearchParams(); const presetCourse = searchParams.get("course") || "";
  const [certs,setCerts] = useState([]); const [data,setData] = useState(null); const [notice,setNotice] = useState(null); const [loading,setLoading] = useState(true); const [downloading,setDownloading] = useState(false); const certificateRef = useRef(null); const resultRef = useRef(null);
  useEffect(()=>{request("/my/certificates").then(rows=>{setCerts(rows);const preset=rows.find(r=>String(r.training_id)===presetCourse);if(preset)setData(preset);}).catch(e=>setNotice({type:"error",text:e.message})).finally(()=>setLoading(false));},[presetCourse]);
  useEffect(()=>{ if(data) resultRef.current?.scrollIntoView({behavior:"smooth",block:"start"}); },[data]);
  const certSettings = useCertificateSettings();
  // Render the fixed-size canvas and place it edge to edge on one A4 landscape page (297 x 210 mm).
  async function downloadPDF() {
    if(!certificateRef.current||!data)return; setDownloading(true);
    try {
      if(document.fonts?.ready)await document.fonts.ready;
      const safeName=data.full_name.replace(/[\\/:*?"<>|]/g,"_").replace(/\s+/g,"_");
      const canvas=await html2canvas(certificateRef.current,{scale:2.5,width:CERT_W,height:CERT_H,windowWidth:CERT_W,useCORS:true,backgroundColor:"#ffffff",logging:false,onclone:doc=>{const s=doc.querySelector(".cert-scale");if(s)s.style.transform="none";}});
      const pdf=new jsPDF({unit:"mm",format:"a4",orientation:"landscape",compress:true});
      pdf.addImage(canvas.toDataURL("image/jpeg",0.97),"JPEG",0,0,297,210);
      pdf.save(`SkillUp_Certificate_${safeName}_${data.certificate_code}.pdf`);
    } catch { setNotice({type:"error",text:"สร้าง PDF ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"}); }
    finally { setDownloading(false); }
  }
  return <main className="page"><div className="page-heading"><div className="eyebrow dark">YOUR ACHIEVEMENT</div><h1>เกียรติบัตรของฉัน</h1><p>เกียรติบัตรทั้งหมดของบัญชีคุณ · กดดูเกียรติบัตรเพื่อแสดงและดาวน์โหลดไฟล์ PDF</p></div>
    <Notice notice={notice}/>
    {loading?<div className="empty-state">กำลังโหลดเกียรติบัตร...</div>
      :certs.length?<div className="managed-course-list my-cert-list">{certs.map(c=><div className={`managed-course${data?.certificate_code===c.certificate_code?" selected":""}`} key={c.certificate_code}><div className="managed-course-icon"><Award size={19}/></div><div className="managed-course-info"><b>{c.title}</b><small><CalendarDays size={13}/>{dateTH(c.date)} <span>·</span> {c.hours} ชั่วโมง <span>·</span> รหัส {c.certificate_code}</small></div><div className="managed-course-actions"><button type="button" className="btn cert-view-btn" onClick={()=>setData(c)}><Award size={18}/> {data?.certificate_code===c.certificate_code?"กำลังแสดงอยู่":"ดูเกียรติบัตร"}</button></div></div>)}</div>
      :<div className="empty-state"><Award size={24}/><b>ยังไม่มีเกียรติบัตร</b><span>ดูคลิปอบรมให้จบ หรือเช็กชื่อเข้าอบรม ระบบจะออกเกียรติบัตรให้อัตโนมัติ</span><Link to="/courses" className="btn btn-primary">ดูหลักสูตรทั้งหมด</Link></div>}
    {data&&<section className="certificate-result" ref={resultRef}><div className="result-heading"><div><div className="eyebrow dark">CERTIFICATE</div><h2>{data.title}</h2><p>สแกน QR Code บนเอกสารเพื่อตรวจสอบความถูกต้องได้</p></div><div className="verified-label"><CheckCircle2 size={17}/> VERIFIED</div></div><CertificatePreview data={data} certificateRef={certificateRef} settings={certSettings}/><button className="download-button" onClick={downloadPDF} disabled={downloading}><Download size={19}/>{downloading?"กำลังสร้างไฟล์ PDF...":"ดาวน์โหลดเกียรติบัตร PDF"}</button></section>}</main>;
}

function PublicVerifyPage() {
  const { code } = useParams(); const [data,setData]=useState(null); const [error,setError]=useState(""); const [loading,setLoading]=useState(true);
  useEffect(()=>{request(`/certificates/code/${encodeURIComponent(code)}`).then(setData).catch(e=>setError(e.message)).finally(()=>setLoading(false));},[code]);
  return <main className="page public-result-page"><div className="public-verify-card">{loading?<div className="empty-state">กำลังตรวจสอบรหัสเกียรติบัตร...</div>:data?<><div className="public-verify-icon"><CheckCircle2 size={34}/></div><span className="verified-label"><CheckCircle2 size={16}/> VERIFIED CERTIFICATE</span><h1>เกียรติบัตรฉบับนี้ถูกต้อง</h1><p>ข้อมูลตรงกับฐานข้อมูล SkillUp และยังไม่ถูกเพิกถอน</p><div className="verify-details"><div><small>ชื่อผู้ได้รับเกียรติบัตร</small><b>{data.full_name}</b></div><div><small>หลักสูตร</small><b>{data.title}</b></div><div><small>วันที่อบรม</small><b>{dateTH(data.date)}</b></div><div><small>จำนวนชั่วโมง</small><b>{data.hours} ชั่วโมง</b></div><div><small>รหัสเกียรติบัตร</small><b>{data.certificate_code}</b></div></div></>:<><div className="public-verify-icon invalid"><CircleX size={34}/></div><h1>ไม่พบเกียรติบัตร</h1><p>{error||"รหัสเกียรติบัตรไม่ถูกต้อง"}</p></>}</div></main>;
}

function CheckinPage() {
  const { token }=useParams(); const [data,setData]=useState(null); const [notice,setNotice]=useState(null); const [loading,setLoading]=useState(true); const [saving,setSaving]=useState(false);
  async function load(){setLoading(true);try{setData(await request(`/checkin/${encodeURIComponent(token)}`));setNotice(null);}catch(e){setNotice({type:"error",text:e.message});}finally{setLoading(false);}}
  useEffect(()=>{load();},[token]);
  async function checkin(){setSaving(true);try{const result=await request(`/checkin/${encodeURIComponent(token)}`,{method:"POST"});setNotice({type:"success",text:result.message});await load();}catch(e){setNotice({type:"error",text:e.message});}finally{setSaving(false);}}
  return <main className="page public-result-page"><div className="public-verify-card checkin-card"><div className="public-verify-icon"><QrCode size={34}/></div><div className="eyebrow dark">TRAINING CHECK-IN</div><h1>เช็กชื่อเข้าอบรม</h1>{loading?<p>กำลังตรวจสอบ QR Code...</p>:data&&<div className="verify-details"><div><small>ผู้เข้าอบรม</small><b>{data.full_name}</b></div><div><small>หลักสูตร</small><b>{data.training_title}</b></div><div><small>วันที่อบรม</small><b>{dateTH(data.date)}</b></div><div><small>สถานะ</small><b>{data.checked_in?"เช็กชื่อแล้ว":"ยังไม่เช็กชื่อ"}</b></div></div>}<Notice notice={notice}/>{data&&!data.checked_in&&<button className="submit-button" onClick={checkin} disabled={saving}>{saving?"กำลังบันทึก...":"ยืนยันเช็กชื่อเข้าอบรม"}<CheckCircle2 size={18}/></button>}{data?.checked_in&&<div className="checked-in-stamp"><CheckCircle2 size={19}/> บันทึกเวลาเช็กชื่อเรียบร้อยแล้ว</div>}<Link className="back-link" to="/">กลับหน้าหลัก</Link></div></main>;
}

const blankCourse={title:"",description:"",date:"",hours:"3",capacity:"0",location:"",organizer_prefix:"",organizer_name:"",video_url:"",registration_open:true};
function AdminPage() {
  const { adminSignedIn: loggedIn, signOutAdmin } = useAuth(); const [currentUser,setCurrentUser]=useState(null);
  const [rows,setRows]=useState([]); const [courses,setCourses]=useState([]); const [dashboard,setDashboard]=useState(null); const [users,setUsers]=useState([]); const [auditRows,setAuditRows]=useState([]);
  const [notice,setNotice]=useState(null); const [courseSaving,setCourseSaving]=useState(false); const [courseEditId,setCourseEditId]=useState(null); const [filter,setFilter]=useState("all"); const [attendanceFilter,setAttendanceFilter]=useState("all"); const [query,setQuery]=useState(""); const [tab,setTab]=useState("overview"); const [showQR,setShowQR]=useState(null);
  const [courseForm,setCourseForm]=useState(blankCourse); const [userForm,setUserForm]=useState({name:"",email:"",password:"",role:"staff"}); const [showUserForm,setShowUserForm]=useState(false); const [passwordForm,setPasswordForm]=useState({currentPassword:"",newPassword:""});
  const [members,setMembers]=useState([]); const [memberQuery,setMemberQuery]=useState(""); const [memberEditId,setMemberEditId]=useState(null); const [memberPassword,setMemberPassword]=useState("");
  const [certSettings,setCertSettings]=useState({director_name:"",director_title:"",director_signature:""}); const [certSaving,setCertSaving]=useState(false);

  function clearAuth(){signOutAdmin();setCurrentUser(null);setRows([]);setCourses([]);setDashboard(null);}
  function handleFailure(error){setNotice({type:"error",text:error.message});if(/เซสชัน|บัญชีนี้ถูกปิด/.test(error.message))clearAuth();}
  async function refreshAll(){try{const [r,c,d]=await Promise.all([request("/admin/registrations"),request("/admin/trainings"),request("/admin/dashboard")]);setRows(r);setCourses(c);setDashboard(d);}catch(e){handleFailure(e);}}
  async function loadUsers(){try{setUsers(await request("/admin/users"));}catch(e){handleFailure(e);}}
  async function loadAudit(){try{setAuditRows(await request("/admin/audit"));}catch(e){handleFailure(e);}}
  async function loadMembers(){try{setMembers(await request("/admin/members"));}catch(e){handleFailure(e);}}
  useEffect(()=>{if(!loggedIn)return;(async()=>{try{const me=await request("/admin/me");setCurrentUser(me);await refreshAll();}catch(e){handleFailure(e);}})();},[loggedIn]);
  async function loadCertSettings(){try{setCertSettings(await request("/admin/certificate-settings"));}catch(e){handleFailure(e);}}
  useEffect(()=>{if(!loggedIn)return;if(tab==="users"&&currentUser?.role==="admin")loadUsers();if(tab==="audit"&&currentUser?.role==="admin")loadAudit();if(tab==="members"&&currentUser?.role==="admin")loadMembers();if(tab==="certificate"&&currentUser?.role==="admin")loadCertSettings();},[tab,loggedIn,currentUser?.role]);
  async function pickSignature(e){const file=e.target.files?.[0];e.target.value="";if(!file)return;if(!/^image\/(png|jpeg|webp)$/.test(file.type)){setNotice({type:"error",text:"กรุณาเลือกไฟล์รูป PNG, JPG หรือ WebP"});return;}try{const dataUrl=await prepareSignature(file);setCertSettings(s=>({...s,director_signature:dataUrl}));setNotice({type:"info",text:"เลือกรูปลายเซ็นแล้ว กด “บันทึกการตั้งค่า” เพื่อใช้งาน"});}catch{setNotice({type:"error",text:"อ่านไฟล์รูปไม่สำเร็จ กรุณาลองไฟล์อื่น"});}}
  async function saveCertSettings(e){e.preventDefault();setCertSaving(true);setNotice(null);try{const result=await request("/admin/certificate-settings",{method:"PUT",body:JSON.stringify(certSettings)});setCertSettings(result.settings);setNotice({type:"success",text:result.message});}catch(err){handleFailure(err);}finally{setCertSaving(false);}}
  async function resetMemberPassword(e,member){e.preventDefault();setNotice(null);try{const result=await request(`/admin/members/${member.id}/password`,{method:"PATCH",body:JSON.stringify({password:memberPassword})});setNotice({type:"success",text:result.message});setMemberEditId(null);setMemberPassword("");}catch(err){handleFailure(err);}}
  const visibleMembers=useMemo(()=>members.filter(m=>`${m.full_name} ${m.email} ${m.organization||""}`.toLowerCase().includes(memberQuery.toLowerCase())),[members,memberQuery]);

  async function action(row,verb){setNotice(null);try{const result=await request(`/admin/registrations/${row.id}/${verb}`,{method:"PATCH"});setNotice({type:"success",text:result.message});await refreshAll();}catch(error){handleFailure(error);}}
  function resetCourseForm(){setCourseForm(blankCourse);setCourseEditId(null);}
  function startEditCourse(course){setCourseEditId(course.id);setCourseForm({title:course.title||"",description:course.description||"",date:course.date||"",hours:String(course.hours||3),capacity:String(course.capacity||0),location:course.location||"",organizer_prefix:course.organizer_prefix||"",organizer_name:course.organizer_name||"",video_url:course.video_url||"",registration_open:Boolean(course.registration_open)});setNotice({type:"info",text:`กำลังแก้ไขหลักสูตร “${course.title}”`});document.getElementById("course-manager")?.scrollIntoView({behavior:"smooth",block:"start"});}
  async function saveCourse(e){e.preventDefault();setCourseSaving(true);setNotice(null);try{const editing=courseEditId!==null;const result=await request(editing?`/admin/trainings/${courseEditId}`:"/admin/trainings",{method:editing?"PATCH":"POST",body:JSON.stringify({...courseForm,hours:Number(courseForm.hours),capacity:Number(courseForm.capacity)})});setNotice({type:"success",text:result.message});resetCourseForm();await refreshAll();}catch(error){handleFailure(error);}finally{setCourseSaving(false);}}
  async function deleteCourse(course){if(!window.confirm(`ยืนยันลบหลักสูตร “${course.title}” หรือไม่?`))return;try{const result=await request(`/admin/trainings/${course.id}`,{method:"DELETE"});setNotice({type:"success",text:result.message});await refreshAll();}catch(error){handleFailure(error);}}
  const visible=useMemo(()=>rows.filter(r=>(filter==="all"||r.status===filter)&&(attendanceFilter==="all"||(attendanceFilter==="checked"?r.checked_in:!r.checked_in))&&(`${r.full_name} ${r.email} ${r.training_title} ${r.organization||""}`).toLowerCase().includes(query.toLowerCase())),[rows,filter,attendanceFilter,query]);

  function exportWorkbook(){
    const registrations=rows.map(r=>({"ชื่อ-นามสกุล":r.full_name,"อีเมล":r.email,"เบอร์โทรศัพท์":r.phone,"หน่วยงาน":r.organization,"หลักสูตร":r.training_title,"วันที่อบรม":r.training_date,"ชั่วโมง":r.hours,"วันที่ลงทะเบียน":r.created_at,"สถานะเกียรติบัตร":r.status==="approved"?"ได้รับแล้ว":"ยังไม่ได้รับ","เช็กชื่อ":r.checked_in?"เช็กชื่อแล้ว":"ยังไม่เช็กชื่อ","เวลาเช็กชื่อ":r.checked_in_at||"","รหัสเกียรติบัตร":r.certificate_code||"","คลิปอบรม":r.has_video?(r.video_completed?"ดูจบแล้ว":`${r.video_duration>0?Math.min(100,Math.round(r.video_max/r.video_duration*100)):0}%`):"-"}));
    const courseData=courses.map(c=>({"หลักสูตร":c.title,"วันที่":c.date,"ชั่วโมง":c.hours,"สถานที่":c.location,"จำนวนรับ":c.capacity||"ไม่จำกัด","ผู้สมัคร":c.registration_count,"เช็กชื่อแล้ว":c.attendance_count,"สถานะรับสมัคร":c.registration_open?"เปิด":"ปิด"}));
    const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(registrations),"ผู้ลงทะเบียน");XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(courseData),"หลักสูตร");XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet([{รายการ:"หลักสูตรทั้งหมด",จำนวน:dashboard?.stats.trainings||0},{รายการ:"ผู้ลงทะเบียน",จำนวน:dashboard?.stats.registrations||0},{รายการ:"ได้รับเกียรติบัตรแล้ว",จำนวน:dashboard?.stats.approved||0},{รายการ:"ยังไม่ได้รับเกียรติบัตร",จำนวน:dashboard?.stats.pending||0},{รายการ:"เช็กชื่อแล้ว",จำนวน:dashboard?.stats.checkedIn||0}]),"สรุปสถิติ");
    XLSX.writeFile(wb,`SkillUp_Report_${new Date().toISOString().slice(0,10)}.xlsx`);
  }
  async function createUser(e){e.preventDefault();try{const result=await request("/admin/users",{method:"POST",body:JSON.stringify(userForm)});setNotice({type:"success",text:result.message});setUserForm({name:"",email:"",password:"",role:"staff"});setShowUserForm(false);await loadUsers();}catch(e){handleFailure(e);}}
  async function toggleUser(user){try{const result=await request(`/admin/users/${user.id}`,{method:"PATCH",body:JSON.stringify({active:!user.active})});setNotice({type:"success",text:result.message});await loadUsers();}catch(e){handleFailure(e);}}
  async function changeUserRole(user){const role=user.role==="admin"?"staff":"admin";if(!window.confirm(`เปลี่ยนสิทธิ์ ${user.email} เป็น ${role.toUpperCase()} หรือไม่?`))return;try{await request(`/admin/users/${user.id}`,{method:"PATCH",body:JSON.stringify({role})});setNotice({type:"success",text:"เปลี่ยนสิทธิ์เรียบร้อยแล้ว"});await loadUsers();}catch(e){handleFailure(e);}}
  async function deleteUser(user){if(!window.confirm(`ยืนยันลบบัญชี ${user.email}?`))return;try{const result=await request(`/admin/users/${user.id}`,{method:"DELETE"});setNotice({type:"success",text:result.message});await loadUsers();}catch(e){handleFailure(e);}}
  async function changePassword(e){e.preventDefault();try{const result=await request("/admin/change-password",{method:"POST",body:JSON.stringify(passwordForm)});setNotice({type:"success",text:result.message});setPasswordForm({currentPassword:"",newPassword:""});clearAuth();}catch(e){handleFailure(e);}}

  // Admins log in through the shared /login page; carry any session-expiry message along.
  if(!loggedIn)return <Navigate to="/login" replace state={{from:"/admin",notice}}/>;

  const stats=dashboard?.stats||{trainings:courses.length,registrations:rows.length,pending:rows.filter(r=>r.status==="pending").length,approved:rows.filter(r=>r.status==="approved").length,checkedIn:rows.filter(r=>r.checked_in).length,certificateCount:rows.filter(r=>r.certificate_code).length};
  const tabs=[{id:"overview",label:"ภาพรวม",icon:LayoutDashboard},{id:"courses",label:"หลักสูตร",icon:BookOpen},{id:"registrations",label:"ผู้ลงทะเบียน",icon:Users},{id:"members",label:"บัญชีผู้เข้าอบรม",icon:UserRound,owner:true},{id:"users",label:"ผู้ดูแล",icon:UserCog,owner:true},{id:"certificate",label:"ตั้งค่าเกียรติบัตร",icon:Award,owner:true},{id:"audit",label:"ประวัติระบบ",icon:Activity,owner:true},{id:"security",label:"ความปลอดภัย",icon:Settings}].filter(t=>!t.owner||currentUser?.role==="admin");
  return <main className="page admin-page">
    <div className="admin-heading"><div><div className="eyebrow dark">SKILLUP CONTROL CENTER</div><h1>ศูนย์จัดการระบบอบรม</h1><p>ยินดีต้อนรับ {currentUser?.name||currentUser?.email} · {currentUser?.role==="admin"?"ผู้ดูแลระบบหลัก":"เจ้าหน้าที่"}</p></div><div className="admin-heading-actions"><button className="refresh-button" onClick={refreshAll}><RefreshCw size={16}/> รีเฟรชข้อมูล</button><button className="logout-button" onClick={clearAuth}><LogOut size={17}/> ออกจากระบบ</button></div></div>
    <Notice notice={notice}/>
    <div className="admin-tabs">{tabs.map(t=><button key={t.id} className={tab===t.id?"active":""} onClick={()=>setTab(t.id)}><t.icon size={17}/>{t.label}</button>)}</div>

    {tab==="overview"&&<>
      <div className="dashboard-stats ultimate-stats"><div><span className="stat-icon"><BookOpen size={20}/></span><div><b>{stats.trainings}</b><small>หลักสูตรทั้งหมด</small></div></div><div><span className="stat-icon approved-icon"><Users size={20}/></span><div><b>{stats.registrations}</b><small>ผู้ลงทะเบียน</small></div></div><div><span className="stat-icon pending-icon"><Clock3 size={20}/></span><div><b>{stats.pending}</b><small>ยังไม่ได้รับเกียรติบัตร</small></div></div><div><span className="stat-icon approved-icon"><Award size={20}/></span><div><b>{stats.approved}</b><small>ออกเกียรติบัตรแล้ว</small></div></div><div><span className="stat-icon attendance-icon"><ClipboardCheck size={20}/></span><div><b>{stats.checkedIn}</b><small>เช็กชื่อแล้ว</small></div></div></div>
      <div className="admin-overview-grid"><section className="table-card analytics-card"><div className="table-toolbar"><div><h2><BarChart3 size={19}/> สถิติการลงทะเบียนรายเดือน</h2><p>จำนวนผู้ลงทะเบียนในช่วง 6 เดือนล่าสุด</p></div></div><div className="monthly-chart">{(dashboard?.monthly||[]).map(m=><div className="month-bar" key={m.month}><div className="bar-track"><span style={{height:`${Math.max(5,(m.count/Math.max(1,...(dashboard?.monthly||[]).map(x=>x.count)))*100)}%`}}/></div><b>{m.count}</b><small>{m.month.slice(5)}</small></div>)}{!(dashboard?.monthly||[]).length&&<div className="chart-empty">ยังไม่มีข้อมูลรายเดือน</div>}</div></section>
      <section className="table-card analytics-card"><div className="table-toolbar"><div><h2><Activity size={19}/> สถานะการดำเนินงาน</h2><p>ภาพรวมการเข้าร่วมและการออกใบรับรอง</p></div></div><div className="progress-stat"><div><span>อัตราการเช็กชื่อ</span><b>{stats.registrations?Math.round(stats.checkedIn/stats.registrations*100):0}%</b></div><div className="progress-track"><i style={{width:`${stats.registrations?stats.checkedIn/stats.registrations*100:0}%`}}/></div></div><div className="progress-stat"><div><span>อัตราการได้รับเกียรติบัตร</span><b>{stats.registrations?Math.round(stats.approved/stats.registrations*100):0}%</b></div><div className="progress-track gold"><i style={{width:`${stats.registrations?stats.approved/stats.registrations*100:0}%`}}/></div></div><div className="system-status"><span className={dashboard?.emailConfigured?"status-dot online":"status-dot"}/>{dashboard?.emailConfigured?"ระบบอีเมลแจ้งเตือนพร้อมใช้งาน":"ยังไม่ได้ตั้งค่า SMTP (อีเมลเป็นฟังก์ชันเสริม)"}</div></section></div>
      <section className="table-card top-courses-card"><div className="table-toolbar"><div><h2>หลักสูตรที่มีผู้สมัคร</h2><p>สรุปการสมัครและเช็กชื่อแต่ละหลักสูตร</p></div><button className="outline-action" onClick={()=>setTab("courses")}>จัดการหลักสูตร <ChevronRight size={16}/></button></div><div className="table-wrap"><table><thead><tr><th>หลักสูตร</th><th>ผู้สมัคร</th><th>เช็กชื่อแล้ว</th><th>ได้รับเกียรติบัตร</th></tr></thead><tbody>{(dashboard?.courses||[]).map(c=><tr key={c.id}><td><b>{c.title}</b></td><td>{c.registrations}</td><td>{c.checked_in||0}</td><td>{c.approved||0}</td></tr>)}{!dashboard?.courses?.length&&<tr><td colSpan="4" className="no-rows">ยังไม่มีหลักสูตร</td></tr>}</tbody></table></div></section>
    </>}

    {tab==="courses"&&<section className="course-manager table-card" id="course-manager"><div className="table-toolbar"><div><h2>จัดการหลักสูตร</h2><p>กำหนดข้อมูล สถานที่ จำนวนรับ และเปิดหรือปิดรับสมัคร</p></div><span className="course-count">{courses.length} หลักสูตร</span></div>
      <form className="course-editor" onSubmit={saveCourse}><div className="course-editor-heading"><div><span className="editor-step">{courseEditId!==null?"EDIT COURSE":"NEW COURSE"}</span><h3>{courseEditId!==null?"แก้ไขข้อมูลหลักสูตร":"เพิ่มหลักสูตรใหม่"}</h3></div></div><div className="course-form-grid">
        <label className="wide-field">ชื่อหลักสูตร <b>*</b><input value={courseForm.title} onChange={e=>setCourseForm({...courseForm,title:e.target.value})} placeholder="ชื่อหลักสูตร" maxLength="180" required/></label>
        <label className="wide-field">รายละเอียดหลักสูตร<textarea value={courseForm.description} onChange={e=>setCourseForm({...courseForm,description:e.target.value})} placeholder="รายละเอียดหรือหัวข้อการอบรม" rows="2" maxLength="1200"/></label>
        <label>วันที่อบรม <b>*</b><input type="date" value={courseForm.date} onChange={e=>setCourseForm({...courseForm,date:e.target.value})} required/></label>
        <label>จำนวนชั่วโมง <b>*</b><input type="number" min="1" max="100" step="1" value={courseForm.hours} onChange={e=>setCourseForm({...courseForm,hours:e.target.value})} required/></label>
        <label>จำนวนผู้เข้าอบรมที่รับ<input type="number" min="0" max="100000" value={courseForm.capacity} onChange={e=>setCourseForm({...courseForm,capacity:e.target.value})}/><small>ใส่ 0 หากไม่จำกัดจำนวน</small></label>
        <label>สถานที่อบรม<input value={courseForm.location} onChange={e=>setCourseForm({...courseForm,location:e.target.value})} placeholder="เช่น ห้องประชุม 1" maxLength="180"/></label>
        <label>คำนำหน้าผู้จัดอบรม<input list="organizer-prefixes" value={courseForm.organizer_prefix} onChange={e=>setCourseForm({...courseForm,organizer_prefix:e.target.value})} placeholder="เช่น นาย, ดร., ผศ.ดร." maxLength="60"/><datalist id="organizer-prefixes">{["นาย","นาง","นางสาว","ดร.","อาจารย์","ผศ.","รศ.","ศ.","ผศ.ดร.","รศ.ดร.","ศ.ดร."].map(p=><option key={p} value={p}/>)}</datalist><small>เลือกจากรายการหรือพิมพ์เอง</small></label>
        <label>ชื่อ - นามสกุลผู้จัดอบรม<input value={courseForm.organizer_name} onChange={e=>setCourseForm({...courseForm,organizer_name:e.target.value})} placeholder="เช่น สมชาย ใจดี (ไม่ต้องใส่คำนำหน้า)" maxLength="160"/><small>ช่องลายเซ็นบนเกียรติบัตรแสดงเฉพาะชื่อ · ใต้เส้นแสดงคำนำหน้าพร้อมชื่อ</small></label>
        <label className="wide-field">ลิงก์คลิปหลักสูตรอบรม (ออนไลน์)<div className="input-icon"><Link2 size={16}/><input type="url" value={courseForm.video_url} onChange={e=>setCourseForm({...courseForm,video_url:e.target.value})} placeholder="https://www.youtube.com/watch?v=... หรือ https://.../clip.mp4" maxLength="500"/></div><small>รองรับลิงก์ YouTube (ต้องตั้งเป็นสาธารณะหรือไม่เป็นสาธารณะ และอนุญาตให้ฝัง) หรือไฟล์วิดีโอ .mp4 / .webm โดยตรง · เว้นว่างหากเป็นการอบรมในสถานที่ · ผู้เรียนต้องดูจนจบ (กรอข้ามไม่ได้) จึงจะได้รับเกียรติบัตรอัตโนมัติ</small></label>
        <label className="wide-field checkbox-line"><input type="checkbox" checked={courseForm.registration_open} onChange={e=>setCourseForm({...courseForm,registration_open:e.target.checked})}/> เปิดรับลงทะเบียนหลักสูตรนี้</label>
      </div><div className="course-editor-actions"><button className="course-save-button" type="submit" disabled={courseSaving}>{courseEditId!==null?<Save size={17}/>:<Plus size={18}/>} {courseSaving?"กำลังบันทึก...":courseEditId!==null?"บันทึกการแก้ไข":"เพิ่มหลักสูตร"}</button>{courseEditId!==null&&<button className="cancel-edit" type="button" onClick={resetCourseForm}><X size={14}/> ยกเลิก</button>}</div></form>
      <div className="managed-course-list">{courses.map(course=><div className="managed-course" key={course.id}><div className="managed-course-icon"><BookOpen size={19}/></div><div className="managed-course-info"><b>{course.title}</b><p>{course.description||"ไม่มีรายละเอียด"}</p><small><CalendarDays size={13}/>{dateTH(course.date)} <span>·</span> {course.hours} ชั่วโมง <span>·</span> {course.registration_count} ผู้สมัคร <span>·</span> {course.capacity>0?`รับ ${course.capacity} คน`:"ไม่จำกัดจำนวน"}</small><div className="course-admin-chips"><span>{course.registration_open?"เปิดรับสมัคร":"ปิดรับสมัคร"}</span><span>{course.attendance_count||0} เช็กชื่อแล้ว</span><span>{course.location||"ไม่ระบุสถานที่"}</span>{course.video_url?<span className="chip-video"><PlayCircle size={12}/> มีคลิปอบรม · ดูจบแล้ว {course.video_completed_count||0} คน</span>:<span>ไม่มีคลิปอบรม</span>}</div></div><div className="managed-course-actions"><button type="button" className="edit-course-button" onClick={()=>startEditCourse(course)}><Pencil size={14}/> แก้ไข</button><button type="button" className="delete-course-button" onClick={()=>deleteCourse(course)} disabled={course.registration_count>0} title={course.registration_count>0?"ลบไม่ได้เนื่องจากมีผู้ลงทะเบียนแล้ว":"ลบหลักสูตร"}><Trash2 size={15}/> ลบ</button></div></div>)}{!courses.length&&<div className="no-courses">ยังไม่มีหลักสูตร กรอกแบบฟอร์มด้านบนเพื่อเพิ่มหลักสูตรแรก</div>}</div><div className="course-manager-note">หลักสูตรที่มีผู้ลงทะเบียนแล้วจะไม่สามารถลบได้ เพื่อรักษาประวัติการอบรมและเกียรติบัตร · การแก้ชื่อ วันที่ หรือชั่วโมงจะมีผลกับเกียรติบัตรเดิมด้วย โปรดแก้ไขอย่างระมัดระวัง</div>
    </section>}

    {tab==="registrations"&&<section className="table-card registrations-card"><div className="table-toolbar"><div><h2>รายชื่อผู้เข้าอบรม</h2><p>ค้นหาและเช็กชื่อ · เกียรติบัตรออกอัตโนมัติเมื่อดูคลิปจบ (หลักสูตรที่ไม่มีคลิปจะออกเมื่อเช็กชื่อ)</p></div><div className="toolbar-buttons"><button className="outline-action" onClick={exportWorkbook}><FileSpreadsheet size={16}/> ส่งออก Excel</button><div className="table-controls"><div className="search-box"><Search size={16}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="ค้นหาชื่อ อีเมล..."/></div></div></div></div><div className="filter-strip"><select value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">ทุกสถานะเกียรติบัตร</option><option value="pending">ยังไม่ได้รับเกียรติบัตร</option><option value="approved">ได้รับเกียรติบัตรแล้ว</option></select><select value={attendanceFilter} onChange={e=>setAttendanceFilter(e.target.value)}><option value="all">ทุกสถานะเช็กชื่อ</option><option value="checked">เช็กชื่อแล้ว</option><option value="unchecked">ยังไม่เช็กชื่อ</option></select><span>แสดง {visible.length} / {rows.length} รายการ</span></div><div className="table-wrap"><table><thead><tr><th>ผู้เข้าอบรม</th><th>หลักสูตร</th><th>เช็กชื่อ</th><th>เกียรติบัตร</th><th>จัดการ</th></tr></thead><tbody>{visible.map(row=><React.Fragment key={row.id}><tr><td><b>{row.full_name}</b><small>{row.email}</small>{row.organization&&<small>{row.organization}</small>}</td><td>{row.training_title}<small>{dateTH(row.training_date)} · {row.hours} ชม.</small></td><td><span className={`status-pill ${row.checked_in?"approved":"pending"}`}>{row.checked_in?"เช็กชื่อแล้ว":"ยังไม่เช็กชื่อ"}</span>{row.checked_in_at&&<small>{dateTimeTH(row.checked_in_at)}</small>}{row.has_video?<small className={row.video_completed?"video-done":""}><PlayCircle size={12}/> {row.video_completed?"ดูคลิปจบแล้ว":`ดูคลิป ${row.video_duration>0?Math.min(100,Math.round(row.video_max/row.video_duration*100)):0}%`}</small>:null}</td><td><span className={`status-pill ${row.status}`}>{row.status==="approved"?"ได้รับแล้ว":"ยังไม่ได้รับ"}</span>{row.certificate_code&&<small className="cert-id">{row.certificate_code}</small>}</td><td><div className="row-actions">{row.checked_in?<button className="revoke-button" onClick={()=>action(row,"undo-checkin")}>ยกเลิกเช็กชื่อ</button>:<button className="checkin-button" onClick={()=>action(row,"checkin")}>เช็กชื่อ</button>}<button className="qr-toggle-button" onClick={()=>setShowQR(showQR===row.id?null:row.id)}><QrCode size={15}/> QR</button></div></td></tr>{showQR===row.id&&<tr className="qr-expanded-row"><td colSpan="5"><QRBlock value={fullUrl(`/checkin/${row.checkin_token}`)} size={112} title={`QR เช็กชื่อ · ${row.full_name}`}/><span>ให้ผู้เข้าอบรมแสดง QR นี้เพื่อเช็กชื่อ</span></td></tr>}</React.Fragment>)}{!visible.length&&<tr><td colSpan="5" className="no-rows">ยังไม่มีรายการที่ตรงกับการค้นหา</td></tr>}</tbody></table></div></section>}

    {tab==="users"&&currentUser?.role==="admin"&&<section className="table-card users-card"><div className="table-toolbar"><div><h2>จัดการผู้ดูแลระบบ</h2><p>เพิ่มเจ้าหน้าที่ กำหนดสิทธิ์ และปิดใช้งานบัญชี</p></div><button className="outline-action" onClick={()=>setShowUserForm(!showUserForm)}><Plus size={16}/> เพิ่มผู้ดูแล</button></div>{showUserForm&&<form className="course-editor" onSubmit={createUser}><div className="course-form-grid"><label>ชื่อผู้ใช้งาน<input value={userForm.name} onChange={e=>setUserForm({...userForm,name:e.target.value})} required maxLength="120"/></label><label>อีเมล<input type="email" value={userForm.email} onChange={e=>setUserForm({...userForm,email:e.target.value})} required/></label><label>รหัสผ่านเริ่มต้น<input type="password" minLength="10" value={userForm.password} onChange={e=>setUserForm({...userForm,password:e.target.value})} required/></label><label>สิทธิ์<select value={userForm.role} onChange={e=>setUserForm({...userForm,role:e.target.value})}><option value="staff">เจ้าหน้าที่</option><option value="admin">ผู้ดูแลระบบหลัก</option></select></label></div><div className="course-editor-actions"><button className="course-save-button"><Plus size={16}/> สร้างบัญชี</button><button type="button" className="cancel-edit" onClick={()=>setShowUserForm(false)}>ยกเลิก</button></div></form>}<div className="table-wrap"><table><thead><tr><th>ผู้ใช้งาน</th><th>สิทธิ์</th><th>สถานะ</th><th>เข้าใช้ล่าสุด</th><th>จัดการ</th></tr></thead><tbody>{users.map(user=><tr key={user.id}><td><b>{user.name}</b><small>{user.email}</small></td><td>{user.role==="admin"?"ผู้ดูแลระบบหลัก":"เจ้าหน้าที่"}</td><td><span className={`status-pill ${user.active?"approved":"pending"}`}>{user.active?"ใช้งาน":"ปิดใช้งาน"}</span></td><td>{user.last_login?dateTimeTH(user.last_login):"ยังไม่เคยเข้าใช้"}</td><td><div className="row-actions"><button className="edit-course-button" onClick={()=>changeUserRole(user)} disabled={user.id===currentUser.id}>เปลี่ยนสิทธิ์</button><button className="revoke-button" onClick={()=>toggleUser(user)} disabled={user.id===currentUser.id}>{user.active?"ปิดใช้งาน":"เปิดใช้งาน"}</button><button className="delete-course-button" onClick={()=>deleteUser(user)} disabled={user.id===currentUser.id}>ลบ</button></div></td></tr>)}</tbody></table></div><div className="course-editor password-change"><h3><KeyRound size={18}/> เปลี่ยนรหัสผ่านของฉัน</h3><form className="course-form-grid" onSubmit={changePassword}><label>รหัสผ่านปัจจุบัน<input type="password" value={passwordForm.currentPassword} onChange={e=>setPasswordForm({...passwordForm,currentPassword:e.target.value})} required/></label><label>รหัสผ่านใหม่ (อย่างน้อย 10 ตัวอักษร)<input type="password" minLength="10" value={passwordForm.newPassword} onChange={e=>setPasswordForm({...passwordForm,newPassword:e.target.value})} required/></label><div><button className="course-save-button">เปลี่ยนรหัสผ่าน</button></div></form></div></section>}

    {tab==="members"&&currentUser?.role==="admin"&&<section className="table-card"><div className="table-toolbar"><div><h2>บัญชีผู้เข้าอบรม</h2><p>รายชื่อผู้สมัครสมาชิก · เปลี่ยนรหัสผ่านให้ผู้เข้าอบรมที่ลืมรหัสผ่านได้</p></div><div className="table-controls"><div className="search-box"><Search size={16}/><input value={memberQuery} onChange={e=>setMemberQuery(e.target.value)} placeholder="ค้นหาชื่อ อีเมล..."/></div></div></div><div className="table-wrap"><table><thead><tr><th>ผู้เข้าอบรม</th><th>ลงทะเบียน</th><th>สมัครเมื่อ</th><th>เข้าใช้ล่าสุด</th><th>จัดการ</th></tr></thead><tbody>{visibleMembers.map(m=><React.Fragment key={m.id}><tr><td><b>{m.full_name}</b><small>{m.email}</small>{m.organization&&<small>{m.organization}</small>}</td><td>{m.registration_count} หลักสูตร</td><td>{dateTimeTH(m.created_at)}</td><td>{m.last_login?dateTimeTH(m.last_login):"ยังไม่เคยเข้าใช้"}</td><td><div className="row-actions"><button className="edit-course-button" onClick={()=>{setMemberEditId(memberEditId===m.id?null:m.id);setMemberPassword("");}}><KeyRound size={14}/> เปลี่ยนรหัสผ่าน</button></div></td></tr>{memberEditId===m.id&&<tr className="qr-expanded-row"><td colSpan="5"><form className="member-password-form" onSubmit={e=>resetMemberPassword(e,m)}><label>รหัสผ่านใหม่ของ {m.email}<input type="text" autoComplete="off" minLength="8" maxLength="128" value={memberPassword} onChange={e=>setMemberPassword(e.target.value)} placeholder="อย่างน้อย 8 ตัวอักษร" required autoFocus/></label><button className="course-save-button"><Save size={15}/> บันทึกรหัสผ่าน</button><button type="button" className="cancel-edit" onClick={()=>setMemberEditId(null)}><X size={14}/> ยกเลิก</button></form></td></tr>}</React.Fragment>)}{!visibleMembers.length&&<tr><td colSpan="5" className="no-rows">ยังไม่มีบัญชีผู้เข้าอบรม</td></tr>}</tbody></table></div></section>}

    {tab==="certificate"&&currentUser?.role==="admin"&&<section className="table-card"><div className="table-toolbar"><div><h2><Award size={19}/> ตั้งค่าเกียรติบัตร</h2><p>ลายเซ็นและชื่อผู้อำนวยการจะแสดงบนเกียรติบัตรทุกฉบับ · ช่องลายเซ็นผู้จัดจะใช้ “ชื่อผู้จัดอบรม” ที่กรอกในแต่ละหลักสูตร</p></div></div>
      <form className="course-editor cert-settings" onSubmit={saveCertSettings}>
        <div className="course-form-grid">
          <label>ชื่อผู้อำนวยการ<input value={certSettings.director_name} onChange={e=>setCertSettings({...certSettings,director_name:e.target.value})} placeholder="เช่น ดร.สมศักดิ์ รักการเรียน" maxLength="160"/><small>แสดงในวงเล็บใต้ลายเซ็น</small></label>
          <label>ตำแหน่ง<input value={certSettings.director_title} onChange={e=>setCertSettings({...certSettings,director_title:e.target.value})} placeholder="ผู้อำนวยการ SkillUp Academy" maxLength="160"/></label>
          <div className="wide-field signature-field">
            <span className="field-label">รูปลายเซ็นผู้อำนวยการ</span>
            <div className="signature-box">{certSettings.director_signature?<img src={certSettings.director_signature} alt="ลายเซ็นผู้อำนวยการ"/>:<span>ยังไม่มีรูปลายเซ็น</span>}</div>
            <div className="signature-actions">
              <label className="btn btn-outline btn-sm upload-btn"><input type="file" accept="image/png,image/jpeg,image/webp" onChange={pickSignature} hidden/><Plus size={14}/> {certSettings.director_signature?"เปลี่ยนรูปลายเซ็น":"อัปโหลดรูปลายเซ็น"}</label>
              {certSettings.director_signature&&<button type="button" className="btn btn-light btn-sm" onClick={()=>setCertSettings({...certSettings,director_signature:""})}><Trash2 size={14}/> ลบรูปลายเซ็น</button>}
            </div>
            <small>แนะนำรูปลายเซ็นปากกาสีเข้มบนกระดาษขาว (PNG / JPG) ระบบจะย่อขนาดและทำพื้นหลังสีขาวให้โปร่งใสอัตโนมัติ</small>
          </div>
        </div>
        <div className="course-editor-actions"><button className="course-save-button" type="submit" disabled={certSaving}><Save size={17}/> {certSaving?"กำลังบันทึก...":"บันทึกการตั้งค่า"}</button></div>
      </form>
    </section>}

    {tab==="audit"&&currentUser?.role==="admin"&&<section className="table-card"><div className="table-toolbar"><div><h2>ประวัติการใช้งานระบบ</h2><p>ตรวจสอบกิจกรรมสำคัญของผู้ดูแลและเจ้าหน้าที่ (150 รายการล่าสุด)</p></div></div><div className="table-wrap"><table><thead><tr><th>วันเวลา</th><th>ผู้ใช้งาน</th><th>กิจกรรม</th><th>รายละเอียด</th></tr></thead><tbody>{auditRows.map(log=><tr key={log.id}><td>{dateTimeTH(log.created_at)}</td><td>{log.admin_email}</td><td><b>{log.action}</b></td><td>{log.detail}</td></tr>)}{!auditRows.length&&<tr><td colSpan="4" className="no-rows">ยังไม่มีประวัติการใช้งาน</td></tr>}</tbody></table></div></section>}
    {tab==="security"&&<section className="table-card security-card"><div className="table-toolbar"><div><h2><KeyRound size={18}/> ความปลอดภัยบัญชี</h2><p>เปลี่ยนรหัสผ่านของคุณเป็นประจำ และไม่ใช้รหัสผ่านซ้ำกับระบบอื่น</p></div></div><div className="course-editor"><form className="course-form-grid" onSubmit={changePassword}><label>รหัสผ่านปัจจุบัน<input type="password" autoComplete="current-password" value={passwordForm.currentPassword} onChange={e=>setPasswordForm({...passwordForm,currentPassword:e.target.value})} required/></label><label>รหัสผ่านใหม่ (อย่างน้อย 10 ตัวอักษร)<input type="password" minLength="10" autoComplete="new-password" value={passwordForm.newPassword} onChange={e=>setPasswordForm({...passwordForm,newPassword:e.target.value})} required/></label><div className="wide-field"><button className="course-save-button"><KeyRound size={16}/> เปลี่ยนรหัสผ่าน</button></div></form></div></section>}
  </main>;
}

export default function App() {
  // Every user page requires login. /verify and /checkin stay public because outsiders and staff
  // open them by scanning QR codes; /admin has its own separate admin login.
  return <AuthProvider><Shell/></AuthProvider>;
}

// Admin area: its own layout, without the learner sidebar, search or footer.
function AdminShell() {
  return <div className="admin-shell">
    <header className="admin-topbar"><Brand compact/><span className="admin-topbar-tag">ผู้ดูแลระบบ</span></header>
    <AdminPage/>
  </div>;
}

function Shell() {
  const [menuOpen, setMenuOpen] = useState(false);
  const location = useLocation();
  useEffect(() => { setMenuOpen(false); window.scrollTo(0, 0); }, [location.pathname]);
  // Login and sign-up are full-screen white pages with the form in the middle.
  if (location.pathname === "/login") return <LoginPage/>;
  if (location.pathname === "/register") return <SignupPage/>;
  if (location.pathname === "/admin") return <AdminShell/>;
  return <div className="app-shell">
    <Sidebar open={menuOpen} onClose={() => setMenuOpen(false)}/>
    <div className="app-main">
      <Topbar onMenu={() => setMenuOpen(true)}/>
      <div className="app-content"><Routes>
        <Route path="/" element={<RequireUser><Home/></RequireUser>}/>
        <Route path="/courses" element={<RequireUser><CoursesPage/></RequireUser>}/>
        <Route path="/courses/:id" element={<RequireUser><CourseDetailPage/></RequireUser>}/>
        <Route path="/learn/:id" element={<RequireUser><LearnPage/></RequireUser>}/>
        <Route path="/certificate" element={<RequireUser><CertificatePage/></RequireUser>}/>
        <Route path="/verify" element={<VerifyLookupPage/>}/>
        <Route path="/verify/:code" element={<PublicVerifyPage/>}/>
        <Route path="/checkin/:token" element={<CheckinPage/>}/>
        <Route path="*" element={<main className="page narrow"><div className="empty-state"><b>ไม่พบหน้าที่ต้องการ</b><Link to="/" className="btn btn-primary">กลับหน้าแรก</Link></div></main>}/>
      </Routes></div>
      <Footer/>
    </div>
  </div>;
}

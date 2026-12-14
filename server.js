/**
 * server.js - Server login sederhana (Node.js, tanpa dependensi eksternal).
 * Menyajikan file statis + API login yang tersambung ke SQLite.
 *
 * Jalankan:  node server.js
 * Buka:      http://localhost:3000
 */
"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const db = require("./db");

const PORT = process.env.PORT || 3000;
// HOST opsional: set ke 127.0.0.1 bila di belakang reverse proxy (nginx/Caddy)
const HOST = process.env.HOST || undefined;
const ROOT = __dirname;

// ---------------------------------------------------------------------------
// Utilitas keamanan kata sandi (scrypt)
// ---------------------------------------------------------------------------
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto
    .scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 })
    .toString("hex");
  return `scrypt$16384$${salt}$${hash}`;
}

function verifyPassword(password, stored) {
  try {
    const [algo, n, salt, hash] = String(stored).split("$");
    if (algo !== "scrypt") return false;
    const expected = Buffer.from(hash, "hex");
    const actual = crypto.scryptSync(password, salt, expected.length, {
      N: parseInt(n, 10),
      r: 8,
      p: 1,
    });
    return crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Helper respons
// ---------------------------------------------------------------------------
function sendJSON(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function sendFile(res, filePath, status = 200) {
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("404 Not Found");
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const type = MIME[ext] || "application/octet-stream";
    // HTML/CSS/JS selalu divalidasi ulang agar perubahan langsung terlihat saat
    // pengembangan; aset statis (gambar, font) boleh di-cache lebih lama.
    const cache = [".html", ".css", ".js", ".json"].includes(ext)
      ? "no-cache"
      : "public, max-age=300";
    res.writeHead(status, {
      "Content-Type": type,
      "Cache-Control": cache,
    });
    res.end(data);
  });
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

// Batasi file yang boleh diakses (jangan biarkan server.js / db.js terunduh)
const STATIC_EXTENSIONS = new Set([
  ".html", ".css", ".js", ".json", ".png", ".jpg", ".jpeg",
  ".gif", ".svg", ".webp", ".ico", ".woff", ".woff2", ".txt",
]);

// Folder & berkas yang TIDAK boleh diakses publik
const BLOCKED_PATHS = new Set([
  "server.js", "db.js", "seed.js", "manage.js", "package.json", "package-lock.json",
  "data", "tools", "node_modules", ".env", ".git",
]);

// ---------------------------------------------------------------------------
// Sesi
// ---------------------------------------------------------------------------
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 hari
const SESSION_COOKIE = "sid";

function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function createSession(res, userId) {
  const token = crypto.randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  db.prepare(
    "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)"
  ).run(hashToken(token), userId, expiresAt);

  res.setHeader(
    "Set-Cookie",
    [
      `${SESSION_COOKIE}=${token}`,
      "Path=/",
      "HttpOnly",
      "SameSite=Lax",
      `Max-Age=${SESSION_TTL_MS / 1000}`,
    ].join("; ")
  );
}

function clearSession(req, res) {
  const cookies = parseCookies(req);
  const token = cookies[SESSION_COOKIE];
  if (token) {
    db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashToken(token));
  }
  res.setHeader(
    "Set-Cookie",
    `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
  );
}

function getSessionUser(req) {
  const cookies = parseCookies(req);
  const token = cookies[SESSION_COOKIE];
  if (!token) return null;

  const row = db
    .prepare(
      `SELECT u.id, u.email, u.name, u.role, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(hashToken(token));
  if (!row) return null;

  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashToken(token));
    return null;
  }
  return { id: row.id, email: row.email, name: row.name, role: row.role };
}

function parseCookies(req) {
  const header = req.headers.cookie;
  const out = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx > -1) {
      out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Batas percobaan login (anti brute force)
// ---------------------------------------------------------------------------
const MAX_ATTEMPTS = 8;
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000; // 15 menit

function isRateLimited(ip) {
  const row = db.prepare("SELECT count, last_attempt FROM login_attempts WHERE ip = ?").get(ip);
  if (!row) return false;
  if (Date.now() - row.last_attempt > ATTEMPT_WINDOW_MS) {
    db.prepare("DELETE FROM login_attempts WHERE ip = ?").run(ip);
    return false;
  }
  return row.count >= MAX_ATTEMPTS;
}

function recordFailedAttempt(ip) {
  const row = db.prepare("SELECT count FROM login_attempts WHERE ip = ?").get(ip);
  if (row) {
    db.prepare("UPDATE login_attempts SET count = count + 1, last_attempt = ? WHERE ip = ?")
      .run(Date.now(), ip);
  } else {
    db.prepare("INSERT INTO login_attempts (ip, count, last_attempt) VALUES (?, 1, ?)")
      .run(ip, Date.now());
  }
}

function clearAttempts(ip) {
  db.prepare("DELETE FROM login_attempts WHERE ip = ?").run(ip);
}

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------
function readBody(req, maxSize = 1e6) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
      if (data.length > maxSize) {
        reject(new Error("Body terlalu besar"));
        req.destroy();
      }
    });
    req.on("end", () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        resolve(null);
      }
    });
    req.on("error", reject);
  });
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Validasi & normalisasi data jurnal
function parseJurnal(body) {
  const tanggal = String(body.tanggal || "").trim();
  const jam_mulai = String(body.jam_mulai || "").trim();
  const jam_selesai = String(body.jam_selesai || "").trim();
  const kelas = String(body.kelas || "").trim();
  const mapel = String(body.mapel || "").trim();
  const materi = String(body.materi || "").trim();
  const hadir = Number(body.hadir);
  const sakit = Number(body.sakit);
  const izin = Number(body.izin);
  const alpa = Number(body.alpa);
  const tugas = String(body.tugas || "").trim();
  const evaluasi = String(body.evaluasi || "").trim();
  const keterangan = String(body.keterangan || "").trim();

  // Detail per siswa (opsional, diisi dari halaman Daftar Hadir).
  // [{ siswa_id, nama, status }] dengan status H/S/I/A.
  const STATUS_HADIR = ["H", "S", "I", "A"];
  let detail = [];
  if (Array.isArray(body.detail)) {
    for (const d of body.detail) {
      if (!d || typeof d !== "object") continue;
      const status = String(d.status || "").toUpperCase();
      detail.push({
        siswa_id: Number(d.siswa_id) || null,
        nama: String(d.nama || "").trim().slice(0, 200),
        status: STATUS_HADIR.includes(status) ? status : "H",
      });
    }
  }

  const fieldErrors = {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) fieldErrors.tanggal = "Tanggal wajib diisi (format YYYY-MM-DD).";
  if (!/^\d{2}:\d{2}$/.test(jam_mulai)) fieldErrors.jam_mulai = "Jam mulai wajib diisi (format HH:MM).";
  if (!/^\d{2}:\d{2}$/.test(jam_selesai)) fieldErrors.jam_selesai = "Jam selesai wajib diisi (format HH:MM).";
  else if (/^\d{2}:\d{2}$/.test(jam_mulai) && jam_selesai <= jam_mulai) fieldErrors.jam_selesai = "Jam selesai harus lebih besar dari jam mulai.";
  if (!kelas || kelas.length > 50) fieldErrors.kelas = "Kelas wajib dipilih.";
  if (!mapel || mapel.length > 100) fieldErrors.mapel = "Mapel wajib diisi, maks 100 karakter.";
  if (!materi || materi.length > 300) fieldErrors.materi = "Materi wajib diisi, maks 300 karakter.";
  for (const [key, label] of [["hadir","Hadir"],["sakit","Sakit"],["izin","Izin"],["alpa","Alpa"]]) {
    const v = body[key];
    if (v === "" || v === null || v === undefined || !Number.isInteger(Number(v)) || Number(v) < 0) {
      fieldErrors[key] = `${label} harus angka (bilangan bulat ≥ 0).`;
    }
  }
  if (tugas.length > 300) fieldErrors.tugas = "Tugas maks 300 karakter.";
  if (evaluasi.length > 300) fieldErrors.evaluasi = "Evaluasi maks 300 karakter.";
  if (keterangan.length > 500) fieldErrors.keterangan = "Keterangan maks 500 karakter.";

  return {
    tanggal, jam_mulai, jam_selesai, kelas, mapel, materi,
    hadir, sakit, izin, alpa,
    tugas, evaluasi, keterangan,
    detail: detail.length ? JSON.stringify(detail) : null,
    fieldErrors,
  };
}

// Validasi & normalisasi data master siswa
function parseSiswa(body) {
  const tahun = String(body.tahun || "").trim();
  const nis = String(body.nis || "").trim();
  const nisn = String(body.nisn || "").trim();
  const nama = String(body.nama || "").trim();
  const jk = String(body.jk || "").trim().toUpperCase();
  const kelas = String(body.kelas || "").trim();
  const tempat_lahir = String(body.tempat_lahir || "").trim();
  const tanggal_lahir = String(body.tanggal_lahir || "").trim();
  const agama = String(body.agama || "").trim();
  const alamat = String(body.alamat || "").trim();
  const nama_ayah = String(body.nama_ayah || "").trim();
  const nama_ibu = String(body.nama_ibu || "").trim();

  const fieldErrors = {};
  if (!/^\d{4}\/\d{4}$/.test(tahun)) fieldErrors.tahun = "Tahun wajib diisi (contoh: 2025/2026).";
  if (!nis || nis.length > 30) fieldErrors.nis = "NIS wajib diisi, maks 30 karakter.";
  if (!nisn || nisn.length > 20) fieldErrors.nisn = "NISN wajib diisi, maks 20 karakter.";
  if (!nama || nama.length > 100) fieldErrors.nama = "Nama siswa wajib diisi, maks 100 karakter.";
  if (!["L", "P"].includes(jk)) fieldErrors.jk = "Pilih jenis kelamin (L/P).";
  if (!kelas || kelas.length > 50) fieldErrors.kelas = "Kelas wajib dipilih.";
  if (tempat_lahir.length > 100) fieldErrors.tempat_lahir = "Tempat lahir maks 100 karakter.";
  if (tanggal_lahir && !/^\d{4}-\d{2}-\d{2}$/.test(tanggal_lahir)) fieldErrors.tanggal_lahir = "Tanggal lahir tidak valid.";
  if (agama.length > 30) fieldErrors.agama = "Agama maks 30 karakter.";
  if (alamat.length > 300) fieldErrors.alamat = "Alamat maks 300 karakter.";
  if (nama_ayah.length > 100) fieldErrors.nama_ayah = "Nama ayah maks 100 karakter.";
  if (nama_ibu.length > 100) fieldErrors.nama_ibu = "Nama ibu maks 100 karakter.";

  return {
    tahun, nis, nisn, nama, jk, kelas, tempat_lahir, tanggal_lahir, agama, alamat, nama_ayah, nama_ibu,
    fieldErrors,
  };
}

// Pilihan status & koordinasi untuk halaman Guru Wali
const PENANGANAN_STATUS = ["Selesai", "Pemantauan", "Eskalasi Wali Kelas", "Rujukan BK", "Panggilan Orang Tua"];
const PENANGANAN_KOORDINASI = ["Mandiri", "Wali Kelas", "Guru BK", "Orang Tua", "Waka Kesiswaan"];

// Validasi & normalisasi data penanganan (Guru Wali)
function parsePenanganan(body) {
  const tanggal = String(body.tanggal || "").trim();
  const siswa_id = Number(body.siswa_id);
  const aspek = String(body.aspek || "").trim();
  const permasalahan = String(body.permasalahan || "").trim();
  const arahan = String(body.arahan || "").trim();
  const batas_waktu = String(body.batas_waktu || "").trim();
  const status = String(body.status || "Pemantauan").trim();
  const koordinasi = String(body.koordinasi || "").trim();
  const keterangan = String(body.keterangan || "").trim();

  const fieldErrors = {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) fieldErrors.tanggal = "Tanggal wajib diisi (format YYYY-MM-DD).";
  if (!Number.isInteger(siswa_id) || siswa_id <= 0) fieldErrors.siswa_id = "Pilih siswa.";
  if (aspek.length > 200) fieldErrors.aspek = "Aspek maks 200 karakter.";
  if (!permasalahan || permasalahan.length > 500) fieldErrors.permasalahan = "Permasalahan wajib diisi, maks 500 karakter.";
  if (arahan.length > 500) fieldErrors.arahan = "Arahan maks 500 karakter.";
  if (batas_waktu && !/^\d{4}-\d{2}-\d{2}$/.test(batas_waktu)) fieldErrors.batas_waktu = "Format batas waktu tidak valid.";
  if (!PENANGANAN_STATUS.includes(status)) fieldErrors.status = "Pilih status yang sah.";
  if (koordinasi && !PENANGANAN_KOORDINASI.includes(koordinasi)) fieldErrors.koordinasi = "Pilih koordinasi yang sah.";
  if (keterangan.length > 500) fieldErrors.keterangan = "Keterangan maks 500 karakter.";

  return {
    tanggal, siswa_id, aspek, permasalahan, arahan, batas_waktu, status, koordinasi, keterangan,
    fieldErrors,
  };
}

// Validasi & normalisasi data Budaya Positif
function parseBudayaPositif(body) {
  const tanggal = String(body.tanggal || "").trim();
  const kelas = String(body.kelas || "").trim();
  const angkatan = String(body.angkatan || "").trim();
  const kegiatan = String(body.kegiatan || "").trim();
  const keterangan = String(body.keterangan || "").trim();

  const fieldErrors = {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) fieldErrors.tanggal = "Tanggal wajib diisi (format YYYY-MM-DD).";
  if (!kelas || kelas.length > 50) fieldErrors.kelas = "Kelas wajib dipilih.";
  if (!angkatan || angkatan.length > 50) fieldErrors.angkatan = "Tahun Angkatan wajib dipilih.";
  if (!kegiatan || kegiatan.length > 300) fieldErrors.kegiatan = "Kegiatan wajib diisi, maks 300 karakter.";
  if (keterangan.length > 500) fieldErrors.keterangan = "Keterangan maks 500 karakter.";

  return { tanggal, kelas, angkatan, kegiatan, keterangan, fieldErrors };
}

// Pilihan jenis penilaian untuk halaman Nilai
const NILAI_JENIS = ["Tugas", "Ulangan Harian", "Praktik", "Proyek", "UTS", "UAS"];

// Validasi & normalisasi data Nilai
function parseNilai(body) {
  const tanggal = String(body.tanggal || "").trim();
  const kelas = String(body.kelas || "").trim();
  const mapel = String(body.mapel || "").trim();
  const materi = String(body.materi || "").trim();
  const jenis = String(body.jenis || "").trim();

  const fieldErrors = {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) fieldErrors.tanggal = "Tanggal wajib diisi (format YYYY-MM-DD).";
  if (!kelas || kelas.length > 50) fieldErrors.kelas = "Kelas wajib dipilih.";
  if (!mapel || mapel.length > 100) fieldErrors.mapel = "Mapel wajib diisi, maks 100 karakter.";
  if (!materi) fieldErrors.materi = "Materi wajib dipilih.";
  else if (materi.length > 200) fieldErrors.materi = "Materi maks 200 karakter.";
  if (!NILAI_JENIS.includes(jenis)) fieldErrors.jenis = "Pilih jenis yang sah.";

  // Daftar nilai per siswa: [{ siswa_id, nama, skor }]. skor null = belum mengerjakan.
  const detail = [];
  if (Array.isArray(body.detail)) {
    for (const d of body.detail) {
      const siswaId = Number(d && d.siswa_id);
      const nama = String((d && d.nama) || "").trim().slice(0, 100);
      let skor = d ? d.skor : null;
      if (skor === "" || skor === null || skor === undefined) {
        skor = null;
      } else {
        skor = Number(skor);
        if (!Number.isFinite(skor) || skor < 0 || skor > 100) {
          fieldErrors.detail = "Nilai siswa harus angka 0–100.";
          skor = null;
        }
      }
      detail.push({ siswa_id: Number.isInteger(siswaId) ? siswaId : null, nama, skor });
    }
  }

  // Terisi & rata-rata dihitung dari siswa yang punya nilai
  const skorList = detail.map((d) => d.skor).filter((s) => s !== null);
  const terisi = skorList.length;
  const rata_rata = terisi ? skorList.reduce((a, b) => a + b, 0) / terisi : 0;

  return { tanggal, kelas, mapel, materi, jenis, detail, terisi, rata_rata, fieldErrors };
}

// Simpan gambar (data URI base64) ke folder uploads/<subdir>, kembalikan nama berkas.
const IMAGE_EXT = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif" };
function saveImageData(image, subdir) {
  const m = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(String(image || ""));
  if (!m) return { ok: false, message: "Foto tidak valid." };
  const ext = IMAGE_EXT[m[1]];
  if (!ext) return { ok: false, message: "Format foto harus JPG/PNG/WEBP/GIF." };
  const buf = Buffer.from(m[2], "base64");
  if (!buf.length) return { ok: false, message: "Foto kosong." };
  if (buf.length > 1024 * 1024) return { ok: false, message: "Ukuran foto maksimal 1 MB." };
  const fname = `p_${Date.now()}_${crypto.randomBytes(6).toString("hex")}${ext}`;
  const dir = path.join(ROOT, "uploads", subdir);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, fname), buf);
  return { ok: true, file: fname };
}

function deleteImageFile(subdir, file) {
  if (!file) return;
  const fp = path.join(ROOT, "uploads", subdir, file);
  if (fs.existsSync(fp)) { try { fs.unlinkSync(fp); } catch {} }
}

async function handleAPI(req, res, url) {
  const ip = req.socket.remoteAddress || "unknown";

  // POST /api/login
  if (url.pathname === "/api/login" && req.method === "POST") {
    if (isRateLimited(ip)) {
      return sendJSON(res, 429, { ok: false, message: "Terlalu banyak percobaan. Coba lagi nanti." });
    }

    const body = await readBody(req);
    if (!body || typeof body !== "object") {
      return sendJSON(res, 400, { ok: false, message: "Data tidak valid." });
    }

    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");

    let fieldErrors = {};
    if (!EMAIL_RE.test(email)) fieldErrors.email = "Format email tidak valid.";
    if (password.length < 6) fieldErrors.password = "Kata sandi minimal 6 karakter.";
    if (Object.keys(fieldErrors).length) {
      return sendJSON(res, 400, { ok: false, fieldErrors, message: "Periksa kembali isian Anda." });
    }

    const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email);
    // Pesan umum agar tidak membocorkan keberadaan email
    if (!user || !verifyPassword(password, user.password_hash)) {
      recordFailedAttempt(ip);
      return sendJSON(res, 401, { ok: false, message: "Email atau kata sandi salah." });
    }

    clearAttempts(ip);
    createSession(res, user.id);
    return sendJSON(res, 200, {
      ok: true,
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
    });
  }

  // GET /api/me
  if (url.pathname === "/api/me" && req.method === "GET") {
    const user = getSessionUser(req);
    if (!user) return sendJSON(res, 401, { ok: false, message: "Belum masuk." });
    return sendJSON(res, 200, { ok: true, user });
  }

  // GET /api/stats - ringkasan angka untuk dashboard
  if (url.pathname === "/api/stats" && req.method === "GET") {
    if (!getSessionUser(req)) return sendJSON(res, 401, { ok: false, message: "Belum masuk." });
    const count = (table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
    return sendJSON(res, 200, {
      ok: true,
      terima: count("terima_barang"),
      kirim: count("kirim_barang"),
      dokumen: count("dokumen"),
    });
  }

  // GET /api/jurnal - daftar jurnal milik user yang login
  if (url.pathname === "/api/jurnal" && req.method === "GET") {
    const user = getSessionUser(req);
    if (!user) return sendJSON(res, 401, { ok: false, message: "Belum masuk." });
    const rows = db
      .prepare("SELECT * FROM jurnal WHERE user_id = ? ORDER BY tanggal DESC, jam_mulai DESC, id DESC")
      .all(user.id);
    return sendJSON(res, 200, { ok: true, data: rows });
  }

  // POST /api/jurnal - tambah jurnal baru (milik user yang login)
  if (url.pathname === "/api/jurnal" && req.method === "POST") {
    const user = getSessionUser(req);
    if (!user) return sendJSON(res, 401, { ok: false, message: "Belum masuk." });

    const body = await readBody(req);
    if (!body || typeof body !== "object") {
      return sendJSON(res, 400, { ok: false, message: "Data tidak valid." });
    }

    const parsed = parseJurnal(body);
    if (Object.keys(parsed.fieldErrors).length) {
      return sendJSON(res, 400, { ok: false, fieldErrors: parsed.fieldErrors, message: "Periksa kembali isian Anda." });
    }

    const info = db
      .prepare(
        `INSERT INTO jurnal (user_id, tanggal, jam_mulai, jam_selesai, kelas, mapel, materi, hadir, sakit, izin, alpa, tugas, evaluasi, keterangan, detail)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(user.id, parsed.tanggal, parsed.jam_mulai, parsed.jam_selesai, parsed.kelas, parsed.mapel, parsed.materi,
           parsed.hadir, parsed.sakit, parsed.izin, parsed.alpa, parsed.tugas, parsed.evaluasi, parsed.keterangan, parsed.detail);

    const created = db.prepare("SELECT * FROM jurnal WHERE id = ?").get(info.lastInsertRowid);
    return sendJSON(res, 201, { ok: true, data: created });
  }

  // PUT /api/jurnal/:id - ubah data jurnal milik user yang login
  if (url.pathname.startsWith("/api/jurnal/") && req.method === "PUT") {
    const user = getSessionUser(req);
    if (!user) return sendJSON(res, 401, { ok: false, message: "Belum masuk." });

    const id = Number(url.pathname.split("/")[3]);
    if (!Number.isInteger(id) || id <= 0) {
      return sendJSON(res, 400, { ok: false, message: "ID tidak valid." });
    }
    if (!db.prepare("SELECT id FROM jurnal WHERE id = ? AND user_id = ?").get(id, user.id)) {
      return sendJSON(res, 404, { ok: false, message: "Data jurnal tidak ditemukan." });
    }

    const body = await readBody(req);
    if (!body || typeof body !== "object") {
      return sendJSON(res, 400, { ok: false, message: "Data tidak valid." });
    }

    const parsed = parseJurnal(body);
    if (Object.keys(parsed.fieldErrors).length) {
      return sendJSON(res, 400, { ok: false, fieldErrors: parsed.fieldErrors, message: "Periksa kembali isian Anda." });
    }

    db.prepare(
      `UPDATE jurnal
       SET tanggal = ?, jam_mulai = ?, jam_selesai = ?, kelas = ?, mapel = ?, materi = ?, hadir = ?, sakit = ?, izin = ?, alpa = ?, tugas = ?, evaluasi = ?, keterangan = ?, detail = COALESCE(?, detail)
       WHERE id = ? AND user_id = ?`
    ).run(parsed.tanggal, parsed.jam_mulai, parsed.jam_selesai, parsed.kelas, parsed.mapel, parsed.materi,
          parsed.hadir, parsed.sakit, parsed.izin, parsed.alpa, parsed.tugas, parsed.evaluasi, parsed.keterangan, parsed.detail, id, user.id);

    const updated = db.prepare("SELECT * FROM jurnal WHERE id = ? AND user_id = ?").get(id, user.id);
    return sendJSON(res, 200, { ok: true, data: updated });
  }

  // DELETE /api/jurnal/:id - hapus data jurnal milik user yang login
  if (url.pathname.startsWith("/api/jurnal/") && req.method === "DELETE") {
    const user = getSessionUser(req);
    if (!user) return sendJSON(res, 401, { ok: false, message: "Belum masuk." });

    const id = Number(url.pathname.split("/")[3]);
    if (!Number.isInteger(id) || id <= 0) {
      return sendJSON(res, 400, { ok: false, message: "ID tidak valid." });
    }
    const info = db.prepare("DELETE FROM jurnal WHERE id = ? AND user_id = ?").run(id, user.id);
    if (info.changes === 0) {
      return sendJSON(res, 404, { ok: false, message: "Data jurnal tidak ditemukan." });
    }
    return sendJSON(res, 200, { ok: true });
  }

  // GET /api/siswa - daftar semua siswa (master data, semua user yang login)
  if (url.pathname === "/api/siswa" && req.method === "GET") {
    if (!getSessionUser(req)) return sendJSON(res, 401, { ok: false, message: "Belum masuk." });
    const rows = db
      .prepare("SELECT * FROM siswa ORDER BY nama COLLATE NOCASE ASC")
      .all();
    return sendJSON(res, 200, { ok: true, data: rows });
  }

  // GET /api/kelas - daftar kelas unik dari master data siswa (untuk dropdown form jurnal)
  if (url.pathname === "/api/kelas" && req.method === "GET") {
    if (!getSessionUser(req)) return sendJSON(res, 401, { ok: false, message: "Belum masuk." });
    const rows = db
      .prepare("SELECT DISTINCT kelas FROM siswa WHERE TRIM(kelas) != '' ORDER BY kelas COLLATE NOCASE ASC")
      .all()
      .map((r) => r.kelas);
    return sendJSON(res, 200, { ok: true, data: rows });
  }

  // ---------------------------------------------------------------------------
  // Master Data Mapel (dengan materi per mapel)
  // ---------------------------------------------------------------------------
  // Validasi & normalisasi mapel + daftar materi
  function parseMapelPayload(body, id) {
    const nama = String((body && body.nama) || "").trim();
    const raw = Array.isArray(body && body.materi) ? body.materi : [];
    const materi = [];
    const seen = new Set();
    for (const m of raw) {
      const item = String(m == null ? "" : (typeof m === "object" ? m.nama : m)).trim();
      if (!item) continue;
      const key = item.toLowerCase();
      if (seen.has(key)) continue; // buang duplikat
      seen.add(key);
      materi.push(item);
    }
    const fieldErrors = {};
    if (!nama) fieldErrors.nama = "Nama mapel wajib diisi.";
    else if (nama.length > 100) fieldErrors.nama = "Nama mapel maks 100 karakter.";
    else {
      const dup = id
        ? db.prepare("SELECT id FROM mapel WHERE nama = ? COLLATE NOCASE AND id != ?").get(nama, id)
        : db.prepare("SELECT id FROM mapel WHERE nama = ? COLLATE NOCASE").get(nama);
      if (dup) fieldErrors.nama = "Nama mapel sudah ada.";
    }
    if (!materi.length) fieldErrors.materi = "Minimal satu materi mapel.";
    else if (materi.some((m) => m.length > 200)) fieldErrors.materi = "Nama materi maks 200 karakter.";
    return { nama, materi, fieldErrors };
  }

  function mapelWithMateri(id) {
    const row = db.prepare("SELECT * FROM mapel WHERE id = ?").get(id);
    if (!row) return null;
    row.materi = db.prepare("SELECT id, nama FROM mapel_materi WHERE mapel_id = ? ORDER BY id").all(id);
    return row;
  }

  // GET /api/mapel - daftar mata pelajaran beserta materinya
  if (url.pathname === "/api/mapel" && req.method === "GET") {
    if (!getSessionUser(req)) return sendJSON(res, 401, { ok: false, message: "Belum masuk." });
    const rows = db.prepare("SELECT id FROM mapel ORDER BY nama COLLATE NOCASE ASC").all();
    return sendJSON(res, 200, { ok: true, data: rows.map((r) => mapelWithMateri(r.id)) });
  }

  // POST /api/mapel - tambah mata pelajaran + materi
  if (url.pathname === "/api/mapel" && req.method === "POST") {
    if (!getSessionUser(req)) return sendJSON(res, 401, { ok: false, message: "Belum masuk." });
    const body = await readBody(req);
    if (!body || typeof body !== "object") {
      return sendJSON(res, 400, { ok: false, message: "Data tidak valid." });
    }
    const parsed = parseMapelPayload(body, null);
    if (Object.keys(parsed.fieldErrors).length) {
      return sendJSON(res, 400, { ok: false, fieldErrors: parsed.fieldErrors, message: "Periksa kembali isian Anda." });
    }
    try {
      db.exec("BEGIN");
      const info = db.prepare("INSERT INTO mapel (nama) VALUES (?)").run(parsed.nama);
      const ins = db.prepare("INSERT INTO mapel_materi (mapel_id, nama) VALUES (?, ?)");
      for (const m of parsed.materi) ins.run(info.lastInsertRowid, m);
      db.exec("COMMIT");
      return sendJSON(res, 201, { ok: true, data: mapelWithMateri(info.lastInsertRowid) });
    } catch {
      try { db.exec("ROLLBACK"); } catch {}
      return sendJSON(res, 500, { ok: false, message: "Gagal menyimpan data mapel." });
    }
  }

  // PUT /api/mapel/:id - ubah mata pelajaran + daftar materinya
  if (url.pathname.startsWith("/api/mapel/") && req.method === "PUT") {
    if (!getSessionUser(req)) return sendJSON(res, 401, { ok: false, message: "Belum masuk." });
    const id = Number(url.pathname.split("/")[3]);
    if (!Number.isInteger(id) || id <= 0) return sendJSON(res, 400, { ok: false, message: "ID tidak valid." });
    if (!db.prepare("SELECT id FROM mapel WHERE id = ?").get(id)) {
      return sendJSON(res, 404, { ok: false, message: "Data mapel tidak ditemukan." });
    }
    const body = await readBody(req);
    if (!body || typeof body !== "object") {
      return sendJSON(res, 400, { ok: false, message: "Data tidak valid." });
    }
    const parsed = parseMapelPayload(body, id);
    if (Object.keys(parsed.fieldErrors).length) {
      return sendJSON(res, 400, { ok: false, fieldErrors: parsed.fieldErrors, message: "Periksa kembali isian Anda." });
    }
    try {
      db.exec("BEGIN");
      db.prepare("UPDATE mapel SET nama = ? WHERE id = ?").run(parsed.nama, id);
      db.prepare("DELETE FROM mapel_materi WHERE mapel_id = ?").run(id);
      const ins = db.prepare("INSERT INTO mapel_materi (mapel_id, nama) VALUES (?, ?)");
      for (const m of parsed.materi) ins.run(id, m);
      db.exec("COMMIT");
      return sendJSON(res, 200, { ok: true, data: mapelWithMateri(id) });
    } catch {
      try { db.exec("ROLLBACK"); } catch {}
      return sendJSON(res, 500, { ok: false, message: "Gagal menyimpan data mapel." });
    }
  }

  // DELETE /api/mapel/:id - hapus mata pelajaran (materi ikut terhapus)
  if (url.pathname.startsWith("/api/mapel/") && req.method === "DELETE") {
    if (!getSessionUser(req)) return sendJSON(res, 401, { ok: false, message: "Belum masuk." });
    const id = Number(url.pathname.split("/")[3]);
    if (!Number.isInteger(id) || id <= 0) return sendJSON(res, 400, { ok: false, message: "ID tidak valid." });
    const info = db.prepare("DELETE FROM mapel WHERE id = ?").run(id);
    if (info.changes === 0) return sendJSON(res, 404, { ok: false, message: "Data mapel tidak ditemukan." });
    return sendJSON(res, 200, { ok: true });
  }

  // POST /api/mapel/import - impor mapel & materi dari CSV (batch)
  if (url.pathname === "/api/mapel/import" && req.method === "POST") {
    if (!getSessionUser(req)) return sendJSON(res, 401, { ok: false, message: "Belum masuk." });
    const body = await readBody(req);
    if (!body || !Array.isArray(body.rows)) {
      return sendJSON(res, 400, { ok: false, message: "Data tidak valid." });
    }
    let imported = 0, skipped = 0, materiAdded = 0;
    const errors = [];
    try {
      db.exec("BEGIN");
      const findMapel = db.prepare("SELECT id FROM mapel WHERE nama = ? COLLATE NOCASE");
      const insMapel = db.prepare("INSERT INTO mapel (nama) VALUES (?)");
      const findMateri = db.prepare("SELECT id FROM mapel_materi WHERE mapel_id = ? AND nama = ? COLLATE NOCASE");
      const insMateri = db.prepare("INSERT INTO mapel_materi (mapel_id, nama) VALUES (?, ?)");
      body.rows.forEach((r, i) => {
        const nama = String((r && r.nama) || "").trim();
        const materi = (Array.isArray(r && r.materi) ? r.materi : [])
          .map((m) => String(m == null ? "" : m).trim())
          .filter(Boolean);
        if (!nama || nama.length > 100) { errors.push(`Baris ${i + 1}: nama mapel tidak valid.`); skipped++; return; }
        if (!materi.length) { errors.push(`Baris ${i + 1}: materi kosong.`); skipped++; return; }
        const found = findMapel.get(nama);
        let mapelId;
        if (found) {
          mapelId = found.id;
        } else {
          mapelId = insMapel.run(nama).lastInsertRowid;
          imported++;
        }
        for (const m of materi) {
          if (m.length > 200) { errors.push(`Baris ${i + 1}: materi terlalu panjang.`); continue; }
          if (findMateri.get(mapelId, m)) continue; // materi sudah ada
          insMateri.run(mapelId, m);
          materiAdded++;
        }
      });
      db.exec("COMMIT");
    } catch {
      try { db.exec("ROLLBACK"); } catch {}
      return sendJSON(res, 500, { ok: false, message: "Gagal mengimpor data." });
    }
    return sendJSON(res, 200, { ok: true, imported, skipped, materi: materiAdded, errors: errors.slice(0, 20) });
  }

  // ---------------------------------------------------------------------------
  // Foto KBM (galeri, per-user)
  // ---------------------------------------------------------------------------
  // GET /api/foto - daftar foto milik user yang login
  if (url.pathname === "/api/foto" && req.method === "GET") {
    const user = getSessionUser(req);
    if (!user) return sendJSON(res, 401, { ok: false, message: "Belum masuk." });
    const rows = db
      .prepare("SELECT id, tanggal, kelas, angkatan, mapel, materi, kegiatan, keterangan, file, created_at FROM foto_kbm WHERE user_id = ? ORDER BY tanggal DESC, id DESC")
      .all(user.id);
    return sendJSON(res, 200, { ok: true, data: rows });
  }

  // POST /api/foto - unggah foto baru (JSON: {tanggal,kelas,mapel,kegiatan,keterangan,image})
  if (url.pathname === "/api/foto" && req.method === "POST") {
    const user = getSessionUser(req);
    if (!user) return sendJSON(res, 401, { ok: false, message: "Belum masuk." });
    const body = await readBody(req, 16 * 1024 * 1024); // izinkan hingga ~16MB (base64 foto terkompresi)
    if (!body || typeof body !== "object") return sendJSON(res, 400, { ok: false, message: "Data tidak valid." });

    const tanggal = String(body.tanggal || "").trim();
    const kelas = String(body.kelas || "").trim();
    const angkatan = String(body.angkatan || "").trim();
    const mapel = String(body.mapel || "").trim();
    const materi = String(body.materi || "").trim();
    const kegiatan = String(body.kegiatan || "").trim();
    const keterangan = String(body.keterangan || "").trim();
    const image = String(body.image || "");

    const m = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(image);
    if (!m) return sendJSON(res, 400, { ok: false, message: "Foto tidak valid." });
    const extMap = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif" };
    const ext = extMap[m[1]];
    if (!ext) return sendJSON(res, 400, { ok: false, message: "Format foto harus JPG/PNG/WEBP/GIF." });

    const buf = Buffer.from(m[2], "base64");
    if (!buf.length) return sendJSON(res, 400, { ok: false, message: "Foto kosong." });
    if (buf.length > 1024 * 1024) return sendJSON(res, 400, { ok: false, message: "Ukuran foto maksimal 1 MB." });

    const fname = `f_${Date.now()}_${crypto.randomBytes(6).toString("hex")}${ext}`;
    const dir = path.join(ROOT, "uploads", "foto_kbm");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, fname), buf);

    const info = db
      .prepare("INSERT INTO foto_kbm (user_id, tanggal, kelas, angkatan, mapel, materi, kegiatan, keterangan, file) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(user.id, tanggal, kelas, angkatan, mapel, materi, kegiatan, keterangan, fname);
    return sendJSON(res, 200, { ok: true, id: info.lastInsertRowid });
  }

  // PUT /api/foto/:id - ubah info foto (tanpa mengganti berkas)
  if (url.pathname.startsWith("/api/foto/") && req.method === "PUT") {
    const user = getSessionUser(req);
    if (!user) return sendJSON(res, 401, { ok: false, message: "Belum masuk." });
    const id = Number(url.pathname.slice("/api/foto/".length));
    const row = db.prepare("SELECT * FROM foto_kbm WHERE id = ? AND user_id = ?").get(id, user.id);
    if (!row) return sendJSON(res, 404, { ok: false, message: "Foto tidak ditemukan." });
    const body = await readBody(req);
    if (!body || typeof body !== "object") return sendJSON(res, 400, { ok: false, message: "Data tidak valid." });
    const tanggal = String(body.tanggal || "").trim();
    const kelas = String(body.kelas || "").trim();
    const angkatan = String(body.angkatan || "").trim();
    const mapel = String(body.mapel || "").trim();
    const materi = String(body.materi || "").trim();
    const kegiatan = String(body.kegiatan || "").trim();
    const keterangan = String(body.keterangan || "").trim();
    db.prepare("UPDATE foto_kbm SET tanggal=?, kelas=?, angkatan=?, mapel=?, materi=?, kegiatan=?, keterangan=? WHERE id=?")
      .run(tanggal, kelas, angkatan, mapel, materi, kegiatan, keterangan, id);
    return sendJSON(res, 200, { ok: true });
  }

  // DELETE /api/foto/:id - hapus foto (baris + berkas)
  if (url.pathname.startsWith("/api/foto/") && req.method === "DELETE") {
    const user = getSessionUser(req);
    if (!user) return sendJSON(res, 401, { ok: false, message: "Belum masuk." });
    const id = Number(url.pathname.slice("/api/foto/".length));
    const row = db.prepare("SELECT * FROM foto_kbm WHERE id = ? AND user_id = ?").get(id, user.id);
    if (!row) return sendJSON(res, 404, { ok: false, message: "Foto tidak ditemukan." });
    db.prepare("DELETE FROM foto_kbm WHERE id = ?").run(id);
    const fp = path.join(ROOT, "uploads", "foto_kbm", row.file);
    if (fs.existsSync(fp)) { try { fs.unlinkSync(fp); } catch {} }
    return sendJSON(res, 200, { ok: true });
  }

  // ---------------------------------------------------------------------------
  // Penanganan / pembinaan siswa (halaman Guru Wali, per-user)
  // ---------------------------------------------------------------------------
  // GET /api/penanganan - daftar penanganan milik user yang login
  if (url.pathname === "/api/penanganan" && req.method === "GET") {
    const user = getSessionUser(req);
    if (!user) return sendJSON(res, 401, { ok: false, message: "Belum masuk." });
    const rows = db
      .prepare("SELECT * FROM penanganan WHERE user_id = ? ORDER BY tanggal DESC, id DESC")
      .all(user.id);
    return sendJSON(res, 200, { ok: true, data: rows });
  }

  // POST /api/penanganan - tambah penanganan baru
  if (url.pathname === "/api/penanganan" && req.method === "POST") {
    const user = getSessionUser(req);
    if (!user) return sendJSON(res, 401, { ok: false, message: "Belum masuk." });

    const body = await readBody(req, 16 * 1024 * 1024);
    if (!body || typeof body !== "object") {
      return sendJSON(res, 400, { ok: false, message: "Data tidak valid." });
    }

    const parsed = parsePenanganan(body);
    // Nama & kelas diambil dari master data siswa
    const siswa = parsed.fieldErrors.siswa_id
      ? null
      : db.prepare("SELECT nama, kelas FROM siswa WHERE id = ?").get(parsed.siswa_id);
    if (!siswa) parsed.fieldErrors.siswa_id = "Siswa tidak ditemukan.";
    if (Object.keys(parsed.fieldErrors).length) {
      return sendJSON(res, 400, { ok: false, fieldErrors: parsed.fieldErrors, message: "Periksa kembali isian Anda." });
    }

    let file = null;
    if (body.image) {
      const saved = saveImageData(body.image, "penanganan");
      if (!saved.ok) return sendJSON(res, 400, { ok: false, message: saved.message });
      file = saved.file;
    }

    const info = db
      .prepare(
        `INSERT INTO penanganan (user_id, tanggal, siswa_id, nama, kelas, aspek, permasalahan, arahan, batas_waktu, status, koordinasi, keterangan, file)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(user.id, parsed.tanggal, parsed.siswa_id, siswa.nama, siswa.kelas, parsed.aspek,
           parsed.permasalahan, parsed.arahan, parsed.batas_waktu, parsed.status, parsed.koordinasi, parsed.keterangan, file);

    const created = db.prepare("SELECT * FROM penanganan WHERE id = ?").get(info.lastInsertRowid);
    return sendJSON(res, 201, { ok: true, data: created });
  }

  // PUT /api/penanganan/:id - ubah penanganan milik user yang login
  if (url.pathname.startsWith("/api/penanganan/") && req.method === "PUT") {
    const user = getSessionUser(req);
    if (!user) return sendJSON(res, 401, { ok: false, message: "Belum masuk." });

    const id = Number(url.pathname.split("/")[3]);
    if (!Number.isInteger(id) || id <= 0) {
      return sendJSON(res, 400, { ok: false, message: "ID tidak valid." });
    }
    const existing = db.prepare("SELECT * FROM penanganan WHERE id = ? AND user_id = ?").get(id, user.id);
    if (!existing) return sendJSON(res, 404, { ok: false, message: "Data tidak ditemukan." });

    const body = await readBody(req, 16 * 1024 * 1024);
    if (!body || typeof body !== "object") {
      return sendJSON(res, 400, { ok: false, message: "Data tidak valid." });
    }

    const parsed = parsePenanganan(body);
    const siswa = parsed.fieldErrors.siswa_id
      ? null
      : db.prepare("SELECT nama, kelas FROM siswa WHERE id = ?").get(parsed.siswa_id);
    if (!siswa) parsed.fieldErrors.siswa_id = "Siswa tidak ditemukan.";
    if (Object.keys(parsed.fieldErrors).length) {
      return sendJSON(res, 400, { ok: false, fieldErrors: parsed.fieldErrors, message: "Periksa kembali isian Anda." });
    }

    // Foto baru menggantikan foto lama; foto dihapus bila diminta
    let file = existing.file;
    if (body.image) {
      const saved = saveImageData(body.image, "penanganan");
      if (!saved.ok) return sendJSON(res, 400, { ok: false, message: saved.message });
      deleteImageFile("penanganan", existing.file);
      file = saved.file;
    } else if (body.removeImage) {
      deleteImageFile("penanganan", existing.file);
      file = null;
    }

    db.prepare(
      `UPDATE penanganan
       SET tanggal = ?, siswa_id = ?, nama = ?, kelas = ?, aspek = ?, permasalahan = ?, arahan = ?, batas_waktu = ?, status = ?, koordinasi = ?, keterangan = ?, file = ?
       WHERE id = ? AND user_id = ?`
    ).run(parsed.tanggal, parsed.siswa_id, siswa.nama, siswa.kelas, parsed.aspek,
          parsed.permasalahan, parsed.arahan, parsed.batas_waktu, parsed.status, parsed.koordinasi, parsed.keterangan, file, id, user.id);

    const updated = db.prepare("SELECT * FROM penanganan WHERE id = ? AND user_id = ?").get(id, user.id);
    return sendJSON(res, 200, { ok: true, data: updated });
  }

  // DELETE /api/penanganan/:id - hapus penanganan (baris + berkas foto)
  if (url.pathname.startsWith("/api/penanganan/") && req.method === "DELETE") {
    const user = getSessionUser(req);
    if (!user) return sendJSON(res, 401, { ok: false, message: "Belum masuk." });

    const id = Number(url.pathname.split("/")[3]);
    if (!Number.isInteger(id) || id <= 0) {
      return sendJSON(res, 400, { ok: false, message: "ID tidak valid." });
    }
    const row = db.prepare("SELECT file FROM penanganan WHERE id = ? AND user_id = ?").get(id, user.id);
    if (!row) return sendJSON(res, 404, { ok: false, message: "Data tidak ditemukan." });

    db.prepare("DELETE FROM penanganan WHERE id = ?").run(id);
    deleteImageFile("penanganan", row.file);
    return sendJSON(res, 200, { ok: true });
  }

  // ---------------------------------------------------------------------------
  // Budaya Positif (per-user, dengan satu foto opsional)
  // ---------------------------------------------------------------------------
  // GET /api/budaya-positif - daftar milik user yang login
  if (url.pathname === "/api/budaya-positif" && req.method === "GET") {
    const user = getSessionUser(req);
    if (!user) return sendJSON(res, 401, { ok: false, message: "Belum masuk." });
    const rows = db
      .prepare("SELECT * FROM budaya_positif WHERE user_id = ? ORDER BY tanggal DESC, id DESC")
      .all(user.id);
    return sendJSON(res, 200, { ok: true, data: rows });
  }

  // POST /api/budaya-positif - tambah baru
  if (url.pathname === "/api/budaya-positif" && req.method === "POST") {
    const user = getSessionUser(req);
    if (!user) return sendJSON(res, 401, { ok: false, message: "Belum masuk." });

    const body = await readBody(req, 16 * 1024 * 1024);
    if (!body || typeof body !== "object") {
      return sendJSON(res, 400, { ok: false, message: "Data tidak valid." });
    }

    const parsed = parseBudayaPositif(body);
    if (Object.keys(parsed.fieldErrors).length) {
      return sendJSON(res, 400, { ok: false, fieldErrors: parsed.fieldErrors, message: "Periksa kembali isian Anda." });
    }

    // Foto wajib diunggah
    if (!body.image) {
      return sendJSON(res, 400, { ok: false, fieldErrors: { foto: "Foto wajib diunggah." }, message: "Foto wajib diunggah." });
    }
    const saved = saveImageData(body.image, "budaya_positif");
    if (!saved.ok) return sendJSON(res, 400, { ok: false, message: saved.message });
    const file = saved.file;

    const info = db
      .prepare("INSERT INTO budaya_positif (user_id, tanggal, kelas, angkatan, kegiatan, keterangan, file) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(user.id, parsed.tanggal, parsed.kelas, parsed.angkatan, parsed.kegiatan, parsed.keterangan, file);

    const created = db.prepare("SELECT * FROM budaya_positif WHERE id = ?").get(info.lastInsertRowid);
    return sendJSON(res, 201, { ok: true, data: created });
  }

  // PUT /api/budaya-positif/:id - ubah milik user yang login
  if (url.pathname.startsWith("/api/budaya-positif/") && req.method === "PUT") {
    const user = getSessionUser(req);
    if (!user) return sendJSON(res, 401, { ok: false, message: "Belum masuk." });

    const id = Number(url.pathname.split("/")[3]);
    if (!Number.isInteger(id) || id <= 0) {
      return sendJSON(res, 400, { ok: false, message: "ID tidak valid." });
    }
    const existing = db.prepare("SELECT * FROM budaya_positif WHERE id = ? AND user_id = ?").get(id, user.id);
    if (!existing) return sendJSON(res, 404, { ok: false, message: "Data tidak ditemukan." });

    const body = await readBody(req, 16 * 1024 * 1024);
    if (!body || typeof body !== "object") {
      return sendJSON(res, 400, { ok: false, message: "Data tidak valid." });
    }

    const parsed = parseBudayaPositif(body);
    if (Object.keys(parsed.fieldErrors).length) {
      return sendJSON(res, 400, { ok: false, fieldErrors: parsed.fieldErrors, message: "Periksa kembali isian Anda." });
    }

    let file = existing.file;
    if (body.image) {
      const saved = saveImageData(body.image, "budaya_positif");
      if (!saved.ok) return sendJSON(res, 400, { ok: false, message: saved.message });
      deleteImageFile("budaya_positif", existing.file);
      file = saved.file;
    }
    // Foto wajib: hasil akhir harus tetap memiliki foto
    if (!file) {
      return sendJSON(res, 400, { ok: false, fieldErrors: { foto: "Foto wajib diunggah." }, message: "Foto wajib diunggah." });
    }

    db.prepare(
      "UPDATE budaya_positif SET tanggal = ?, kelas = ?, angkatan = ?, kegiatan = ?, keterangan = ?, file = ? WHERE id = ? AND user_id = ?"
    ).run(parsed.tanggal, parsed.kelas, parsed.angkatan, parsed.kegiatan, parsed.keterangan, file, id, user.id);

    const updated = db.prepare("SELECT * FROM budaya_positif WHERE id = ? AND user_id = ?").get(id, user.id);
    return sendJSON(res, 200, { ok: true, data: updated });
  }

  // DELETE /api/budaya-positif/:id - hapus (baris + berkas foto)
  if (url.pathname.startsWith("/api/budaya-positif/") && req.method === "DELETE") {
    const user = getSessionUser(req);
    if (!user) return sendJSON(res, 401, { ok: false, message: "Belum masuk." });

    const id = Number(url.pathname.split("/")[3]);
    if (!Number.isInteger(id) || id <= 0) {
      return sendJSON(res, 400, { ok: false, message: "ID tidak valid." });
    }
    const row = db.prepare("SELECT file FROM budaya_positif WHERE id = ? AND user_id = ?").get(id, user.id);
    if (!row) return sendJSON(res, 404, { ok: false, message: "Data tidak ditemukan." });

    db.prepare("DELETE FROM budaya_positif WHERE id = ?").run(id);
    deleteImageFile("budaya_positif", row.file);
    return sendJSON(res, 200, { ok: true });
  }

  // ---------------------------------------------------------------------------
  // Nilai (per-user)
  // ---------------------------------------------------------------------------
  // GET /api/nilai - daftar milik user yang login
  if (url.pathname === "/api/nilai" && req.method === "GET") {
    const user = getSessionUser(req);
    if (!user) return sendJSON(res, 401, { ok: false, message: "Belum masuk." });
    const rows = db
      .prepare("SELECT * FROM nilai WHERE user_id = ? ORDER BY tanggal DESC, id DESC")
      .all(user.id);
    return sendJSON(res, 200, { ok: true, data: rows });
  }

  // POST /api/nilai - tambah baru
  if (url.pathname === "/api/nilai" && req.method === "POST") {
    const user = getSessionUser(req);
    if (!user) return sendJSON(res, 401, { ok: false, message: "Belum masuk." });

    const body = await readBody(req);
    if (!body || typeof body !== "object") {
      return sendJSON(res, 400, { ok: false, message: "Data tidak valid." });
    }
    const parsed = parseNilai(body);
    if (Object.keys(parsed.fieldErrors).length) {
      return sendJSON(res, 400, { ok: false, fieldErrors: parsed.fieldErrors, message: "Periksa kembali isian Anda." });
    }

    const info = db
      .prepare("INSERT INTO nilai (user_id, tanggal, kelas, mapel, materi, jenis, terisi, rata_rata, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(user.id, parsed.tanggal, parsed.kelas, parsed.mapel, parsed.materi, parsed.jenis, parsed.terisi, parsed.rata_rata, JSON.stringify(parsed.detail));

    const created = db.prepare("SELECT * FROM nilai WHERE id = ?").get(info.lastInsertRowid);
    return sendJSON(res, 201, { ok: true, data: created });
  }

  // PUT /api/nilai/:id - ubah milik user yang login
  if (url.pathname.startsWith("/api/nilai/") && req.method === "PUT") {
    const user = getSessionUser(req);
    if (!user) return sendJSON(res, 401, { ok: false, message: "Belum masuk." });

    const id = Number(url.pathname.split("/")[3]);
    if (!Number.isInteger(id) || id <= 0) {
      return sendJSON(res, 400, { ok: false, message: "ID tidak valid." });
    }
    if (!db.prepare("SELECT id FROM nilai WHERE id = ? AND user_id = ?").get(id, user.id)) {
      return sendJSON(res, 404, { ok: false, message: "Data tidak ditemukan." });
    }

    const body = await readBody(req);
    if (!body || typeof body !== "object") {
      return sendJSON(res, 400, { ok: false, message: "Data tidak valid." });
    }
    const parsed = parseNilai(body);
    if (Object.keys(parsed.fieldErrors).length) {
      return sendJSON(res, 400, { ok: false, fieldErrors: parsed.fieldErrors, message: "Periksa kembali isian Anda." });
    }

    db.prepare(
      "UPDATE nilai SET tanggal = ?, kelas = ?, mapel = ?, materi = ?, jenis = ?, terisi = ?, rata_rata = ?, detail = ? WHERE id = ? AND user_id = ?"
    ).run(parsed.tanggal, parsed.kelas, parsed.mapel, parsed.materi, parsed.jenis, parsed.terisi, parsed.rata_rata, JSON.stringify(parsed.detail), id, user.id);

    const updated = db.prepare("SELECT * FROM nilai WHERE id = ? AND user_id = ?").get(id, user.id);
    return sendJSON(res, 200, { ok: true, data: updated });
  }

  // DELETE /api/nilai/:id - hapus milik user yang login
  if (url.pathname.startsWith("/api/nilai/") && req.method === "DELETE") {
    const user = getSessionUser(req);
    if (!user) return sendJSON(res, 401, { ok: false, message: "Belum masuk." });

    const id = Number(url.pathname.split("/")[3]);
    if (!Number.isInteger(id) || id <= 0) {
      return sendJSON(res, 400, { ok: false, message: "ID tidak valid." });
    }
    const info = db.prepare("DELETE FROM nilai WHERE id = ? AND user_id = ?").run(id, user.id);
    if (info.changes === 0) {
      return sendJSON(res, 404, { ok: false, message: "Data tidak ditemukan." });
    }
    return sendJSON(res, 200, { ok: true });
  }

  // POST /api/siswa - tambah siswa baru
  if (url.pathname === "/api/siswa" && req.method === "POST") {
    if (!getSessionUser(req)) return sendJSON(res, 401, { ok: false, message: "Belum masuk." });

    const body = await readBody(req);
    if (!body || typeof body !== "object") {
      return sendJSON(res, 400, { ok: false, message: "Data tidak valid." });
    }

    const parsed = parseSiswa(body);
    // NIS tidak boleh sama dengan data yang sudah ada (NISN boleh duplikat)
    if (!parsed.fieldErrors.nis && db.prepare("SELECT id FROM siswa WHERE nis = ?").get(parsed.nis)) {
      parsed.fieldErrors.nis = "NIS sudah digunakan.";
    }
    if (Object.keys(parsed.fieldErrors).length) {
      return sendJSON(res, 400, { ok: false, fieldErrors: parsed.fieldErrors, message: "Periksa kembali isian Anda." });
    }

    const info = db
      .prepare(
        `INSERT INTO siswa (tahun, nis, nisn, nama, jk, kelas, tempat_lahir, tanggal_lahir, agama, alamat, nama_ayah, nama_ibu)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(parsed.tahun, parsed.nis, parsed.nisn, parsed.nama, parsed.jk, parsed.kelas,
           parsed.tempat_lahir, parsed.tanggal_lahir, parsed.agama, parsed.alamat, parsed.nama_ayah, parsed.nama_ibu);

    const created = db.prepare("SELECT * FROM siswa WHERE id = ?").get(info.lastInsertRowid);
    return sendJSON(res, 201, { ok: true, data: created });
  }

  // PUT /api/siswa/:id - ubah data siswa
  if (url.pathname.startsWith("/api/siswa/") && req.method === "PUT") {
    if (!getSessionUser(req)) return sendJSON(res, 401, { ok: false, message: "Belum masuk." });

    const id = Number(url.pathname.split("/")[3]);
    if (!Number.isInteger(id) || id <= 0) {
      return sendJSON(res, 400, { ok: false, message: "ID tidak valid." });
    }
    if (!db.prepare("SELECT id FROM siswa WHERE id = ?").get(id)) {
      return sendJSON(res, 404, { ok: false, message: "Data siswa tidak ditemukan." });
    }

    const body = await readBody(req);
    if (!body || typeof body !== "object") {
      return sendJSON(res, 400, { ok: false, message: "Data tidak valid." });
    }

    const parsed = parseSiswa(body);
    // NIS tidak boleh sama dengan siswa lain (kecuali dirinya sendiri)
    if (!parsed.fieldErrors.nis && db.prepare("SELECT id FROM siswa WHERE nis = ? AND id != ?").get(parsed.nis, id)) {
      parsed.fieldErrors.nis = "NIS sudah digunakan.";
    }
    if (Object.keys(parsed.fieldErrors).length) {
      return sendJSON(res, 400, { ok: false, fieldErrors: parsed.fieldErrors, message: "Periksa kembali isian Anda." });
    }

    db.prepare(
      `UPDATE siswa
       SET tahun = ?, nis = ?, nisn = ?, nama = ?, jk = ?, kelas = ?, tempat_lahir = ?, tanggal_lahir = ?, agama = ?, alamat = ?, nama_ayah = ?, nama_ibu = ?
       WHERE id = ?`
    ).run(parsed.tahun, parsed.nis, parsed.nisn, parsed.nama, parsed.jk, parsed.kelas,
          parsed.tempat_lahir, parsed.tanggal_lahir, parsed.agama, parsed.alamat, parsed.nama_ayah, parsed.nama_ibu, id);

    const updated = db.prepare("SELECT * FROM siswa WHERE id = ?").get(id);
    return sendJSON(res, 200, { ok: true, data: updated });
  }

  // DELETE /api/siswa/:id - hapus data siswa
  if (url.pathname.startsWith("/api/siswa/") && req.method === "DELETE") {
    if (!getSessionUser(req)) return sendJSON(res, 401, { ok: false, message: "Belum masuk." });

    const id = Number(url.pathname.split("/")[3]);
    if (!Number.isInteger(id) || id <= 0) {
      return sendJSON(res, 400, { ok: false, message: "ID tidak valid." });
    }
    const info = db.prepare("DELETE FROM siswa WHERE id = ?").run(id);
    if (info.changes === 0) {
      return sendJSON(res, 404, { ok: false, message: "Data siswa tidak ditemukan." });
    }
    return sendJSON(res, 200, { ok: true });
  }

  // POST /api/siswa/import - impor banyak siswa sekaligus dari CSV (batch)
  if (url.pathname === "/api/siswa/import" && req.method === "POST") {
    if (!getSessionUser(req)) return sendJSON(res, 401, { ok: false, message: "Belum masuk." });

    const body = await readBody(req);
    if (!body || !Array.isArray(body.rows)) {
      return sendJSON(res, 400, { ok: false, message: "Data tidak valid." });
    }

    const insert = db.prepare(
      `INSERT INTO siswa (tahun, nis, nisn, nama, jk, kelas, tempat_lahir, tanggal_lahir, agama, alamat, nama_ayah, nama_ibu)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    // NIS yang sudah ada di database (baris ini akan dilewati) + NIS dalam batch
    const existingNis = new Set(db.prepare("SELECT nis FROM siswa").all().map((r) => r.nis));
    const batchNis = new Set();

    const errors = [];
    let imported = 0;
    let skipped = 0;

    db.exec("BEGIN");
    try {
      for (let i = 0; i < body.rows.length; i++) {
        const row = body.rows[i];
        const lineNo = i + 2; // baris ke-2 dst (baris 1 = header)
        const parsed = parseSiswa(row);

        // NIS yang sudah ada di database: lewati (bukan error) agar re-import aman
        if (!parsed.fieldErrors.nis && existingNis.has(parsed.nis)) {
          skipped++;
          continue;
        }
        // NIS duplikat di dalam file yang sama: tetap dianggap error
        if (!parsed.fieldErrors.nis) {
          if (batchNis.has(parsed.nis)) parsed.fieldErrors.nis = "NIS duplikat dalam file.";
          else batchNis.add(parsed.nis);
        }

        if (Object.keys(parsed.fieldErrors).length) {
          errors.push({ row: lineNo, fieldErrors: parsed.fieldErrors });
          continue;
        }

        insert.run(parsed.tahun, parsed.nis, parsed.nisn, parsed.nama, parsed.jk, parsed.kelas,
                   parsed.tempat_lahir, parsed.tanggal_lahir, parsed.agama, parsed.alamat, parsed.nama_ayah, parsed.nama_ibu);
        imported++;
      }
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      return sendJSON(res, 500, { ok: false, message: "Gagal mengimpor: " + err.message });
    }

    return sendJSON(res, 200, { ok: true, imported, skipped, errors });
  }

  // GET /api/users - daftar semua user (khusus administrator)
  if (url.pathname === "/api/users" && req.method === "GET") {
    const user = getSessionUser(req);
    if (!user) return sendJSON(res, 401, { ok: false, message: "Belum masuk." });
    if (user.role !== "administrator") return sendJSON(res, 403, { ok: false, message: "Hanya administrator." });
    const rows = db
      .prepare("SELECT id, name, email, role, created_at FROM users ORDER BY id ASC")
      .all();
    return sendJSON(res, 200, { ok: true, data: rows });
  }

  // POST /api/users - tambah user baru (khusus administrator)
  if (url.pathname === "/api/users" && req.method === "POST") {
    const user = getSessionUser(req);
    if (!user) return sendJSON(res, 401, { ok: false, message: "Belum masuk." });
    if (user.role !== "administrator") return sendJSON(res, 403, { ok: false, message: "Hanya administrator." });

    const body = await readBody(req);
    if (!body || typeof body !== "object") {
      return sendJSON(res, 400, { ok: false, message: "Data tidak valid." });
    }

    const name = String(body.name || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    const role = String(body.role || "guru").trim().toLowerCase();

    const fieldErrors = {};
    if (!name || name.length > 100) fieldErrors.name = "Nama wajib diisi, maks 100 karakter.";
    if (!EMAIL_RE.test(email)) fieldErrors.email = "Format email tidak valid.";
    if (password.length < 6) fieldErrors.password = "Kata sandi minimal 6 karakter.";
    if (!["administrator", "guru"].includes(role)) fieldErrors.role = "Role harus 'administrator' atau 'guru'.";
    if (!fieldErrors.email && db.prepare("SELECT id FROM users WHERE email = ?").get(email)) {
      fieldErrors.email = "Email sudah digunakan.";
    }
    if (Object.keys(fieldErrors).length) {
      return sendJSON(res, 400, { ok: false, fieldErrors, message: "Periksa kembali isian Anda." });
    }

    const info = db
      .prepare("INSERT INTO users (email, name, password_hash, role) VALUES (?, ?, ?, ?)")
      .run(email, name, hashPassword(password), role);

    const created = db.prepare("SELECT id, name, email, role, created_at FROM users WHERE id = ?").get(info.lastInsertRowid);
    return sendJSON(res, 201, { ok: true, data: created });
  }

  // PUT /api/users/:id - ubah user (khusus administrator), termasuk kata sandi
  if (url.pathname.startsWith("/api/users/") && req.method === "PUT") {
    const user = getSessionUser(req);
    if (!user) return sendJSON(res, 401, { ok: false, message: "Belum masuk." });
    if (user.role !== "administrator") return sendJSON(res, 403, { ok: false, message: "Hanya administrator." });

    const id = Number(url.pathname.split("/")[3]);
    if (!Number.isInteger(id) || id <= 0) {
      return sendJSON(res, 400, { ok: false, message: "ID tidak valid." });
    }
    const existing = db.prepare("SELECT * FROM users WHERE id = ?").get(id);
    if (!existing) return sendJSON(res, 404, { ok: false, message: "User tidak ditemukan." });

    const body = await readBody(req);
    if (!body || typeof body !== "object") {
      return sendJSON(res, 400, { ok: false, message: "Data tidak valid." });
    }

    const name = String(body.name || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const role = String(body.role || existing.role).trim().toLowerCase();
    const password = String(body.password || ""); // kosong = tidak diubah

    const fieldErrors = {};
    if (!name || name.length > 100) fieldErrors.name = "Nama wajib diisi, maks 100 karakter.";
    if (!EMAIL_RE.test(email)) fieldErrors.email = "Format email tidak valid.";
    if (!["administrator", "guru"].includes(role)) fieldErrors.role = "Role harus 'administrator' atau 'guru'.";
    if (!fieldErrors.email && db.prepare("SELECT id FROM users WHERE email = ? AND id != ?").get(email, id)) {
      fieldErrors.email = "Email sudah digunakan.";
    }
    if (password && password.length < 6) fieldErrors.password = "Kata sandi minimal 6 karakter.";
    if (Object.keys(fieldErrors).length) {
      return sendJSON(res, 400, { ok: false, fieldErrors, message: "Periksa kembali isian Anda." });
    }

    if (password) {
      db.prepare("UPDATE users SET name = ?, email = ?, role = ?, password_hash = ? WHERE id = ?")
        .run(name, email, role, hashPassword(password), id);
    } else {
      db.prepare("UPDATE users SET name = ?, email = ?, role = ? WHERE id = ?")
        .run(name, email, role, id);
    }

    const updated = db.prepare("SELECT id, name, email, role, created_at FROM users WHERE id = ?").get(id);
    return sendJSON(res, 200, { ok: true, data: updated });
  }

  // DELETE /api/users/:id - hapus user (khusus administrator)
  if (url.pathname.startsWith("/api/users/") && req.method === "DELETE") {
    const user = getSessionUser(req);
    if (!user) return sendJSON(res, 401, { ok: false, message: "Belum masuk." });
    if (user.role !== "administrator") return sendJSON(res, 403, { ok: false, message: "Hanya administrator." });

    const id = Number(url.pathname.split("/")[3]);
    if (!Number.isInteger(id) || id <= 0) {
      return sendJSON(res, 400, { ok: false, message: "ID tidak valid." });
    }
    if (id === user.id) {
      return sendJSON(res, 400, { ok: false, message: "Tidak dapat menghapus akun sendiri." });
    }
    const target = db.prepare("SELECT id, role FROM users WHERE id = ?").get(id);
    if (!target) return sendJSON(res, 404, { ok: false, message: "User tidak ditemukan." });

    // Jangan biarkan sistem tanpa administrator sama sekali
    if (target.role === "administrator") {
      const adminCount = db.prepare("SELECT COUNT(*) n FROM users WHERE role = 'administrator'").get().n;
      if (adminCount <= 1) {
        return sendJSON(res, 400, { ok: false, message: "Tidak dapat menghapus administrator terakhir." });
      }
    }

    // Hapus data milik user terlebih dahulu, lalu user (sesi ikut terhapus via CASCADE)
    db.prepare("DELETE FROM jurnal WHERE user_id = ?").run(id);
    db.prepare("DELETE FROM users WHERE id = ?").run(id);
    return sendJSON(res, 200, { ok: true });
  }

  // POST /api/logout
  if (url.pathname === "/api/logout" && req.method === "POST") {
    clearSession(req, res);
    return sendJSON(res, 200, { ok: true });
  }

  sendJSON(res, 404, { ok: false, message: "Endpoint tidak ditemukan." });
}

function handleStatic(req, res, url) {
  let pathname = decodeURIComponent(url.pathname);

  if (pathname === "/") pathname = "/index.html";

  // Lindungi halaman yang butuh login
  if (pathname === "/dashboard.html") {
    if (!getSessionUser(req)) {
      res.writeHead(302, { Location: "/" });
      res.end();
      return;
    }
  }

  // File unggahan (foto) hanya boleh diakses setelah login
  if (pathname.startsWith("/uploads/")) {
    if (!getSessionUser(req)) {
      res.writeHead(401, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("401 Unauthorized");
      return;
    }
  }

  const filePath = path.normalize(path.join(ROOT, pathname));

  // Cegah path traversal
  if (!filePath.startsWith(path.normalize(ROOT + path.sep)) && filePath !== path.normalize(ROOT)) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("403 Forbidden");
    return;
  }

  const ext = path.extname(filePath).toLowerCase();

  // Tolak berkas/kode sumber server dan folder internal
  const relPath = path.relative(path.normalize(ROOT), filePath).replace(/\\/g, "/");
  const firstSeg = relPath.split("/")[0];
  if (BLOCKED_PATHS.has(relPath) || BLOCKED_PATHS.has(firstSeg) || relPath.startsWith("data/")) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("403 Forbidden");
    return;
  }

  if (!STATIC_EXTENSIONS.has(ext)) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("403 Forbidden");
    return;
  }

  sendFile(res, filePath);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);

  // Header keamanan dasar
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer-when-downgrade");

  if (url.pathname.startsWith("/api/")) {
    try {
      await handleAPI(req, res, url);
    } catch (err) {
      console.error("API error:", err);
      sendJSON(res, 500, { ok: false, message: "Terjadi kesalahan server." });
    }
    return;
  }

  handleStatic(req, res, url);
});

server.listen(PORT, HOST, () => {
  console.log(`Server berjalan di http://${HOST || "localhost"}:${PORT}`);
  const n = db.prepare("SELECT COUNT(*) AS n FROM users").get().n;
  console.log(`Pengguna terdaftar: ${n}. Login: http://${HOST || "localhost"}:${PORT}`);
});

module.exports = { server, hashPassword, verifyPassword };

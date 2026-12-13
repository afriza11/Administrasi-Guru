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
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
      if (data.length > 1e6) {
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
  const jam = String(body.jam || "").trim();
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

  const fieldErrors = {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) fieldErrors.tanggal = "Tanggal wajib diisi (format YYYY-MM-DD).";
  if (!/^\d{2}:\d{2}$/.test(jam)) fieldErrors.jam = "Jam wajib diisi (format HH:MM).";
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
    tanggal, jam, kelas, mapel, materi,
    hadir, sakit, izin, alpa,
    tugas, evaluasi, keterangan,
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
      .prepare("SELECT * FROM jurnal WHERE user_id = ? ORDER BY tanggal DESC, jam DESC, id DESC")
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
        `INSERT INTO jurnal (user_id, tanggal, jam, kelas, mapel, materi, hadir, sakit, izin, alpa, tugas, evaluasi, keterangan)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(user.id, parsed.tanggal, parsed.jam, parsed.kelas, parsed.mapel, parsed.materi,
           parsed.hadir, parsed.sakit, parsed.izin, parsed.alpa, parsed.tugas, parsed.evaluasi, parsed.keterangan);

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
       SET tanggal = ?, jam = ?, kelas = ?, mapel = ?, materi = ?, hadir = ?, sakit = ?, izin = ?, alpa = ?, tugas = ?, evaluasi = ?, keterangan = ?
       WHERE id = ? AND user_id = ?`
    ).run(parsed.tanggal, parsed.jam, parsed.kelas, parsed.mapel, parsed.materi,
          parsed.hadir, parsed.sakit, parsed.izin, parsed.alpa, parsed.tugas, parsed.evaluasi, parsed.keterangan, id, user.id);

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

    // Kumpulan NIS yang sudah ada di database + dalam batch yang sama
    const seenNis = new Set(db.prepare("SELECT nis FROM siswa").all().map((r) => r.nis));

    const errors = [];
    let imported = 0;

    db.exec("BEGIN");
    try {
      for (let i = 0; i < body.rows.length; i++) {
        const row = body.rows[i];
        const lineNo = i + 2; // baris ke-2 dst (baris 1 = header)
        const parsed = parseSiswa(row);

        // NIS tidak boleh sama dengan yang sudah ada atau antar baris batch
        if (!parsed.fieldErrors.nis) {
          if (seenNis.has(parsed.nis)) parsed.fieldErrors.nis = "NIS sudah digunakan.";
          else seenNis.add(parsed.nis);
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

    return sendJSON(res, 200, { ok: true, imported, errors });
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

server.listen(PORT, () => {
  console.log(`Server berjalan di http://localhost:${PORT}`);
  const n = db.prepare("SELECT COUNT(*) AS n FROM users").get().n;
  console.log(`Pengguna terdaftar: ${n}. Login: http://localhost:${PORT}`);
});

module.exports = { server, hashPassword, verifyPassword };

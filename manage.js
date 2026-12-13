/**
 * manage.js - Alat kelola pengguna login dari terminal.
 *
 * Pemakaian:
 *   node manage.js list
 *   node manage.js add    <email> <nama> <password>
 *   node manage.js edit   <email> <namaBaru>
 *   node manage.js passwd <email> <passwordBaru>
 *   node manage.js delete <email>
 *   node manage.js force-logout <email>
 *   node manage.js show   <email>
 */
"use strict";

const crypto = require("node:crypto");
const readline = require("node:readline/promises");
const db = require("./db");

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto
    .scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 })
    .toString("hex");
  return `scrypt$16384$${salt}$${hash}`;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function getUser(email) {
  return db.prepare("SELECT * FROM users WHERE email = ?").get(email);
}

function list() {
  const rows = db
    .prepare(
      `SELECT u.id, u.email, u.name, u.role, u.created_at,
              (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id) AS sesi_aktif
       FROM users u ORDER BY u.id`
    )
    .all();
  if (!rows.length) {
    console.log("Belum ada pengguna.");
    return;
  }
  console.table(rows);
  console.log("Total:", rows.length);
}

const VALID_ROLES = ["user", "operator", "administrator"];

function add(email, name, password, role) {
  if (!EMAIL_RE.test(email)) throw new Error("Format email tidak valid.");
  if (!name) throw new Error("Nama wajib diisi.");
  if (!password || password.length < 6) throw new Error("Kata sandi minimal 6 karakter.");
  role = role || "user";
  if (!VALID_ROLES.includes(role)) throw new Error(`Role harus salah satu dari: ${VALID_ROLES.join(", ")}`);
  if (getUser(email)) throw new Error(`Email sudah terdaftar: ${email}`);

  db.prepare("INSERT INTO users (email, name, password_hash, role) VALUES (?, ?, ?, ?)")
    .run(email, name, hashPassword(password), role);
  console.log(`Ditambahkan: ${email} (${name}) - role: ${role}`);
}

function edit(email, newName) {
  if (!newName) throw new Error("Nama baru wajib diisi.");
  const user = getUser(email);
  if (!user) throw new Error(`Pengguna tidak ditemukan: ${email}`);

  db.prepare("UPDATE users SET name = ? WHERE id = ?").run(newName, user.id);
  console.log(`Nama ${email} diubah menjadi "${newName}".`);
}

function setRole(email, role) {
  if (!VALID_ROLES.includes(role)) throw new Error(`Role harus salah satu dari: ${VALID_ROLES.join(", ")}`);
  const user = getUser(email);
  if (!user) throw new Error(`Pengguna tidak ditemukan: ${email}`);

  db.prepare("UPDATE users SET role = ? WHERE id = ?").run(role, user.id);
  console.log(`Role ${email} diubah menjadi "${role}".`);
}

function passwd(email, newPassword) {
  if (!newPassword || newPassword.length < 6) throw new Error("Kata sandi minimal 6 karakter.");
  const user = getUser(email);
  if (!user) throw new Error(`Pengguna tidak ditemukan: ${email}`);

  db.prepare("UPDATE users SET password_hash = ? WHERE id = ?")
    .run(hashPassword(newPassword), user.id);
  // Paksa semua sesi lama berakhir
  db.prepare("DELETE FROM sessions WHERE user_id = ?").run(user.id);
  console.log(`Kata sandi ${email} diperbarui. Semua sesi lama diakhiri.`);
}

function delete_(email) {
  const user = getUser(email);
  if (!user) throw new Error(`Pengguna tidak ditemukan: ${email}`);

  db.prepare("DELETE FROM users WHERE id = ?").run(user.id);
  console.log(`Pengguna ${email} dihapus.`);
}

function forceLogout(email) {
  const user = getUser(email);
  if (!user) throw new Error(`Pengguna tidak ditemukan: ${email}`);

  const info = db.prepare("DELETE FROM sessions WHERE user_id = ?").run(user.id);
  console.log(`Mengakhiri ${info.changes} sesi untuk ${email}.`);
}

function show(email) {
  const user = db
    .prepare("SELECT id, email, name, role, created_at FROM users WHERE email = ?")
    .get(email);
  if (!user) throw new Error(`Pengguna tidak ditemukan: ${email}`);
  console.log(user);
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);

  try {
    switch (cmd) {
      case "list":
        list();
        break;

      case "add":
        if (args.length < 3) throw new Error("Pemakaian: node manage.js add <email> <nama> <password> [role]");
        add(...args.slice(0, 4));
        break;

      case "edit":
        if (args.length < 2) throw new Error("Pemakaian: node manage.js edit <email> <namaBaru>");
        edit(...args.slice(0, 2));
        break;

      case "role":
        if (args.length < 2) throw new Error("Pemakaian: node manage.js role <email> <roleBaru>");
        setRole(...args.slice(0, 2));
        break;

      case "passwd":
        if (args.length < 2) throw new Error("Pemakaian: node manage.js passwd <email> <passwordBaru>");
        passwd(...args.slice(0, 2));
        break;

      case "delete":
        if (args.length < 1) throw new Error("Pemakaian: node manage.js delete <email>");
        // Konfirmasi sebelum menghapus
        {
          const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
          const ans = await rl.question(`Yakin hapus ${args[0]}? (ya/tidak): `);
          rl.close();
          if (ans.trim().toLowerCase() !== "ya") {
            console.log("Dibatalkan.");
            return;
          }
        }
        delete_(args[0]);
        break;

      case "force-logout":
        if (args.length < 1) throw new Error("Pemakaian: node manage.js force-logout <email>");
        forceLogout(args[0]);
        break;

      case "show":
        if (args.length < 1) throw new Error("Pemakaian: node manage.js show <email>");
        show(args[0]);
        break;

      default:
        console.log(
          [
            "Perintah yang tersedia:",
            "  node manage.js list                     - daftar semua pengguna",
            "  node manage.js add <email> <nama> <pwd> [role] - tambah pengguna baru",
            "  node manage.js edit <email> <namaBaru>  - ubah nama",
            "  node manage.js role <email> <roleBaru>  - ubah role (user/operator/administrator)",
            "  node manage.js passwd <email> <pwdBaru> - ubah kata sandi",
            "  node manage.js delete <email>           - hapus pengguna",
            "  node manage.js force-logout <email>     - akhiri semua sesi",
            "  node manage.js show <email>             - detail satu pengguna",
          ].join("\n")
        );
    }
  } catch (err) {
    console.error("Error:", err.message);
    process.exitCode = 1;
  }
}

main();

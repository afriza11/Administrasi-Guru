/**
 * seed.js - Mengisi akun demo ke database.
 * Jalankan: node seed.js
 */
"use strict";

const crypto = require("node:crypto");
const db = require("./db");

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto
    .scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 })
    .toString("hex");
  return `scrypt$16384$${salt}$${hash}`;
}

const users = [
  { email: "admin@example.com", name: "Administrator", password: "Admin123", role: "administrator" },
  { email: "operator@example.com", name: "Operator ICT", password: "Operator123", role: "guru" },
];

const insert = db.prepare(
  "INSERT INTO users (email, name, password_hash, role) VALUES (?, ?, ?, ?)"
);
const exists = db.prepare("SELECT id FROM users WHERE email = ?");

for (const u of users) {
  if (exists.get(u.email)) {
    console.log(`Lewati (sudah ada): ${u.email}`);
    continue;
  }
  insert.run(u.email, u.name, hashPassword(u.password), u.role);
  console.log(`Dibuat: ${u.email} / ${u.password} (${u.role})`);
}

console.log("Selesai. Total pengguna:", db.prepare("SELECT COUNT(*) AS n FROM users").get().n);

"use strict";
const fs = require("node:fs");
const path = require("node:path");

const TSV = path.join(__dirname, "..", "data", "siswa_raw.tsv");
const OUT = path.join(__dirname, "..", "data", "siswa_master.csv");

const HEADERS = [
  "Tahun", "NIS", "NISN", "Nama Siswa", "L/P", "Kelas",
  "Tempat Lahir", "Tanggal Lahir", "Agama", "Alamat", "Nama Ayah", "Nama Ibu",
];

// Konversi tanggal M/D/YYYY -> YYYY-MM-DD
function convDate(s) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(s || "").trim());
  if (!m) return String(s || "").trim();
  const mo = parseInt(m[1], 10);
  const d = parseInt(m[2], 10);
  return `${m[3]}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

// Quote field bila mengandung koma, kutip, atau baris baru
function csvField(v) {
  const s = String(v == null ? "" : v);
  if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

const text = fs.readFileSync(TSV, "utf8");
const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "");

const out = [HEADERS.map(csvField).join(",")];
let badCount = 0;

for (const line of lines) {
  const f = line.split("\t");
  if (f.length !== HEADERS.length) {
    console.error("Baris dengan jumlah kolom tidak sesuai:", f.length, "->", line.slice(0, 40));
    badCount++;
    continue;
  }
  // urutan: Tahun, NIS, NISN, Nama, L/P, Kelas, Tempat, Tanggal, Agama, Alamat, Ayah, Ibu
  const [tahun, nis, nisn, nama, jk, kelas, tempat, tanggal, agama, alamat, ayah, ibu] = f;
  out.push(
    [tahun, nis, nisn, nama, jk, kelas, tempat, convDate(tanggal), agama, alamat, ayah, ibu]
      .map(csvField)
      .join(",")
  );
}

fs.writeFileSync(OUT, out.join("\n"), "utf8");
console.log("Baris data:", lines.length);
console.log("Baris bermasalah (dilewati):", badCount);
console.log("Total baris CSV (termasuk header):", out.length);
console.log("Output:", OUT);

//! db.rs - Pengaturan database SQLite (port dari db.js).
//! Skema dan migrasi dijalankan otomatis saat database dibuka.

use rusqlite::{Connection, Result};
use std::path::Path;

/// Buka database di `path`, aktifkan WAL + foreign keys, lalu jalankan skema/migrasi.
pub fn open(path: &Path) -> Result<Connection> {
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let conn = Connection::open(path)?;
    conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;")?;
    init_schema(&conn)?;
    Ok(conn)
}

fn columns(conn: &Connection, table: &str) -> Result<Vec<String>> {
    let mut stmt = conn.prepare(&format!("PRAGMA table_info({table})"))?;
    let rows = stmt.query_map([], |r| r.get::<_, String>(1))?;
    rows.collect()
}

pub fn init_schema(conn: &Connection) -> Result<()> {
    // Tabel pengguna
    conn.execute_batch(
        r#"
        CREATE TABLE IF NOT EXISTS users (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          email TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'guru',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        "#,
    )?;

    // Migrasi: tambahkan kolom role bila database lama belum memilikinya
    if !columns(conn, "users")?.iter().any(|c| c == "role") {
        conn.execute_batch("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'guru'")?;
    }

    // Normalisasi role: hanya 'administrator' dan 'guru' yang sah.
    conn.execute_batch(
        "UPDATE users SET role = 'guru' WHERE role NOT IN ('administrator', 'guru')",
    )?;

    // Tabel sesi (token login)
    conn.execute_batch(
        r#"
        CREATE TABLE IF NOT EXISTS sessions (
          token_hash TEXT PRIMARY KEY,
          user_id INTEGER NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          expires_at TEXT NOT NULL,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );
        "#,
    )?;

    // Tabel upaya login (batas percobaan / anti brute force)
    conn.execute_batch(
        r#"
        CREATE TABLE IF NOT EXISTS login_attempts (
          ip TEXT PRIMARY KEY,
          count INTEGER NOT NULL DEFAULT 0,
          last_attempt INTEGER NOT NULL
        );
        "#,
    )?;

    // Tabel barang masuk (Terima Barang)
    conn.execute_batch(
        r#"
        CREATE TABLE IF NOT EXISTS terima_barang (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          no_dokumen TEXT,
          nama_barang TEXT NOT NULL,
          jumlah INTEGER NOT NULL DEFAULT 0,
          asal TEXT,
          catatan TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        "#,
    )?;

    // Tabel barang keluar (Kirim Barang)
    conn.execute_batch(
        r#"
        CREATE TABLE IF NOT EXISTS kirim_barang (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          no_dokumen TEXT,
          nama_barang TEXT NOT NULL,
          jumlah INTEGER NOT NULL DEFAULT 0,
          tujuan TEXT,
          catatan TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        "#,
    )?;

    // Tabel dokumen lainnya
    conn.execute_batch(
        r#"
        CREATE TABLE IF NOT EXISTS dokumen (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          jenis TEXT NOT NULL,
          judul TEXT NOT NULL,
          catatan TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        "#,
    )?;

    // Tabel jurnal harian pembelajaran (per user)
    conn.execute_batch(
        r#"
        CREATE TABLE IF NOT EXISTS jurnal (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER,
          tanggal TEXT NOT NULL,
          jam_mulai TEXT NOT NULL,
          jam_selesai TEXT NOT NULL DEFAULT '',
          kelas TEXT NOT NULL,
          mapel TEXT NOT NULL,
          materi TEXT NOT NULL,
          hadir INTEGER NOT NULL DEFAULT 0,
          sakit INTEGER NOT NULL DEFAULT 0,
          izin INTEGER NOT NULL DEFAULT 0,
          alpa INTEGER NOT NULL DEFAULT 0,
          tugas TEXT,
          evaluasi TEXT,
          keterangan TEXT,
          detail TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        "#,
    )?;

    // Migrasi: tambahkan kolom user_id bila database lama belum memilikinya
    if !columns(conn, "jurnal")?.iter().any(|c| c == "user_id") {
        conn.execute_batch("ALTER TABLE jurnal ADD COLUMN user_id INTEGER")?;
    }

    // Migrasi: kolom tunggal `jam` dipecah menjadi `jam_mulai` dan `jam_selesai`
    {
        let cols = columns(conn, "jurnal")?;
        if cols.iter().any(|c| c == "jam") && !cols.iter().any(|c| c == "jam_mulai") {
            conn.execute_batch("ALTER TABLE jurnal RENAME COLUMN jam TO jam_mulai")?;
        }
        if !cols.iter().any(|c| c == "jam_selesai") {
            conn.execute_batch("ALTER TABLE jurnal ADD COLUMN jam_selesai TEXT NOT NULL DEFAULT ''")?;
        }
        // Data lama hanya punya satu jam: isi jam selesai dengan nilai jam mulai.
        conn.execute_batch("UPDATE jurnal SET jam_selesai = jam_mulai WHERE jam_selesai = ''")?;
    }

    // Migrasi: kolom detail (daftar hadir per siswa, JSON)
    if !columns(conn, "jurnal")?.iter().any(|c| c == "detail") {
        conn.execute_batch("ALTER TABLE jurnal ADD COLUMN detail TEXT")?;
    }

    conn.execute_batch("CREATE INDEX IF NOT EXISTS idx_jurnal_user ON jurnal(user_id)")?;

    // Tabel master data mata pelajaran
    conn.execute_batch(
        r#"
        CREATE TABLE IF NOT EXISTS mapel (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          nama TEXT NOT NULL UNIQUE,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        "#,
    )?;

    // Materi per mata pelajaran
    conn.execute_batch(
        r#"
        CREATE TABLE IF NOT EXISTS mapel_materi (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          mapel_id INTEGER NOT NULL,
          nama TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          FOREIGN KEY (mapel_id) REFERENCES mapel(id) ON DELETE CASCADE
        );
        "#,
    )?;
    conn.execute_batch("CREATE INDEX IF NOT EXISTS idx_mapel_materi_mapel ON mapel_materi(mapel_id)")?;

    // Tabel master data siswa (NIS UNIQUE, NISN boleh duplikat)
    conn.execute_batch(
        r#"
        CREATE TABLE IF NOT EXISTS siswa (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          tahun TEXT NOT NULL,
          nis TEXT NOT NULL UNIQUE,
          nisn TEXT NOT NULL,
          nama TEXT NOT NULL,
          jk TEXT NOT NULL,
          kelas TEXT NOT NULL,
          tempat_lahir TEXT,
          tanggal_lahir TEXT,
          agama TEXT,
          alamat TEXT,
          nama_ayah TEXT,
          nama_ibu TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        "#,
    )?;

    // Migrasi: pastikan NIS punya batasan UNIQUE. Bila belum, bangun ulang tabel.
    let has_unique_nis = {
        let mut stmt = conn.prepare("PRAGMA index_list(siswa)")?;
        let mut rows = stmt.query([])?;
        let mut found = false;
        while let Some(row) = rows.next()? {
            let name: String = row.get(1)?;
            let unique: i64 = row.get(2)?;
            if unique != 0 {
                let mut info = conn.prepare(&format!("PRAGMA index_info({name})"))?;
                let cols: Vec<String> = info
                    .query_map([], |r| r.get::<_, String>(2))?
                    .collect::<Result<_>>()?;
                if cols.len() == 1 && cols[0] == "nis" {
                    found = true;
                    break;
                }
            }
        }
        found
    };
    if !has_unique_nis {
        conn.execute_batch(
            r#"
            BEGIN;
            CREATE TABLE siswa_new (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              tahun TEXT NOT NULL,
              nis TEXT NOT NULL UNIQUE,
              nisn TEXT NOT NULL,
              nama TEXT NOT NULL,
              jk TEXT NOT NULL,
              kelas TEXT NOT NULL,
              tempat_lahir TEXT,
              tanggal_lahir TEXT,
              agama TEXT,
              alamat TEXT,
              nama_ayah TEXT,
              nama_ibu TEXT,
              created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            INSERT INTO siswa_new (id, tahun, nis, nisn, nama, jk, kelas, tempat_lahir, tanggal_lahir, agama, alamat, nama_ayah, nama_ibu, created_at)
              SELECT id, tahun, nis, nisn, nama, jk, kelas, tempat_lahir, tanggal_lahir, agama, alamat, nama_ayah, nama_ibu, created_at FROM siswa;
            DROP TABLE siswa;
            ALTER TABLE siswa_new RENAME TO siswa;
            COMMIT;
            "#,
        )?;
    }

    // Tabel foto Kegiatan Belajar Mengajar (galeri Foto KBM)
    conn.execute_batch(
        r#"
        CREATE TABLE IF NOT EXISTS foto_kbm (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER,
          tanggal TEXT,
          kelas TEXT,
          angkatan TEXT,
          mapel TEXT,
          materi TEXT,
          kegiatan TEXT,
          keterangan TEXT,
          file TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_foto_kbm_user ON foto_kbm(user_id);
        "#,
    )?;

    // Tabel penanganan/pembinaan siswa (Guru Wali, per user)
    conn.execute_batch(
        r#"
        CREATE TABLE IF NOT EXISTS penanganan (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER,
          tanggal TEXT NOT NULL,
          siswa_id INTEGER,
          nama TEXT NOT NULL,
          kelas TEXT NOT NULL,
          aspek TEXT,
          permasalahan TEXT NOT NULL,
          arahan TEXT,
          batas_waktu TEXT,
          status TEXT NOT NULL DEFAULT 'Pemantauan',
          koordinasi TEXT,
          keterangan TEXT,
          file TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_penanganan_user ON penanganan(user_id);
        "#,
    )?;

    // Tabel Budaya Positif (per user, satu foto per baris)
    conn.execute_batch(
        r#"
        CREATE TABLE IF NOT EXISTS budaya_positif (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER,
          tanggal TEXT NOT NULL,
          kelas TEXT NOT NULL,
          angkatan TEXT,
          kegiatan TEXT NOT NULL,
          keterangan TEXT,
          file TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_budaya_positif_user ON budaya_positif(user_id);
        "#,
    )?;

    // Tabel Nilai (per user)
    conn.execute_batch(
        r#"
        CREATE TABLE IF NOT EXISTS nilai (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER,
          tanggal TEXT NOT NULL,
          kelas TEXT NOT NULL,
          mapel TEXT NOT NULL,
          materi TEXT,
          jenis TEXT NOT NULL,
          terisi INTEGER NOT NULL DEFAULT 0,
          rata_rata REAL NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_nilai_user ON nilai(user_id);
        "#,
    )?;

    // Migrasi: kolom detail (JSON daftar nilai per siswa)
    if !columns(conn, "nilai")?.iter().any(|c| c == "detail") {
        conn.execute_batch("ALTER TABLE nilai ADD COLUMN detail TEXT")?;
    }

    // Migrasi: kolom materi (foto_kbm, nilai) dan angkatan (foto_kbm, budaya_positif)
    for tabel in ["foto_kbm", "nilai"] {
        if !columns(conn, tabel)?.iter().any(|c| c == "materi") {
            conn.execute_batch(&format!("ALTER TABLE {tabel} ADD COLUMN materi TEXT"))?;
        }
    }
    for tabel in ["foto_kbm", "budaya_positif"] {
        if !columns(conn, tabel)?.iter().any(|c| c == "angkatan") {
            conn.execute_batch(&format!("ALTER TABLE {tabel} ADD COLUMN angkatan TEXT"))?;
        }
    }

    Ok(())
}

/// Jalur database default: `<root>/data/app.db`.
pub fn default_path(root: &Path) -> std::path::PathBuf {
    root.join("data").join("app.db")
}

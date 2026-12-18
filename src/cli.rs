//! cli.rs - Perintah terminal: seed akun demo dan kelola pengguna
//! (pengganti seed.js dan manage.js).

use crate::auth::hash_password;
use crate::db;
use rusqlite::{params, Connection, OptionalExtension};
use std::io::{self, Write};
use std::path::Path;

const NO_PARAMS: () = ();
const VALID_ROLES: [&str; 2] = ["guru", "administrator"];

pub fn open_db() -> Connection {
    let root = std::env::current_dir().unwrap_or_else(|_| Path::new(".").to_path_buf());
    let path = db::default_path(&root);
    db::open(&path).expect("gagal membuka database")
}

fn is_valid_email(s: &str) -> bool {
    if s.chars().any(|c| c.is_whitespace()) {
        return false;
    }
    let parts: Vec<&str> = s.split('@').collect();
    parts.len() == 2
        && !parts[0].is_empty()
        && !parts[1].is_empty()
        && parts[1].rfind('.').map(|i| i > 0 && i < parts[1].len() - 1).unwrap_or(false)
}

fn get_user<'a>(db: &'a Connection, email: &str) -> Option<String> {
    db.query_row("SELECT email FROM users WHERE email = ?", [email], |r| r.get(0))
        .optional()
        .ok()
        .flatten()
}

pub fn seed() {
    let db = open_db();
    let users = [
        ("admin@example.com", "Administrator", "Admin123", "administrator"),
        ("operator@example.com", "Operator ICT", "Operator123", "guru"),
    ];
    for (email, name, password, role) in users {
        if get_user(&db, email).is_some() {
            println!("Lewati (sudah ada): {email}");
            continue;
        }
        match db.execute(
            "INSERT INTO users (email, name, password_hash, role) VALUES (?, ?, ?, ?)",
            params![email, name, hash_password(password), role],
        ) {
            Ok(_) => println!("Dibuat: {email} / {password} ({role})"),
            Err(e) => eprintln!("Gagal membuat {email}: {e}"),
        }
    }
    let n: i64 = db
        .query_row("SELECT COUNT(*) FROM users", NO_PARAMS, |r| r.get(0))
        .unwrap_or(0);
    println!("Selesai. Total pengguna: {n}");
}

pub fn user(args: &[String]) {
    let db = open_db();
    let cmd = args.first().map(String::as_str).unwrap_or("");
    let rest = &args[1..];

    let result: Result<(), String> = match cmd {
        "list" => list(&db),
        "add" => {
            if rest.len() < 3 {
                Err("Pemakaian: aplikasi-guru user add <email> <nama> <password> [role]".into())
            } else {
                add(&db, &rest[0], &rest[1], &rest[2], rest.get(3).map(String::as_str))
            }
        }
        "edit" => {
            if rest.len() < 2 {
                Err("Pemakaian: aplikasi-guru user edit <email> <namaBaru>".into())
            } else {
                edit(&db, &rest[0], &rest[1])
            }
        }
        "role" => {
            if rest.len() < 2 {
                Err("Pemakaian: aplikasi-guru user role <email> <roleBaru>".into())
            } else {
                set_role(&db, &rest[0], &rest[1])
            }
        }
        "passwd" => {
            if rest.len() < 2 {
                Err("Pemakaian: aplikasi-guru user passwd <email> <passwordBaru>".into())
            } else {
                passwd(&db, &rest[0], &rest[1])
            }
        }
        "delete" => {
            if rest.is_empty() {
                Err("Pemakaian: aplikasi-guru user delete <email>".into())
            } else {
                delete(&db, &rest[0])
            }
        }
        "force-logout" => {
            if rest.is_empty() {
                Err("Pemakaian: aplikasi-guru user force-logout <email>".into())
            } else {
                force_logout(&db, &rest[0])
            }
        }
        "show" => {
            if rest.is_empty() {
                Err("Pemakaian: aplikasi-guru user show <email>".into())
            } else {
                show(&db, &rest[0])
            }
        }
        _ => {
            print_help();
            Ok(())
        }
    };

    if let Err(err) = result {
        eprintln!("Error: {err}");
        std::process::exit(1);
    }
}

fn print_help() {
    println!(
        "{}",
        [
            "Perintah yang tersedia:",
            "  aplikasi-guru user list                          - daftar semua pengguna",
            "  aplikasi-guru user add <email> <nama> <pwd> [role] - tambah pengguna baru",
            "  aplikasi-guru user edit <email> <namaBaru>        - ubah nama",
            "  aplikasi-guru user role <email> <roleBaru>        - ubah role (guru/administrator)",
            "  aplikasi-guru user passwd <email> <pwdBaru>       - ubah kata sandi",
            "  aplikasi-guru user delete <email>                 - hapus pengguna",
            "  aplikasi-guru user force-logout <email>           - akhiri semua sesi",
            "  aplikasi-guru user show <email>                   - detail satu pengguna",
        ]
        .join("\n")
    );
}

fn list(db: &Connection) -> Result<(), String> {
    let mut stmt = db
        .prepare(
            "SELECT u.id, u.email, u.name, u.role, u.created_at,
                    (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id) AS sesi_aktif
             FROM users u ORDER BY u.id",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(NO_PARAMS, |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, String>(4)?,
                r.get::<_, i64>(5)?,
            ))
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;

    if rows.is_empty() {
        println!("Belum ada pengguna.");
        return Ok(());
    }
    println!(
        "{:<4} {:<32} {:<24} {:<14} {:<20} {}",
        "ID", "EMAIL", "NAMA", "ROLE", "DIBUAT", "SESI"
    );
    for (id, email, name, role, created, sesi) in &rows {
        println!("{id:<4} {email:<32} {name:<24} {role:<14} {created:<20} {sesi}");
    }
    println!("Total: {}", rows.len());
    Ok(())
}

fn add(
    db: &Connection,
    email: &str,
    name: &str,
    password: &str,
    role: Option<&str>,
) -> Result<(), String> {
    if !is_valid_email(email) {
        return Err("Format email tidak valid.".into());
    }
    if name.is_empty() {
        return Err("Nama wajib diisi.".into());
    }
    if password.chars().count() < 6 {
        return Err("Kata sandi minimal 6 karakter.".into());
    }
    let role = role.unwrap_or("guru");
    if !VALID_ROLES.contains(&role) {
        return Err(format!("Role harus salah satu dari: {}", VALID_ROLES.join(", ")));
    }
    if get_user(db, email).is_some() {
        return Err(format!("Email sudah terdaftar: {email}"));
    }
    db.execute(
        "INSERT INTO users (email, name, password_hash, role) VALUES (?, ?, ?, ?)",
        params![email, name, hash_password(password), role],
    )
    .map_err(|e| e.to_string())?;
    println!("Ditambahkan: {email} ({name}) - role: {role}");
    Ok(())
}

fn edit(db: &Connection, email: &str, new_name: &str) -> Result<(), String> {
    if new_name.is_empty() {
        return Err("Nama baru wajib diisi.".into());
    }
    if get_user(db, email).is_none() {
        return Err(format!("Pengguna tidak ditemukan: {email}"));
    }
    db.execute("UPDATE users SET name = ? WHERE email = ?", params![new_name, email])
        .map_err(|e| e.to_string())?;
    println!("Nama {email} diubah menjadi \"{new_name}\".");
    Ok(())
}

fn set_role(db: &Connection, email: &str, role: &str) -> Result<(), String> {
    if !VALID_ROLES.contains(&role) {
        return Err(format!("Role harus salah satu dari: {}", VALID_ROLES.join(", ")));
    }
    if get_user(db, email).is_none() {
        return Err(format!("Pengguna tidak ditemukan: {email}"));
    }
    db.execute("UPDATE users SET role = ? WHERE email = ?", params![role, email])
        .map_err(|e| e.to_string())?;
    println!("Role {email} diubah menjadi \"{role}\".");
    Ok(())
}

fn passwd(db: &Connection, email: &str, new_password: &str) -> Result<(), String> {
    if new_password.chars().count() < 6 {
        return Err("Kata sandi minimal 6 karakter.".into());
    }
    if get_user(db, email).is_none() {
        return Err(format!("Pengguna tidak ditemukan: {email}"));
    }
    db.execute(
        "UPDATE users SET password_hash = ? WHERE email = ?",
        params![hash_password(new_password), email],
    )
    .map_err(|e| e.to_string())?;
    db.execute("DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE email = ?)", [email])
        .map_err(|e| e.to_string())?;
    println!("Kata sandi {email} diperbarui. Semua sesi lama diakhiri.");
    Ok(())
}

fn delete(db: &Connection, email: &str) -> Result<(), String> {
    if get_user(db, email).is_none() {
        return Err(format!("Pengguna tidak ditemukan: {email}"));
    }
    print!("Yakin hapus {email}? (ya/tidak): ");
    let _ = io::stdout().flush();
    let mut answer = String::new();
    io::stdin().read_line(&mut answer).map_err(|e| e.to_string())?;
    if answer.trim().to_lowercase() != "ya" {
        println!("Dibatalkan.");
        return Ok(());
    }
    db.execute("DELETE FROM users WHERE email = ?", [email])
        .map_err(|e| e.to_string())?;
    println!("Pengguna {email} dihapus.");
    Ok(())
}

fn force_logout(db: &Connection, email: &str) -> Result<(), String> {
    if get_user(db, email).is_none() {
        return Err(format!("Pengguna tidak ditemukan: {email}"));
    }
    let n = db
        .execute(
            "DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE email = ?)",
            [email],
        )
        .map_err(|e| e.to_string())?;
    println!("Mengakhiri {n} sesi untuk {email}.");
    Ok(())
}

fn show(db: &Connection, email: &str) -> Result<(), String> {
    let row: Option<(i64, String, String, String, String)> = db
        .query_row(
            "SELECT id, email, name, role, created_at FROM users WHERE email = ?",
            [email],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    match row {
        Some((id, email, name, role, created)) => {
            println!("ID        : {id}");
            println!("Email     : {email}");
            println!("Nama      : {name}");
            println!("Role      : {role}");
            println!("Dibuat    : {created}");
            Ok(())
        }
        None => Err(format!("Pengguna tidak ditemukan: {email}")),
    }
}

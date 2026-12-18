//! api.rs - Seluruh endpoint API (port dari handleAPI di server.js).

use crate::auth::{hash_password, random_hex, verify_password};
use crate::http_util::*;
use crate::{Shared, AppState};
use axum::extract::rejection::JsonRejection;
use axum::extract::{ConnectInfo, DefaultBodyLimit, Json, Path, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::Response;
use axum::routing::{get, post, put};
use axum::Router;
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use chrono::Utc;
use rusqlite::types::Value as SqlValue;
use rusqlite::{params, Connection, OptionalExtension, Params};
use serde_json::{json, Map, Value};
use std::net::SocketAddr;
use std::path::Path as FsPath;

type ApiResult = Result<Response, Response>;

const NO_PARAMS: () = ();

pub fn router(state: Shared) -> Router {
    Router::new()
        .route("/api/login", post(login))
        .route("/api/logout", post(logout))
        .route("/api/me", get(me))
        .route("/api/stats", get(stats))
        .route("/api/jurnal", get(jurnal_list).post(jurnal_create))
        .route("/api/jurnal/{id}", put(jurnal_update).delete(jurnal_delete))
        .route("/api/siswa", get(siswa_list).post(siswa_create))
        .route("/api/siswa/import", post(siswa_import))
        .route("/api/siswa/{id}", put(siswa_update).delete(siswa_delete))
        .route("/api/kelas", get(kelas_list))
        .route("/api/mapel", get(mapel_list).post(mapel_create))
        .route("/api/mapel/import", post(mapel_import))
        .route("/api/mapel/{id}", put(mapel_update).delete(mapel_delete))
        .route("/api/foto", get(foto_list).post(foto_create))
        .route("/api/foto/{id}", put(foto_update).delete(foto_delete))
        .route("/api/penanganan", get(penanganan_list).post(penanganan_create))
        .route(
            "/api/penanganan/{id}",
            put(penanganan_update).delete(penanganan_delete),
        )
        .route(
            "/api/budaya-positif",
            get(budaya_list).post(budaya_create),
        )
        .route(
            "/api/budaya-positif/{id}",
            put(budaya_update).delete(budaya_delete),
        )
        .route("/api/nilai", get(nilai_list).post(nilai_create))
        .route("/api/nilai/{id}", put(nilai_update).delete(nilai_delete))
        .route("/api/users", get(users_list).post(users_create))
        .route("/api/users/{id}", put(users_update).delete(users_delete))
        .fallback(crate::static_files::serve)
        .layer(DefaultBodyLimit::max(16 * 1024 * 1024))
        .layer(axum::middleware::from_fn(
            crate::http_util::security_headers,
        ))
        .with_state(state)
}

// ---------------------------------------------------------------------------
// Utilitas JSON & validasi
// ---------------------------------------------------------------------------

fn row_json(row: &rusqlite::Row<'_>, names: &[String]) -> rusqlite::Result<Value> {
    let mut map = Map::new();
    for (i, name) in names.iter().enumerate() {
        let v: SqlValue = row.get(i)?;
        let jv = match v {
            SqlValue::Null => Value::Null,
            SqlValue::Integer(n) => json!(n),
            SqlValue::Real(f) => json!(f),
            SqlValue::Text(t) => json!(t),
            SqlValue::Blob(_) => Value::Null,
        };
        map.insert(name.clone(), jv);
    }
    Ok(Value::Object(map))
}

fn many_json<P: Params>(db: &Connection, sql: &str, p: P) -> rusqlite::Result<Vec<Value>> {
    let mut stmt = db.prepare(sql)?;
    let names: Vec<String> = stmt.column_names().map(|s| s.to_string()).collect();
    let mut rows = stmt.query(p)?;
    let mut out = Vec::new();
    while let Some(row) = rows.next()? {
        out.push(row_json(row, &names)?);
    }
    Ok(out)
}

fn one_json<P: Params>(db: &Connection, sql: &str, p: P) -> rusqlite::Result<Option<Value>> {
    let mut stmt = db.prepare(sql)?;
    let names: Vec<String> = stmt.column_names().map(|s| s.to_string()).collect();
    let mut rows = stmt.query(p)?;
    match rows.next()? {
        Some(row) => Ok(Some(row_json(row, &names)?)),
        None => Ok(None),
    }
}

fn body_ok(body: Result<Json<Value>, JsonRejection>) -> Option<Value> {
    match body {
        Ok(Json(v)) if v.is_object() => Some(v),
        _ => None,
    }
}

fn get_str(v: &Value, key: &str) -> String {
    match v.get(key) {
        Some(Value::String(s)) => s.trim().to_string(),
        Some(Value::Number(n)) => n.to_string(),
        Some(Value::Bool(b)) => b.to_string(),
        _ => String::new(),
    }
}

fn get_raw(v: &Value, key: &str) -> String {
    match v.get(key) {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) => n.to_string(),
        Some(Value::Bool(b)) => b.to_string(),
        _ => String::new(),
    }
}

fn is_date(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 10
        && b[4] == b'-'
        && b[7] == b'-'
        && b.iter()
            .enumerate()
            .all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit())
}

fn is_time(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 5
        && b[2] == b':'
        && b.iter()
            .enumerate()
            .all(|(i, c)| i == 2 || c.is_ascii_digit())
}

fn is_tahun(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 9
        && b[4] == b'/'
        && b.iter()
            .enumerate()
            .all(|(i, c)| i == 4 || c.is_ascii_digit())
}

fn is_email(s: &str) -> bool {
    if s.chars().any(|c| c.is_whitespace()) {
        return false;
    }
    let parts: Vec<&str> = s.split('@').collect();
    if parts.len() != 2 || parts[0].is_empty() || parts[1].is_empty() {
        return false;
    }
    let domain = parts[1];
    match domain.rfind('.') {
        Some(i) => i > 0 && i < domain.len() - 1,
        None => false,
    }
}

fn int_value(v: Option<&Value>) -> Option<i64> {
    match v {
        Some(Value::Number(n)) => n
            .as_i64()
            .or_else(|| n.as_f64().filter(|f| f.fract() == 0.0).map(|f| f as i64)),
        Some(Value::String(s)) => s.trim().parse::<i64>().ok(),
        _ => None,
    }
}

fn char_len(s: &str) -> usize {
    s.chars().count()
}

fn take_chars(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}

fn require_user(db: &Connection, headers: &HeaderMap) -> Result<SessionUser, Response> {
    get_session_user(db, headers).ok_or_else(unauthorized)
}

fn require_admin(db: &Connection, headers: &HeaderMap) -> Result<SessionUser, Response> {
    let user = require_user(db, headers)?;
    if user.role != "administrator" {
        return Err(forbidden());
    }
    Ok(user)
}

fn parse_id(raw: &str) -> Result<i64, Response> {
    match raw.parse::<i64>() {
        Ok(id) if id > 0 => Ok(id),
        _ => Err(invalid_id()),
    }
}

// ---------------------------------------------------------------------------
// Batas percobaan login
// ---------------------------------------------------------------------------

const MAX_ATTEMPTS: i64 = 8;
const ATTEMPT_WINDOW_MS: i64 = 15 * 60 * 1000;

fn is_rate_limited(db: &Connection, ip: &str) -> bool {
    let mut stmt = match db.prepare("SELECT count, last_attempt FROM login_attempts WHERE ip = ?") {
        Ok(s) => s,
        Err(_) => return false,
    };
    let row: Option<(i64, i64)> = match stmt.query_row([ip], |r| Ok((r.get(0)?, r.get(1)?))).optional() {
        Ok(v) => v,
        Err(_) => return false,
    };
    match row {
        None => false,
        Some((count, last)) => {
            if Utc::now().timestamp_millis() - last > ATTEMPT_WINDOW_MS {
                let _ = db.execute("DELETE FROM login_attempts WHERE ip = ?", [ip]);
                false
            } else {
                count >= MAX_ATTEMPTS
            }
        }
    }
}

fn record_failed_attempt(db: &Connection, ip: &str) {
    let exists: Option<i64> = db
        .query_row("SELECT count FROM login_attempts WHERE ip = ?", [ip], |r| r.get(0))
        .optional()
        .unwrap_or(None);
    if exists.is_some() {
        let _ = db.execute(
            "UPDATE login_attempts SET count = count + 1, last_attempt = ? WHERE ip = ?",
            params![Utc::now().timestamp_millis(), ip],
        );
    } else {
        let _ = db.execute(
            "INSERT INTO login_attempts (ip, count, last_attempt) VALUES (?, 1, ?)",
            params![ip, Utc::now().timestamp_millis()],
        );
    }
}

fn clear_attempts(db: &Connection, ip: &str) {
    let _ = db.execute("DELETE FROM login_attempts WHERE ip = ?", [ip]);
}

// ---------------------------------------------------------------------------
// Login / sesi
// ---------------------------------------------------------------------------

async fn login(
    State(st): State<Shared>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    body: Result<Json<Value>, JsonRejection>,
) -> Response {
    let ip = addr.ip().to_string();
    let db = st.db.lock().unwrap();

    if is_rate_limited(&db, &ip) {
        return json_response(
            StatusCode::TOO_MANY_REQUESTS,
            json!({ "ok": false, "message": "Terlalu banyak percobaan. Coba lagi nanti." }),
        );
    }

    let Some(body) = body_ok(body) else {
        return invalid_data();
    };

    let email = get_str(&body, "email").to_lowercase();
    let password = get_raw(&body, "password");

    let mut errors = Map::new();
    if !is_email(&email) {
        errors.insert("email".into(), json!("Format email tidak valid."));
    }
    if password.chars().count() < 6 {
        errors.insert("password".into(), json!("Kata sandi minimal 6 karakter."));
    }
    if !errors.is_empty() {
        return field_errors(&errors);
    }

    let user: Option<(i64, String, String, String, String)> = db
        .query_row(
            "SELECT id, email, name, role, password_hash FROM users WHERE email = ?",
            [&email],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()
        .unwrap_or(None);

    let Some((id, email, name, role, hash)) = user else {
        record_failed_attempt(&db, &ip);
        return json_response(
            StatusCode::UNAUTHORIZED,
            json!({ "ok": false, "message": "Email atau kata sandi salah." }),
        );
    };
    if !verify_password(&password, &hash) {
        record_failed_attempt(&db, &ip);
        return json_response(
            StatusCode::UNAUTHORIZED,
            json!({ "ok": false, "message": "Email atau kata sandi salah." }),
        );
    }

    clear_attempts(&db, &ip);
    let Some((_token, cookie)) = create_session(&db, id) else {
        return server_error();
    };
    json_with_cookie(
        StatusCode::OK,
        json!({ "ok": true, "user": { "id": id, "email": email, "name": name, "role": role } }),
        &cookie,
    )
}

async fn logout(State(st): State<Shared>, headers: HeaderMap) -> Response {
    let db = st.db.lock().unwrap();
    let cookie = clear_session(&db, &headers);
    json_with_cookie(StatusCode::OK, json!({ "ok": true }), &cookie)
}

async fn me(State(st): State<Shared>, headers: HeaderMap) -> Response {
    let db = st.db.lock().unwrap();
    match get_session_user(&db, &headers) {
        None => unauthorized(),
        Some(u) => ok_json(json!({
            "ok": true,
            "user": { "id": u.id, "email": u.email, "name": u.name, "role": u.role }
        })),
    }
}

async fn stats(State(st): State<Shared>, headers: HeaderMap) -> ApiResult {
    let db = st.db.lock().unwrap();
    require_user(&db, &headers)?;
    let count = |table: &str| -> i64 {
        db.query_row(&format!("SELECT COUNT(*) AS n FROM {table}"), NO_PARAMS, |r| r.get(0))
            .unwrap_or(0)
    };
    Ok(ok_json(json!({
        "ok": true,
        "terima": count("terima_barang"),
        "kirim": count("kirim_barang"),
        "dokumen": count("dokumen"),
    })))
}

// ---------------------------------------------------------------------------
// Jurnal
// ---------------------------------------------------------------------------

struct JurnalParsed {
    tanggal: String,
    jam_mulai: String,
    jam_selesai: String,
    kelas: String,
    mapel: String,
    materi: String,
    hadir: i64,
    sakit: i64,
    izin: i64,
    alpa: i64,
    tugas: String,
    evaluasi: String,
    keterangan: String,
    detail: Option<String>,
}

fn parse_jurnal(body: &Value) -> (JurnalParsed, Map<String, Value>) {
    let tanggal = get_str(body, "tanggal");
    let jam_mulai = get_str(body, "jam_mulai");
    let jam_selesai = get_str(body, "jam_selesai");
    let kelas = get_str(body, "kelas");
    let mapel = get_str(body, "mapel");
    let materi = get_str(body, "materi");
    let tugas = get_str(body, "tugas");
    let evaluasi = get_str(body, "evaluasi");
    let keterangan = get_str(body, "keterangan");

    let mut errors = Map::new();
    if !is_date(&tanggal) {
        errors.insert("tanggal".into(), json!("Tanggal wajib diisi (format YYYY-MM-DD)."));
    }
    if !is_time(&jam_mulai) {
        errors.insert("jam_mulai".into(), json!("Jam mulai wajib diisi (format HH:MM)."));
    }
    if !is_time(&jam_selesai) {
        errors.insert("jam_selesai".into(), json!("Jam selesai wajib diisi (format HH:MM)."));
    } else if is_time(&jam_mulai) && jam_selesai <= jam_mulai {
        errors.insert(
            "jam_selesai".into(),
            json!("Jam selesai harus lebih besar dari jam mulai."),
        );
    }
    if kelas.is_empty() || char_len(&kelas) > 50 {
        errors.insert("kelas".into(), json!("Kelas wajib dipilih."));
    }
    if mapel.is_empty() || char_len(&mapel) > 100 {
        errors.insert("mapel".into(), json!("Mapel wajib diisi, maks 100 karakter."));
    }
    if materi.is_empty() || char_len(&materi) > 300 {
        errors.insert("materi".into(), json!("Materi wajib diisi, maks 300 karakter."));
    }
    for (key, label) in [("hadir", "Hadir"), ("sakit", "Sakit"), ("izin", "Izin"), ("alpa", "Alpa")] {
        match int_value(body.get(key)) {
            Some(n) if n >= 0 => {}
            _ => {
                errors.insert(
                    key.into(),
                    json!(format!("{label} harus angka (bilangan bulat ≥ 0).")),
                );
            }
        }
    }
    if char_len(&tugas) > 300 {
        errors.insert("tugas".into(), json!("Tugas maks 300 karakter."));
    }
    if char_len(&evaluasi) > 300 {
        errors.insert("evaluasi".into(), json!("Evaluasi maks 300 karakter."));
    }
    if char_len(&keterangan) > 500 {
        errors.insert("keterangan".into(), json!("Keterangan maks 500 karakter."));
    }

    // Detail per siswa (opsional): [{ siswa_id, nama, status }] status H/S/I/A
    let mut detail_rows = Vec::new();
    if let Some(Value::Array(arr)) = body.get("detail") {
        for d in arr {
            if !d.is_object() {
                continue;
            }
            let status = get_str(d, "status").to_uppercase();
            let status = if ["H", "S", "I", "A"].contains(&status.as_str()) {
                status
            } else {
                "H".to_string()
            };
            let nama = take_chars(&get_str(d, "nama"), 200);
            let siswa_id = int_value(d.get("siswa_id")).filter(|n| *n != 0);
            detail_rows.push(json!({ "siswa_id": siswa_id, "nama": nama, "status": status }));
        }
    }
    let detail = if detail_rows.is_empty() {
        None
    } else {
        Some(Value::Array(detail_rows).to_string())
    };

    (
        JurnalParsed {
            tanggal,
            jam_mulai,
            jam_selesai,
            kelas,
            mapel,
            materi,
            hadir: int_value(body.get("hadir")).unwrap_or(0),
            sakit: int_value(body.get("sakit")).unwrap_or(0),
            izin: int_value(body.get("izin")).unwrap_or(0),
            alpa: int_value(body.get("alpa")).unwrap_or(0),
            tugas,
            evaluasi,
            keterangan,
            detail,
        },
        errors,
    )
}

async fn jurnal_list(State(st): State<Shared>, headers: HeaderMap) -> ApiResult {
    let db = st.db.lock().unwrap();
    let user = require_user(&db, &headers)?;
    let rows = many_json(
        &db,
        "SELECT * FROM jurnal WHERE user_id = ? ORDER BY tanggal DESC, jam_mulai DESC, id DESC",
        [user.id],
    )
    .map_err(|_| server_error())?;
    Ok(ok_json(json!({ "ok": true, "data": rows })))
}

async fn jurnal_create(
    State(st): State<Shared>,
    headers: HeaderMap,
    body: Result<Json<Value>, JsonRejection>,
) -> ApiResult {
    let db = st.db.lock().unwrap();
    let user = require_user(&db, &headers)?;
    let Some(body) = body_ok(body) else {
        return Ok(invalid_data());
    };
    let (p, errors) = parse_jurnal(&body);
    if !errors.is_empty() {
        return Ok(field_errors(&errors));
    }
    db.execute(
        "INSERT INTO jurnal (user_id, tanggal, jam_mulai, jam_selesai, kelas, mapel, materi, hadir, sakit, izin, alpa, tugas, evaluasi, keterangan, detail)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        params![user.id, p.tanggal, p.jam_mulai, p.jam_selesai, p.kelas, p.mapel, p.materi,
                p.hadir, p.sakit, p.izin, p.alpa, p.tugas, p.evaluasi, p.keterangan, p.detail],
    )
    .map_err(|_| server_error())?;
    let id = db.last_insert_rowid();
    let created = one_json(&db, "SELECT * FROM jurnal WHERE id = ?", [id]).map_err(|_| server_error())?;
    Ok(json_response(
        StatusCode::CREATED,
        json!({ "ok": true, "data": created }),
    ))
}

async fn jurnal_update(
    State(st): State<Shared>,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Result<Json<Value>, JsonRejection>,
) -> ApiResult {
    let db = st.db.lock().unwrap();
    let user = require_user(&db, &headers)?;
    let id = parse_id(&id)?;
    let exists: Option<i64> = db
        .query_row(
            "SELECT id FROM jurnal WHERE id = ? AND user_id = ?",
            params![id, user.id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|_| server_error())?;
    if exists.is_none() {
        return Ok(not_found("Data jurnal tidak ditemukan."));
    }
    let Some(body) = body_ok(body) else {
        return Ok(invalid_data());
    };
    let (p, errors) = parse_jurnal(&body);
    if !errors.is_empty() {
        return Ok(field_errors(&errors));
    }
    db.execute(
        "UPDATE jurnal
         SET tanggal = ?, jam_mulai = ?, jam_selesai = ?, kelas = ?, mapel = ?, materi = ?, hadir = ?, sakit = ?, izin = ?, alpa = ?, tugas = ?, evaluasi = ?, keterangan = ?, detail = COALESCE(?, detail)
         WHERE id = ? AND user_id = ?",
        params![p.tanggal, p.jam_mulai, p.jam_selesai, p.kelas, p.mapel, p.materi,
                p.hadir, p.sakit, p.izin, p.alpa, p.tugas, p.evaluasi, p.keterangan, p.detail, id, user.id],
    )
    .map_err(|_| server_error())?;
    let updated: Option<Value> = one_json(
        &db,
        "SELECT * FROM jurnal WHERE id = ? AND user_id = ?",
        params![id, user.id],
    )
    .map_err(|_| server_error())?;
    Ok(ok_json(json!({ "ok": true, "data": updated })))
}

async fn jurnal_delete(
    State(st): State<Shared>,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> ApiResult {
    let db = st.db.lock().unwrap();
    let user = require_user(&db, &headers)?;
    let id = parse_id(&id)?;
    let changes = db
        .execute("DELETE FROM jurnal WHERE id = ? AND user_id = ?", params![id, user.id])
        .map_err(|_| server_error())?;
    if changes == 0 {
        return Ok(not_found("Data jurnal tidak ditemukan."));
    }
    Ok(ok_json(json!({ "ok": true })))
}

// ---------------------------------------------------------------------------
// Master Data: Siswa
// ---------------------------------------------------------------------------

struct SiswaParsed {
    tahun: String,
    nis: String,
    nisn: String,
    nama: String,
    jk: String,
    kelas: String,
    tempat_lahir: String,
    tanggal_lahir: String,
    agama: String,
    alamat: String,
    nama_ayah: String,
    nama_ibu: String,
}

fn parse_siswa(body: &Value) -> (SiswaParsed, Map<String, Value>) {
    let tahun = get_str(body, "tahun");
    let nis = get_str(body, "nis");
    let nisn = get_str(body, "nisn");
    let nama = get_str(body, "nama");
    let jk = get_str(body, "jk").to_uppercase();
    let kelas = get_str(body, "kelas");
    let tempat_lahir = get_str(body, "tempat_lahir");
    let tanggal_lahir = get_str(body, "tanggal_lahir");
    let agama = get_str(body, "agama");
    let alamat = get_str(body, "alamat");
    let nama_ayah = get_str(body, "nama_ayah");
    let nama_ibu = get_str(body, "nama_ibu");

    let mut errors = Map::new();
    if !is_tahun(&tahun) {
        errors.insert("tahun".into(), json!("Tahun wajib diisi (contoh: 2025/2026)."));
    }
    if nis.is_empty() || char_len(&nis) > 30 {
        errors.insert("nis".into(), json!("NIS wajib diisi, maks 30 karakter."));
    }
    if nisn.is_empty() || char_len(&nisn) > 20 {
        errors.insert("nisn".into(), json!("NISN wajib diisi, maks 20 karakter."));
    }
    if nama.is_empty() || char_len(&nama) > 100 {
        errors.insert("nama".into(), json!("Nama siswa wajib diisi, maks 100 karakter."));
    }
    if jk != "L" && jk != "P" {
        errors.insert("jk".into(), json!("Pilih jenis kelamin (L/P)."));
    }
    if kelas.is_empty() || char_len(&kelas) > 50 {
        errors.insert("kelas".into(), json!("Kelas wajib dipilih."));
    }
    if char_len(&tempat_lahir) > 100 {
        errors.insert("tempat_lahir".into(), json!("Tempat lahir maks 100 karakter."));
    }
    if !tanggal_lahir.is_empty() && !is_date(&tanggal_lahir) {
        errors.insert("tanggal_lahir".into(), json!("Tanggal lahir tidak valid."));
    }
    if char_len(&agama) > 30 {
        errors.insert("agama".into(), json!("Agama maks 30 karakter."));
    }
    if char_len(&alamat) > 300 {
        errors.insert("alamat".into(), json!("Alamat maks 300 karakter."));
    }
    if char_len(&nama_ayah) > 100 {
        errors.insert("nama_ayah".into(), json!("Nama ayah maks 100 karakter."));
    }
    if char_len(&nama_ibu) > 100 {
        errors.insert("nama_ibu".into(), json!("Nama ibu maks 100 karakter."));
    }

    (
        SiswaParsed {
            tahun,
            nis,
            nisn,
            nama,
            jk,
            kelas,
            tempat_lahir,
            tanggal_lahir,
            agama,
            alamat,
            nama_ayah,
            nama_ibu,
        },
        errors,
    )
}

const SISWA_INSERT_SQL: &str = "INSERT INTO siswa (tahun, nis, nisn, nama, jk, kelas, tempat_lahir, tanggal_lahir, agama, alamat, nama_ayah, nama_ibu)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)";

fn siswa_insert_params(p: &SiswaParsed) -> [&dyn rusqlite::ToSql; 12] {
    [
        &p.tahun,
        &p.nis,
        &p.nisn,
        &p.nama,
        &p.jk,
        &p.kelas,
        &p.tempat_lahir,
        &p.tanggal_lahir,
        &p.agama,
        &p.alamat,
        &p.nama_ayah,
        &p.nama_ibu,
    ]
}

async fn siswa_list(State(st): State<Shared>, headers: HeaderMap) -> ApiResult {
    let db = st.db.lock().unwrap();
    require_user(&db, &headers)?;
    let rows = many_json(&db, "SELECT * FROM siswa ORDER BY nama COLLATE NOCASE ASC", NO_PARAMS)
        .map_err(|_| server_error())?;
    Ok(ok_json(json!({ "ok": true, "data": rows })))
}

async fn siswa_create(
    State(st): State<Shared>,
    headers: HeaderMap,
    body: Result<Json<Value>, JsonRejection>,
) -> ApiResult {
    let db = st.db.lock().unwrap();
    require_user(&db, &headers)?;
    let Some(body) = body_ok(body) else {
        return Ok(invalid_data());
    };
    let (p, mut errors) = parse_siswa(&body);
    if !errors.contains_key("nis") {
        let dup: Option<i64> = db
            .query_row("SELECT id FROM siswa WHERE nis = ?", [&p.nis], |r| r.get(0))
            .optional()
            .map_err(|_| server_error())?;
        if dup.is_some() {
            errors.insert("nis".into(), json!("NIS sudah digunakan."));
        }
    }
    if !errors.is_empty() {
        return Ok(field_errors(&errors));
    }
    db.execute(SISWA_INSERT_SQL, siswa_insert_params(&p))
        .map_err(|_| server_error())?;
    let id = db.last_insert_rowid();
    let created = one_json(&db, "SELECT * FROM siswa WHERE id = ?", [id]).map_err(|_| server_error())?;
    Ok(json_response(
        StatusCode::CREATED,
        json!({ "ok": true, "data": created }),
    ))
}

async fn siswa_update(
    State(st): State<Shared>,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Result<Json<Value>, JsonRejection>,
) -> ApiResult {
    let db = st.db.lock().unwrap();
    require_user(&db, &headers)?;
    let id = parse_id(&id)?;
    let exists: Option<i64> = db
        .query_row("SELECT id FROM siswa WHERE id = ?", [id], |r| r.get(0))
        .optional()
        .map_err(|_| server_error())?;
    if exists.is_none() {
        return Ok(not_found("Data siswa tidak ditemukan."));
    }
    let Some(body) = body_ok(body) else {
        return Ok(invalid_data());
    };
    let (p, mut errors) = parse_siswa(&body);
    if !errors.contains_key("nis") {
        let dup: Option<i64> = db
            .query_row("SELECT id FROM siswa WHERE nis = ? AND id != ?", params![p.nis, id], |r| r.get(0))
            .optional()
            .map_err(|_| server_error())?;
        if dup.is_some() {
            errors.insert("nis".into(), json!("NIS sudah digunakan."));
        }
    }
    if !errors.is_empty() {
        return Ok(field_errors(&errors));
    }
    db.execute(
        "UPDATE siswa
         SET tahun = ?, nis = ?, nisn = ?, nama = ?, jk = ?, kelas = ?, tempat_lahir = ?, tanggal_lahir = ?, agama = ?, alamat = ?, nama_ayah = ?, nama_ibu = ?
         WHERE id = ?",
        params![p.tahun, p.nis, p.nisn, p.nama, p.jk, p.kelas, p.tempat_lahir, p.tanggal_lahir, p.agama, p.alamat, p.nama_ayah, p.nama_ibu, id],
    )
    .map_err(|_| server_error())?;
    let updated = one_json(&db, "SELECT * FROM siswa WHERE id = ?", [id]).map_err(|_| server_error())?;
    Ok(ok_json(json!({ "ok": true, "data": updated })))
}

async fn siswa_delete(
    State(st): State<Shared>,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> ApiResult {
    let db = st.db.lock().unwrap();
    require_user(&db, &headers)?;
    let id = parse_id(&id)?;
    let changes = db
        .execute("DELETE FROM siswa WHERE id = ?", [id])
        .map_err(|_| server_error())?;
    if changes == 0 {
        return Ok(not_found("Data siswa tidak ditemukan."));
    }
    Ok(ok_json(json!({ "ok": true })))
}

async fn siswa_import(
    State(st): State<Shared>,
    headers: HeaderMap,
    body: Result<Json<Value>, JsonRejection>,
) -> ApiResult {
    let db = st.db.lock().unwrap();
    require_user(&db, &headers)?;
    let Some(body) = body_ok(body) else {
        return Ok(invalid_data());
    };
    let Some(Value::Array(rows)) = body.get("rows") else {
        return Ok(invalid_data());
    };

    let existing_nis: std::collections::HashSet<String> = {
        let mut stmt = db.prepare("SELECT nis FROM siswa").map_err(|_| server_error())?;
        let mapped = stmt
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(|_| server_error())?;
        mapped.filter_map(|r| r.ok()).collect()
    };
    let mut batch_nis = std::collections::HashSet::new();
    let mut errors = Vec::new();
    let mut imported = 0usize;
    let mut skipped = 0usize;

    let tx = db.unchecked_transaction().map_err(|_| server_error())?;
    for (i, row) in rows.iter().enumerate() {
        let line_no = i + 2;
        let (p, mut field_errors) = parse_siswa(row);

        if !field_errors.contains_key("nis") && existing_nis.contains(&p.nis) {
            skipped += 1;
            continue;
        }
        if !field_errors.contains_key("nis") {
            if batch_nis.contains(&p.nis) {
                field_errors.insert("nis".into(), json!("NIS duplikat dalam file."));
            } else {
                batch_nis.insert(p.nis.clone());
            }
        }
        if !field_errors.is_empty() {
            errors.push(json!({ "row": line_no, "fieldErrors": field_errors }));
            continue;
        }
        tx.execute(SISWA_INSERT_SQL, siswa_insert_params(&p))
            .map_err(|_| server_error())?;
        imported += 1;
    }
    tx.commit().map_err(|_| server_error())?;

    Ok(ok_json(json!({
        "ok": true,
        "imported": imported,
        "skipped": skipped,
        "errors": errors,
    })))
}

async fn kelas_list(State(st): State<Shared>, headers: HeaderMap) -> ApiResult {
    let db = st.db.lock().unwrap();
    require_user(&db, &headers)?;
    let rows = many_json(
        &db,
        "SELECT DISTINCT kelas FROM siswa WHERE TRIM(kelas) != '' ORDER BY kelas COLLATE NOCASE ASC",
        NO_PARAMS,
    )
    .map_err(|_| server_error())?;
    let data: Vec<String> = rows
        .into_iter()
        .filter_map(|v| v.get("kelas").and_then(Value::as_str).map(str::to_string))
        .collect();
    Ok(ok_json(json!({ "ok": true, "data": data })))
}

// ---------------------------------------------------------------------------
// Master Data: Mapel
// ---------------------------------------------------------------------------

fn parse_mapel_payload(body: &Value) -> (String, Vec<String>, Map<String, Value>) {
    let nama = get_str(body, "nama");
    let raw = body
        .get("materi")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut materi = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for m in raw {
        let item = match &m {
            Value::String(s) => s.trim().to_string(),
            Value::Object(o) => o.get("nama").and_then(Value::as_str).unwrap_or("").trim().to_string(),
            Value::Null => String::new(),
            other => other.to_string().trim().to_string(),
        };
        if item.is_empty() {
            continue;
        }
        let key = item.to_lowercase();
        if !seen.insert(key) {
            continue;
        }
        materi.push(item);
    }

    let mut errors = Map::new();
    if nama.is_empty() {
        errors.insert("nama".into(), json!("Nama mapel wajib diisi."));
    } else if char_len(&nama) > 100 {
        errors.insert("nama".into(), json!("Nama mapel maks 100 karakter."));
    }
    if materi.is_empty() {
        errors.insert("materi".into(), json!("Minimal satu materi mapel."));
    } else if materi.iter().any(|m| char_len(m) > 200) {
        errors.insert("materi".into(), json!("Nama materi maks 200 karakter."));
    }
    (nama, materi, errors)
}

fn mapel_with_materi(db: &Connection, id: i64) -> rusqlite::Result<Option<Value>> {
    let Some(mut row) = one_json(db, "SELECT * FROM mapel WHERE id = ?", [id])? else {
        return Ok(None);
    };
    let materi = many_json(
        db,
        "SELECT id, nama FROM mapel_materi WHERE mapel_id = ? ORDER BY id",
        [id],
    )?;
    if let Value::Object(ref mut m) = row {
        m.insert("materi".into(), Value::Array(materi));
    }
    Ok(Some(row))
}

fn mapel_nama_duplikat(db: &Connection, nama: &str, id: Option<i64>) -> rusqlite::Result<bool> {
    let found: Option<i64> = match id {
        Some(id) => db
            .query_row(
                "SELECT id FROM mapel WHERE nama = ?1 COLLATE NOCASE AND id != ?2",
                params![nama, id],
                |r| r.get(0),
            )
            .optional()?,
        None => db
            .query_row("SELECT id FROM mapel WHERE nama = ?1 COLLATE NOCASE", params![nama], |r| r.get(0))
            .optional()?,
    };
    Ok(found.is_some())
}

async fn mapel_list(State(st): State<Shared>, headers: HeaderMap) -> ApiResult {
    let db = st.db.lock().unwrap();
    require_user(&db, &headers)?;
    let ids: Vec<i64> = {
        let mut stmt = db
            .prepare("SELECT id FROM mapel ORDER BY nama COLLATE NOCASE ASC")
            .map_err(|_| server_error())?;
        let mapped = stmt.query_map([], |r| r.get(0)).map_err(|_| server_error())?;
        mapped.filter_map(|r| r.ok()).collect()
    };
    let mut data = Vec::new();
    for id in ids {
        if let Some(row) = mapel_with_materi(&db, id).map_err(|_| server_error())? {
            data.push(row);
        }
    }
    Ok(ok_json(json!({ "ok": true, "data": data })))
}

async fn mapel_create(
    State(st): State<Shared>,
    headers: HeaderMap,
    body: Result<Json<Value>, JsonRejection>,
) -> ApiResult {
    let db = st.db.lock().unwrap();
    require_user(&db, &headers)?;
    let Some(body) = body_ok(body) else {
        return Ok(invalid_data());
    };
    let (nama, materi, mut errors) = parse_mapel_payload(&body);
    if errors.is_empty() && mapel_nama_duplikat(&db, &nama, None).map_err(|_| server_error())? {
        errors.insert("nama".into(), json!("Nama mapel sudah ada."));
    }
    if !errors.is_empty() {
        return Ok(field_errors(&errors));
    }
    let tx = db.unchecked_transaction().map_err(|_| server_error())?;
    tx.execute("INSERT INTO mapel (nama) VALUES (?)", [&nama])
        .map_err(|_| server_error())?;
    let mapel_id = tx.last_insert_rowid();
    for m in &materi {
        tx.execute(
            "INSERT INTO mapel_materi (mapel_id, nama) VALUES (?, ?)",
            params![mapel_id, m],
        )
        .map_err(|_| server_error())?;
    }
    tx.commit().map_err(|_| server_error())?;
    let created = mapel_with_materi(&db, mapel_id).map_err(|_| server_error())?;
    Ok(json_response(
        StatusCode::CREATED,
        json!({ "ok": true, "data": created }),
    ))
}

async fn mapel_update(
    State(st): State<Shared>,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Result<Json<Value>, JsonRejection>,
) -> ApiResult {
    let db = st.db.lock().unwrap();
    require_user(&db, &headers)?;
    let id = parse_id(&id)?;
    let exists: Option<i64> = db
        .query_row("SELECT id FROM mapel WHERE id = ?", [id], |r| r.get(0))
        .optional()
        .map_err(|_| server_error())?;
    if exists.is_none() {
        return Ok(not_found("Data mapel tidak ditemukan."));
    }
    let Some(body) = body_ok(body) else {
        return Ok(invalid_data());
    };
    let (nama, materi, mut errors) = parse_mapel_payload(&body);
    if errors.is_empty() && mapel_nama_duplikat(&db, &nama, Some(id)).map_err(|_| server_error())? {
        errors.insert("nama".into(), json!("Nama mapel sudah ada."));
    }
    if !errors.is_empty() {
        return Ok(field_errors(&errors));
    }
    let tx = db.unchecked_transaction().map_err(|_| server_error())?;
    tx.execute("UPDATE mapel SET nama = ? WHERE id = ?", params![nama, id])
        .map_err(|_| server_error())?;
    tx.execute("DELETE FROM mapel_materi WHERE mapel_id = ?", [id])
        .map_err(|_| server_error())?;
    for m in &materi {
        tx.execute(
            "INSERT INTO mapel_materi (mapel_id, nama) VALUES (?, ?)",
            params![id, m],
        )
        .map_err(|_| server_error())?;
    }
    tx.commit().map_err(|_| server_error())?;
    let updated = mapel_with_materi(&db, id).map_err(|_| server_error())?;
    Ok(ok_json(json!({ "ok": true, "data": updated })))
}

async fn mapel_delete(
    State(st): State<Shared>,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> ApiResult {
    let db = st.db.lock().unwrap();
    require_user(&db, &headers)?;
    let id = parse_id(&id)?;
    let changes = db
        .execute("DELETE FROM mapel WHERE id = ?", [id])
        .map_err(|_| server_error())?;
    if changes == 0 {
        return Ok(not_found("Data mapel tidak ditemukan."));
    }
    Ok(ok_json(json!({ "ok": true })))
}

async fn mapel_import(
    State(st): State<Shared>,
    headers: HeaderMap,
    body: Result<Json<Value>, JsonRejection>,
) -> ApiResult {
    let db = st.db.lock().unwrap();
    require_user(&db, &headers)?;
    let Some(body) = body_ok(body) else {
        return Ok(invalid_data());
    };
    let Some(Value::Array(rows)) = body.get("rows") else {
        return Ok(invalid_data());
    };

    let mut imported = 0usize;
    let mut skipped = 0usize;
    let mut materi_added = 0usize;
    let mut errors: Vec<String> = Vec::new();

    let tx = db.unchecked_transaction().map_err(|_| server_error())?;
    for (i, r) in rows.iter().enumerate() {
        let nama = get_str(r, "nama");
        let materi: Vec<String> = r
            .get("materi")
            .and_then(Value::as_array)
            .map(|arr| {
                arr.iter()
                    .filter_map(|m| m.as_str().map(|s| s.trim().to_string()))
                    .filter(|s| !s.is_empty())
                    .collect()
            })
            .unwrap_or_default();
        if nama.is_empty() || char_len(&nama) > 100 {
            errors.push(format!("Baris {}: nama mapel tidak valid.", i + 1));
            skipped += 1;
            continue;
        }
        if materi.is_empty() {
            errors.push(format!("Baris {}: materi kosong.", i + 1));
            skipped += 1;
            continue;
        }

        let found: Option<i64> = tx
            .query_row("SELECT id FROM mapel WHERE nama = ? COLLATE NOCASE", [&nama], |r| r.get(0))
            .optional()
            .map_err(|_| server_error())?;
        let mapel_id = match found {
            Some(id) => id,
            None => {
                tx.execute("INSERT INTO mapel (nama) VALUES (?)", [&nama])
                    .map_err(|_| server_error())?;
                imported += 1;
                tx.last_insert_rowid()
            }
        };
        for m in &materi {
            if char_len(m) > 200 {
                errors.push(format!("Baris {}: materi terlalu panjang.", i + 1));
                continue;
            }
            let ada: Option<i64> = tx
                .query_row(
                    "SELECT id FROM mapel_materi WHERE mapel_id = ? AND nama = ? COLLATE NOCASE",
                    params![mapel_id, m],
                    |r| r.get(0),
                )
                .optional()
                .map_err(|_| server_error())?;
            if ada.is_some() {
                continue;
            }
            tx.execute(
                "INSERT INTO mapel_materi (mapel_id, nama) VALUES (?, ?)",
                params![mapel_id, m],
            )
            .map_err(|_| server_error())?;
            materi_added += 1;
        }
    }
    tx.commit().map_err(|_| server_error())?;

    let errors: Vec<Value> = errors.into_iter().take(20).map(Value::String).collect();
    Ok(ok_json(json!({
        "ok": true,
        "imported": imported,
        "skipped": skipped,
        "materi": materi_added,
        "errors": errors,
    })))
}

// ---------------------------------------------------------------------------
// Simpan/hapus berkas foto
// ---------------------------------------------------------------------------

fn save_image_data(root: &FsPath, image: &str, subdir: &str, prefix: &str) -> Result<String, String> {
    let rest = image.strip_prefix("data:").ok_or("Foto tidak valid.")?;
    let (mime, payload) = rest.split_once(";base64,").ok_or("Foto tidak valid.")?;
    let ext = match mime {
        "image/jpeg" => ".jpg",
        "image/png" => ".png",
        "image/webp" => ".webp",
        "image/gif" => ".gif",
        _ => return Err("Format foto harus JPG/PNG/WEBP/GIF.".into()),
    };
    let buf = STANDARD.decode(payload).map_err(|_| "Foto tidak valid.")?;
    if buf.is_empty() {
        return Err("Foto kosong.".into());
    }
    if buf.len() > 1024 * 1024 {
        return Err("Ukuran foto maksimal 1 MB.".into());
    }
    let fname = format!(
        "{}_{}_{}{}",
        prefix,
        Utc::now().timestamp_millis(),
        random_hex(6),
        ext
    );
    let dir = root.join("uploads").join(subdir);
    std::fs::create_dir_all(&dir).map_err(|_| "Gagal menyimpan foto.".to_string())?;
    std::fs::write(dir.join(&fname), &buf).map_err(|_| "Gagal menyimpan foto.".to_string())?;
    Ok(fname)
}

fn delete_image_file(root: &FsPath, subdir: &str, file: &Option<String>) {
    if let Some(f) = file {
        let _ = std::fs::remove_file(root.join("uploads").join(subdir).join(f));
    }
}

fn image_error(message: String) -> Response {
    bad_request(json!({ "ok": false, "message": message }))
}

// ---------------------------------------------------------------------------
// Foto KBM
// ---------------------------------------------------------------------------

async fn foto_list(State(st): State<Shared>, headers: HeaderMap) -> ApiResult {
    let db = st.db.lock().unwrap();
    let user = require_user(&db, &headers)?;
    let rows = many_json(
        &db,
        "SELECT id, tanggal, kelas, angkatan, mapel, materi, kegiatan, keterangan, file, created_at FROM foto_kbm WHERE user_id = ? ORDER BY tanggal DESC, id DESC",
        [user.id],
    )
    .map_err(|_| server_error())?;
    Ok(ok_json(json!({ "ok": true, "data": rows })))
}

async fn foto_create(
    State(st): State<Shared>,
    headers: HeaderMap,
    body: Result<Json<Value>, JsonRejection>,
) -> ApiResult {
    let db = st.db.lock().unwrap();
    let user = require_user(&db, &headers)?;
    let Some(body) = body_ok(body) else {
        return Ok(invalid_data());
    };
    let tanggal = get_str(&body, "tanggal");
    let kelas = get_str(&body, "kelas");
    let angkatan = get_str(&body, "angkatan");
    let mapel = get_str(&body, "mapel");
    let materi = get_str(&body, "materi");
    let kegiatan = get_str(&body, "kegiatan");
    let keterangan = get_str(&body, "keterangan");
    let image = get_raw(&body, "image");

    let file = match save_image_data(&st.root, &image, "foto_kbm", "f") {
        Ok(f) => f,
        Err(msg) => return Ok(image_error(msg)),
    };
    db.execute(
        "INSERT INTO foto_kbm (user_id, tanggal, kelas, angkatan, mapel, materi, kegiatan, keterangan, file) VALUES (?,?,?,?,?,?,?,?,?)",
        params![user.id, tanggal, kelas, angkatan, mapel, materi, kegiatan, keterangan, file],
    )
    .map_err(|_| server_error())?;
    let id = db.last_insert_rowid();
    Ok(ok_json(json!({ "ok": true, "id": id })))
}

async fn foto_update(
    State(st): State<Shared>,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Result<Json<Value>, JsonRejection>,
) -> ApiResult {
    let db = st.db.lock().unwrap();
    let user = require_user(&db, &headers)?;
    let id = parse_id(&id)?;
    let exists: Option<i64> = db
        .query_row(
            "SELECT id FROM foto_kbm WHERE id = ? AND user_id = ?",
            params![id, user.id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|_| server_error())?;
    if exists.is_none() {
        return Ok(not_found("Foto tidak ditemukan."));
    }
    let Some(body) = body_ok(body) else {
        return Ok(invalid_data());
    };
    db.execute(
        "UPDATE foto_kbm SET tanggal=?, kelas=?, angkatan=?, mapel=?, materi=?, kegiatan=?, keterangan=? WHERE id=?",
        params![
            get_str(&body, "tanggal"),
            get_str(&body, "kelas"),
            get_str(&body, "angkatan"),
            get_str(&body, "mapel"),
            get_str(&body, "materi"),
            get_str(&body, "kegiatan"),
            get_str(&body, "keterangan"),
            id
        ],
    )
    .map_err(|_| server_error())?;
    Ok(ok_json(json!({ "ok": true })))
}

async fn foto_delete(
    State(st): State<Shared>,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> ApiResult {
    let db = st.db.lock().unwrap();
    let user = require_user(&db, &headers)?;
    let id = parse_id(&id)?;
    let file: Option<String> = db
        .query_row(
            "SELECT file FROM foto_kbm WHERE id = ? AND user_id = ?",
            params![id, user.id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|_| server_error())?;
    let Some(file) = file else {
        return Ok(not_found("Foto tidak ditemukan."));
    };
    db.execute("DELETE FROM foto_kbm WHERE id = ?", [id])
        .map_err(|_| server_error())?;
    delete_image_file(&st.root, "foto_kbm", &Some(file));
    Ok(ok_json(json!({ "ok": true })))
}

// ---------------------------------------------------------------------------
// Guru Wali: Penanganan siswa
// ---------------------------------------------------------------------------

const PENANGANAN_STATUS: [&str; 5] = [
    "Selesai",
    "Pemantauan",
    "Eskalasi Wali Kelas",
    "Rujukan BK",
    "Panggilan Orang Tua",
];
const PENANGANAN_KOORDINASI: [&str; 5] =
    ["Mandiri", "Wali Kelas", "Guru BK", "Orang Tua", "Waka Kesiswaan"];

struct PenangananParsed {
    tanggal: String,
    siswa_id: i64,
    aspek: String,
    permasalahan: String,
    arahan: String,
    batas_waktu: String,
    status: String,
    koordinasi: String,
    keterangan: String,
}

fn parse_penanganan(body: &Value) -> (PenangananParsed, Map<String, Value>) {
    let tanggal = get_str(body, "tanggal");
    let siswa_id = int_value(body.get("siswa_id")).unwrap_or(0);
    let aspek = get_str(body, "aspek");
    let permasalahan = get_str(body, "permasalahan");
    let arahan = get_str(body, "arahan");
    let batas_waktu = get_str(body, "batas_waktu");
    let status = {
        let s = get_str(body, "status");
        if s.is_empty() {
            "Pemantauan".to_string()
        } else {
            s
        }
    };
    let koordinasi = get_str(body, "koordinasi");
    let keterangan = get_str(body, "keterangan");

    let mut errors = Map::new();
    if !is_date(&tanggal) {
        errors.insert("tanggal".into(), json!("Tanggal wajib diisi (format YYYY-MM-DD)."));
    }
    if siswa_id <= 0 {
        errors.insert("siswa_id".into(), json!("Pilih siswa."));
    }
    if char_len(&aspek) > 200 {
        errors.insert("aspek".into(), json!("Aspek maks 200 karakter."));
    }
    if permasalahan.is_empty() || char_len(&permasalahan) > 500 {
        errors.insert(
            "permasalahan".into(),
            json!("Permasalahan wajib diisi, maks 500 karakter."),
        );
    }
    if char_len(&arahan) > 500 {
        errors.insert("arahan".into(), json!("Arahan maks 500 karakter."));
    }
    if !batas_waktu.is_empty() && !is_date(&batas_waktu) {
        errors.insert("batas_waktu".into(), json!("Format batas waktu tidak valid."));
    }
    if !PENANGANAN_STATUS.contains(&status.as_str()) {
        errors.insert("status".into(), json!("Pilih status yang sah."));
    }
    if !koordinasi.is_empty() && !PENANGANAN_KOORDINASI.contains(&koordinasi.as_str()) {
        errors.insert("koordinasi".into(), json!("Pilih koordinasi yang sah."));
    }
    if char_len(&keterangan) > 500 {
        errors.insert("keterangan".into(), json!("Keterangan maks 500 karakter."));
    }

    (
        PenangananParsed {
            tanggal,
            siswa_id,
            aspek,
            permasalahan,
            arahan,
            batas_waktu,
            status,
            koordinasi,
            keterangan,
        },
        errors,
    )
}

async fn penanganan_list(State(st): State<Shared>, headers: HeaderMap) -> ApiResult {
    let db = st.db.lock().unwrap();
    let user = require_user(&db, &headers)?;
    let rows = many_json(
        &db,
        "SELECT * FROM penanganan WHERE user_id = ? ORDER BY tanggal DESC, id DESC",
        [user.id],
    )
    .map_err(|_| server_error())?;
    Ok(ok_json(json!({ "ok": true, "data": rows })))
}

async fn penanganan_create(
    State(st): State<Shared>,
    headers: HeaderMap,
    body: Result<Json<Value>, JsonRejection>,
) -> ApiResult {
    let db = st.db.lock().unwrap();
    let user = require_user(&db, &headers)?;
    let Some(body) = body_ok(body) else {
        return Ok(invalid_data());
    };
    let (p, mut errors) = parse_penanganan(&body);
    let siswa: Option<(String, String)> = if errors.contains_key("siswa_id") {
        None
    } else {
        db.query_row("SELECT nama, kelas FROM siswa WHERE id = ?", [p.siswa_id], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .optional()
        .map_err(|_| server_error())?
    };
    let Some((nama, kelas)) = siswa else {
        errors.insert("siswa_id".into(), json!("Siswa tidak ditemukan."));
        return Ok(field_errors(&errors));
    };
    if !errors.is_empty() {
        return Ok(field_errors(&errors));
    }

    let mut file: Option<String> = None;
    if let Some(image) = body.get("image").and_then(Value::as_str) {
        if !image.is_empty() {
            match save_image_data(&st.root, image, "penanganan", "p") {
                Ok(f) => file = Some(f),
                Err(msg) => return Ok(image_error(msg)),
            }
        }
    }

    db.execute(
        "INSERT INTO penanganan (user_id, tanggal, siswa_id, nama, kelas, aspek, permasalahan, arahan, batas_waktu, status, koordinasi, keterangan, file)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        params![user.id, p.tanggal, p.siswa_id, nama, kelas, p.aspek, p.permasalahan, p.arahan,
                p.batas_waktu, p.status, p.koordinasi, p.keterangan, file],
    )
    .map_err(|_| server_error())?;
    let id = db.last_insert_rowid();
    let created = one_json(&db, "SELECT * FROM penanganan WHERE id = ?", [id]).map_err(|_| server_error())?;
    Ok(json_response(
        StatusCode::CREATED,
        json!({ "ok": true, "data": created }),
    ))
}

async fn penanganan_update(
    State(st): State<Shared>,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Result<Json<Value>, JsonRejection>,
) -> ApiResult {
    let db = st.db.lock().unwrap();
    let user = require_user(&db, &headers)?;
    let id = parse_id(&id)?;
    let existing_file: Option<String> = db
        .query_row(
            "SELECT file FROM penanganan WHERE id = ? AND user_id = ?",
            params![id, user.id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|_| server_error())?
        .flatten();
    let Some(body) = body_ok(body) else {
        return Ok(invalid_data());
    };
    // Pastikan baris ada (file boleh NULL)
    let ada: Option<i64> = db
        .query_row(
            "SELECT id FROM penanganan WHERE id = ? AND user_id = ?",
            params![id, user.id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|_| server_error())?;
    if ada.is_none() {
        return Ok(not_found("Data tidak ditemukan."));
    }
    let (p, mut errors) = parse_penanganan(&body);
    let siswa: Option<(String, String)> = if errors.contains_key("siswa_id") {
        None
    } else {
        db.query_row("SELECT nama, kelas FROM siswa WHERE id = ?", [p.siswa_id], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .optional()
        .map_err(|_| server_error())?
    };
    let Some((nama, kelas)) = siswa else {
        errors.insert("siswa_id".into(), json!("Siswa tidak ditemukan."));
        return Ok(field_errors(&errors));
    };
    if !errors.is_empty() {
        return Ok(field_errors(&errors));
    }

    let mut file = existing_file.clone();
    if let Some(image) = body.get("image").and_then(Value::as_str) {
        if !image.is_empty() {
            match save_image_data(&st.root, image, "penanganan", "p") {
                Ok(f) => {
                    delete_image_file(&st.root, "penanganan", &existing_file);
                    file = Some(f);
                }
                Err(msg) => return Ok(image_error(msg)),
            }
        }
    } else if body.get("removeImage").and_then(Value::as_bool).unwrap_or(false) {
        delete_image_file(&st.root, "penanganan", &existing_file);
        file = None;
    }

    db.execute(
        "UPDATE penanganan
         SET tanggal = ?, siswa_id = ?, nama = ?, kelas = ?, aspek = ?, permasalahan = ?, arahan = ?, batas_waktu = ?, status = ?, koordinasi = ?, keterangan = ?, file = ?
         WHERE id = ? AND user_id = ?",
        params![p.tanggal, p.siswa_id, nama, kelas, p.aspek, p.permasalahan, p.arahan,
                p.batas_waktu, p.status, p.koordinasi, p.keterangan, file, id, user.id],
    )
    .map_err(|_| server_error())?;
    let updated = one_json(
        &db,
        "SELECT * FROM penanganan WHERE id = ? AND user_id = ?",
        params![id, user.id],
    )
    .map_err(|_| server_error())?;
    Ok(ok_json(json!({ "ok": true, "data": updated })))
}

async fn penanganan_delete(
    State(st): State<Shared>,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> ApiResult {
    let db = st.db.lock().unwrap();
    let user = require_user(&db, &headers)?;
    let id = parse_id(&id)?;
    let file: Option<String> = db
        .query_row(
            "SELECT file FROM penanganan WHERE id = ? AND user_id = ?",
            params![id, user.id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|_| server_error())?
        .flatten();
    let ada: Option<i64> = db
        .query_row(
            "SELECT id FROM penanganan WHERE id = ? AND user_id = ?",
            params![id, user.id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|_| server_error())?;
    if ada.is_none() {
        return Ok(not_found("Data tidak ditemukan."));
    }
    db.execute("DELETE FROM penanganan WHERE id = ?", [id])
        .map_err(|_| server_error())?;
    delete_image_file(&st.root, "penanganan", &file);
    Ok(ok_json(json!({ "ok": true })))
}

// ---------------------------------------------------------------------------
// Budaya Positif
// ---------------------------------------------------------------------------

struct BudayaParsed {
    tanggal: String,
    kelas: String,
    angkatan: String,
    kegiatan: String,
    keterangan: String,
}

fn parse_budaya(body: &Value) -> (BudayaParsed, Map<String, Value>) {
    let tanggal = get_str(body, "tanggal");
    let kelas = get_str(body, "kelas");
    let angkatan = get_str(body, "angkatan");
    let kegiatan = get_str(body, "kegiatan");
    let keterangan = get_str(body, "keterangan");

    let mut errors = Map::new();
    if !is_date(&tanggal) {
        errors.insert("tanggal".into(), json!("Tanggal wajib diisi (format YYYY-MM-DD)."));
    }
    if kelas.is_empty() || char_len(&kelas) > 50 {
        errors.insert("kelas".into(), json!("Kelas wajib dipilih."));
    }
    if angkatan.is_empty() || char_len(&angkatan) > 50 {
        errors.insert("angkatan".into(), json!("Tahun Angkatan wajib dipilih."));
    }
    if kegiatan.is_empty() || char_len(&kegiatan) > 300 {
        errors.insert("kegiatan".into(), json!("Kegiatan wajib diisi, maks 300 karakter."));
    }
    if char_len(&keterangan) > 500 {
        errors.insert("keterangan".into(), json!("Keterangan maks 500 karakter."));
    }
    (
        BudayaParsed {
            tanggal,
            kelas,
            angkatan,
            kegiatan,
            keterangan,
        },
        errors,
    )
}

async fn budaya_list(State(st): State<Shared>, headers: HeaderMap) -> ApiResult {
    let db = st.db.lock().unwrap();
    let user = require_user(&db, &headers)?;
    let rows = many_json(
        &db,
        "SELECT * FROM budaya_positif WHERE user_id = ? ORDER BY tanggal DESC, id DESC",
        [user.id],
    )
    .map_err(|_| server_error())?;
    Ok(ok_json(json!({ "ok": true, "data": rows })))
}

async fn budaya_create(
    State(st): State<Shared>,
    headers: HeaderMap,
    body: Result<Json<Value>, JsonRejection>,
) -> ApiResult {
    let db = st.db.lock().unwrap();
    let user = require_user(&db, &headers)?;
    let Some(body) = body_ok(body) else {
        return Ok(invalid_data());
    };
    let (p, errors) = parse_budaya(&body);
    if !errors.is_empty() {
        return Ok(field_errors(&errors));
    }
    let image = get_raw(&body, "image");
    if image.is_empty() {
        return Ok(bad_request(json!({
            "ok": false,
            "fieldErrors": { "foto": "Foto wajib diunggah." },
            "message": "Foto wajib diunggah."
        })));
    }
    let file = match save_image_data(&st.root, &image, "budaya_positif", "p") {
        Ok(f) => f,
        Err(msg) => return Ok(image_error(msg)),
    };
    db.execute(
        "INSERT INTO budaya_positif (user_id, tanggal, kelas, angkatan, kegiatan, keterangan, file) VALUES (?, ?, ?, ?, ?, ?, ?)",
        params![user.id, p.tanggal, p.kelas, p.angkatan, p.kegiatan, p.keterangan, file],
    )
    .map_err(|_| server_error())?;
    let id = db.last_insert_rowid();
    let created = one_json(&db, "SELECT * FROM budaya_positif WHERE id = ?", [id]).map_err(|_| server_error())?;
    Ok(json_response(
        StatusCode::CREATED,
        json!({ "ok": true, "data": created }),
    ))
}

async fn budaya_update(
    State(st): State<Shared>,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Result<Json<Value>, JsonRejection>,
) -> ApiResult {
    let db = st.db.lock().unwrap();
    let user = require_user(&db, &headers)?;
    let id = parse_id(&id)?;
    let existing: Option<String> = db
        .query_row(
            "SELECT file FROM budaya_positif WHERE id = ? AND user_id = ?",
            params![id, user.id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|_| server_error())?
        .flatten();
    let ada: Option<i64> = db
        .query_row(
            "SELECT id FROM budaya_positif WHERE id = ? AND user_id = ?",
            params![id, user.id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|_| server_error())?;
    if ada.is_none() {
        return Ok(not_found("Data tidak ditemukan."));
    }
    let Some(body) = body_ok(body) else {
        return Ok(invalid_data());
    };
    let (p, errors) = parse_budaya(&body);
    if !errors.is_empty() {
        return Ok(field_errors(&errors));
    }

    let mut file = existing.clone();
    let image = get_raw(&body, "image");
    if !image.is_empty() {
        match save_image_data(&st.root, &image, "budaya_positif", "p") {
            Ok(f) => {
                delete_image_file(&st.root, "budaya_positif", &existing);
                file = Some(f);
            }
            Err(msg) => return Ok(image_error(msg)),
        }
    }
    if file.is_none() {
        return Ok(bad_request(json!({
            "ok": false,
            "fieldErrors": { "foto": "Foto wajib diunggah." },
            "message": "Foto wajib diunggah."
        })));
    }

    db.execute(
        "UPDATE budaya_positif SET tanggal = ?, kelas = ?, angkatan = ?, kegiatan = ?, keterangan = ?, file = ? WHERE id = ? AND user_id = ?",
        params![p.tanggal, p.kelas, p.angkatan, p.kegiatan, p.keterangan, file, id, user.id],
    )
    .map_err(|_| server_error())?;
    let updated = one_json(
        &db,
        "SELECT * FROM budaya_positif WHERE id = ? AND user_id = ?",
        params![id, user.id],
    )
    .map_err(|_| server_error())?;
    Ok(ok_json(json!({ "ok": true, "data": updated })))
}

async fn budaya_delete(
    State(st): State<Shared>,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> ApiResult {
    let db = st.db.lock().unwrap();
    let user = require_user(&db, &headers)?;
    let id = parse_id(&id)?;
    let file: Option<String> = db
        .query_row(
            "SELECT file FROM budaya_positif WHERE id = ? AND user_id = ?",
            params![id, user.id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|_| server_error())?
        .flatten();
    let ada: Option<i64> = db
        .query_row(
            "SELECT id FROM budaya_positif WHERE id = ? AND user_id = ?",
            params![id, user.id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|_| server_error())?;
    if ada.is_none() {
        return Ok(not_found("Data tidak ditemukan."));
    }
    db.execute("DELETE FROM budaya_positif WHERE id = ?", [id])
        .map_err(|_| server_error())?;
    delete_image_file(&st.root, "budaya_positif", &file);
    Ok(ok_json(json!({ "ok": true })))
}

// ---------------------------------------------------------------------------
// Nilai
// ---------------------------------------------------------------------------

const NILAI_JENIS: [&str; 6] = ["Tugas", "Ulangan Harian", "Praktik", "Proyek", "UTS", "UAS"];

struct NilaiParsed {
    tanggal: String,
    kelas: String,
    mapel: String,
    materi: String,
    jenis: String,
    detail: Vec<Value>,
    terisi: i64,
    rata_rata: f64,
}

fn parse_nilai(body: &Value) -> (NilaiParsed, Map<String, Value>) {
    let tanggal = get_str(body, "tanggal");
    let kelas = get_str(body, "kelas");
    let mapel = get_str(body, "mapel");
    let materi = get_str(body, "materi");
    let jenis = get_str(body, "jenis");

    let mut errors = Map::new();
    if !is_date(&tanggal) {
        errors.insert("tanggal".into(), json!("Tanggal wajib diisi (format YYYY-MM-DD)."));
    }
    if kelas.is_empty() || char_len(&kelas) > 50 {
        errors.insert("kelas".into(), json!("Kelas wajib dipilih."));
    }
    if mapel.is_empty() || char_len(&mapel) > 100 {
        errors.insert("mapel".into(), json!("Mapel wajib diisi, maks 100 karakter."));
    }
    if materi.is_empty() {
        errors.insert("materi".into(), json!("Materi wajib dipilih."));
    } else if char_len(&materi) > 200 {
        errors.insert("materi".into(), json!("Materi maks 200 karakter."));
    }
    if !NILAI_JENIS.contains(&jenis.as_str()) {
        errors.insert("jenis".into(), json!("Pilih jenis yang sah."));
    }

    let mut detail = Vec::new();
    let mut detail_error = false;
    if let Some(Value::Array(arr)) = body.get("detail") {
        for d in arr {
            let siswa_id = int_value(d.get("siswa_id"));
            let nama = take_chars(&get_str(d, "nama"), 100);
            let skor = match d.get("skor") {
                None | Some(Value::Null) => None,
                Some(Value::String(s)) if s.is_empty() => None,
                Some(v) => {
                    let n = match v {
                        Value::Number(n) => n.as_f64(),
                        Value::String(s) => s.parse::<f64>().ok(),
                        _ => None,
                    };
                    match n {
                        Some(x) if (0.0..=100.0).contains(&x) && x.is_finite() => Some(x),
                        _ => {
                            detail_error = true;
                            None
                        }
                    }
                }
            };
            detail.push(json!({ "siswa_id": siswa_id, "nama": nama, "skor": skor }));
        }
    }
    if detail_error {
        errors.insert("detail".into(), json!("Nilai siswa harus angka 0–100."));
    }
    let skor_list: Vec<f64> = detail
        .iter()
        .filter_map(|d| d.get("skor").and_then(Value::as_f64))
        .collect();
    let terisi = skor_list.len() as i64;
    let rata_rata = if terisi > 0 {
        skor_list.iter().sum::<f64>() / terisi as f64
    } else {
        0.0
    };

    (
        NilaiParsed {
            tanggal,
            kelas,
            mapel,
            materi,
            jenis,
            detail,
            terisi,
            rata_rata,
        },
        errors,
    )
}

async fn nilai_list(State(st): State<Shared>, headers: HeaderMap) -> ApiResult {
    let db = st.db.lock().unwrap();
    let user = require_user(&db, &headers)?;
    let rows = many_json(
        &db,
        "SELECT * FROM nilai WHERE user_id = ? ORDER BY tanggal DESC, id DESC",
        [user.id],
    )
    .map_err(|_| server_error())?;
    Ok(ok_json(json!({ "ok": true, "data": rows })))
}

async fn nilai_create(
    State(st): State<Shared>,
    headers: HeaderMap,
    body: Result<Json<Value>, JsonRejection>,
) -> ApiResult {
    let db = st.db.lock().unwrap();
    let user = require_user(&db, &headers)?;
    let Some(body) = body_ok(body) else {
        return Ok(invalid_data());
    };
    let (p, errors) = parse_nilai(&body);
    if !errors.is_empty() {
        return Ok(field_errors(&errors));
    }
    db.execute(
        "INSERT INTO nilai (user_id, tanggal, kelas, mapel, materi, jenis, terisi, rata_rata, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        params![user.id, p.tanggal, p.kelas, p.mapel, p.materi, p.jenis, p.terisi, p.rata_rata, Value::Array(p.detail).to_string()],
    )
    .map_err(|_| server_error())?;
    let id = db.last_insert_rowid();
    let created = one_json(&db, "SELECT * FROM nilai WHERE id = ?", [id]).map_err(|_| server_error())?;
    Ok(json_response(
        StatusCode::CREATED,
        json!({ "ok": true, "data": created }),
    ))
}

async fn nilai_update(
    State(st): State<Shared>,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Result<Json<Value>, JsonRejection>,
) -> ApiResult {
    let db = st.db.lock().unwrap();
    let user = require_user(&db, &headers)?;
    let id = parse_id(&id)?;
    let exists: Option<i64> = db
        .query_row(
            "SELECT id FROM nilai WHERE id = ? AND user_id = ?",
            params![id, user.id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|_| server_error())?;
    if exists.is_none() {
        return Ok(not_found("Data tidak ditemukan."));
    }
    let Some(body) = body_ok(body) else {
        return Ok(invalid_data());
    };
    let (p, errors) = parse_nilai(&body);
    if !errors.is_empty() {
        return Ok(field_errors(&errors));
    }
    db.execute(
        "UPDATE nilai SET tanggal = ?, kelas = ?, mapel = ?, materi = ?, jenis = ?, terisi = ?, rata_rata = ?, detail = ? WHERE id = ? AND user_id = ?",
        params![p.tanggal, p.kelas, p.mapel, p.materi, p.jenis, p.terisi, p.rata_rata, Value::Array(p.detail).to_string(), id, user.id],
    )
    .map_err(|_| server_error())?;
    let updated = one_json(
        &db,
        "SELECT * FROM nilai WHERE id = ? AND user_id = ?",
        params![id, user.id],
    )
    .map_err(|_| server_error())?;
    Ok(ok_json(json!({ "ok": true, "data": updated })))
}

async fn nilai_delete(
    State(st): State<Shared>,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> ApiResult {
    let db = st.db.lock().unwrap();
    let user = require_user(&db, &headers)?;
    let id = parse_id(&id)?;
    let changes = db
        .execute("DELETE FROM nilai WHERE id = ? AND user_id = ?", params![id, user.id])
        .map_err(|_| server_error())?;
    if changes == 0 {
        return Ok(not_found("Data tidak ditemukan."));
    }
    Ok(ok_json(json!({ "ok": true })))
}

// ---------------------------------------------------------------------------
// Pengaturan: Manajemen User (administrator)
// ---------------------------------------------------------------------------

async fn users_list(State(st): State<Shared>, headers: HeaderMap) -> ApiResult {
    let db = st.db.lock().unwrap();
    require_admin(&db, &headers)?;
    let rows = many_json(
        &db,
        "SELECT id, name, email, role, created_at FROM users ORDER BY id ASC",
        NO_PARAMS,
    )
    .map_err(|_| server_error())?;
    Ok(ok_json(json!({ "ok": true, "data": rows })))
}

async fn users_create(
    State(st): State<Shared>,
    headers: HeaderMap,
    body: Result<Json<Value>, JsonRejection>,
) -> ApiResult {
    let db = st.db.lock().unwrap();
    require_admin(&db, &headers)?;
    let Some(body) = body_ok(body) else {
        return Ok(invalid_data());
    };
    let name = get_str(&body, "name");
    let email = get_str(&body, "email").to_lowercase();
    let password = get_raw(&body, "password");
    let role = {
        let r = get_str(&body, "role").to_lowercase();
        if r.is_empty() {
            "guru".to_string()
        } else {
            r
        }
    };

    let mut errors = Map::new();
    if name.is_empty() || char_len(&name) > 100 {
        errors.insert("name".into(), json!("Nama wajib diisi, maks 100 karakter."));
    }
    if !is_email(&email) {
        errors.insert("email".into(), json!("Format email tidak valid."));
    }
    if password.chars().count() < 6 {
        errors.insert("password".into(), json!("Kata sandi minimal 6 karakter."));
    }
    if role != "administrator" && role != "guru" {
        errors.insert("role".into(), json!("Role harus 'administrator' atau 'guru'."));
    }
    if !errors.contains_key("email") {
        let dup: Option<i64> = db
            .query_row("SELECT id FROM users WHERE email = ?", [&email], |r| r.get(0))
            .optional()
            .map_err(|_| server_error())?;
        if dup.is_some() {
            errors.insert("email".into(), json!("Email sudah digunakan."));
        }
    }
    if !errors.is_empty() {
        return Ok(field_errors(&errors));
    }

    db.execute(
        "INSERT INTO users (email, name, password_hash, role) VALUES (?, ?, ?, ?)",
        params![email, name, hash_password(&password), role],
    )
    .map_err(|_| server_error())?;
    let id = db.last_insert_rowid();
    let created = one_json(
        &db,
        "SELECT id, name, email, role, created_at FROM users WHERE id = ?",
        [id],
    )
    .map_err(|_| server_error())?;
    Ok(json_response(
        StatusCode::CREATED,
        json!({ "ok": true, "data": created }),
    ))
}

async fn users_update(
    State(st): State<Shared>,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Result<Json<Value>, JsonRejection>,
) -> ApiResult {
    let db = st.db.lock().unwrap();
    require_admin(&db, &headers)?;
    let id = parse_id(&id)?;
    let existing_role: Option<String> = db
        .query_row("SELECT role FROM users WHERE id = ?", [id], |r| r.get(0))
        .optional()
        .map_err(|_| server_error())?;
    let Some(existing_role) = existing_role else {
        return Ok(not_found("User tidak ditemukan."));
    };
    let Some(body) = body_ok(body) else {
        return Ok(invalid_data());
    };
    let name = get_str(&body, "name");
    let email = get_str(&body, "email").to_lowercase();
    let role = {
        let r = get_str(&body, "role").to_lowercase();
        if r.is_empty() {
            existing_role
        } else {
            r
        }
    };
    let password = get_raw(&body, "password"); // kosong = tidak diubah

    let mut errors = Map::new();
    if name.is_empty() || char_len(&name) > 100 {
        errors.insert("name".into(), json!("Nama wajib diisi, maks 100 karakter."));
    }
    if !is_email(&email) {
        errors.insert("email".into(), json!("Format email tidak valid."));
    }
    if role != "administrator" && role != "guru" {
        errors.insert("role".into(), json!("Role harus 'administrator' atau 'guru'."));
    }
    if !errors.contains_key("email") {
        let dup: Option<i64> = db
            .query_row(
                "SELECT id FROM users WHERE email = ? AND id != ?",
                params![email, id],
                |r| r.get(0),
            )
            .optional()
            .map_err(|_| server_error())?;
        if dup.is_some() {
            errors.insert("email".into(), json!("Email sudah digunakan."));
        }
    }
    if !password.is_empty() && password.chars().count() < 6 {
        errors.insert("password".into(), json!("Kata sandi minimal 6 karakter."));
    }
    if !errors.is_empty() {
        return Ok(field_errors(&errors));
    }

    if password.is_empty() {
        db.execute(
            "UPDATE users SET name = ?, email = ?, role = ? WHERE id = ?",
            params![name, email, role, id],
        )
        .map_err(|_| server_error())?;
    } else {
        db.execute(
            "UPDATE users SET name = ?, email = ?, role = ?, password_hash = ? WHERE id = ?",
            params![name, email, role, hash_password(&password), id],
        )
        .map_err(|_| server_error())?;
    }
    let updated = one_json(
        &db,
        "SELECT id, name, email, role, created_at FROM users WHERE id = ?",
        [id],
    )
    .map_err(|_| server_error())?;
    Ok(ok_json(json!({ "ok": true, "data": updated })))
}

async fn users_delete(
    State(st): State<Shared>,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> ApiResult {
    let db = st.db.lock().unwrap();
    let admin = require_admin(&db, &headers)?;
    let id = parse_id(&id)?;
    if id == admin.id {
        return Ok(bad_request(json!({
            "ok": false,
            "message": "Tidak dapat menghapus akun sendiri."
        })));
    }
    let target_role: Option<String> = db
        .query_row("SELECT role FROM users WHERE id = ?", [id], |r| r.get(0))
        .optional()
        .map_err(|_| server_error())?;
    let Some(target_role) = target_role else {
        return Ok(not_found("User tidak ditemukan."));
    };
    if target_role == "administrator" {
        let admin_count: i64 = db
            .query_row(
                "SELECT COUNT(*) FROM users WHERE role = 'administrator'",
                NO_PARAMS,
                |r| r.get(0),
            )
            .map_err(|_| server_error())?;
        if admin_count <= 1 {
            return Ok(bad_request(json!({
                "ok": false,
                "message": "Tidak dapat menghapus administrator terakhir."
            })));
        }
    }
    db.execute("DELETE FROM jurnal WHERE user_id = ?", [id])
        .map_err(|_| server_error())?;
    db.execute("DELETE FROM users WHERE id = ?", [id])
        .map_err(|_| server_error())?;
    Ok(ok_json(json!({ "ok": true })))
}

// Pastikan AppState dipakai bila modul diubah (menghindari peringatan impor).
#[allow(dead_code)]
fn _assert_state(_: &AppState) {}

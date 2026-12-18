//! http_util.rs - Helper respons JSON, cookie, dan sesi login.

use crate::auth::{hash_token, new_token};
use axum::extract::Request;
use axum::http::{header, HeaderMap, HeaderName, HeaderValue, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use chrono::{DateTime, Duration, SecondsFormat, Utc};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

pub const SESSION_COOKIE: &str = "sid";
pub const SESSION_TTL_SECS: i64 = 60 * 60 * 24 * 7; // 7 hari

/// Header keamanan/privasi dasar untuk semua respons:
/// jangan bocorkan referrer, jenis konten, atau izin perangkat.
pub async fn security_headers(req: Request, next: Next) -> Response {
    let mut resp = next.run(req).await;
    let headers = resp.headers_mut();
    headers.insert(
        HeaderName::from_static("x-content-type-options"),
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        HeaderName::from_static("x-frame-options"),
        HeaderValue::from_static("DENY"),
    );
    headers.insert(
        HeaderName::from_static("referrer-policy"),
        HeaderValue::from_static("no-referrer"),
    );
    headers.insert(
        HeaderName::from_static("permissions-policy"),
        HeaderValue::from_static("geolocation=(), microphone=(), camera=()"),
    );
    resp
}

pub fn json_response(status: StatusCode, value: Value) -> Response {
    let body = value.to_string();
    (
        status,
        [
            (header::CONTENT_TYPE, "application/json; charset=utf-8"),
            (header::CACHE_CONTROL, "no-store"),
        ],
        body,
    )
        .into_response()
}

pub fn ok_json(value: Value) -> Response {
    json_response(StatusCode::OK, value)
}

pub fn json_with_cookie(status: StatusCode, value: Value, cookie: &str) -> Response {
    let mut resp = json_response(status, value);
    if let Ok(v) = HeaderValue::from_str(cookie) {
        resp.headers_mut().insert(header::SET_COOKIE, v);
    }
    resp
}

pub fn text_response(status: StatusCode, text: &str) -> Response {
    (
        status,
        [(header::CONTENT_TYPE, "text/plain; charset=utf-8")],
        text.to_string(),
    )
        .into_response()
}

pub fn unauthorized() -> Response {
    json_response(
        StatusCode::UNAUTHORIZED,
        json!({ "ok": false, "message": "Belum masuk." }),
    )
}

pub fn forbidden() -> Response {
    json_response(
        StatusCode::FORBIDDEN,
        json!({ "ok": false, "message": "Hanya administrator." }),
    )
}

pub fn not_found(message: &str) -> Response {
    json_response(StatusCode::NOT_FOUND, json!({ "ok": false, "message": message }))
}

pub fn bad_request(value: Value) -> Response {
    json_response(StatusCode::BAD_REQUEST, value)
}

pub fn invalid_id() -> Response {
    json_response(
        StatusCode::BAD_REQUEST,
        json!({ "ok": false, "message": "ID tidak valid." }),
    )
}

pub fn invalid_data() -> Response {
    json_response(
        StatusCode::BAD_REQUEST,
        json!({ "ok": false, "message": "Data tidak valid." }),
    )
}

pub fn server_error() -> Response {
    json_response(
        StatusCode::INTERNAL_SERVER_ERROR,
        json!({ "ok": false, "message": "Terjadi kesalahan server." }),
    )
}

pub fn field_errors(errors: &serde_json::Map<String, Value>) -> Response {
    bad_request(json!({
        "ok": false,
        "fieldErrors": errors,
        "message": "Periksa kembali isian Anda.",
    }))
}

/// Ambil nilai cookie berdasarkan nama.
pub fn cookie(headers: &HeaderMap, name: &str) -> Option<String> {
    let header = headers.get(header::COOKIE)?.to_str().ok()?;
    for part in header.split(';') {
        if let Some(idx) = part.find('=') {
            if part[..idx].trim() == name {
                return Some(part[idx + 1..].trim().to_string());
            }
        }
    }
    None
}

pub struct SessionUser {
    pub id: i64,
    pub email: String,
    pub name: String,
    pub role: String,
}

/// User yang sedang login berdasarkan cookie sesi, atau None.
pub fn get_session_user(db: &Connection, headers: &HeaderMap) -> Option<SessionUser> {
    let token = cookie(headers, SESSION_COOKIE)?;
    let token_hash = hash_token(&token);

    let row = db
        .prepare(
            "SELECT u.id, u.email, u.name, u.role, s.expires_at
             FROM sessions s JOIN users u ON u.id = s.user_id
             WHERE s.token_hash = ?1",
        )
        .ok()?
        .query_row(params![token_hash], |r| {
            Ok((
                SessionUser {
                    id: r.get(0)?,
                    email: r.get(1)?,
                    name: r.get(2)?,
                    role: r.get(3)?,
                },
                r.get::<_, String>(4)?,
            ))
        })
        .optional()
        .ok()??;

    let (user, expires_at) = row;
    let expired = match DateTime::parse_from_rfc3339(&expires_at) {
        Ok(dt) => dt.timestamp_millis() < Utc::now().timestamp_millis(),
        Err(_) => true,
    };
    if expired {
        let _ = db
            .prepare("DELETE FROM sessions WHERE token_hash = ?1")
            .and_then(|mut s| s.execute(params![hash_token(&token)]));
        return None;
    }
    Some(user)
}

/// Buat sesi baru; kembalikan (token, nilai cookie Set-Cookie).
pub fn create_session(db: &Connection, user_id: i64) -> Option<(String, String)> {
    let token = new_token();
    let expires_at = (Utc::now() + Duration::seconds(SESSION_TTL_SECS))
        .to_rfc3339_opts(SecondsFormat::Millis, true);
    db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
        .and_then(|mut s| s.execute(params![hash_token(&token), user_id, expires_at]))
        .ok()?;
    let cookie = format!(
        "{SESSION_COOKIE}={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age={SESSION_TTL_SECS}"
    );
    Some((token, cookie))
}

/// Hapus sesi milik cookie saat ini dan kembalikan Set-Cookie pengosongnya.
pub fn clear_session(db: &Connection, headers: &HeaderMap) -> String {
    if let Some(token) = cookie(headers, SESSION_COOKIE) {
        let _ = db
            .prepare("DELETE FROM sessions WHERE token_hash = ?1")
            .and_then(|mut s| s.execute(params![hash_token(&token)]));
    }
    format!("{SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0")
}

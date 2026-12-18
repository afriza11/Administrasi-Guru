//! static_files.rs - Penyajian file statis dengan proteksi path traversal,
//! daftar berkas terblokir, dan pembatasan akses (port dari handleStatic).

use crate::http_util::{get_session_user, json_response, text_response};
use crate::Shared;
use axum::extract::{OriginalUri, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use percent_encoding::percent_decode_str;
use serde_json::json;
use std::path::{Component, Path, PathBuf};

/// Ekstensi yang boleh disajikan publik.
const STATIC_EXTENSIONS: &[&str] = &[
    ".html", ".css", ".js", ".json", ".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp", ".ico",
    ".woff", ".woff2", ".txt",
];

/// Berkas/folder yang tidak boleh diakses publik.
const BLOCKED_PATHS: &[&str] = &[
    "server.js",
    "db.js",
    "seed.js",
    "manage.js",
    "package.json",
    "package-lock.json",
    "Cargo.toml",
    "Cargo.lock",
    "src",
    "target",
    "backups",
    "data",
    "tools",
    "node_modules",
    ".env",
    ".git",
];

fn mime_for(ext: &str) -> &'static str {
    match ext {
        ".html" => "text/html; charset=utf-8",
        ".css" => "text/css; charset=utf-8",
        ".js" => "text/javascript; charset=utf-8",
        ".json" => "application/json; charset=utf-8",
        ".png" => "image/png",
        ".jpg" | ".jpeg" => "image/jpeg",
        ".gif" => "image/gif",
        ".svg" => "image/svg+xml",
        ".webp" => "image/webp",
        ".ico" => "image/x-icon",
        ".woff" => "font/woff",
        ".woff2" => "font/woff2",
        ".txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

/// Gabungkan root dengan path relatif; tolak `..` agar tidak keluar dari root.
fn safe_join(root: &Path, rel: &str) -> Option<PathBuf> {
    let mut out = root.to_path_buf();
    for comp in Path::new(rel).components() {
        match comp {
            Component::Normal(c) => out.push(c),
            Component::CurDir => {}
            Component::RootDir | Component::Prefix(_) => {}
            Component::ParentDir => return None,
        }
    }
    Some(out)
}

fn redirect(location: &str) -> Response {
    (StatusCode::FOUND, [(header::LOCATION, location.to_string())], "").into_response()
}

pub async fn serve(
    State(st): State<Shared>,
    OriginalUri(uri): OriginalUri,
    headers: HeaderMap,
) -> Response {
    let pathname = percent_decode_str(uri.path()).decode_utf8_lossy().to_string();

    if pathname.starts_with("/api/") {
        return json_response(
            StatusCode::NOT_FOUND,
            json!({ "ok": false, "message": "Endpoint tidak ditemukan." }),
        );
    }

    // URL pendek & netral untuk halaman aplikasi: /app
    // (nama file internal seperti dashboard.html tidak tampil di address bar)
    if pathname == "/dashboard.html" {
        return redirect("/app");
    }
    let (pathname, is_app_page) = if pathname == "/app" || pathname == "/app/" {
        ("/dashboard.html".to_string(), true)
    } else if pathname == "/" {
        ("/index.html".to_string(), false)
    } else {
        (pathname, false)
    };

    {
        let db = st.db.lock().unwrap();
        // Lindungi halaman yang butuh login
        if is_app_page && get_session_user(&db, &headers).is_none() {
            return redirect("/");
        }
        // File unggahan (foto) hanya boleh diakses setelah login
        if pathname.starts_with("/uploads/") && get_session_user(&db, &headers).is_none() {
            return text_response(StatusCode::UNAUTHORIZED, "401 Unauthorized");
        }
    }

    let Some(file_path) = safe_join(&st.root, &pathname) else {
        return text_response(StatusCode::FORBIDDEN, "403 Forbidden");
    };

    let rel = file_path
        .strip_prefix(&st.root)
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .unwrap_or_default();
    let first_seg = rel.split('/').next().unwrap_or("");
    if BLOCKED_PATHS.contains(&rel.as_str())
        || BLOCKED_PATHS.contains(&first_seg)
        || rel.starts_with("data/")
    {
        return text_response(StatusCode::FORBIDDEN, "403 Forbidden");
    }

    let ext = file_path
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy().to_lowercase()))
        .unwrap_or_default();
    if !STATIC_EXTENSIONS.contains(&ext.as_str()) {
        return text_response(StatusCode::FORBIDDEN, "403 Forbidden");
    }

    match std::fs::read(&file_path) {
        Ok(data) => {
            // HTML/CSS/JS selalu divalidasi ulang; aset statis boleh di-cache.
            let cache = if matches!(ext.as_str(), ".html" | ".css" | ".js" | ".json") {
                "no-cache"
            } else {
                "public, max-age=300"
            };
            (
                StatusCode::OK,
                [
                    (header::CONTENT_TYPE, mime_for(&ext)),
                    (header::CACHE_CONTROL, cache),
                ],
                data,
            )
                .into_response()
        }
        Err(_) => text_response(StatusCode::NOT_FOUND, "404 Not Found"),
    }
}

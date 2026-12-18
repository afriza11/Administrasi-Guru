//! main.rs - Titik masuk backend Rust (axum + SQLite).
//!
//! Jalankan:
//!   cargo run                 # server di http://localhost:3000
//!   cargo run -- seed         # akun demo
//!   cargo run -- user list    # kelola pengguna
//!
//! Env opsional: PORT (default 3000), HOST (default semua interface).

mod api;
mod auth;
mod cli;
mod db;
mod http_util;
mod static_files;

use axum::extract::DefaultBodyLimit;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

pub struct AppState {
    pub db: Mutex<rusqlite::Connection>,
    pub root: PathBuf,
}
pub type Shared = Arc<AppState>;

fn print_help() {
    println!(
        "{}",
        [
            "Pemakaian: aplikasi-guru [perintah]",
            "",
            "  serve (default)   jalankan server web",
            "  seed              isi akun demo",
            "  user <perintah>   kelola pengguna (lihat: user)",
            "  help              tampilkan bantuan ini",
            "",
            "Variabel lingkungan: PORT (default 3000), HOST (default semua interface)",
        ]
        .join("\n")
    );
}

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let cmd = args.first().map(String::as_str).unwrap_or("serve");
    match cmd {
        "serve" => serve().await,
        "seed" => cli::seed(),
        "user" => cli::user(&args[1..]),
        "help" | "-h" | "--help" => print_help(),
        other => {
            eprintln!("Perintah tidak dikenal: {other}");
            print_help();
            std::process::exit(1);
        }
    }
}

async fn serve() {
    let root = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
    let db_path = db::default_path(&root);
    let conn = db::open(&db_path).expect("gagal membuka database");
    let state = Arc::new(AppState {
        db: Mutex::new(conn),
        root,
    });

    let app = api::router(state.clone());

    let port: u16 = std::env::var("PORT")
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(3000);
    let host = std::env::var("HOST").unwrap_or_else(|_| "0.0.0.0".to_string());
    let addr: SocketAddr = format!("{host}:{port}")
        .parse()
        .expect("alamat HOST/PORT tidak valid");

    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .unwrap_or_else(|e| panic!("gagal listen di {addr}: {e}"));

    let display_host = if host == "0.0.0.0" { "localhost" } else { &host };
    let n_users: i64 = {
        let guard = state.db.lock().unwrap();
        const NO_PARAMS: () = ();
        guard
            .query_row("SELECT COUNT(*) FROM users", NO_PARAMS, |r| r.get(0))
            .unwrap_or(0)
    };
    println!("Server berjalan di http://{display_host}:{port}");
    println!("Pengguna terdaftar: {n_users}. Login: http://{display_host}:{port}");

    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .await
    .expect("server berhenti karena error");
}

// Dipakai oleh router (DefaultBodyLimit diimpor di api.rs); impor di sini tidak perlu.
#[allow(dead_code)]
fn _unused(_: DefaultBodyLimit) {}

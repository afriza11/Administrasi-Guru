//! auth.rs - Hash kata sandi (scrypt), token sesi, dan utilitas acak.
//! Format hash sama dengan versi Node: `scrypt$16384$<salt hex>$<hash hex>`.
//! Salt dipakai sebagai bytes dari string hex (sama seperti Node), agar hash
//! lama tetap dapat diverifikasi.

use rand::rngs::OsRng;
use rand::RngCore;
use scrypt::{scrypt, Params};
use sha2::{Digest, Sha256};

pub fn random_hex(n: usize) -> String {
    let mut buf = vec![0u8; n];
    OsRng.fill_bytes(&mut buf);
    hex::encode(buf)
}

pub fn hash_password(password: &str) -> String {
    let salt = random_hex(16);
    let mut out = [0u8; 64];
    let params = Params::new(14, 8, 1).expect("parameter scrypt valid");
    scrypt(password.as_bytes(), salt.as_bytes(), &params, &mut out).expect("scrypt");
    format!("scrypt$16384${}${}", salt, hex::encode(out))
}

pub fn verify_password(password: &str, stored: &str) -> bool {
    let parts: Vec<&str> = stored.split('$').collect();
    if parts.len() != 4 || parts[0] != "scrypt" {
        return false;
    }
    let n: u32 = match parts[1].parse() {
        Ok(v) => v,
        Err(_) => return false,
    };
    let salt = parts[2];
    let expected = match hex::decode(parts[3]) {
        Ok(v) => v,
        Err(_) => return false,
    };
    if expected.is_empty() {
        return false;
    }
    let log_n = match log2_exact(n) {
        Some(v) => v,
        None => return false,
    };
    let params = match Params::new(log_n, 8, 1) {
        Ok(p) => p,
        Err(_) => return false,
    };
    let mut actual = vec![0u8; expected.len()];
    if scrypt(password.as_bytes(), salt.as_bytes(), &params, &mut actual).is_err() {
        return false;
    }
    ct_eq(&expected, &actual)
}

fn log2_exact(n: u32) -> Option<u8> {
    if n == 0 || !n.is_power_of_two() {
        return None;
    }
    Some(n.trailing_zeros() as u8)
}

/// Perbandingan waktu-konstan.
pub fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

pub fn new_token() -> String {
    random_hex(32)
}

pub fn hash_token(token: &str) -> String {
    hex::encode(Sha256::digest(token.as_bytes()))
}

#[cfg(test)]
mod tests {
    use super::*;

    // Hash dibuat oleh implementasi Node asli (crypto.scryptSync), untuk
    // memastikan hash lama di database tetap bisa diverifikasi.
    const NODE_HASH: &str = "scrypt$16384$00112233445566778899aabbccddeeff$d72acb0c7b701d8167e45ff250c68cfdd0848da59297e358714d3ecfbadf01337362bc112e3f994ab735ce2f21d8e09566b5e2ce55d361dc15885e6e0dfdebd8";

    #[test]
    fn verifies_hash_created_by_node() {
        assert!(verify_password("rahasia123", NODE_HASH));
        assert!(!verify_password("salah", NODE_HASH));
    }

    #[test]
    fn hash_roundtrip() {
        let h = hash_password("Test123");
        assert!(verify_password("Test123", &h));
        assert!(!verify_password("Test124", &h));
    }
}

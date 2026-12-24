//! The Electron app's saved server passwords ("Keep me signed in" in 0.16), moved into this app's vault once,
//! on the start that brings the old app's data over (legacy.rs). Windows only: elsewhere people type each
//! password once more.
//!
//! 0.16 kept them in its config.json as "server": { <serverId>: hex of safeStorage.encryptString(password) }.
//! Electron's safeStorage is Chromium's OSCrypt: "v10", a 12-byte nonce, then the AES-256-GCM ciphertext and
//! tag. The AES key is in the old app's "Local State" file (os_crypt.encrypted_key: "DPAPI" and the key,
//! protected by Windows for this Windows user only). A value without "v10" is protected by DPAPI alone (as
//! older Chromium did).
//!
//! Each password is decrypted in memory (wiped afterwards) and written straight into the vault as
//! pw:<serverId> (vault.rs), unless the vault already holds one for that server. No password is logged,
//! returned to the page or written anywhere else.

use aes_gcm::{
    aead::{generic_array::GenericArray, Aead, KeyInit},
    Aes256Gcm,
};
use base64::Engine;
use serde_json::Value;
use std::{fs, path::Path};
use zeroize::Zeroizing;

/// What Windows' DPAPI protected for this user, unprotected
fn unprotect(data: &[u8]) -> Option<Zeroizing<Vec<u8>>> {
    use windows_sys::Win32::{
        Foundation::LocalFree,
        Security::Cryptography::{CryptUnprotectData, CRYPT_INTEGER_BLOB},
    };
    const CRYPTPROTECT_UI_FORBIDDEN: u32 = 0x1;
    let input = CRYPT_INTEGER_BLOB {
        cbData: u32::try_from(data.len()).ok()?,
        pbData: data.as_ptr().cast_mut(),
    };
    let mut output = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: std::ptr::null_mut(),
    };
    // SAFETY: `input` points at `data` for its whole length and is only read; Windows fills `output` with a
    // buffer of its own, which is copied, wiped and freed below
    let ok = unsafe {
        CryptUnprotectData(
            &input,
            std::ptr::null_mut(),
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut output,
        )
    };
    if ok == 0 || output.pbData.is_null() {
        return None;
    }
    let len = output.cbData as usize;
    // SAFETY: Windows answered `len` bytes at `output.pbData`
    let bytes = Zeroizing::new(unsafe { std::slice::from_raw_parts(output.pbData, len) }.to_vec());
    // SAFETY: the buffer is Windows' (LocalAlloc) and isn't used after this
    unsafe {
        std::ptr::write_bytes(output.pbData, 0, len);
        LocalFree(output.pbData as _);
    }
    Some(bytes)
}

fn from_hex(text: &str) -> Option<Vec<u8>> {
    if text.len() % 2 != 0 {
        return None;
    }
    (0..text.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(text.get(i..i + 2)?, 16).ok())
        .collect()
}

/// the old app's OSCrypt key, from its Local State file
fn os_crypt_key(old_dir: &Path) -> Option<Zeroizing<Vec<u8>>> {
    let text = fs::read_to_string(old_dir.join("Local State")).ok()?;
    let state: Value = serde_json::from_str(&text).ok()?;
    let encoded = state.get("os_crypt")?.get("encrypted_key")?.as_str()?;
    let wrapped = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .ok()?;
    let key = unprotect(wrapped.strip_prefix(b"DPAPI")?)?;
    (key.len() == 32).then_some(key)
}

fn decrypt(key: Option<&[u8]>, blob: &[u8]) -> Option<Zeroizing<Vec<u8>>> {
    match blob.strip_prefix(b"v10") {
        Some(sealed) => {
            if sealed.len() < 12 + 16 {
                return None;
            }
            let (nonce, rest) = sealed.split_at(12);
            let cipher = Aes256Gcm::new_from_slice(key?).ok()?;
            cipher
                .decrypt(GenericArray::from_slice(nonce), rest)
                .ok()
                .map(Zeroizing::new)
        }
        None => unprotect(blob),
    }
}

/// Moves the saved passwords of the old app (its data folder) into the vault. Answers how many were moved
/// and how many it had.
pub fn import(old_dir: &Path) -> (usize, usize) {
    let config = fs::read_to_string(old_dir.join("config.json"))
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok());
    let Some(Value::Object(servers)) = config.as_ref().and_then(|c| c.get("server")) else {
        return (0, 0);
    };
    let key = os_crypt_key(old_dir);
    let mut moved = 0;
    for (server_id, value) in servers {
        let Some(blob) = value.as_str().and_then(from_hex) else {
            continue;
        };
        let Some(plain) = decrypt(key.as_ref().map(|k| k.as_slice()), &blob) else {
            continue;
        };
        let Ok(password) = std::str::from_utf8(&plain) else {
            continue;
        };
        if password.is_empty() || server_id.is_empty() {
            continue;
        }
        match crate::vault::put_new(&format!("pw:{server_id}"), password) {
            Ok(true) => moved += 1,
            Ok(false) => {}
            Err(e) => log::warn!("Could not keep an old saved password in the vault: {e}"),
        }
    }
    (moved, servers.len())
}

//! Saved logins (window.sourVault in the page): the system's own password store (Windows Credential Manager,
//! the macOS keychain, the Secret Service on Linux) under the service name "sour-apps", shared by every Sour
//! app. nd_login signs in to Navidrome with a saved password without the password ever going back to the page.

use serde::Serialize;
use serde_json::{json, Value};
use std::time::Duration;

const SERVICE: &str = "sour-apps";

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())
}

fn entry(key: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, key).map_err(|e| e.to_string())
}

fn read(key: &str) -> Result<Option<String>, String> {
    match entry(key)?.get_password() {
        Ok(value) => Ok(Some(value)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

/// Keeps a value only where the vault has none yet (true when it was written). For the old app's saved
/// passwords (old_passwords.rs); blocking.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn put_new(key: &str, value: &str) -> Result<bool, String> {
    if read(key)?.is_some() {
        return Ok(false);
    }
    entry(key)?.set_password(value).map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
pub async fn vault_available() -> bool {
    blocking(|| match entry("sour-vault-check") {
        Ok(e) => matches!(e.get_password(), Ok(_) | Err(keyring::Error::NoEntry)),
        Err(_) => false,
    })
    .await
    .unwrap_or(false)
}

#[tauri::command]
pub async fn vault_get(key: String) -> Result<Option<String>, String> {
    blocking(move || read(&key)).await?
}

#[tauri::command]
pub async fn vault_set(key: String, value: String) -> Result<(), String> {
    blocking(move || entry(&key)?.set_password(&value).map_err(|e| e.to_string())).await?
}

#[tauri::command]
pub async fn vault_delete(key: String) -> Result<(), String> {
    blocking(move || match entry(&key)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    })
    .await?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NdLogin {
    token: String,
    subsonic_salt: String,
    subsonic_token: String,
    username: String,
}

/// The saved login for a server: the password under "pw:<serverKey>" (either the password itself or JSON
/// {"username", "password"}) and the user name from the call, that JSON, or "user:<serverKey>".
fn saved_login(server_key: &str, username: Option<String>) -> Result<(String, String), String> {
    let raw = read(&format!("pw:{server_key}"))?.ok_or("no-password")?;
    let (json_user, password) = match serde_json::from_str::<Value>(&raw) {
        Ok(Value::Object(map)) if map.get("password").and_then(Value::as_str).is_some() => (
            map.get("username")
                .and_then(Value::as_str)
                .map(str::to_string),
            map["password"].as_str().unwrap_or_default().to_string(),
        ),
        _ => (None, raw),
    };
    let user = username
        .filter(|u| !u.is_empty())
        .or(json_user)
        .or_else(|| read(&format!("user:{server_key}")).ok().flatten())
        .ok_or("no-username")?;
    Ok((user, password))
}

/// Signs in to Navidrome (POST {base}/auth/login). Fails with "no-password", "no-username", "http-<status>"
/// (429: too many tries) or "network: ...".
#[tauri::command]
pub async fn nd_login(
    server_key: String,
    base: String,
    username: Option<String>,
) -> Result<NdLogin, String> {
    let (user, password) = blocking(move || saved_login(&server_key, username)).await??;
    let url = format!("{}/auth/login", base.trim_end_matches('/'));
    let client = tauri_plugin_http::reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;
    let body = serde_json::to_vec(&json!({ "username": user, "password": password }))
        .map_err(|e| e.to_string())?;
    let response = client
        .post(&url)
        .header("Content-Type", "application/json")
        .body(body)
        .send()
        .await
        .map_err(|e| format!("network: {e}"))?;
    let status = response.status().as_u16();
    if status != 200 {
        return Err(format!("http-{status}"));
    }
    let bytes = response
        .bytes()
        .await
        .map_err(|e| format!("network: {e}"))?;
    let answer: Value = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
    let field = |name: &str| {
        answer
            .get(name)
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string()
    };
    let token = field("token");
    if token.is_empty() {
        return Err("http-200-no-token".into());
    }
    let answered_user = field("username");
    Ok(NdLogin {
        subsonic_salt: field("subsonicSalt"),
        subsonic_token: field("subsonicToken"),
        token,
        username: if answered_user.is_empty() {
            user
        } else {
            answered_user
        },
    })
}

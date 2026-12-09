//! Messages from the native side to the page. The page's shim (src/renderer/platform/tauri-api.ts) listens to
//! one event, "sour-bus", and hands each message to the listeners of its channel, the way the Electron
//! preload's ipcRenderer.on(channel) did, so the page code keeps its old channel names.

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter};

#[derive(Clone, Serialize)]
struct BusMessage<'a> {
    channel: &'a str,
    args: Value,
}

/// `args` is the list of arguments the page's listener gets after the (empty) event
pub fn emit(app: &AppHandle, channel: &str, args: Value) {
    let _ = app.emit("sour-bus", BusMessage { channel, args });
}

pub fn toast(app: &AppHandle, kind: &str, message: &str) {
    emit(
        app,
        "toast-from-main",
        serde_json::json!([{ "message": message, "type": kind }]),
    );
}

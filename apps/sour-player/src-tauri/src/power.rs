//! Keeping the computer awake while music plays (use-power-save-blocker.ts). The keep-awake handle lives on
//! one thread of its own for its whole life, so it never has to move between threads.

use std::sync::{
    mpsc::{channel, Sender},
    Mutex,
};
use tauri::State;

enum Ask {
    Start { full: bool, name: String },
    Stop,
}

pub struct Power(Mutex<Sender<Ask>>);

impl Power {
    pub fn start() -> Self {
        let (tx, rx) = channel::<Ask>();
        std::thread::spawn(move || {
            let mut awake: Option<keepawake::KeepAwake> = None;
            while let Ok(ask) = rx.recv() {
                match ask {
                    Ask::Start { full, name } => {
                        if awake.is_some() {
                            continue;
                        }
                        match keepawake::Builder::default()
                            .display(full)
                            .idle(true)
                            .reason("Playing music")
                            .app_name(name.as_str())
                            .app_reverse_domain("com.urmomnumber1.sourplayer")
                            .create()
                        {
                            Ok(handle) => awake = Some(handle),
                            Err(e) => log::warn!("Could not keep the computer awake: {e}"),
                        }
                    }
                    Ask::Stop => awake = None,
                }
            }
        });
        Self(Mutex::new(tx))
    }

    fn send(&self, ask: Ask) {
        let _ = self.0.lock().unwrap_or_else(|e| e.into_inner()).send(ask);
    }
}

#[tauri::command]
pub fn power_save_start(app: tauri::AppHandle, power: State<'_, Power>, full: bool) -> bool {
    power.send(Ask::Start {
        full,
        name: app.package_info().name.clone(),
    });
    true
}

#[tauri::command]
pub fn power_save_stop(power: State<'_, Power>) -> bool {
    power.send(Ask::Stop);
    true
}

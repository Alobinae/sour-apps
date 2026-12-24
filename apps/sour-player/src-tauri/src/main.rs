// no console window behind the app on Windows (release builds)
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // CI's start-up check only: this exe standing in for mpv (mpv.rs)
    if sour_player_lib::fake_mpv() {
        return;
    }
    sour_player_lib::run()
}

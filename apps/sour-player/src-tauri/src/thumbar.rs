//! Windows: previous, play / pause and next under the taskbar thumbnail (the Electron app's sour-thumbar in
//! sour-window.ts). The page says whether music is playing (window.api.ipc.send('sour-thumbar', playing),
//! tauri-api.ts); a click goes back as 'sour-thumbar-click' with "prev", "toggle" or "next". The buttons
//! belong to the window's taskbar button, which Windows makes anew when the window comes back from the tray,
//! so they are added again each time it does. Other systems have no such buttons: the command does nothing.

use tauri::AppHandle;

/// window.api.ipc.send('sour-thumbar', playing)
#[tauri::command]
pub fn thumbar_set(app: AppHandle, playing: bool) {
    #[cfg(windows)]
    {
        let on_main = app.clone();
        let _ = app.run_on_main_thread(move || imp::set(&on_main, playing));
    }
    #[cfg(not(windows))]
    let _ = (app, playing);
}

/// the start-up check: the buttons go on the taskbar (on the main thread, like every change to them)
#[cfg(windows)]
pub fn smoke(app: &AppHandle) -> String {
    let (tx, rx) = std::sync::mpsc::channel();
    let on_main = app.clone();
    let asked = app.run_on_main_thread(move || {
        imp::set(&on_main, false);
        let _ = tx.send(imp::state());
    });
    if asked.is_err() {
        return "the main thread did not answer".into();
    }
    rx.recv_timeout(std::time::Duration::from_secs(10))
        .unwrap_or_else(|_| "the main thread did not answer".into())
}

#[cfg(not(windows))]
pub fn smoke(_app: &AppHandle) -> String {
    "not on this system".into()
}

#[cfg(windows)]
mod imp {
    use std::{
        cell::RefCell,
        sync::{
            atomic::{AtomicU32, Ordering},
            OnceLock,
        },
    };

    use serde_json::json;
    use tauri::AppHandle;
    use windows::{
        core::w,
        Win32::{
            Foundation::{HWND, LPARAM, LRESULT, WPARAM},
            Graphics::Gdi::{
                CreateBitmap, CreateDIBSection, DeleteObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB,
                DIB_RGB_COLORS,
            },
            System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED},
            UI::{
                Shell::{
                    DefSubclassProc, ITaskbarList3, SetWindowSubclass, TaskbarList, THBF_ENABLED,
                    THBN_CLICKED, THB_FLAGS, THB_ICON, THB_TOOLTIP, THUMBBUTTON,
                },
                WindowsAndMessaging::{
                    CreateIconIndirect, GetSystemMetrics, RegisterWindowMessageW, HICON, ICONINFO,
                    SM_CXSMICON, WM_COMMAND,
                },
            },
        },
    };

    const ID_PREV: u32 = 0x5301;
    const ID_TOGGLE: u32 = 0x5302;
    const ID_NEXT: u32 = 0x5303;
    const SUBCLASS_ID: usize = 0x5350;

    static APP: OnceLock<AppHandle> = OnceLock::new();
    /// "TaskbarButtonCreated": the window's taskbar button was made (again)
    static BUTTON_CREATED: AtomicU32 = AtomicU32::new(0);

    thread_local! {
        // the taskbar list is a single-threaded COM object: it lives on the main thread with the window
        static BAR: RefCell<Option<Bar>> = const { RefCell::new(None) };
        static FAILED: RefCell<Option<String>> = const { RefCell::new(None) };
    }

    struct Bar {
        hwnd: HWND,
        list: ITaskbarList3,
        prev: HICON,
        play: HICON,
        pause: HICON,
        next: HICON,
        playing: bool,
        added: bool,
        last_error: Option<String>,
    }

    /// what the start-up check reports
    pub fn state() -> String {
        if let Some(why) = FAILED.with(|f| f.borrow().clone()) {
            return format!("off: {why}");
        }
        BAR.with(|cell| match cell.try_borrow() {
            Ok(bar) => match bar.as_ref() {
                Some(bar) if bar.added => "buttons on the taskbar".to_string(),
                Some(bar) => format!(
                    "waiting for the taskbar button{}",
                    bar.last_error.as_ref().map(|e| format!(" ({e})")).unwrap_or_default()
                ),
                None => "not set up".to_string(),
            },
            Err(_) => "busy".to_string(),
        })
    }

    pub fn set(app: &AppHandle, playing: bool) {
        BAR.with(|cell| {
            let Ok(mut slot) = cell.try_borrow_mut() else {
                return;
            };
            if slot.is_none() {
                if FAILED.with(|f| f.borrow().is_some()) {
                    return;
                }
                match Bar::new(app) {
                    Ok(bar) => *slot = Some(bar),
                    Err(why) => {
                        log::debug!("No taskbar buttons: {why}");
                        FAILED.with(|f| *f.borrow_mut() = Some(why));
                        return;
                    }
                }
            }
            if let Some(bar) = slot.as_mut() {
                bar.playing = playing;
                bar.show();
            }
        });
    }

    fn tip(text: &str) -> [u16; 260] {
        let mut tip = [0u16; 260];
        for (slot, unit) in tip.iter_mut().zip(text.encode_utf16().take(259)) {
            *slot = unit;
        }
        tip
    }

    impl Bar {
        fn new(app: &AppHandle) -> Result<Self, String> {
            let window = crate::window::main_window(app).ok_or("no main window")?;
            let hwnd = HWND(window.hwnd().map_err(|e| e.to_string())?.0);
            let _ = APP.set(app.clone());
            unsafe {
                // already done for the window on this thread; harmless if so
                let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
                let list: ITaskbarList3 =
                    CoCreateInstance(&TaskbarList, None, CLSCTX_INPROC_SERVER).map_err(|e| e.to_string())?;
                list.HrInit().map_err(|e| e.to_string())?;
                BUTTON_CREATED.store(RegisterWindowMessageW(w!("TaskbarButtonCreated")), Ordering::SeqCst);
                if !SetWindowSubclass(hwnd, Some(subclass), SUBCLASS_ID, 0).as_bool() {
                    return Err("could not listen to the window".into());
                }
                let size = GetSystemMetrics(SM_CXSMICON).clamp(16, 64);
                Ok(Self {
                    hwnd,
                    list,
                    prev: icon(size, Glyph::Prev)?,
                    play: icon(size, Glyph::Play)?,
                    pause: icon(size, Glyph::Pause)?,
                    next: icon(size, Glyph::Next)?,
                    playing: false,
                    added: false,
                    last_error: None,
                })
            }
        }

        fn buttons(&self) -> [THUMBBUTTON; 3] {
            let button = |id: u32, icon: HICON, text: &str| THUMBBUTTON {
                dwMask: THB_ICON | THB_TOOLTIP | THB_FLAGS,
                iId: id,
                iBitmap: 0,
                hIcon: icon,
                szTip: tip(text),
                dwFlags: THBF_ENABLED,
            };
            [
                button(ID_PREV, self.prev, "Previous"),
                if self.playing {
                    button(ID_TOGGLE, self.pause, "Pause")
                } else {
                    button(ID_TOGGLE, self.play, "Play")
                },
                button(ID_NEXT, self.next, "Next"),
            ]
        }

        /// add the buttons (once per taskbar button), else bring them up to date
        fn show(&mut self) {
            let buttons = self.buttons();
            let result = unsafe {
                if self.added {
                    self.list.ThumbBarUpdateButtons(self.hwnd, &buttons)
                } else {
                    self.list
                        .ThumbBarAddButtons(self.hwnd, &buttons)
                        .or_else(|_| self.list.ThumbBarUpdateButtons(self.hwnd, &buttons))
                }
            };
            match result {
                Ok(()) => {
                    self.added = true;
                    self.last_error = None;
                }
                // no taskbar button yet (the window is hidden): "TaskbarButtonCreated" brings them
                Err(e) => {
                    self.added = false;
                    self.last_error = Some(e.message());
                }
            }
        }
    }

    unsafe extern "system" fn subclass(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
        _id: usize,
        _data: usize,
    ) -> LRESULT {
        if msg == WM_COMMAND && ((wparam.0 >> 16) & 0xffff) as u32 == THBN_CLICKED {
            let what = match (wparam.0 & 0xffff) as u32 {
                ID_PREV => Some("prev"),
                ID_TOGGLE => Some("toggle"),
                ID_NEXT => Some("next"),
                _ => None,
            };
            if let (Some(what), Some(app)) = (what, APP.get()) {
                crate::bus::emit(app, "sour-thumbar-click", json!([what]));
                return LRESULT(0);
            }
        }
        let created = BUTTON_CREATED.load(Ordering::SeqCst);
        if created != 0 && msg == created {
            BAR.with(|cell| {
                if let Ok(mut slot) = cell.try_borrow_mut() {
                    if let Some(bar) = slot.as_mut() {
                        bar.added = false;
                        bar.show();
                    }
                }
            });
        }
        unsafe { DefSubclassProc(hwnd, msg, wparam, lparam) }
    }

    #[derive(Clone, Copy)]
    enum Glyph {
        Prev,
        Play,
        Pause,
        Next,
    }

    fn in_triangle(p: (f32, f32), a: (f32, f32), b: (f32, f32), c: (f32, f32)) -> bool {
        let side = |p: (f32, f32), q: (f32, f32), r: (f32, f32)| {
            (p.0 - r.0) * (q.1 - r.1) - (q.0 - r.0) * (p.1 - r.1)
        };
        let (d1, d2, d3) = (side(p, a, b), side(p, b, c), side(p, c, a));
        let negative = d1 < 0.0 || d2 < 0.0 || d3 < 0.0;
        let positive = d1 > 0.0 || d2 > 0.0 || d3 > 0.0;
        !(negative && positive)
    }

    fn in_rect(p: (f32, f32), x0: f32, x1: f32) -> bool {
        p.0 >= x0 && p.0 <= x1 && p.1 >= 0.22 && p.1 <= 0.78
    }

    /// the glyphs in a unit square: white shapes, like the Electron app's drawn icons
    fn covers(glyph: Glyph, p: (f32, f32)) -> bool {
        match glyph {
            Glyph::Play => in_triangle(p, (0.3, 0.2), (0.3, 0.8), (0.8, 0.5)),
            Glyph::Pause => in_rect(p, 0.28, 0.42) || in_rect(p, 0.58, 0.72),
            Glyph::Next => {
                in_triangle(p, (0.2, 0.22), (0.2, 0.78), (0.62, 0.5)) || in_rect(p, 0.64, 0.76)
            }
            Glyph::Prev => {
                in_triangle(p, (0.8, 0.22), (0.8, 0.78), (0.38, 0.5)) || in_rect(p, 0.24, 0.36)
            }
        }
    }

    /// a white icon with soft edges (4 x 4 samples a pixel), as a 32-bit icon with its own alpha
    fn icon(size: i32, glyph: Glyph) -> Result<HICON, String> {
        let n = size as usize;
        let mut pixels = vec![0u32; n * n];
        for y in 0..n {
            for x in 0..n {
                let mut hits = 0u32;
                for sy in 0..4 {
                    for sx in 0..4 {
                        let p = (
                            (x as f32 + (sx as f32 + 0.5) / 4.0) / n as f32,
                            (y as f32 + (sy as f32 + 0.5) / 4.0) / n as f32,
                        );
                        if covers(glyph, p) {
                            hits += 1;
                        }
                    }
                }
                let alpha = hits * 255 / 16;
                pixels[y * n + x] = (alpha << 24) | 0x00ff_ffff;
            }
        }

        let mut info: BITMAPINFO = unsafe { std::mem::zeroed() };
        info.bmiHeader = BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: size,
            // top-down rows
            biHeight: -size,
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB.0,
            ..Default::default()
        };
        let mut bits: *mut core::ffi::c_void = std::ptr::null_mut();
        let color = unsafe { CreateDIBSection(None, &info, DIB_RGB_COLORS, &mut bits, None, 0) }
            .map_err(|e| e.to_string())?;
        if bits.is_null() {
            unsafe {
                let _ = DeleteObject(color.into());
            }
            return Err("no bitmap".into());
        }
        unsafe {
            std::ptr::copy_nonoverlapping(pixels.as_ptr(), bits as *mut u32, n * n);
        }
        // the mask is not used with 32-bit colour, but an icon needs one
        let stride = n.div_ceil(16) * 2;
        let mask_bits = vec![0u8; stride * n];
        let mask = unsafe { CreateBitmap(size, size, 1, 1, Some(mask_bits.as_ptr() as *const _)) };
        let made = unsafe {
            CreateIconIndirect(&ICONINFO {
                fIcon: true.into(),
                xHotspot: 0,
                yHotspot: 0,
                hbmMask: mask,
                hbmColor: color,
            })
        };
        unsafe {
            let _ = DeleteObject(color.into());
            let _ = DeleteObject(mask.into());
        }
        made.map_err(|e| e.to_string())
    }
}

use crate::mpv::MpvState;
#[cfg(target_os = "windows")]
use raw_window_handle::{HasWindowHandle, RawWindowHandle};
use serde::Serialize;
use souvlaki::{
    MediaControlEvent, MediaControls, MediaMetadata, MediaPlayback, MediaPosition, PlatformConfig,
    SeekDirection,
};
use std::cell::RefCell;
use std::ffi::c_void;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

thread_local! {
    static SMTC_CONTROLS: RefCell<Option<MediaControls>> = const { RefCell::new(None) };
}

#[derive(Clone, Serialize)]
struct MediaControlPayload {
    action: String,
    value: Option<f64>,
}

fn extract_hwnd(window: &WebviewWindow) -> Option<usize> {
    #[cfg(target_os = "windows")]
    {
        let raw = window.window_handle().ok()?.as_raw();
        match raw {
            RawWindowHandle::Win32(h) => Some(h.hwnd.get() as usize),
            _ => None,
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = window;
        None
    }
}

fn with_controls<F>(window: &WebviewWindow, app: &AppHandle, f: F)
where
    F: FnOnce(&mut MediaControls),
{
    SMTC_CONTROLS.with(|cell| {
        let mut slot = cell.borrow_mut();
        if slot.is_none() {
            let hwnd = extract_hwnd(window).map(|ptr| ptr as *mut c_void);
            let config = PlatformConfig {
                dbus_name: "vela",
                display_name: "Vela",
                hwnd,
            };

            match MediaControls::new(config) {
                Ok(mut controls) => {
                    let event_app = app.clone();
                    if let Err(e) = controls.attach(move |event: MediaControlEvent| {
                        handle_media_control_event(&event_app, event);
                    }) {
                        eprintln!("[vela/smtc] failed to attach event handler: {e:?}");
                        return;
                    }
                    *slot = Some(controls);
                }
                Err(e) => {
                    eprintln!("[vela/smtc] failed to initialize media controls: {e:?}");
                    return;
                }
            }
        }

        if let Some(controls) = slot.as_mut() {
            f(controls);
        }
    });
}

pub fn update_metadata(
    window: WebviewWindow,
    app: AppHandle,
    title: String,
    artist: Option<String>,
    album: Option<String>,
    cover_url: Option<String>,
    duration_secs: Option<f64>,
) -> Result<(), String> {
    let app_clone = app.clone();
    app.run_on_main_thread(move || {
        with_controls(&window, &app_clone, |controls| {
            let duration = duration_secs
                .filter(|d| d.is_finite() && *d > 0.0)
                .map(Duration::from_secs_f64);
            let _ = controls.set_metadata(MediaMetadata {
                title: Some(&title),
                artist: artist.as_deref(),
                album: album.as_deref(),
                cover_url: cover_url.as_deref(),
                duration,
            });
        });
    })
    .map_err(|e| format!("Failed scheduling SMTC metadata update: {e}"))
}

pub fn update_playback(
    window: WebviewWindow,
    app: AppHandle,
    paused: bool,
    position_secs: Option<f64>,
) -> Result<(), String> {
    let app_clone = app.clone();
    app.run_on_main_thread(move || {
        with_controls(&window, &app_clone, |controls| {
            let progress = position_secs
                .filter(|p| p.is_finite() && *p >= 0.0)
                .map(|p| MediaPosition(Duration::from_secs_f64(p)));
            let state = if paused {
                MediaPlayback::Paused { progress }
            } else {
                MediaPlayback::Playing { progress }
            };
            let _ = controls.set_playback(state);
        });
    })
    .map_err(|e| format!("Failed scheduling SMTC playback update: {e}"))
}

pub fn clear(app: &AppHandle) {
    let _ = app.run_on_main_thread(|| {
        SMTC_CONTROLS.with(|cell| {
            if let Some(controls) = cell.borrow_mut().as_mut() {
                let _ = controls.set_playback(MediaPlayback::Stopped);
            }
        });
    });
}

pub fn shutdown_on_main_thread() {
    SMTC_CONTROLS.with(|cell| {
        if let Some(mut controls) = cell.borrow_mut().take() {
            let _ = controls.set_playback(MediaPlayback::Stopped);
        }
    });
}

fn handle_media_control_event(app: &AppHandle, event: MediaControlEvent) {
    let mpv = app.state::<MpvState>();
    match event {
        MediaControlEvent::Play => {
            let _ = mpv.set_property("pause", "no");
        }
        MediaControlEvent::Pause => {
            let _ = mpv.set_property("pause", "yes");
        }
        MediaControlEvent::Toggle => {
            let _ = mpv.command(&["cycle", "pause"]);
        }
        MediaControlEvent::Seek(SeekDirection::Forward) => {
            let _ = mpv.command(&["seek", "10", "relative"]);
        }
        MediaControlEvent::Seek(SeekDirection::Backward) => {
            let _ = mpv.command(&["seek", "-10", "relative"]);
        }
        MediaControlEvent::SeekBy(direction, dur) => {
            let secs = dur.as_secs_f64();
            let delta = match direction {
                SeekDirection::Forward => secs,
                SeekDirection::Backward => -secs,
            };
            let delta_str = format!("{delta:.2}");
            let _ = mpv.command(&["seek", &delta_str, "relative"]);
        }
        MediaControlEvent::SetPosition(MediaPosition(dur)) => {
            let pos_str = format!("{:.2}", dur.as_secs_f64().max(0.0));
            let _ = mpv.command(&["seek", &pos_str, "absolute"]);
        }
        MediaControlEvent::Next => {
            let _ = app.emit(
                "vela://media-control",
                MediaControlPayload {
                    action: "next".to_string(),
                    value: None,
                },
            );
        }
        MediaControlEvent::Previous => {
            let _ = app.emit(
                "vela://media-control",
                MediaControlPayload {
                    action: "previous".to_string(),
                    value: None,
                },
            );
        }
        MediaControlEvent::Stop => {
            let _ = app.emit(
                "vela://media-control",
                MediaControlPayload {
                    action: "stop".to_string(),
                    value: None,
                },
            );
        }
        _ => {}
    }
}

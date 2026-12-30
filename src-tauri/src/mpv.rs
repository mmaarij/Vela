use crate::db::Database;
use crate::proxy::StreamProxy;
use libloading::Library;
use raw_window_handle::{HasWindowHandle, RawWindowHandle};
use serde::Serialize;
use std::ffi::{c_char, c_double, c_int, c_void, CStr, CString};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, State, WebviewWindow};

// Official libmpv 2.x C ABI constants (<mpv/client.h>)
const MPV_FORMAT_NONE: c_int = 0;
const MPV_FORMAT_STRING: c_int = 1;
const MPV_FORMAT_FLAG: c_int = 3;
const MPV_FORMAT_INT64: c_int = 4;
const MPV_FORMAT_DOUBLE: c_int = 5;

const MPV_EVENT_SHUTDOWN: c_int = 1;
const MPV_EVENT_START_FILE: c_int = 6;
const MPV_EVENT_END_FILE: c_int = 7;
const MPV_EVENT_FILE_LOADED: c_int = 8;
const MPV_EVENT_PLAYBACK_RESTART: c_int = 21;
const MPV_EVENT_PROPERTY_CHANGE: c_int = 22;

const MPV_END_FILE_REASON_ERROR: c_int = 4;

#[repr(C)]
struct MpvHandle {
    _private: [u8; 0],
}

#[repr(C)]
struct MpvEvent {
    event_id: c_int,
    error: c_int,
    reply_userdata: u64,
    data: *mut c_void,
}

#[repr(C)]
struct MpvEventProperty {
    name: *const c_char,
    format: c_int,
    data: *mut c_void,
}

#[repr(C)]
struct MpvEventEndFile {
    reason: c_int,
    error: c_int,
}

type FnMpvCreate = unsafe extern "C" fn() -> *mut MpvHandle;
type FnMpvInitialize = unsafe extern "C" fn(*mut MpvHandle) -> c_int;
type FnMpvTerminateDestroy = unsafe extern "C" fn(*mut MpvHandle);
type FnMpvSetOptionString =
    unsafe extern "C" fn(*mut MpvHandle, *const c_char, *const c_char) -> c_int;
type FnMpvCommand = unsafe extern "C" fn(*mut MpvHandle, *const *const c_char) -> c_int;
type FnMpvSetPropertyString =
    unsafe extern "C" fn(*mut MpvHandle, *const c_char, *const c_char) -> c_int;
type FnMpvGetPropertyString =
    unsafe extern "C" fn(*mut MpvHandle, *const c_char) -> *mut c_char;
type FnMpvObserveProperty =
    unsafe extern "C" fn(*mut MpvHandle, u64, *const c_char, c_int) -> c_int;
type FnMpvWaitEvent = unsafe extern "C" fn(*mut MpvHandle, c_double) -> *mut MpvEvent;
type FnMpvFree = unsafe extern "C" fn(*mut c_void);
type FnMpvErrorString = unsafe extern "C" fn(c_int) -> *const c_char;

struct LibMpvApi {
    _lib: Library,
    create: FnMpvCreate,
    initialize: FnMpvInitialize,
    terminate_destroy: FnMpvTerminateDestroy,
    set_option_string: FnMpvSetOptionString,
    command: FnMpvCommand,
    set_property_string: FnMpvSetPropertyString,
    get_property_string: FnMpvGetPropertyString,
    observe_property: FnMpvObserveProperty,
    wait_event: FnMpvWaitEvent,
    free: FnMpvFree,
    error_string: FnMpvErrorString,
}

unsafe impl Send for LibMpvApi {}
unsafe impl Sync for LibMpvApi {}

impl LibMpvApi {
    fn load() -> Result<Self, String> {
        #[cfg(target_os = "windows")]
        let lib_name = "libmpv-2.dll";
        #[cfg(target_os = "macos")]
        let lib_name = "libmpv.2.dylib";
        #[cfg(target_os = "linux")]
        let lib_name = "libmpv.so.2";

        let mut candidates: Vec<PathBuf> = Vec::new();
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                candidates.push(dir.join(lib_name));
                candidates.push(dir.join("lib").join(lib_name));
            }
        }
        // Fallback to manifest lib dir when running unit tests
        if let Ok(manifest_dir) = std::env::var("CARGO_MANIFEST_DIR") {
            candidates.push(PathBuf::from(manifest_dir).join("lib").join(lib_name));
        }

        let chosen = candidates
            .into_iter()
            .find(|p| p.exists())
            .unwrap_or_else(|| PathBuf::from(lib_name));

        unsafe {
            let lib = Library::new(&chosen)
                .map_err(|e| format!("Failed to load {}: {e}", chosen.display()))?;

            let create = *lib
                .get::<FnMpvCreate>(b"mpv_create\0")
                .map_err(|e| e.to_string())?;
            let initialize = *lib
                .get::<FnMpvInitialize>(b"mpv_initialize\0")
                .map_err(|e| e.to_string())?;
            let terminate_destroy = *lib
                .get::<FnMpvTerminateDestroy>(b"mpv_terminate_destroy\0")
                .map_err(|e| e.to_string())?;
            let set_option_string = *lib
                .get::<FnMpvSetOptionString>(b"mpv_set_option_string\0")
                .map_err(|e| e.to_string())?;
            let command = *lib
                .get::<FnMpvCommand>(b"mpv_command\0")
                .map_err(|e| e.to_string())?;
            let set_property_string = *lib
                .get::<FnMpvSetPropertyString>(b"mpv_set_property_string\0")
                .map_err(|e| e.to_string())?;
            let get_property_string = *lib
                .get::<FnMpvGetPropertyString>(b"mpv_get_property_string\0")
                .map_err(|e| e.to_string())?;
            let observe_property = *lib
                .get::<FnMpvObserveProperty>(b"mpv_observe_property\0")
                .map_err(|e| e.to_string())?;
            let wait_event = *lib
                .get::<FnMpvWaitEvent>(b"mpv_wait_event\0")
                .map_err(|e| e.to_string())?;
            let free = *lib
                .get::<FnMpvFree>(b"mpv_free\0")
                .map_err(|e| e.to_string())?;
            let error_string = *lib
                .get::<FnMpvErrorString>(b"mpv_error_string\0")
                .map_err(|e| e.to_string())?;

            Ok(Self {
                _lib: lib,
                create,
                initialize,
                terminate_destroy,
                set_option_string,
                command,
                set_property_string,
                get_property_string,
                observe_property,
                wait_event,
                free,
                error_string,
            })
        }
    }

    fn err_msg(&self, code: c_int) -> String {
        unsafe {
            let ptr = (self.error_string)(code);
            if ptr.is_null() {
                format!("mpv error {code}")
            } else {
                CStr::from_ptr(ptr).to_string_lossy().into_owned()
            }
        }
    }
}

struct HandlePtr(*mut MpvHandle);
unsafe impl Send for HandlePtr {}
unsafe impl Sync for HandlePtr {}

struct ActiveMpv {
    api: Arc<LibMpvApi>,
    handle: HandlePtr,
    stop_flag: Arc<AtomicBool>,
}

pub struct MpvState {
    inner: Mutex<Option<ActiveMpv>>,
}

impl Default for MpvState {
    fn default() -> Self {
        Self {
            inner: Mutex::new(None),
        }
    }
}

#[derive(Clone, Serialize)]
struct MpvPropertyPayload {
    name: String,
    value: serde_json::Value,
}

#[derive(Clone, Serialize)]
struct MpvEndFilePayload {
    reason: i32,
    error: Option<String>,
}

#[derive(Clone, Serialize)]
pub struct MpvPlaybackState {
    pub vo_configured: bool,
    pub seeking: bool,
    pub core_idle: bool,
    pub paused_for_cache: bool,
    pub paused: bool,
    pub eof_reached: bool,
    pub has_video: bool,
    pub time_pos: Option<f64>,
    pub duration: Option<f64>,
}

fn set_opt(api: &LibMpvApi, handle: *mut MpvHandle, name: &str, val: &str) -> Result<(), String> {
    let c_name = CString::new(name).map_err(|e| e.to_string())?;
    let c_val = CString::new(val).map_err(|e| e.to_string())?;
    let rc = unsafe { (api.set_option_string)(handle, c_name.as_ptr(), c_val.as_ptr()) };
    if rc < 0 {
        return Err(format!("set_option({name}={val}): {}", api.err_msg(rc)));
    }
    Ok(())
}

fn observe(api: &LibMpvApi, handle: *mut MpvHandle, name: &str, fmt: c_int) {
    if let Ok(c_name) = CString::new(name) {
        unsafe {
            (api.observe_property)(handle, 0, c_name.as_ptr(), fmt);
        }
    }
}

impl MpvState {
    pub fn ensure_initialized(&self, window: &WebviewWindow, app: &AppHandle) -> Result<(), String> {
        let mut guard = self.inner.lock().map_err(|e| e.to_string())?;
        if guard.is_some() {
            return Ok(());
        }

        unsafe {
            let c_locale = CString::new("C").unwrap();
            libc::setlocale(libc::LC_NUMERIC, c_locale.as_ptr());
        }

        let api = Arc::new(LibMpvApi::load()?);
        let handle = unsafe { (api.create)() };
        if handle.is_null() {
            return Err("mpv_create() returned null".to_string());
        }

        // Bind to native window handle (HWND on Windows)
        let raw_handle = window
            .window_handle()
            .map_err(|e| format!("Failed to get window handle: {e}"))?
            .as_raw();

        let wid: i64 = match raw_handle {
            RawWindowHandle::Win32(h) => h.hwnd.get() as i64,
            RawWindowHandle::AppKit(h) => h.ns_view.as_ptr() as i64,
            RawWindowHandle::Xlib(h) => h.window as i64,
            RawWindowHandle::Xcb(h) => h.window.get() as i64,
            _ => {
                unsafe { (api.terminate_destroy)(handle) };
                return Err("Unsupported window handle for libmpv embedding".to_string());
            }
        };

        let opts = [
            ("wid", wid.to_string()),
            ("vo", "gpu".to_string()),
            ("gpu-api", "d3d11".to_string()),
            ("hwdec", "auto-safe".to_string()),
            ("keep-open", "yes".to_string()),
            ("idle", "yes".to_string()),
            ("osc", "no".to_string()),
            ("osd-level", "0".to_string()),
            ("sub-auto", "fuzzy".to_string()),
            ("sub-file-paths", "Subs;Subtitles;subs;subtitles".to_string()),
            ("audio-file-auto", "fuzzy".to_string()),
            ("cache", "yes".to_string()),
            ("cache-pause-initial", "yes".to_string()),
            ("demuxer-max-bytes", "128MiB".to_string()),
            ("demuxer-max-back-bytes", "32MiB".to_string()),
            ("save-position-on-quit", "no".to_string()),
        ];

        for (k, v) in &opts {
            if let Err(e) = set_opt(&api, handle, k, v) {
                // Non-fatal for optional tuning flags, but log clearly
                eprintln!("[vela/mpv] warning: {e}");
            }
        }

        let init_rc = unsafe { (api.initialize)(handle) };
        if init_rc < 0 {
            let msg = api.err_msg(init_rc);
            unsafe { (api.terminate_destroy)(handle) };
            return Err(format!("mpv_initialize failed: {msg}"));
        }

        // Register observed properties
        observe(&api, handle, "pause", MPV_FORMAT_FLAG);
        observe(&api, handle, "time-pos", MPV_FORMAT_DOUBLE);
        observe(&api, handle, "duration", MPV_FORMAT_DOUBLE);
        observe(&api, handle, "volume", MPV_FORMAT_DOUBLE);
        observe(&api, handle, "mute", MPV_FORMAT_FLAG);
        observe(&api, handle, "speed", MPV_FORMAT_DOUBLE);
        observe(&api, handle, "paused-for-cache", MPV_FORMAT_FLAG);
        observe(&api, handle, "seeking", MPV_FORMAT_FLAG);
        observe(&api, handle, "core-idle", MPV_FORMAT_FLAG);
        observe(&api, handle, "vo-configured", MPV_FORMAT_FLAG);
        observe(&api, handle, "eof-reached", MPV_FORMAT_FLAG);
        observe(&api, handle, "aid", MPV_FORMAT_STRING);
        observe(&api, handle, "sid", MPV_FORMAT_STRING);

        let stop_flag = Arc::new(AtomicBool::new(false));
        let thread_stop = Arc::clone(&stop_flag);
        let thread_api = Arc::clone(&api);
        let thread_handle = HandlePtr(handle);
        let app_handle = app.clone();

        std::thread::Builder::new()
            .name("vela-mpv-events".to_string())
            .spawn(move || {
                let handle_wrapper = thread_handle;
                let raw_ptr = handle_wrapper.0;
                while !thread_stop.load(Ordering::Relaxed) {
                    let ev_ptr = unsafe { (thread_api.wait_event)(raw_ptr, 0.2) };
                    if ev_ptr.is_null() {
                        continue;
                    }
                    let ev = unsafe { &*ev_ptr };
                    match ev.event_id {
                        MPV_EVENT_SHUTDOWN => break,
                        MPV_EVENT_START_FILE => {
                            let _ = app_handle.emit("vela://mpv-start-file", ());
                        }
                        MPV_EVENT_FILE_LOADED => {
                            let _ = app_handle.emit("vela://mpv-file-loaded", ());
                        }
                        MPV_EVENT_PLAYBACK_RESTART => {
                            let _ = app_handle.emit("vela://mpv-playback-restart", ());
                        }
                        MPV_EVENT_END_FILE => {
                            let payload = if !ev.data.is_null() {
                                let end = unsafe { &*(ev.data as *const MpvEventEndFile) };
                                let err_str = if end.reason == MPV_END_FILE_REASON_ERROR {
                                    Some(thread_api.err_msg(end.error))
                                } else {
                                    None
                                };
                                MpvEndFilePayload {
                                    reason: end.reason as i32,
                                    error: err_str,
                                }
                            } else {
                                MpvEndFilePayload {
                                    reason: 0,
                                    error: None,
                                }
                            };
                            let _ = app_handle.emit("vela://mpv-end-file", payload);
                        }
                        MPV_EVENT_PROPERTY_CHANGE => {
                            if ev.data.is_null() {
                                continue;
                            }
                            let prop = unsafe { &*(ev.data as *const MpvEventProperty) };
                            if prop.name.is_null() {
                                continue;
                            }
                            let name = unsafe { CStr::from_ptr(prop.name) }
                                .to_string_lossy()
                                .into_owned();

                            let value = if prop.data.is_null() || prop.format == MPV_FORMAT_NONE {
                                serde_json::Value::Null
                            } else {
                                match prop.format {
                                    MPV_FORMAT_FLAG => {
                                        let v = unsafe { *(prop.data as *const c_int) };
                                        serde_json::Value::Bool(v != 0)
                                    }
                                    MPV_FORMAT_INT64 => {
                                        let v = unsafe { *(prop.data as *const i64) };
                                        serde_json::json!(v)
                                    }
                                    MPV_FORMAT_DOUBLE => {
                                        let v = unsafe { *(prop.data as *const c_double) };
                                        if v.is_finite() {
                                            serde_json::json!(v)
                                        } else {
                                            serde_json::Value::Null
                                        }
                                    }
                                    MPV_FORMAT_STRING => {
                                        let s_ptr = unsafe { *(prop.data as *const *const c_char) };
                                        if s_ptr.is_null() {
                                            serde_json::Value::Null
                                        } else {
                                            let s = unsafe { CStr::from_ptr(s_ptr) }
                                                .to_string_lossy()
                                                .into_owned();
                                            serde_json::Value::String(s)
                                        }
                                    }
                                    _ => serde_json::Value::Null,
                                }
                            };

                            let _ = app_handle
                                .emit("vela://mpv-property", MpvPropertyPayload { name, value });
                        }
                        _ => {}
                    }
                }
            })
            .map_err(|e| format!("Failed to spawn mpv event thread: {e}"))?;

        *guard = Some(ActiveMpv {
            api,
            handle: HandlePtr(handle),
            stop_flag,
        });

        Ok(())
    }

    pub fn command(&self, args: &[&str]) -> Result<(), String> {
        let guard = self.inner.lock().map_err(|e| e.to_string())?;
        let active = guard
            .as_ref()
            .ok_or_else(|| "mpv is not initialized".to_string())?;

        let c_args: Vec<CString> = args
            .iter()
            .map(|s| CString::new(*s).map_err(|e| e.to_string()))
            .collect::<Result<_, _>>()?;

        let mut ptrs: Vec<*const c_char> = c_args.iter().map(|c| c.as_ptr()).collect();
        ptrs.push(std::ptr::null());

        let rc = unsafe { (active.api.command)(active.handle.0, ptrs.as_ptr()) };
        if rc < 0 {
            return Err(format!(
                "mpv command {:?} failed: {}",
                args,
                active.api.err_msg(rc)
            ));
        }
        Ok(())
    }

    pub fn set_property(&self, name: &str, value: &str) -> Result<(), String> {
        let guard = self.inner.lock().map_err(|e| e.to_string())?;
        let active = guard
            .as_ref()
            .ok_or_else(|| "mpv is not initialized".to_string())?;

        let c_name = CString::new(name).map_err(|e| e.to_string())?;
        let c_val = CString::new(value).map_err(|e| e.to_string())?;
        let rc = unsafe {
            (active.api.set_property_string)(active.handle.0, c_name.as_ptr(), c_val.as_ptr())
        };
        if rc < 0 {
            return Err(format!(
                "set_property({name}={value}) failed: {}",
                active.api.err_msg(rc)
            ));
        }
        Ok(())
    }

    pub fn get_property(&self, name: &str) -> Result<Option<String>, String> {
        let guard = self.inner.lock().map_err(|e| e.to_string())?;
        let active = guard
            .as_ref()
            .ok_or_else(|| "mpv is not initialized".to_string())?;

        let c_name = CString::new(name).map_err(|e| e.to_string())?;
        let ptr = unsafe { (active.api.get_property_string)(active.handle.0, c_name.as_ptr()) };
        if ptr.is_null() {
            return Ok(None);
        }
        let s = unsafe { CStr::from_ptr(ptr) }
            .to_string_lossy()
            .into_owned();
        unsafe { (active.api.free)(ptr as *mut c_void) };
        Ok(Some(s))
    }

    pub fn get_playback_state(&self) -> Result<MpvPlaybackState, String> {
        let guard = self.inner.lock().map_err(|e| e.to_string())?;
        let active = guard
            .as_ref()
            .ok_or_else(|| "mpv is not initialized".to_string())?;

        let read_str = |name: &str| -> Option<String> {
            let c_name = CString::new(name).ok()?;
            let ptr =
                unsafe { (active.api.get_property_string)(active.handle.0, c_name.as_ptr()) };
            if ptr.is_null() {
                return None;
            }
            let s = unsafe { CStr::from_ptr(ptr) }
                .to_string_lossy()
                .into_owned();
            unsafe { (active.api.free)(ptr as *mut c_void) };
            Some(s)
        };

        let read_bool = |name: &str| -> bool {
            matches!(read_str(name).as_deref(), Some("yes") | Some("true") | Some("1"))
        };
        let read_f64 = |name: &str| -> Option<f64> {
            read_str(name)
                .and_then(|s| s.parse::<f64>().ok())
                .filter(|v| v.is_finite())
        };

        let vid = read_str("vid");
        let is_album_art = read_bool("current-tracks/video/albumart");
        let has_video = matches!(vid.as_deref(), Some(v) if !v.is_empty() && v != "no") && !is_album_art;

        Ok(MpvPlaybackState {
            vo_configured: read_bool("vo-configured"),
            seeking: read_bool("seeking"),
            core_idle: read_bool("core-idle"),
            paused_for_cache: read_bool("paused-for-cache"),
            paused: read_bool("pause"),
            eof_reached: read_bool("eof-reached"),
            has_video,
            time_pos: read_f64("time-pos"),
            duration: read_f64("duration"),
        })
    }

    pub fn shutdown(&self) {
        if let Ok(mut guard) = self.inner.lock() {
            if let Some(active) = guard.take() {
                active.stop_flag.store(true, Ordering::SeqCst);
                unsafe {
                    (active.api.terminate_destroy)(active.handle.0);
                }
            }
        }
    }
}

#[tauri::command]
pub fn mpv_init(
    window: WebviewWindow,
    app: AppHandle,
    mpv: State<'_, MpvState>,
) -> Result<(), String> {
    mpv.ensure_initialized(&window, &app)
}

#[tauri::command]
pub fn mpv_load_file(
    window: WebviewWindow,
    app: AppHandle,
    mpv: State<'_, MpvState>,
    db: State<'_, Arc<Database>>,
    proxy: State<'_, StreamProxy>,
    path: String,
    media_id: Option<i64>,
    resume_secs: Option<f64>,
) -> Result<(), String> {
    mpv.ensure_initialized(&window, &app)?;

    // Route remote WebDAV / SFTP items transparently through our localhost range proxy
    let target = if let Some(id) = media_id {
        match db.get_media_item(id) {
            Ok(item) if item.source_kind == "webdav" || item.source_kind == "sftp" => {
                proxy.stream_url(id)
            }
            _ => path,
        }
    } else {
        path
    };

    if let Some(secs) = resume_secs.filter(|&s| s > 5.0) {
        let start_opt = format!("start=+{secs:.2}");
        mpv.command(&["loadfile", &target, "replace", "0", &start_opt])
            .or_else(|_| mpv.command(&["loadfile", &target, "replace"]))?;
    } else {
        mpv.command(&["loadfile", &target, "replace", "0", "start=+0"])
            .or_else(|_| mpv.command(&["loadfile", &target, "replace"]))?;
    }
    let _ = mpv.set_property("pause", "no");
    Ok(())
}

#[tauri::command]
pub fn mpv_command(mpv: State<'_, MpvState>, args: Vec<String>) -> Result<(), String> {
    let refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    mpv.command(&refs)
}

#[tauri::command]
pub fn mpv_set_property(
    mpv: State<'_, MpvState>,
    name: String,
    value: String,
) -> Result<(), String> {
    mpv.set_property(&name, &value)
}

#[tauri::command]
pub fn mpv_get_property(
    mpv: State<'_, MpvState>,
    name: String,
) -> Result<Option<String>, String> {
    mpv.get_property(&name)
}

#[tauri::command]
pub fn mpv_get_playback_state(mpv: State<'_, MpvState>) -> Result<MpvPlaybackState, String> {
    mpv.get_playback_state()
}

#[tauri::command]
pub fn mpv_get_tracks(mpv: State<'_, MpvState>) -> Result<serde_json::Value, String> {
    match mpv.get_property("track-list")? {
        Some(json_str) => serde_json::from_str(&json_str)
            .map_err(|e| format!("Failed to parse track-list JSON: {e}")),
        None => Ok(serde_json::Value::Array(Vec::new())),
    }
}

#[tauri::command]
pub fn mpv_get_chapters(mpv: State<'_, MpvState>) -> Result<serde_json::Value, String> {
    match mpv.get_property("chapter-list")? {
        Some(json_str) => serde_json::from_str(&json_str)
            .map_err(|e| format!("Failed to parse chapter-list JSON: {e}")),
        None => Ok(serde_json::Value::Array(Vec::new())),
    }
}

#[tauri::command]
pub fn mpv_stop(mpv: State<'_, MpvState>) -> Result<(), String> {
    let _ = mpv.set_property("pause", "yes");
    let _ = mpv.command(&["stop"]);
    Ok(())
}

#[tauri::command]
pub fn mpv_add_subtitle(mpv: State<'_, MpvState>, path: String) -> Result<(), String> {
    mpv.command(&["sub-add", &path, "select"])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loads_libmpv_2_and_queries_version() {
        unsafe {
            let c_locale = CString::new("C").unwrap();
            libc::setlocale(libc::LC_NUMERIC, c_locale.as_ptr());
        }
        let api = LibMpvApi::load().expect("libmpv-2.dll should load cleanly");
        let handle = unsafe { (api.create)() };
        assert!(!handle.is_null(), "mpv_create should succeed");
        set_opt(&api, handle, "vo", "null").unwrap();
        set_opt(&api, handle, "ao", "null").unwrap();
        let rc = unsafe { (api.initialize)(handle) };
        assert_eq!(rc, 0, "mpv_initialize should succeed: {}", api.err_msg(rc));

        let c_prop = CString::new("mpv-version").unwrap();
        let ptr = unsafe { (api.get_property_string)(handle, c_prop.as_ptr()) };
        assert!(!ptr.is_null(), "mpv-version should not be null");
        let version = unsafe { CStr::from_ptr(ptr) }.to_string_lossy().into_owned();
        unsafe { (api.free)(ptr as *mut c_void) };
        assert!(version.contains("mpv"), "unexpected version string: {version}");

        unsafe { (api.terminate_destroy)(handle) };
    }
}

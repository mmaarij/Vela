mod commands;
mod db;
mod introdb;
mod mpv;
mod parser;
mod proxy;
mod scanner;
mod secrets;
mod smtc;
mod subtitles;
mod tmdb;
mod updater;
mod vfs;

use db::Database;
use mpv::MpvState;
use std::sync::Arc;
use tauri::{Manager, WindowEvent};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .expect("failed to resolve app data dir");
            let db_path = data_dir.join("vela.db");
            let database = Arc::new(Database::open(&db_path).expect("failed to open Vela database"));
            let stream_proxy = proxy::start_stream_proxy(Arc::clone(&database))
                .expect("failed to start localhost stream proxy");

            app.manage(database);
            app.manage(stream_proxy);
            app.manage(MpvState::default());

            // Set centered, work-area-fitted restored bounds while hidden so that
            // starting maximized (and later unmaximizing) always lands dead-center.
            if let Some(window) = app.get_webview_window("main") {
                let monitor = window
                    .current_monitor()
                    .ok()
                    .flatten()
                    .or_else(|| window.primary_monitor().ok().flatten());
                if let Some(monitor) = monitor {
                    let wa = monitor.work_area();
                    let scale = monitor.scale_factor();
                    let wa_w = wa.size.width as f64;
                    let wa_h = wa.size.height as f64;

                    let min_w = (960.0 * scale).min(wa_w);
                    let min_h = (600.0 * scale).min(wa_h);
                    let target_w = (1280.0 * scale)
                        .min(wa_w * 0.85)
                        .max(min_w)
                        .min(wa_w)
                        .round() as u32;
                    let target_h = (760.0 * scale)
                        .min(wa_h * 0.85)
                        .max(min_h)
                        .min(wa_h)
                        .round() as u32;

                    let pos_x = wa.position.x + ((wa.size.width as i32 - target_w as i32) / 2);
                    let pos_y = wa.position.y + ((wa.size.height as i32 - target_h as i32) / 2);

                    let _ = window.set_size(tauri::PhysicalSize::new(target_w, target_h));
                    let _ = window.set_position(tauri::PhysicalPosition::new(pos_x, pos_y));
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { .. } = event {
                smtc::shutdown_on_main_thread();
                let mpv = window.state::<MpvState>();
                mpv.shutdown();
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::add_local_source,
            commands::test_webdav_source,
            commands::add_webdav_source,
            commands::test_sftp_source,
            commands::add_sftp_source,
            commands::list_sources,
            commands::remove_source,
            commands::scan_source,
            commands::scan_all_sources,
            commands::get_library,
            commands::wipe_local_database,
            commands::save_playback_progress,
            commands::get_playback_progress,
            commands::get_tmdb_status,
            commands::save_tmdb_api_key,
            commands::sync_metadata,
            commands::search_tmdb_candidates,
            commands::fix_movie_match,
            commands::fix_tv_show_match,
            commands::get_opensubtitles_status,
            commands::save_opensubtitles_config,
            commands::search_opensubtitles,
            commands::download_opensubtitle,
            commands::list_local_sidecar_subtitles,
            commands::check_for_updates,
            commands::install_update_and_relaunch,
            commands::get_skip_segments,
            commands::smtc_update_metadata,
            commands::smtc_update_playback,
            commands::smtc_clear,
            mpv::mpv_init,
            mpv::mpv_load_file,
            mpv::mpv_command,
            mpv::mpv_set_property,
            mpv::mpv_get_property,
            mpv::mpv_get_playback_state,
            mpv::mpv_get_tracks,
            mpv::mpv_get_chapters,
            mpv::mpv_stop,
            mpv::mpv_add_subtitle,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Vela");
}

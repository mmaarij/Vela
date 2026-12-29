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

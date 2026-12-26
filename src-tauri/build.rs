use std::env;
use std::fs;
use std::path::PathBuf;

fn main() {
    println!("cargo:rerun-if-changed=lib");

    // Copy libmpv DLLs next to the compiled executable (target/<profile>/) so the Windows DLL
    // loader resolves libmpv-wrapper.dll and its dependency libmpv-2.dll in dev and release builds.
    if let (Ok(manifest_dir), Ok(out_dir)) = (env::var("CARGO_MANIFEST_DIR"), env::var("OUT_DIR")) {
        let lib_dir = PathBuf::from(manifest_dir).join("lib");
        let out_path = PathBuf::from(out_dir);
        let target_profile_dir = out_path
            .ancestors()
            .find(|p| p.file_name().and_then(|s| s.to_str()) == Some("build"))
            .and_then(|p| p.parent())
            .map(|p| p.to_path_buf());

        if let Some(profile_dir) = target_profile_dir {
            if let Ok(entries) = fs::read_dir(&lib_dir) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    if path.extension().and_then(|s| s.to_str()) == Some("dll") {
                        if let Some(file_name) = path.file_name() {
                            let dest = profile_dir.join(file_name);
                            let _ = fs::copy(&path, &dest);
                        }
                    }
                }
            }
        }
    }

    tauri_build::build()
}

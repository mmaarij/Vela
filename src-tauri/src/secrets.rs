use keyring::Entry;

const SERVICE_NAME: &str = "app.vela.player";

pub fn set_secret(key: &str, value: &str) -> Result<(), String> {
    let entry = Entry::new(SERVICE_NAME, key).map_err(|e| format!("Keyring init failed: {e}"))?;
    if value.is_empty() {
        let _ = entry.delete_credential();
        return Ok(());
    }
    entry
        .set_password(value)
        .map_err(|e| format!("Failed to save secret to Windows Credential Manager: {e}"))
}

pub fn get_secret(key: &str) -> Option<String> {
    let entry = Entry::new(SERVICE_NAME, key).ok()?;
    entry.get_password().ok().filter(|s| !s.is_empty())
}

pub fn delete_secret(key: &str) {
    if let Ok(entry) = Entry::new(SERVICE_NAME, key) {
        let _ = entry.delete_credential();
    }
}

pub fn source_password_key(source_id: i64) -> String {
    format!("source:{source_id}:password")
}

pub const TMDB_KEY_SECRET: &str = "tmdb:api_key";
pub const OPENSUBTITLES_KEY_SECRET: &str = "opensubtitles:api_key";
pub const OPENSUBTITLES_USER_SECRET: &str = "opensubtitles:username";
pub const OPENSUBTITLES_PASS_SECRET: &str = "opensubtitles:password";

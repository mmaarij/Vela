<div align="center">
  <br />
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/sailboat.png" />
    <img src="assets/logo.svg" alt="Vela" height="84" />
  </picture>

  <h1>Vela</h1>

  <p>
    <strong>A sleek, fast, native media player and library for Windows.</strong><br />
    Inspired by Infuse and VidHub. Built with Rust, Tauri v2, and hardware-accelerated <code>libmpv</code>.
  </p>

  <p>
    <img src="https://img.shields.io/badge/Platform-Windows%2010%2F11%20(x64)-09090b?style=flat-square&logo=windows" alt="Windows 10/11" />
    <img src="https://img.shields.io/badge/Engine-libmpv%20(D3D11)-09090b?style=flat-square" alt="libmpv D3D11" />
    <img src="https://img.shields.io/badge/Stack-Rust%20%2B%20Tauri%20v2%20%2B%20React-09090b?style=flat-square&logo=rust" alt="Rust + Tauri v2 + React" />
  </p>

  <br />
  <img src="assets/screenshots/home.png" alt="Vela Home Screen" width="100%" />
  <p>
    <sub><strong>Home Library:</strong> Frameless obsidian monochrome UI with widescreen <strong>Continue Watching</strong> episode stills, hairline progress bars, instant library search, and automatic poster grids.</sub>
  </p>
</div>

---

## Why Vela?

Apple devices have **Infuse** (iOS, iPadOS, macOS, Apple TV, and visionOS), and Apple and Android users have **VidHub** (iOS, iPadOS, macOS, Apple TV, Android, and Android TV). Neither has a native Windows app. On Windows, you are usually stuck choosing between heavy HTPC suites like Kodi or bare file players like VLC.

**Vela** brings the Infuse and VidHub experience natively to Windows:
- **Zero media server required:** Point Vela directly at local folders, WebDAV shares, or SFTP servers.
- **Plays everything:** MKV, HEVC/H.265, AV1, 4K HDR / Dolby Vision, Atmos / TrueHD / DTS-HD, and ASS / PGS / SRT subtitles via native `libmpv` with D3D11 hardware decoding.
- **Lightweight and sleek:** Frameless obsidian monochrome UI, low memory footprint, and instant startup.

---

## Screenshots

### Native Player & Skip Intro
![Vela Player with Skip Intro](assets/screenshots/player-skip-intro.png)
*Hardware-accelerated `libmpv` playback behind a frameless floating HUD featuring chapter-aware **Skip Intro**, quick seek/volume controls, in-player episode list, audio and subtitle track pickers, and playback speed control.*

### Up Next & Autoplay Next Episode
![Vela Player Up Next Countdown](assets/screenshots/player-up-next.png)
*Automatic credits detection displays an **Up Next** card with the next episode preview still, a live countdown bar to auto-advance, and a **Watch Credits** dismiss button.*

### Movies Library
![Vela Movies Library](assets/screenshots/movies.png)
*Automatic movie detection and artwork matching with release years, fast search filtering, and one-click access to detail views and Fix Match.*

### TV Shows Library
![Vela TV Shows Library](assets/screenshots/tv-shows.png)
*Series files are automatically parsed and grouped by show, season, and episode count (`Seasons` and `Eps`) with rich poster artwork.*

### Media Sources (Local, WebDAV & SFTP)
![Vela Sources Management](assets/screenshots/sources.png)
*Connect local drives, WebDAV shares, and SFTP seedboxes in one place. Credentials are stored natively in Windows Credential Manager and streamed over Vela's internal HTTP range proxy.*

---

## Features

### Native Playback Engine (`libmpv`)
- Hardware-accelerated D3D11 rendering (`vo=gpu`, `gpu-api=d3d11`, `hwdec=auto-safe`) embedded behind a crisp frameless floating HUD.
- Live **Audio Track** and **Subtitle Track** switching, playback speed control (`0.5x` to `2x`), and automatic watch-progress saving and resume.
- **Skip Intro, Skip Recap, Skip Credits & Autoplay Next Episode:** Powered by [TheIntroDB](https://theintrodb.org/) (primary) and [IntroDB](https://introdb.app/) (fallback), with embedded MKV/MP4 chapter and TV episode fallbacks, for accurate Skip Intro, Skip Recap, Skip Preview, Skip Credits, movie **Skip to Post-Credits**, and Up Next countdowns across seasons.
- **In-Player Episode List & Windows SMTC:** Browse seasons and switch episodes directly inside the player HUD, and control playback from Windows 11 Quick Settings, Lock Screen, and hardware media keys with live artwork and timeline progress.
- 128 MiB demuxer buffering for smooth seeking on high-bitrate 4K remote streams.

### Automatic Library & Metadata
- **Smart Movie & TV Detection:** Automatically parses release names (`S01E02`, `1x02`, `Season 01/03.mkv`, anime numbering) and extracts `4K`/`1080p`, `HEVC`/`AV1`, `Dolby Vision`/`HDR`, and `Atmos`/`DTS-HD` badges.
- **Rich TMDB Artwork & Episode Info:** Automatically fetches movie posters, hero backdrops, ratings, genres, synopses, and TV season/episode titles and 16:9 stills.
- **Fix Match:** One-click manual TMDB search on any movie or TV series if a file was misidentified.
- **Continue Watching:** Tracks playback progress automatically across both library items and standalone opened files.

### Local, WebDAV & SFTP Streaming
- **Local Folders:** Fast recursive folder scanning backed by local SQLite (`vela.db`).
- **WebDAV:** Recursive `PROPFIND` indexing with Basic Auth, optional self-signed HTTPS support, and live connection testing.
- **SFTP:** Pure-Rust async SSH/SFTP (`russh` + `russh-sftp`) directory scanning and streaming.
- **Built-in Localhost HTTP Range Proxy:** Translates HTTP `206 Partial Content` range requests directly into WebDAV or sought SFTP byte streams so `libmpv` gets instant seeking without exposing credentials.
- **Windows Credential Manager:** Passwords and API keys are stored natively via Windows Credential Manager (`keyring`).

### Subtitles
- Automatic loading of sidecar `.srt`, `.ass`, `.ssa`, `.vtt`, and `.sub` files (including `Subs/` and `Subtitles/` subfolders).
- Load any local subtitle file live during playback.
- Built-in **OpenSubtitles.com** search and one-click download/apply inside the player HUD (bring your own free OpenSubtitles API key in **Settings -> Advanced Settings**), plus live **Subtitle Timing Offset** (`±0.5s`), **Font Size** (`50%` to `200%`), and **Vertical Position** sliders.

### In-App Auto-Updater
- Automatically checks GitHub Releases on launch and lets you download, silently install, and relaunch into the latest `1.0.x` release directly inside Vela.

---

## Installation

1. Download the latest release from the [**Releases**](../../releases) page:
   - **`Vela_*_x64-setup.exe`** *(Recommended)*: Standard Windows user installer.
   - **`Vela_*_x64_en-US.msi`**: Windows MSI installer.
   - **`Vela-windows-x64-portable.zip`**: Standalone portable build (`Vela.exe` + `libmpv-2.dll`, no installation required).
2. Launch **Vela**, click **Add Local Folder** (or connect a **WebDAV / SFTP** share in **Sources**), and start watching.

---

## Keyboard Shortcuts

| Key | Action |
| :--- | :--- |
| `Space` / `K` | Play / Pause |
| `←` / `→` | Seek -10s / +10s |
| `↑` / `↓` | Volume Up / Down |
| `M` | Mute / Unmute |
| `E` | Toggle Episodes List (TV shows) |
| `Shift + N` | Next Episode (TV shows) |
| `F` or Double-click | Toggle Fullscreen |
| `Esc` | Close menu -> Exit fullscreen -> Back to library |

---

## Architecture

```mermaid
flowchart TB
    UI["React + TypeScript + Tailwind v4 UI (Frameless WebView2 Overlay)"]

    subgraph Core["Rust Backend (Tauri v2)"]
        MPV["libmpv-2 Native FFI (D3D11 Hardware Decoding)"]
        DB["SQLite Library & Smart Movie/TV Parser"]
        META["TMDB Metadata & OpenSubtitles Client"]
        UPD["GitHub Releases Auto-Updater"]
        PROXY["Localhost HTTP Range Proxy (Axum, 206 Partial Content)"]
        CRED["Windows Credential Manager (keyring)"]
    end

    subgraph Sources["Media Sources"]
        LOCAL["Local Folders"]
        WEBDAV["WebDAV Shares"]
        SFTP["SFTP Servers (russh)"]
    end

    UI <-->|"Tauri IPC & Events"| Core
    MPV -->|"Direct local playback"| LOCAL
    MPV -->|"HTTP Range Stream"| PROXY
    PROXY --> WEBDAV
    PROXY --> SFTP
    PROXY --> CRED
    DB --> LOCAL
    DB --> WEBDAV
    DB --> SFTP
    META --> DB
    META --> CRED
```

---

## Building from Source

### Prerequisites (Windows)
- [Node.js 22+](https://nodejs.org/)
- [Rust (rustup)](https://rustup.rs/)
- [Visual Studio 2022 C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) (Desktop development with C++)
- `libmpv-2.dll` (standard `x86_64` LGPL build from [zhongfly/mpv-winbuild](https://github.com/zhongfly/mpv-winbuild/releases)) placed at `src-tauri/lib/libmpv-2.dll`

### Run in Development
```powershell
npm install
npm run tauri dev
```

### Run Tests
```powershell
cargo test --manifest-path src-tauri/Cargo.toml
```

### Automated Windows Releases (GitHub Actions)

Vela includes a release workflow at [`.github/workflows/release.yml`](.github/workflows/release.yml) that triggers automatically on every push to `main` (or `master`) that touches application code. Documentation-only edits are skipped.

On every code commit, the workflow:
1. Computes the next `1.0.x` version automatically from existing `v1.0.*` tags (starting at `v1.0.0`, then `v1.0.1`, `v1.0.2`, and so on).
2. Downloads the latest standard `x86_64` LGPL `libmpv-2.dll` and runs `cargo test`.
3. Builds and publishes the `.exe` NSIS installer, `.msi` installer, and standalone portable `.zip` directly to GitHub Releases so installed copies of Vela pick up the update automatically.

To ship builds with **out-of-the-box TMDB metadata** (no user API key setup required):
1. Open your GitHub repository and go to **Settings -> Secrets and variables -> Actions**.
2. Add this repository secret:
   - `VELA_TMDB_API_KEY`: Free v3 API key or v4 Read Access Token from [TMDB](https://www.themoviedb.org/settings/api).
3. Push your code to `main` (or trigger a build manually anytime from **Actions -> Release Windows Build -> Run workflow**).

*(OpenSubtitles search uses each user's own free API key, configurable under **Settings -> Advanced Settings**.)*

---

## Roadmap
- [x] Native `libmpv` D3D11 hardware-accelerated player and frameless HUD
- [x] Automatic Movie & TV (Season / Episode / Anime) detection
- [x] Automatic TMDB metadata, episode stills, and Fix Match
- [x] Local folders, WebDAV, and SFTP sources with localhost range proxy
- [x] Sidecar `.srt`/`.ass` auto-loading, timing offset, and OpenSubtitles search
- [x] Automated `1.0.x` Windows `.exe` / `.msi` / portable releases via GitHub Actions and in-app auto-updater
- [ ] Native SMB / NAS share browser
- [ ] Jellyfin, Plex, and Emby direct connectors
- [ ] Trakt watch history and scrobble sync
- [ ] macOS and Linux window embedding support

---

## Credits & Attribution

- Video playback powered by [mpv / libmpv](https://mpv.io/) (Windows LGPL builds by [zhongfly/mpv-winbuild](https://github.com/zhongfly/mpv-winbuild)).
- Metadata and artwork provided by [The Movie Database (TMDB)](https://www.themoviedb.org/). *This product uses the TMDB API but is not endorsed or certified by TMDB.*
- Community intro, recap, preview, credits, and post-credits timestamps provided by [TheIntroDB](https://theintrodb.org/) and [IntroDB](https://introdb.app/).
- Subtitle search powered by [OpenSubtitles.com](https://www.opensubtitles.com/).

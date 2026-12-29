<div align="center">
  <br />
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/sailboat.png" />
    <img src="assets/logo.svg" alt="Vela" height="76" />
  </picture>

  <h1>Vela</h1>

  <p>
    A Windows media player and library built with Rust, Tauri, and <code>libmpv</code>.<br />
    Point it at local folders, WebDAV shares, or SFTP servers without running a media server.
  </p>

  <p>
    <img src="https://img.shields.io/badge/Windows-10%2F11%20x64-09090b?style=flat-square&logo=windows" alt="Windows 10/11" />
    <img src="https://img.shields.io/badge/Engine-libmpv-09090b?style=flat-square" alt="libmpv" />
    <img src="https://img.shields.io/badge/Tauri-v2-09090b?style=flat-square&logo=tauri" alt="Tauri v2" />
  </p>

  <br />
  <img src="assets/screenshots/home.png" alt="Vela Home Screen" width="100%" />
</div>

## About

Infuse and VidHub are great on Apple and Android devices, but neither has a Windows app. Vela fills that gap with a lightweight desktop player backed by `libmpv` and a local SQLite library.

## What it does

- **Direct playback (`libmpv`):** Hardware-accelerated D3D11 playback for MKV, HEVC, AV1, 4K HDR / Dolby Vision, Atmos / TrueHD / DTS-HD, and ASS / PGS / SRT subtitles.
- **No server required:** Index and stream directly from local folders, WebDAV shares, or SFTP servers. Credentials stay in Windows Credential Manager and remote files stream through a local HTTP range proxy.
- **Automatic library & metadata:** Groups movies, TV shows, seasons, and anime from filenames and pulls artwork, synopses, ratings, and episode stills from TMDB, with manual Fix Match when needed.
- **Skip segments & Up Next:** Skip Intro, Skip Recap, Skip Preview, Skip Credits, movie Skip to Post-Credits, and autoplay next episode using [TheIntroDB](https://theintrodb.org/), [IntroDB](https://introdb.app/), and embedded chapters.
- **Subtitles:** Auto-loads sidecar subtitles (including `Subs/` folders), supports loading local files mid-playback, OpenSubtitles.com search (with your own free API key in Settings -> Advanced Settings), and live offset, size, and position controls.
- **Player & OS integration:** In-player episode drawer (`E`), audio/subtitle track switching, playback speed, watch-progress resume, Windows media controls (SMTC / lock screen / media keys), and in-app updates via GitHub Releases.

## Screenshots

### Player & Skip Intro
![Player with Skip Intro](assets/screenshots/player-skip-intro.png)

### Up Next
![Up Next countdown](assets/screenshots/player-up-next.png)

### Movies
![Movies library](assets/screenshots/movies.png)

### TV Shows
![TV Shows library](assets/screenshots/tv-shows.png)

### Sources
![Sources view](assets/screenshots/sources.png)

## Install

Grab the latest Windows build from [**Releases**](../../releases):

- `Vela_*_x64-setup.exe` (recommended, supports in-app updates)
- `Vela_*_x64_en-US.msi`
- `Vela_*_x64-portable.zip` (unzip and run `Vela.exe`)

## Keyboard Shortcuts

| Key | Action |
| :--- | :--- |
| `Space` / `K` | Play / Pause |
| `←` / `→` | Seek -10s / +10s |
| `↑` / `↓` | Volume Up / Down |
| `M` | Mute / Unmute |
| `E` | Toggle episode list |
| `Shift + N` | Next episode |
| `F` or Double-click | Toggle fullscreen |
| `Esc` | Close menu / exit fullscreen / back to library |

## Building from Source

Requires Windows 10/11, [Node.js 22+](https://nodejs.org/), [Rust](https://rustup.rs/), and [Visual Studio C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/).

1. Download a standard `x86_64` LGPL `libmpv-2.dll` from [zhongfly/mpv-winbuild](https://github.com/zhongfly/mpv-winbuild/releases) and place it at `src-tauri/lib/libmpv-2.dll`.
2. Install dependencies and start the app:
   ```powershell
   npm install
   npm run tauri dev
   ```
3. Run Rust tests:
   ```powershell
   cargo test --manifest-path src-tauri/Cargo.toml
   ```

To include a built-in TMDB key in CI builds, set a `VELA_TMDB_API_KEY` secret in GitHub repository settings (Settings -> Secrets and variables -> Actions).

## Planned

- Native SMB share browsing
- Jellyfin, Plex, and Emby connectors
- Trakt scrobbling and watch sync
- macOS and Linux support

## Credits

- Playback via [mpv / libmpv](https://mpv.io/) (Windows builds by [zhongfly/mpv-winbuild](https://github.com/zhongfly/mpv-winbuild))
- Metadata and artwork via [TMDB](https://www.themoviedb.org/) *(not endorsed or certified by TMDB)*
- Skip timestamps via [TheIntroDB](https://theintrodb.org/) and [IntroDB](https://introdb.app/)
- Subtitle search via [OpenSubtitles.com](https://www.opensubtitles.com/)

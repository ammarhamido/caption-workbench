mod fingerprint;
mod providers;
mod video_server;

use providers::{
    download_from_provider, fingerprint_video_file, search_all_providers,
    test_provider_connection, DownloadSubtitleRequest, DownloadedSubtitlePayload,
    ProviderCredentials, ProviderState, SubtitleSearchRequest, SubtitleSearchResponse,
    VideoFingerprintResult,
};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex};
use std::time::UNIX_EPOCH;
use tauri::{AppHandle, Manager, State};
use video_server::VideoStreamState;

#[derive(Clone, Default)]
struct ActiveVideoJobs {
    in_flight: Arc<Mutex<HashSet<String>>>,
}

impl ActiveVideoJobs {
    fn acquire(&self, key: String) -> Result<ActiveJobGuard, String> {
        let mut set = self
            .in_flight
            .lock()
            .map_err(|_| "Video job lock poisoned.".to_string())?;
        if !set.insert(key.clone()) {
            return Err(
                "This video is already being prepared in the background. Please wait for it to finish."
                    .to_string(),
            );
        }
        Ok(ActiveJobGuard {
            jobs: self.clone(),
            key,
        })
    }
}

struct ActiveJobGuard {
    jobs: ActiveVideoJobs,
    key: String,
}

impl Drop for ActiveJobGuard {
    fn drop(&mut self) {
        if let Ok(mut set) = self.jobs.in_flight.lock() {
            set.remove(&self.key);
        }
    }
}

fn is_temp_cache_file(path: &Path) -> bool {
    path.file_name()
        .and_then(|n| n.to_str())
        .is_some_and(|n| n.contains(".tmp."))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FfmpegStatus {
    available: bool,
    ffmpeg_path: Option<String>,
    ffprobe_path: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct VideoPreviewInfo {
    preview_path: String,
    stream_url: String,
    mode: String,
    video_codec: String,
    audio_codec: String,
    width: Option<u32>,
    height: Option<u32>,
    duration_ms: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CacheStats {
    file_count: usize,
    total_bytes: u64,
    cache_dir: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SaveFileItem {
    name: String,
    bytes: Vec<u8>,
}

fn command_hidden(program: &Path) -> Command {
    #[allow(unused_mut)]
    let mut cmd = Command::new(program);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

fn sanitize_fs_component(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if c.is_control()
                || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
            {
                '_'
            } else {
                c
            }
        })
        .collect();
    cleaned.trim().trim_end_matches(['.', ' ']).to_string()
}

fn find_binary(name: &str) -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        let exe_name = format!("{name}.exe");
        let mut candidates: Vec<PathBuf> = Vec::new();
        if let Ok(exe_path) = std::env::current_exe() {
            if let Some(dir) = exe_path.parent() {
                candidates.push(dir.join(&exe_name));
                candidates.push(dir.join("ffmpeg").join(&exe_name));
            }
        }
        if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
            candidates.push(
                PathBuf::from(local_app_data)
                    .join("Microsoft")
                    .join("WinGet")
                    .join("Links")
                    .join(&exe_name),
            );
        }
        if let Ok(user_profile) = std::env::var("USERPROFILE") {
            candidates.push(
                PathBuf::from(user_profile)
                    .join("scoop")
                    .join("shims")
                    .join(&exe_name),
            );
        }
        candidates.push(
            PathBuf::from(r"C:\ProgramData\chocolatey\bin").join(&exe_name),
        );
        candidates.push(PathBuf::from(r"C:\ffmpeg\bin").join(&exe_name));
        candidates.push(PathBuf::from(r"C:\Program Files\ffmpeg\bin").join(&exe_name));

        for path in candidates {
            if path.is_file() {
                return Some(path);
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        let candidates = [
            format!("/opt/homebrew/bin/{name}"),
            format!("/usr/local/bin/{name}"),
            format!("/usr/bin/{name}"),
        ];
        for candidate in candidates {
            let path = PathBuf::from(candidate);
            if path.is_file() {
                return Some(path);
            }
        }
    }

    if let Ok(path_env) = std::env::var("PATH") {
        let exe_name = if cfg!(windows) {
            format!("{name}.exe")
        } else {
            name.to_string()
        };
        for dir in std::env::split_paths(&path_env) {
            let full = dir.join(&exe_name);
            if full.is_file() {
                return Some(full);
            }
        }
    }
    None
}

fn fnv1a_hash(input: &str) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in input.as_bytes() {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

fn video_cache_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_cache_dir()
        .map_err(|e| format!("Cannot resolve app cache dir: {e}"))?;
    let dir = base.join("video-cache");
    fs::create_dir_all(&dir).map_err(|e| format!("Cannot create video cache dir: {e}"))?;
    Ok(dir)
}

#[derive(Default)]
struct ProbeResult {
    video_codec: String,
    video_tag: String,
    audio_codec: String,
    width: Option<u32>,
    height: Option<u32>,
    duration_ms: Option<u64>,
}

fn probe_video(ffprobe: &Path, path: &Path) -> ProbeResult {
    let output = command_hidden(ffprobe)
        .args([
            "-v",
            "quiet",
            "-print_format",
            "json",
            "-show_streams",
            "-show_format",
        ])
        .arg(path)
        .output();

    let Ok(out) = output else {
        return ProbeResult::default();
    };
    if !out.status.success() {
        return ProbeResult::default();
    }
    let Ok(json) = serde_json::from_slice::<serde_json::Value>(&out.stdout) else {
        return ProbeResult::default();
    };

    let mut result = ProbeResult::default();
    if let Some(streams) = json.get("streams").and_then(|v| v.as_array()) {
        for s in streams {
            let kind = s.get("codec_type").and_then(|v| v.as_str()).unwrap_or("");
            if kind == "video" && result.video_codec.is_empty() {
                result.video_codec = s
                    .get("codec_name")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_lowercase();
                result.video_tag = s
                    .get("codec_tag_string")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_lowercase();
                result.width = s.get("width").and_then(|v| v.as_u64()).map(|n| n as u32);
                result.height = s.get("height").and_then(|v| v.as_u64()).map(|n| n as u32);
            } else if kind == "audio" && result.audio_codec.is_empty() {
                result.audio_codec = s
                    .get("codec_name")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_lowercase();
            }
        }
    }
    if let Some(dur_str) = json
        .get("format")
        .and_then(|f| f.get("duration"))
        .and_then(|v| v.as_str())
    {
        if let Ok(sec) = dur_str.parse::<f64>() {
            if sec.is_finite() && sec > 0.0 {
                result.duration_ms = Some((sec * 1000.0).round() as u64);
            }
        }
    }
    result
}

#[tauri::command]
fn check_ffmpeg() -> FfmpegStatus {
    let ffmpeg = find_binary("ffmpeg");
    let ffprobe = find_binary("ffprobe");
    FfmpegStatus {
        available: ffmpeg.is_some(),
        ffmpeg_path: ffmpeg.map(|p| p.to_string_lossy().into_owned()),
        ffprobe_path: ffprobe.map(|p| p.to_string_lossy().into_owned()),
    }
}

struct VideoSourceMeta {
    src: PathBuf,
    ext: String,
    size: u64,
    modified_secs: u64,
    probe: ProbeResult,
}

fn inspect_video_source(path: &str) -> Result<VideoSourceMeta, String> {
    let src = PathBuf::from(path);
    if !src.is_file() {
        return Err("Video file does not exist.".to_string());
    }
    let meta = fs::metadata(&src).map_err(|e| format!("Cannot read video metadata: {e}"))?;
    let modified_secs = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let ext = src
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    let probe = match find_binary("ffprobe") {
        Some(ffprobe) => probe_video(&ffprobe, &src),
        None => ProbeResult::default(),
    };
    Ok(VideoSourceMeta {
        src,
        ext,
        size: meta.len(),
        modified_secs,
        probe,
    })
}

fn missing_ffmpeg_error() -> String {
    if cfg!(target_os = "windows") {
        "ffmpeg is required to preview MKV/AC3/DTS or build a Fast Sync Proxy. Install it via: winget install Gyan.FFmpeg"
    } else {
        "ffmpeg is required to preview MKV/AC3/DTS or build a Fast Sync Proxy. Install it via: brew install ffmpeg"
    }
    .to_string()
}

fn preview_info_from_cached(
    cached: PathBuf,
    cache_id: String,
    stream_mgr: &VideoStreamState,
    mode: &str,
    video_codec: String,
    audio_codec: String,
    width: Option<u32>,
    height: Option<u32>,
    duration_ms: Option<u64>,
) -> VideoPreviewInfo {
    let preview_path = cached.to_string_lossy().into_owned();
    let stream_url = stream_mgr.register(cache_id, cached);
    VideoPreviewInfo {
        preview_path,
        stream_url,
        mode: mode.to_string(),
        video_codec,
        audio_codec,
        width,
        height,
        duration_ms,
    }
}

#[tauri::command]
async fn prepare_video_preview(
    app: AppHandle,
    stream_state: State<'_, VideoStreamState>,
    jobs_state: State<'_, ActiveVideoJobs>,
    path: String,
) -> Result<VideoPreviewInfo, String> {
    let stream_mgr = stream_state.inner().clone();
    let jobs_mgr = jobs_state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let info = inspect_video_source(&path)?;
        let container_ok = matches!(info.ext.as_str(), "mp4" | "mov" | "m4v" | "webm");
        let audio_ok = info.probe.audio_codec.is_empty()
            || matches!(
                info.probe.audio_codec.as_str(),
                "aac" | "mp3" | "opus" | "vorbis" | "flac" | "alac" | "pcm_s16le" | "pcm_s24le"
            );
        let hevc_needs_tag = info.probe.video_codec == "hevc" && info.probe.video_tag == "hev1";

        let key = fnv1a_hash(&format!("{path}|{}|{}", info.size, info.modified_secs));

        if container_ok && audio_ok && !hevc_needs_tag {
            let stream_url = stream_mgr.register(format!("{key}.{}", info.ext), info.src);
            return Ok(VideoPreviewInfo {
                preview_path: path,
                stream_url,
                mode: "direct".to_string(),
                video_codec: info.probe.video_codec,
                audio_codec: info.probe.audio_codec,
                width: info.probe.width,
                height: info.probe.height,
                duration_ms: info.probe.duration_ms,
            });
        }

        let cache_dir = video_cache_dir(&app)?;
        let cached = cache_dir.join(format!("{key}.mp4"));
        if cached.is_file() {
            return Ok(preview_info_from_cached(
                cached,
                format!("{key}.mp4"),
                &stream_mgr,
                "cached-remux",
                info.probe.video_codec,
                info.probe.audio_codec,
                info.probe.width,
                info.probe.height,
                info.probe.duration_ms,
            ));
        }

        let ffmpeg = find_binary("ffmpeg").ok_or_else(missing_ffmpeg_error)?;
        let _guard = jobs_mgr.acquire(format!("remux:{key}"))?;

        if cached.is_file() {
            return Ok(preview_info_from_cached(
                cached,
                format!("{key}.mp4"),
                &stream_mgr,
                "cached-remux",
                info.probe.video_codec,
                info.probe.audio_codec,
                info.probe.width,
                info.probe.height,
                info.probe.duration_ms,
            ));
        }

        let tmp = cache_dir.join(format!("{key}.tmp.mp4"));
        let mut cmd = command_hidden(&ffmpeg);
        cmd.args(["-y", "-v", "error", "-i"])
            .arg(&info.src)
            .args(["-map", "0:v:0", "-map", "0:a:0?", "-sn", "-dn"]);

        // Copy the video stream bit-for-bit in a single disk pass (HTTP Range server handles moov lookup).
        cmd.args(["-c:v", "copy"]);
        if info.probe.video_codec == "hevc" {
            cmd.args(["-tag:v", "hvc1"]);
        }

        if matches!(info.probe.audio_codec.as_str(), "aac" | "mp3" | "alac") {
            cmd.args(["-c:a", "copy"]);
        } else if !info.probe.audio_codec.is_empty() {
            cmd.args(["-c:a", "aac", "-b:a", "192k", "-ac", "2"]);
        }

        cmd.args(["-f", "mp4"]).arg(&tmp);

        let out = cmd
            .output()
            .map_err(|e| format!("Failed to start ffmpeg: {e}"))?;
        if !out.status.success() {
            let _ = fs::remove_file(&tmp);
            let err = String::from_utf8_lossy(&out.stderr);
            return Err(format!("ffmpeg could not prepare MKV stream: {err}"));
        }

        fs::rename(&tmp, &cached).map_err(|e| format!("Failed to finalize preview cache: {e}"))?;

        Ok(preview_info_from_cached(
            cached,
            format!("{key}.mp4"),
            &stream_mgr,
            "remuxed",
            info.probe.video_codec,
            info.probe.audio_codec,
            info.probe.width,
            info.probe.height,
            info.probe.duration_ms,
        ))
    })
    .await
    .map_err(|e| format!("Background task error: {e}"))?
}

fn run_proxy_encode(
    ffmpeg: &Path,
    src: &Path,
    tmp: &Path,
    audio_codec: &str,
    use_videotoolbox: bool,
) -> Result<std::process::Output, String> {
    let mut cmd = command_hidden(ffmpeg);
    cmd.args(["-y", "-v", "error"]);
    if use_videotoolbox {
        cmd.args(["-hwaccel", "videotoolbox"]);
    }
    cmd.arg("-i")
        .arg(src)
        .args(["-map", "0:v:0", "-map", "0:a:0?", "-sn", "-dn"]);

    if use_videotoolbox {
        cmd.args([
            "-vf",
            "scale=w=-2:h='min(720,ih)',format=yuv420p",
            "-c:v",
            "h264_videotoolbox",
            "-b:v",
            "2200k",
            "-g",
            "24",
        ]);
    } else {
        cmd.args([
            "-vf",
            "scale=w=-2:h='min(720,ih)'",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-crf",
            "24",
            "-pix_fmt",
            "yuv420p",
            "-g",
            "24",
            "-keyint_min",
            "24",
            "-sc_threshold",
            "0",
        ]);
    }

    if matches!(audio_codec, "aac" | "mp3" | "alac") {
        cmd.args(["-c:a", "copy"]);
    } else if !audio_codec.is_empty() {
        cmd.args(["-c:a", "aac", "-b:a", "128k", "-ac", "2"]);
    }

    cmd.args(["-f", "mp4"]).arg(tmp);
    cmd.output()
        .map_err(|e| format!("Failed to start ffmpeg: {e}"))
}

#[tauri::command]
async fn prepare_fast_sync_proxy(
    app: AppHandle,
    stream_state: State<'_, VideoStreamState>,
    jobs_state: State<'_, ActiveVideoJobs>,
    path: String,
) -> Result<VideoPreviewInfo, String> {
    let stream_mgr = stream_state.inner().clone();
    let jobs_mgr = jobs_state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let info = inspect_video_source(&path)?;
        let key = fnv1a_hash(&format!("proxy720|{path}|{}|{}", info.size, info.modified_secs));
        let cache_dir = video_cache_dir(&app)?;
        let cached = cache_dir.join(format!("{key}.proxy.mp4"));

        let proxy_probe = || {
            find_binary("ffprobe")
                .map(|fp| probe_video(&fp, &cached))
                .unwrap_or_default()
        };

        if cached.is_file() {
            let p = proxy_probe();
            return Ok(preview_info_from_cached(
                cached,
                format!("{key}.proxy.mp4"),
                &stream_mgr,
                "cached-proxy",
                if p.video_codec.is_empty() {
                    "h264".to_string()
                } else {
                    p.video_codec
                },
                if p.audio_codec.is_empty() {
                    info.probe.audio_codec
                } else {
                    p.audio_codec
                },
                p.width.or(info.probe.width),
                p.height.or(info.probe.height),
                p.duration_ms.or(info.probe.duration_ms),
            ));
        }

        let ffmpeg = find_binary("ffmpeg").ok_or_else(missing_ffmpeg_error)?;
        let _guard = jobs_mgr.acquire(format!("proxy:{key}"))?;

        if cached.is_file() {
            let p = proxy_probe();
            return Ok(preview_info_from_cached(
                cached,
                format!("{key}.proxy.mp4"),
                &stream_mgr,
                "cached-proxy",
                if p.video_codec.is_empty() {
                    "h264".to_string()
                } else {
                    p.video_codec
                },
                if p.audio_codec.is_empty() {
                    info.probe.audio_codec
                } else {
                    p.audio_codec
                },
                p.width.or(info.probe.width),
                p.height.or(info.probe.height),
                p.duration_ms.or(info.probe.duration_ms),
            ));
        }

        let tmp = cache_dir.join(format!("{key}.proxy.tmp.mp4"));

        let out = if cfg!(target_os = "macos") {
            let vt_out = run_proxy_encode(&ffmpeg, &info.src, &tmp, &info.probe.audio_codec, true)?;
            if vt_out.status.success() {
                vt_out
            } else if vt_out.status.code().is_some() {
                let _ = fs::remove_file(&tmp);
                run_proxy_encode(&ffmpeg, &info.src, &tmp, &info.probe.audio_codec, false)?
            } else {
                vt_out
            }
        } else {
            run_proxy_encode(&ffmpeg, &info.src, &tmp, &info.probe.audio_codec, false)?
        };

        if !out.status.success() {
            let _ = fs::remove_file(&tmp);
            let err = String::from_utf8_lossy(&out.stderr);
            return Err(format!("ffmpeg could not build Fast Sync Proxy: {err}"));
        }

        fs::rename(&tmp, &cached).map_err(|e| format!("Failed to finalize proxy cache: {e}"))?;

        let p = proxy_probe();
        Ok(preview_info_from_cached(
            cached,
            format!("{key}.proxy.mp4"),
            &stream_mgr,
            "proxy-720p",
            "h264".to_string(),
            if p.audio_codec.is_empty() {
                info.probe.audio_codec
            } else {
                p.audio_codec
            },
            p.width.or(info.probe.width),
            p.height.or(info.probe.height),
            p.duration_ms.or(info.probe.duration_ms),
        ))
    })
    .await
    .map_err(|e| format!("Background task error: {e}"))?
}

#[tauri::command]
fn get_video_cache_stats(app: AppHandle) -> Result<CacheStats, String> {
    let dir = video_cache_dir(&app)?;
    let mut file_count = 0usize;
    let mut total_bytes = 0u64;
    if let Ok(entries) = fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if is_temp_cache_file(&path) {
                continue;
            }
            if let Ok(meta) = entry.metadata() {
                if meta.is_file() {
                    file_count += 1;
                    total_bytes += meta.len();
                }
            }
        }
    }
    Ok(CacheStats {
        file_count,
        total_bytes,
        cache_dir: dir.to_string_lossy().into_owned(),
    })
}

#[tauri::command]
fn clear_video_cache(app: AppHandle) -> Result<usize, String> {
    let dir = video_cache_dir(&app)?;
    let mut removed = 0usize;
    if let Ok(entries) = fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if is_temp_cache_file(&path) {
                continue;
            }
            if path.is_file() && fs::remove_file(path).is_ok() {
                removed += 1;
            }
        }
    }
    Ok(removed)
}

#[tauri::command]
fn open_folder_in_file_manager(path: String) -> Result<(), String> {
    let target = PathBuf::from(&path);
    if !target.exists() {
        return Err(format!("Folder does not exist: {path}"));
    }

    #[cfg(target_os = "windows")]
    {
        // explorer.exe routinely exits with code 1 even on success, so spawning avoids false errors.
        let mut cmd = Command::new("explorer");
        if target.is_file() {
            cmd.arg("/select,").arg(&target);
        } else {
            cmd.arg(&target);
        }
        return cmd
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("Failed to launch Explorer: {e}"));
    }

    #[cfg(not(target_os = "windows"))]
    {
        #[cfg(target_os = "macos")]
        let status = Command::new("open").arg(&target).status();
        #[cfg(all(unix, not(target_os = "macos")))]
        let status = Command::new("xdg-open").arg(&target).status();

        match status {
            Ok(s) if s.success() => Ok(()),
            Ok(s) => Err(format!("Could not open folder (exit code {s}).")),
            Err(e) => Err(format!("Failed to launch file manager: {e}")),
        }
    }
}

#[tauri::command]
fn save_files_to_dir(
    base_dir: String,
    folder_name: Option<String>,
    files: Vec<SaveFileItem>,
) -> Result<String, String> {
    let mut target = PathBuf::from(&base_dir);
    if let Some(sub) = folder_name {
        let clean_sub = sanitize_fs_component(&sub);
        if !clean_sub.is_empty() {
            target = target.join(clean_sub);
        }
    }
    fs::create_dir_all(&target).map_err(|e| format!("Cannot create folder: {e}"))?;
    for file in files {
        let raw_name = Path::new(&file.name)
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or_else(|| format!("Invalid filename: {}", file.name))?;
        let safe_name = sanitize_fs_component(raw_name);
        if safe_name.is_empty() {
            return Err(format!("Invalid filename: {}", file.name));
        }
        let dest = target.join(&safe_name);
        fs::write(&dest, &file.bytes).map_err(|e| format!("Cannot write {safe_name}: {e}"))?;
    }
    Ok(target.to_string_lossy().into_owned())
}

#[tauri::command]
fn fingerprint_video(path: String) -> Result<VideoFingerprintResult, String> {
    fingerprint_video_file(&path)
}

#[tauri::command]
async fn search_subtitles(
    state: State<'_, ProviderState>,
    request: SubtitleSearchRequest,
) -> Result<SubtitleSearchResponse, String> {
    search_all_providers(&state, request).await
}

#[tauri::command]
async fn download_subtitle(
    state: State<'_, ProviderState>,
    request: DownloadSubtitleRequest,
) -> Result<DownloadedSubtitlePayload, String> {
    download_from_provider(&state, request).await
}

#[tauri::command]
async fn test_provider_key(
    state: State<'_, ProviderState>,
    provider: String,
    credentials: ProviderCredentials,
) -> Result<String, String> {
    test_provider_connection(&state, &provider, &credentials).await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(ProviderState::new())
        .manage(VideoStreamState::start())
        .manage(ActiveVideoJobs::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            check_ffmpeg,
            prepare_video_preview,
            prepare_fast_sync_proxy,
            get_video_cache_stats,
            clear_video_cache,
            save_files_to_dir,
            open_folder_in_file_manager,
            fingerprint_video,
            search_subtitles,
            download_subtitle,
            test_provider_key,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Caption Workbench");
}

#[cfg(test)]
mod tests {
    use super::{is_temp_cache_file, sanitize_fs_component, ActiveVideoJobs};
    use std::path::Path;

    #[test]
    fn sanitizes_windows_illegal_characters_and_trailing_dots() {
        assert_eq!(
            sanitize_fs_component("srt-Movie: Part 1? \"Cut\"... "),
            "srt-Movie_ Part 1_ _Cut_"
        );
    }

    #[test]
    fn guards_duplicate_in_flight_video_jobs_until_dropped() {
        let jobs = ActiveVideoJobs::default();
        let guard = jobs.acquire("proxy:abc".to_string()).expect("first acquire succeeds");
        assert!(jobs.acquire("proxy:abc".to_string()).is_err());
        assert!(jobs.acquire("remux:abc".to_string()).is_ok());
        drop(guard);
        assert!(jobs.acquire("proxy:abc".to_string()).is_ok());
    }

    #[test]
    fn detects_temp_cache_files_so_clear_cache_skips_active_writes() {
        assert!(is_temp_cache_file(Path::new("/tmp/19aae3b1.proxy.tmp.mp4")));
        assert!(is_temp_cache_file(Path::new("/tmp/19aae3b1.tmp.mp4")));
        assert!(!is_temp_cache_file(Path::new("/tmp/19aae3b1.proxy.mp4")));
    }
}

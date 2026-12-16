use std::collections::HashMap;
use std::io::SeekFrom;
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};
use std::time::Duration;
use tokio::fs::File;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncSeekExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};

const STREAM_CHUNK: usize = 512 * 1024;
const KEEP_ALIVE_IDLE_SECS: u64 = 15;

#[derive(Clone)]
pub struct VideoStreamState {
    port: u16,
    paths: Arc<RwLock<HashMap<String, PathBuf>>>,
}

impl VideoStreamState {
    pub fn start() -> Self {
        let listener = std::net::TcpListener::bind("127.0.0.1:0")
            .expect("Failed to bind local video streaming port");
        listener
            .set_nonblocking(true)
            .expect("Failed to configure nonblocking video listener");
        let port = listener.local_addr().map(|a| a.port()).unwrap_or(0);
        let paths: Arc<RwLock<HashMap<String, PathBuf>>> = Arc::new(RwLock::new(HashMap::new()));
        let paths_clone = Arc::clone(&paths);

        tauri::async_runtime::spawn(async move {
            let Ok(async_listener) = TcpListener::from_std(listener) else {
                return;
            };
            loop {
                let Ok((stream, _)) = async_listener.accept().await else {
                    continue;
                };
                let map = Arc::clone(&paths_clone);
                tauri::async_runtime::spawn(async move {
                    let _ = handle_connection(stream, map).await;
                });
            }
        });

        Self { port, paths }
    }

    pub fn register(&self, id: String, path: PathBuf) -> String {
        if let Ok(mut guard) = self.paths.write() {
            if guard.len() > 32 {
                guard.clear();
            }
            guard.insert(id.clone(), path);
        }
        format!("http://127.0.0.1:{}/video/{id}", self.port)
    }
}

fn mime_for_video(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "mp4" | "m4v" => "video/mp4",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "mkv" => "video/x-matroska",
        _ => "application/octet-stream",
    }
}

fn parse_range_header(header: &str, total: u64) -> Option<(u64, u64)> {
    let val = header.trim().strip_prefix("bytes=")?;
    let first = val.split(',').next()?.trim();
    let (start_s, end_s) = first.split_once('-')?;
    if total == 0 {
        return None;
    }
    if start_s.is_empty() {
        let suffix: u64 = end_s.parse().ok()?;
        if suffix == 0 {
            return None;
        }
        let start = total.saturating_sub(suffix);
        return Some((start, total - 1));
    }
    let start: u64 = start_s.parse().ok()?;
    if start >= total {
        return None;
    }
    let end = if end_s.is_empty() {
        total - 1
    } else {
        end_s.parse::<u64>().ok()?.min(total - 1)
    };
    if end < start {
        return None;
    }
    Some((start, end))
}

async fn send_empty_response(
    write_half: &mut tokio::net::tcp::OwnedWriteHalf,
    status_line: &str,
    keep_alive: bool,
    extra_headers: &str,
) -> std::io::Result<()> {
    let conn = if keep_alive { "keep-alive" } else { "close" };
    let resp = format!(
        "{status_line}\r\n{extra_headers}Content-Length: 0\r\nConnection: {conn}\r\n\r\n"
    );
    write_half.write_all(resp.as_bytes()).await
}

async fn handle_connection(
    stream: TcpStream,
    paths: Arc<RwLock<HashMap<String, PathBuf>>>,
) -> std::io::Result<()> {
    let _ = stream.set_nodelay(true);
    let (read_half, mut write_half) = stream.into_split();
    let mut reader = BufReader::new(read_half);
    let mut buf = vec![0u8; STREAM_CHUNK];
    let mut request_line = String::new();

    loop {
        request_line.clear();
        let read_res = tokio::time::timeout(
            Duration::from_secs(KEEP_ALIVE_IDLE_SECS),
            reader.read_line(&mut request_line),
        )
        .await;
        match read_res {
            Ok(Ok(0)) | Ok(Err(_)) | Err(_) => break,
            Ok(Ok(_)) => {}
        }

        let mut parts = request_line.split_whitespace();
        let method = parts.next().unwrap_or("").to_string();
        let target = parts.next().unwrap_or("").to_string();
        let version = parts.next().unwrap_or("HTTP/1.1").to_string();

        let mut range_header: Option<String> = None;
        let mut connection_header: Option<String> = None;
        loop {
            let mut line = String::new();
            let n = reader.read_line(&mut line).await?;
            if n == 0 || line == "\r\n" || line == "\n" {
                break;
            }
            if let Some((k, v)) = line.split_once(':') {
                let key = k.trim();
                let val = v.trim();
                if key.eq_ignore_ascii_case("range") {
                    range_header = Some(val.to_string());
                } else if key.eq_ignore_ascii_case("connection") {
                    connection_header = Some(val.to_string());
                }
            }
        }

        let is_http10 = version.eq_ignore_ascii_case("HTTP/1.0");
        let close_requested = connection_header
            .as_deref()
            .is_some_and(|v| v.to_ascii_lowercase().contains("close"));
        let keep_alive_requested = connection_header
            .as_deref()
            .is_some_and(|v| v.to_ascii_lowercase().contains("keep-alive"));
        let keep_alive = !close_requested && (!is_http10 || keep_alive_requested);
        let conn = if keep_alive { "keep-alive" } else { "close" };

        if method.eq_ignore_ascii_case("OPTIONS") {
            send_empty_response(
                &mut write_half,
                "HTTP/1.1 204 No Content",
                keep_alive,
                "Access-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: Range\r\nAccess-Control-Allow-Methods: GET, HEAD, OPTIONS\r\n",
            )
            .await?;
            if !keep_alive {
                break;
            }
            continue;
        }

        let id = target
            .strip_prefix("/video/")
            .unwrap_or("")
            .split('?')
            .next()
            .unwrap_or("");
        let file_path = paths.read().ok().and_then(|guard| guard.get(id).cloned());

        let Some(path) = file_path else {
            send_empty_response(&mut write_half, "HTTP/1.1 404 Not Found", keep_alive, "").await?;
            if !keep_alive {
                break;
            }
            continue;
        };

        let Ok(mut file) = File::open(&path).await else {
            send_empty_response(&mut write_half, "HTTP/1.1 404 Not Found", keep_alive, "").await?;
            if !keep_alive {
                break;
            }
            continue;
        };

        let total = file.metadata().await?.len();
        let mime = mime_for_video(&path);

        if method.eq_ignore_ascii_case("HEAD") {
            let head = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: {mime}\r\nContent-Length: {total}\r\nAccept-Ranges: bytes\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: no-store\r\nConnection: {conn}\r\nKeep-Alive: timeout={KEEP_ALIVE_IDLE_SECS}, max=200\r\n\r\n"
            );
            write_half.write_all(head.as_bytes()).await?;
            if !keep_alive {
                break;
            }
            continue;
        }

        if !method.eq_ignore_ascii_case("GET") {
            send_empty_response(
                &mut write_half,
                "HTTP/1.1 405 Method Not Allowed",
                keep_alive,
                "",
            )
            .await?;
            if !keep_alive {
                break;
            }
            continue;
        }

        let (status_line, start, length, content_range_hdr) = if let Some(rh) = range_header {
            match parse_range_header(&rh, total) {
                Some((s, e)) => (
                    "HTTP/1.1 206 Partial Content",
                    s,
                    e - s + 1,
                    format!("Content-Range: bytes {s}-{e}/{total}\r\n"),
                ),
                None => {
                    let extra = format!("Content-Range: bytes */{total}\r\n");
                    send_empty_response(
                        &mut write_half,
                        "HTTP/1.1 416 Range Not Satisfiable",
                        keep_alive,
                        &extra,
                    )
                    .await?;
                    if !keep_alive {
                        break;
                    }
                    continue;
                }
            }
        } else {
            ("HTTP/1.1 200 OK", 0, total, String::new())
        };

        let headers = format!(
            "{status_line}\r\nContent-Type: {mime}\r\nContent-Length: {length}\r\n{content_range_hdr}Accept-Ranges: bytes\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: no-store\r\nConnection: {conn}\r\nKeep-Alive: timeout={KEEP_ALIVE_IDLE_SECS}, max=200\r\n\r\n"
        );
        write_half.write_all(headers.as_bytes()).await?;

        if start > 0 {
            file.seek(SeekFrom::Start(start)).await?;
        }

        let mut remaining = length;
        let mut aborted = false;
        while remaining > 0 {
            let to_read = (remaining as usize).min(buf.len());
            let n = file.read(&mut buf[..to_read]).await?;
            if n == 0 {
                aborted = true;
                break;
            }
            if write_half.write_all(&buf[..n]).await.is_err() {
                aborted = true;
                break;
            }
            remaining -= n as u64;
        }

        if aborted || !keep_alive {
            break;
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::parse_range_header;

    #[test]
    fn parses_open_closed_and_suffix_byte_ranges() {
        assert_eq!(parse_range_header("bytes=0-1023", 4096), Some((0, 1023)));
        assert_eq!(parse_range_header("bytes=1024-", 4096), Some((1024, 4095)));
        assert_eq!(parse_range_header("bytes=-512", 4096), Some((3584, 4095)));
        assert_eq!(parse_range_header("bytes=5000-", 4096), None);
    }
}

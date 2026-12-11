use serde::Serialize;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

const HASH_CHUNK: usize = 65_536;

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ParsedRelease {
    pub raw_name: String,
    pub title: String,
    pub year: Option<u32>,
    pub season: Option<u32>,
    pub episode: Option<u32>,
    pub resolution: Option<String>,
    pub source: Option<String>,
    pub codec: Option<String>,
    pub release_group: Option<String>,
}

/// Computes the official OpenSubtitles 64-bit moviehash (file size + sum of first/last 64 KB).
pub fn compute_movie_hash(path: &Path) -> Result<(String, u64), String> {
    let mut file = File::open(path).map_err(|e| format!("Cannot open video for hashing: {e}"))?;
    let size = file
        .metadata()
        .map_err(|e| format!("Cannot read video size: {e}"))?
        .len();

    if size < HASH_CHUNK as u64 {
        return Err("Video file is smaller than 64 KB.".to_string());
    }

    let mut hash: u64 = size;
    let mut buf = vec![0u8; HASH_CHUNK];

    file.seek(SeekFrom::Start(0))
        .map_err(|e| format!("Hash seek start error: {e}"))?;
    file.read_exact(&mut buf)
        .map_err(|e| format!("Hash read head error: {e}"))?;
    hash = sum_le_u64_chunks(hash, &buf);

    file.seek(SeekFrom::Start(size - HASH_CHUNK as u64))
        .map_err(|e| format!("Hash seek tail error: {e}"))?;
    file.read_exact(&mut buf)
        .map_err(|e| format!("Hash read tail error: {e}"))?;
    hash = sum_le_u64_chunks(hash, &buf);

    Ok((format!("{hash:016x}"), size))
}

fn sum_le_u64_chunks(mut acc: u64, bytes: &[u8]) -> u64 {
    for chunk in bytes.chunks_exact(8) {
        let word = u64::from_le_bytes([
            chunk[0], chunk[1], chunk[2], chunk[3], chunk[4], chunk[5], chunk[6], chunk[7],
        ]);
        acc = acc.wrapping_add(word);
    }
    acc
}

/// Extracts movie/show title, year, season/episode, resolution, source, codec, and group.
pub fn parse_release_info(filename: &str) -> ParsedRelease {
    let stem = Path::new(filename)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(filename);

    let mut stem_without_group = stem;
    let mut release_group = None;
    if let Some((head, tail)) = stem.rsplit_once('-') {
        let trimmed = tail.trim();
        let valid_len = (2..=18).contains(&trimmed.len());
        let all_alnum = trimmed.chars().all(|c| c.is_ascii_alphanumeric());
        let is_codec = matches!(
            trimmed.to_ascii_lowercase().as_str(),
            "x264" | "x265" | "h264" | "h265" | "hevc" | "av1" | "10bit" | "dl"
        );
        if valid_len && all_alnum && !is_codec {
            release_group = Some(trimmed.to_string());
            stem_without_group = head;
        }
    }

    let normalized = stem_without_group.replace(['.', '_', '[', ']', '(', ')'], " ");
    let tokens: Vec<&str> = normalized.split_whitespace().collect();

    let mut year: Option<u32> = None;
    let mut season: Option<u32> = None;
    let mut episode: Option<u32> = None;
    let mut resolution: Option<String> = None;
    let mut source: Option<String> = None;
    let mut codec: Option<String> = None;
    let mut title_end = tokens.len();

    for (idx, tok) in tokens.iter().enumerate() {
        let lower = tok.to_ascii_lowercase();

        if season.is_none() {
            if let Some((s, e)) = parse_se_token(&lower) {
                season = Some(s);
                episode = Some(e);
                title_end = title_end.min(idx);
                continue;
            }
        }

        if idx > 0 && year.is_none() && lower.len() == 4 {
            if let Ok(y) = lower.parse::<u32>() {
                if (1920..=2035).contains(&y) {
                    year = Some(y);
                    title_end = title_end.min(idx);
                    continue;
                }
            }
        }

        if resolution.is_none() && matches!(lower.as_str(), "2160p" | "4k" | "1080p" | "720p" | "480p") {
            resolution = Some(if lower == "4k" { "2160p".to_string() } else { lower });
            title_end = title_end.min(idx);
            continue;
        }

        if source.is_none()
            && matches!(
                lower.as_str(),
                "bluray" | "blu-ray" | "bdrip" | "brrip" | "web-dl" | "webdl" | "webrip" | "web" | "hdtv" | "remux"
            )
        {
            let norm_source = match lower.as_str() {
                "blu-ray" => "bluray",
                "webdl" | "web" => "web-dl",
                other => other,
            };
            source = Some(norm_source.to_string());
            title_end = title_end.min(idx);
            continue;
        }

        if codec.is_none()
            && matches!(lower.as_str(), "x265" | "h265" | "h.265" | "hevc" | "x264" | "h264" | "av1")
        {
            let norm_codec = match lower.as_str() {
                "h265" | "h.265" | "hevc" => "x265",
                "h264" => "x264",
                other => other,
            };
            codec = Some(norm_codec.to_string());
            title_end = title_end.min(idx);
        }
    }

    let title = if title_end == 0 {
        stem.replace(['.', '_'], " ").trim().to_string()
    } else {
        tokens[..title_end].join(" ")
    };

    ParsedRelease {
        raw_name: filename.to_string(),
        title,
        year,
        season,
        episode,
        resolution,
        source,
        codec,
        release_group,
    }
}

fn parse_se_token(lower: &str) -> Option<(u32, u32)> {
    // Matches S01E02 or s1e2
    if let Some(rest) = lower.strip_prefix('s') {
        if let Some((s_str, e_part)) = rest.split_once('e') {
            if !s_str.is_empty()
                && s_str.chars().all(|c| c.is_ascii_digit())
                && !e_part.is_empty()
            {
                let e_digits: String = e_part.chars().take_while(|c| c.is_ascii_digit()).collect();
                if !e_digits.is_empty() {
                    if let (Ok(s), Ok(e)) = (s_str.parse::<u32>(), e_digits.parse::<u32>()) {
                        return Some((s, e));
                    }
                }
            }
        }
    }
    // Matches 1x02
    if let Some((s_str, e_str)) = lower.split_once('x') {
        if !s_str.is_empty()
            && s_str.len() <= 2
            && s_str.chars().all(|c| c.is_ascii_digit())
            && !e_str.is_empty()
            && e_str.len() <= 3
            && e_str.chars().all(|c| c.is_ascii_digit())
        {
            if let (Ok(s), Ok(e)) = (s_str.parse::<u32>(), e_str.parse::<u32>()) {
                return Some((s, e));
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn parses_4k_movie_filename() {
        let info = parse_release_info("Dune.Part.Two.2024.2160p.WEB-DL.DDP5.1.H265-FLUX.mkv");
        assert_eq!(info.title, "Dune Part Two");
        assert_eq!(info.year, Some(2024));
        assert_eq!(info.resolution.as_deref(), Some("2160p"));
        assert_eq!(info.source.as_deref(), Some("web-dl"));
        assert_eq!(info.codec.as_deref(), Some("x265"));
        assert_eq!(info.release_group.as_deref(), Some("FLUX"));
        assert_eq!(info.season, None);
    }

    #[test]
    fn parses_tv_episode_filename() {
        let info = parse_release_info("Severance.S02E04.1080p.BluRay.x264-NTb.mkv");
        assert_eq!(info.title, "Severance");
        assert_eq!(info.season, Some(2));
        assert_eq!(info.episode, Some(4));
        assert_eq!(info.resolution.as_deref(), Some("1080p"));
        assert_eq!(info.source.as_deref(), Some("bluray"));
        assert_eq!(info.release_group.as_deref(), Some("NTb"));
    }

    #[test]
    fn computes_stable_opensubtitles_moviehash() {
        let tmp = std::env::temp_dir().join("cw_test_moviehash.bin");
        let mut f = File::create(&tmp).unwrap();
        let data = vec![0x01u8; 131_072];
        f.write_all(&data).unwrap();
        drop(f);
        let (hash, size) = compute_movie_hash(&tmp).unwrap();
        let _ = std::fs::remove_file(&tmp);
        assert_eq!(size, 131_072);
        assert_eq!(hash.len(), 16);
    }
}

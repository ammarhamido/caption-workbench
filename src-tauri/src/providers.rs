use crate::fingerprint::{compute_movie_hash, parse_release_info, ParsedRelease};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;
use std::time::{Duration, Instant};

const REQUEST_TIMEOUT: Duration = Duration::from_secs(9);
const CACHE_TTL: Duration = Duration::from_secs(300);
const USER_AGENT: &str = "CaptionWorkbench v0.1.0";

#[derive(Default)]
pub struct ProviderState {
    pub client: Client,
    pub search_cache: Mutex<HashMap<String, (Instant, SubtitleSearchResponse)>>,
    pub os_jwt: Mutex<Option<(String, String, Instant)>>, // (username, token, obtained_at)
}

impl ProviderState {
    pub fn new() -> Self {
        let client = Client::builder()
            .timeout(REQUEST_TIMEOUT)
            .user_agent(USER_AGENT)
            .build()
            .unwrap_or_else(|_| Client::new());
        Self {
            client,
            search_cache: Mutex::new(HashMap::new()),
            os_jwt: Mutex::new(None),
        }
    }
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ProviderCredentials {
    pub opensubtitles_api_key: Option<String>,
    pub opensubtitles_username: Option<String>,
    pub opensubtitles_password: Option<String>,
    pub subdl_api_key: Option<String>,
    pub subsource_api_key: Option<String>,
    pub tmdb_token: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubtitleSearchRequest {
    pub video_path: Option<String>,
    pub query: Option<String>,
    pub imdb_id: Option<String>,
    pub season: Option<u32>,
    pub episode: Option<u32>,
    pub languages: Vec<String>,
    pub credentials: ProviderCredentials,
    #[serde(default)]
    pub bypass_cache: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubtitleCandidate {
    pub id: String,
    pub provider: String,
    pub language: String,
    pub release_name: String,
    pub file_name: String,
    pub hash_match: bool,
    pub hearing_impaired: bool,
    pub downloads: u64,
    pub rating: Option<f64>,
    pub uploader: Option<String>,
    pub score: i32,
    pub match_reasons: Vec<String>,
    pub download_token: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderStatus {
    pub provider: String,
    pub ok: bool,
    pub configured: bool,
    pub count: usize,
    pub rate_limited: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubtitleSearchResponse {
    pub parsed: ParsedRelease,
    pub movie_hash: Option<String>,
    pub file_size: Option<u64>,
    pub resolved_imdb_id: Option<String>,
    pub candidates: Vec<SubtitleCandidate>,
    pub statuses: Vec<ProviderStatus>,
    pub cached: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoFingerprintResult {
    pub parsed: ParsedRelease,
    pub movie_hash: Option<String>,
    pub file_size: Option<u64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadSubtitleRequest {
    pub provider: String,
    pub download_token: String,
    pub suggested_name: String,
    pub credentials: ProviderCredentials,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadedSubtitlePayload {
    pub name: String,
    pub bytes: Vec<u8>,
    pub is_zip: bool,
}

fn non_empty(opt: &Option<String>) -> Option<&str> {
    opt.as_deref().map(str::trim).filter(|s| !s.is_empty())
}

fn normalize_imdb(raw: Option<&str>) -> Option<String> {
    let s = raw?.trim();
    if s.is_empty() {
        return None;
    }
    if s.starts_with("tt") {
        Some(s.to_string())
    } else if s.chars().all(|c| c.is_ascii_digit()) {
        Some(format!("tt{s}"))
    } else {
        None
    }
}

fn normalize_lang(raw: &str) -> String {
    let l = raw.trim().to_ascii_lowercase();
    match l.as_str() {
        "ar" | "ara" | "arabic" => "ar".to_string(),
        "en" | "eng" | "english" => "en".to_string(),
        "ru" | "rus" | "russian" => "ru".to_string(),
        "uk" | "ukr" | "ua" | "ukrainian" => "uk".to_string(),
        "fr" | "fre" | "fra" | "french" => "fr".to_string(),
        "de" | "ger" | "deu" | "german" => "de".to_string(),
        "es" | "spa" | "spanish" => "es".to_string(),
        "tr" | "tur" | "turkish" => "tr".to_string(),
        other => other.to_string(),
    }
}

fn subsource_lang_name(code: &str) -> &str {
    match code {
        "ar" => "arabic",
        "en" => "english",
        "ru" => "russian",
        "uk" => "ukrainian",
        "fr" => "french",
        "de" => "german",
        "es" => "spanish",
        "tr" => "turkish",
        other => other,
    }
}

pub fn fingerprint_video_file(path_str: &str) -> Result<VideoFingerprintResult, String> {
    let path = Path::new(path_str);
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(path_str);
    let parsed = parse_release_info(file_name);
    let (movie_hash, file_size) = match compute_movie_hash(path) {
        Ok((h, s)) => (Some(h), Some(s)),
        Err(_) => (None, None),
    };
    Ok(VideoFingerprintResult {
        parsed,
        movie_hash,
        file_size,
    })
}

pub fn score_candidate(c: &mut SubtitleCandidate, parsed: &ParsedRelease) {
    let mut score: i32 = 0;
    let mut reasons: Vec<String> = Vec::new();
    let haystack = format!("{} {}", c.release_name, c.file_name).to_ascii_lowercase();

    if c.hash_match {
        score += 120;
        reasons.push("Hash match".to_string());
    }

    if let Some(group) = &parsed.release_group {
        let g = group.to_ascii_lowercase();
        if !g.is_empty() && contains_word(&haystack, &g) {
            score += 45;
            reasons.push(format!("Group: {group}"));
        }
    }

    if let Some(src) = &parsed.source {
        let matched = match src.as_str() {
            "bluray" => haystack.contains("bluray") || haystack.contains("blu-ray") || haystack.contains("bdrip"),
            "web-dl" => haystack.contains("web-dl") || haystack.contains("webdl") || haystack.contains("web"),
            "webrip" => haystack.contains("webrip") || haystack.contains("web"),
            other => haystack.contains(other),
        };
        if matched {
            score += 25;
            reasons.push(src.to_uppercase());
        }
    }

    if let Some(res) = &parsed.resolution {
        if haystack.contains(&res.to_ascii_lowercase()) {
            score += 12;
            reasons.push(res.clone());
        }
    }

    if let Some(codec) = &parsed.codec {
        let matched = match codec.as_str() {
            "x265" => haystack.contains("x265") || haystack.contains("h265") || haystack.contains("hevc"),
            "x264" => haystack.contains("x264") || haystack.contains("h264"),
            other => haystack.contains(other),
        };
        if matched {
            score += 8;
        }
    }

    if c.downloads > 0 {
        let bonus = ((c.downloads as f64).log10() * 3.0).round() as i32;
        score += bonus.clamp(0, 15);
    }

    if c.hearing_impaired {
        score -= 20;
    }

    c.score = score;
    c.match_reasons = reasons;
}

fn contains_word(haystack: &str, needle: &str) -> bool {
    for (idx, _) in haystack.match_indices(needle) {
        let before_ok = idx == 0
            || !haystack[..idx]
                .chars()
                .next_back()
                .map(|c| c.is_ascii_alphanumeric())
                .unwrap_or(false);
        let after_idx = idx + needle.len();
        let after_ok = after_idx >= haystack.len()
            || !haystack[after_idx..]
                .chars()
                .next()
                .map(|c| c.is_ascii_alphanumeric())
                .unwrap_or(false);
        if before_ok && after_ok {
            return true;
        }
    }
    false
}

pub async fn search_all_providers(
    state: &ProviderState,
    req: SubtitleSearchRequest,
) -> Result<SubtitleSearchResponse, String> {
    let mut parsed = if let Some(path_str) = non_empty(&req.video_path) {
        let file_name = Path::new(path_str)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or(path_str);
        parse_release_info(file_name)
    } else {
        ParsedRelease::default()
    };

    if let Some(q) = non_empty(&req.query) {
        parsed.title = q.to_string();
    }
    if req.season.is_some() {
        parsed.season = req.season;
    }
    if req.episode.is_some() {
        parsed.episode = req.episode;
    }

    let (movie_hash, file_size) = if let Some(path_str) = non_empty(&req.video_path) {
        match compute_movie_hash(Path::new(path_str)) {
            Ok((h, s)) => (Some(h), Some(s)),
            Err(_) => (None, None),
        }
    } else {
        (None, None)
    };

    let mut imdb_id = normalize_imdb(non_empty(&req.imdb_id));
    if imdb_id.is_none() {
        if let Some(tmdb_tok) = non_empty(&req.credentials.tmdb_token) {
            if !parsed.title.is_empty() {
                imdb_id = resolve_imdb_via_tmdb(
                    &state.client,
                    tmdb_tok,
                    &parsed.title,
                    parsed.year,
                    parsed.season.is_some(),
                )
                .await;
            }
        }
    }

    let langs: Vec<String> = if req.languages.is_empty() {
        vec!["en".to_string(), "ar".to_string()]
    } else {
        req.languages.iter().map(|l| normalize_lang(l)).collect()
    };

    let cache_key = format!(
        "{}|{}|{}|{:?}|{:?}|{}|{}:{}:{}",
        movie_hash.as_deref().unwrap_or(""),
        parsed.title.to_ascii_lowercase(),
        imdb_id.as_deref().unwrap_or(""),
        parsed.season,
        parsed.episode,
        langs.join(","),
        non_empty(&req.credentials.opensubtitles_api_key).is_some(),
        non_empty(&req.credentials.subdl_api_key).is_some(),
        non_empty(&req.credentials.subsource_api_key).is_some(),
    );

    if !req.bypass_cache {
        if let Ok(guard) = state.search_cache.lock() {
            if let Some((at, cached_resp)) = guard.get(&cache_key) {
                if at.elapsed() < CACHE_TTL {
                    let mut out = cached_resp.clone();
                    out.cached = true;
                    return Ok(out);
                }
            }
        }
    }

    let (os_res, subdl_res, subsrc_res) = tokio::join!(
        search_opensubtitles(
            &state.client,
            &req.credentials,
            movie_hash.as_deref(),
            file_size,
            &parsed,
            imdb_id.as_deref(),
            &langs
        ),
        search_subdl(
            &state.client,
            &req.credentials,
            &parsed,
            imdb_id.as_deref(),
            &langs
        ),
        search_subsource(
            &state.client,
            &req.credentials,
            &parsed,
            imdb_id.as_deref(),
            &langs
        )
    );

    let mut candidates = Vec::new();
    let mut statuses = Vec::new();

    for (status, list) in [os_res, subdl_res, subsrc_res] {
        statuses.push(status);
        candidates.extend(list);
    }

    for cand in &mut candidates {
        score_candidate(cand, &parsed);
    }

    candidates.sort_by(|a, b| {
        b.score
            .cmp(&a.score)
            .then_with(|| b.downloads.cmp(&a.downloads))
    });

    let response = SubtitleSearchResponse {
        parsed,
        movie_hash,
        file_size,
        resolved_imdb_id: imdb_id,
        candidates,
        statuses,
        cached: false,
    };

    if let Ok(mut guard) = state.search_cache.lock() {
        if guard.len() > 40 {
            guard.clear();
        }
        guard.insert(cache_key, (Instant::now(), response.clone()));
    }

    Ok(response)
}

async fn resolve_imdb_via_tmdb(
    client: &Client,
    token: &str,
    title: &str,
    year: Option<u32>,
    is_tv: bool,
) -> Option<String> {
    let media = if is_tv { "tv" } else { "movie" };
    let url = format!("https://api.themoviedb.org/3/search/{media}");
    let mut req = client.get(&url).query(&[("query", title)]);
    if let Some(y) = year {
        let key = if is_tv { "first_air_date_year" } else { "year" };
        req = req.query(&[(key, y.to_string())]);
    }
    if token.len() > 45 {
        req = req.bearer_auth(token);
    } else {
        req = req.query(&[("api_key", token)]);
    }

    let resp = req.send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let json: Value = resp.json().await.ok()?;
    let tmdb_id = json
        .get("results")?
        .as_array()?
        .first()?
        .get("id")?
        .as_u64()?;

    let ext_url = format!("https://api.themoviedb.org/3/{media}/{tmdb_id}/external_ids");
    let mut ext_req = client.get(&ext_url);
    if token.len() > 45 {
        ext_req = ext_req.bearer_auth(token);
    } else {
        ext_req = ext_req.query(&[("api_key", token)]);
    }
    let ext_resp = ext_req.send().await.ok()?;
    if !ext_resp.status().is_success() {
        return None;
    }
    let ext_json: Value = ext_resp.json().await.ok()?;
    ext_json
        .get("imdb_id")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .filter(|s| s.starts_with("tt"))
}

async fn search_opensubtitles(
    client: &Client,
    creds: &ProviderCredentials,
    movie_hash: Option<&str>,
    file_size: Option<u64>,
    parsed: &ParsedRelease,
    imdb_id: Option<&str>,
    langs: &[String],
) -> (ProviderStatus, Vec<SubtitleCandidate>) {
    let Some(api_key) = non_empty(&creds.opensubtitles_api_key) else {
        return (
            ProviderStatus {
                provider: "opensubtitles".to_string(),
                ok: false,
                configured: false,
                count: 0,
                rate_limited: false,
                error: Some("API key not configured".to_string()),
            },
            vec![],
        );
    };

    let mut params: Vec<(&str, String)> = vec![("languages", langs.join(","))];
    if let (Some(h), Some(sz)) = (movie_hash, file_size) {
        params.push(("moviehash", h.to_string()));
        params.push(("moviebytesize", sz.to_string()));
    }
    if let Some(imdb) = imdb_id {
        params.push(("imdb_id", imdb.trim_start_matches("tt").to_string()));
    } else if !parsed.title.is_empty() {
        params.push(("query", parsed.title.clone()));
    }
    if let Some(y) = parsed.year {
        params.push(("year", y.to_string()));
    }
    if let Some(s) = parsed.season {
        params.push(("season_number", s.to_string()));
    }
    if let Some(e) = parsed.episode {
        params.push(("episode_number", e.to_string()));
    }

    let res = client
        .get("https://api.opensubtitles.com/api/v1/subtitles")
        .header("Api-Key", api_key)
        .header("Accept", "application/json")
        .query(&params)
        .send()
        .await;

    let resp = match res {
        Ok(r) => r,
        Err(e) => {
            return (
                ProviderStatus {
                    provider: "opensubtitles".to_string(),
                    ok: false,
                    configured: true,
                    count: 0,
                    rate_limited: false,
                    error: Some(format!("Network error: {e}")),
                },
                vec![],
            )
        }
    };

    let status_code = resp.status();
    if status_code.as_u16() == 429 {
        return (
            ProviderStatus {
                provider: "opensubtitles".to_string(),
                ok: false,
                configured: true,
                count: 0,
                rate_limited: true,
                error: Some("Rate limit reached (429)".to_string()),
            },
            vec![],
        );
    }
    if !status_code.is_success() {
        return (
            ProviderStatus {
                provider: "opensubtitles".to_string(),
                ok: false,
                configured: true,
                count: 0,
                rate_limited: false,
                error: Some(format!("HTTP {status_code}")),
            },
            vec![],
        );
    }

    let json: Value = match resp.json().await {
        Ok(v) => v,
        Err(e) => {
            return (
                ProviderStatus {
                    provider: "opensubtitles".to_string(),
                    ok: false,
                    configured: true,
                    count: 0,
                    rate_limited: false,
                    error: Some(format!("Invalid JSON: {e}")),
                },
                vec![],
            )
        }
    };

    let mut out = Vec::new();
    if let Some(items) = json.get("data").and_then(|d| d.as_array()) {
        for item in items {
            let Some(attr) = item.get("attributes") else {
                continue;
            };
            let files = attr.get("files").and_then(|f| f.as_array());
            let Some(first_file) = files.and_then(|f| f.first()) else {
                continue;
            };
            let Some(file_id) = first_file.get("file_id").and_then(|v| v.as_u64()) else {
                continue;
            };
            let file_name = first_file
                .get("file_name")
                .and_then(|v| v.as_str())
                .unwrap_or("subtitle.srt")
                .to_string();
            let release = attr
                .get("release")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .unwrap_or(&file_name)
                .to_string();
            let lang = normalize_lang(attr.get("language").and_then(|v| v.as_str()).unwrap_or("en"));
            let hash_match = attr
                .get("moviehash_match")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let hi = attr
                .get("hearing_impaired")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let downloads = attr
                .get("download_count")
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            let rating = attr.get("ratings").and_then(|v| v.as_f64());
            let uploader = attr
                .get("uploader")
                .and_then(|u| u.get("name"))
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());

            out.push(SubtitleCandidate {
                id: format!("os-{file_id}"),
                provider: "opensubtitles".to_string(),
                language: lang,
                release_name: release,
                file_name,
                hash_match,
                hearing_impaired: hi,
                downloads,
                rating,
                uploader,
                score: 0,
                match_reasons: vec![],
                download_token: file_id.to_string(),
            });
        }
    }

    (
        ProviderStatus {
            provider: "opensubtitles".to_string(),
            ok: true,
            configured: true,
            count: out.len(),
            rate_limited: false,
            error: None,
        },
        out,
    )
}

async fn search_subdl(
    client: &Client,
    creds: &ProviderCredentials,
    parsed: &ParsedRelease,
    imdb_id: Option<&str>,
    langs: &[String],
) -> (ProviderStatus, Vec<SubtitleCandidate>) {
    let Some(api_key) = non_empty(&creds.subdl_api_key) else {
        return (
            ProviderStatus {
                provider: "subdl".to_string(),
                ok: false,
                configured: false,
                count: 0,
                rate_limited: false,
                error: Some("API key not configured".to_string()),
            },
            vec![],
        );
    };

    if imdb_id.is_none() && parsed.title.is_empty() {
        return (
            ProviderStatus {
                provider: "subdl".to_string(),
                ok: true,
                configured: true,
                count: 0,
                rate_limited: false,
                error: None,
            },
            vec![],
        );
    }

    let upper_langs: Vec<String> = langs.iter().map(|l| l.to_ascii_uppercase()).collect();
    let mut params: Vec<(&str, String)> = vec![
        ("api_key", api_key.to_string()),
        ("languages", upper_langs.join(",")),
        ("subs_per_page", "30".to_string()),
    ];
    if let Some(imdb) = imdb_id {
        params.push(("imdb_id", imdb.to_string()));
    } else {
        params.push(("film_name", parsed.title.clone()));
    }
    if let Some(y) = parsed.year {
        params.push(("year", y.to_string()));
    }
    if let Some(s) = parsed.season {
        params.push(("season_number", s.to_string()));
        params.push(("type", "tv".to_string()));
    }
    if let Some(e) = parsed.episode {
        params.push(("episode_number", e.to_string()));
    }

    let res = client
        .get("https://api.subdl.com/api/v1/subtitles")
        .query(&params)
        .send()
        .await;

    let resp = match res {
        Ok(r) => r,
        Err(e) => {
            return (
                ProviderStatus {
                    provider: "subdl".to_string(),
                    ok: false,
                    configured: true,
                    count: 0,
                    rate_limited: false,
                    error: Some(format!("Network error: {e}")),
                },
                vec![],
            )
        }
    };

    let code = resp.status();
    if code.as_u16() == 429 {
        return (
            ProviderStatus {
                provider: "subdl".to_string(),
                ok: false,
                configured: true,
                count: 0,
                rate_limited: true,
                error: Some("Rate limit reached (429)".to_string()),
            },
            vec![],
        );
    }
    if !code.is_success() {
        return (
            ProviderStatus {
                provider: "subdl".to_string(),
                ok: false,
                configured: true,
                count: 0,
                rate_limited: false,
                error: Some(format!("HTTP {code}")),
            },
            vec![],
        );
    }

    let json: Value = match resp.json().await {
        Ok(v) => v,
        Err(e) => {
            return (
                ProviderStatus {
                    provider: "subdl".to_string(),
                    ok: false,
                    configured: true,
                    count: 0,
                    rate_limited: false,
                    error: Some(format!("Invalid JSON: {e}")),
                },
                vec![],
            )
        }
    };

    let mut out = Vec::new();
    if let Some(subs) = json.get("subtitles").and_then(|v| v.as_array()) {
        for (idx, sub) in subs.iter().enumerate() {
            let Some(url_path) = sub.get("url").and_then(|v| v.as_str()) else {
                continue;
            };
            let release_name = sub
                .get("release_name")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .or_else(|| sub.get("name").and_then(|v| v.as_str()))
                .unwrap_or("subtitle.zip")
                .to_string();
            let file_name = sub
                .get("name")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .unwrap_or(&release_name)
                .to_string();
            let lang_raw = sub
                .get("lang")
                .and_then(|v| v.as_str())
                .or_else(|| sub.get("language").and_then(|v| v.as_str()))
                .unwrap_or("en");
            let lang = normalize_lang(lang_raw);
            let hi = sub.get("hi").and_then(|v| v.as_bool()).unwrap_or(false);
            let uploader = sub
                .get("author")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());

            let full_url = if url_path.starts_with("http") {
                url_path.to_string()
            } else {
                format!("https://dl.subdl.com{url_path}")
            };

            out.push(SubtitleCandidate {
                id: format!("subdl-{idx}-{}", out.len()),
                provider: "subdl".to_string(),
                language: lang,
                release_name,
                file_name,
                hash_match: false,
                hearing_impaired: hi,
                downloads: 0,
                rating: None,
                uploader,
                score: 0,
                match_reasons: vec![],
                download_token: full_url,
            });
        }
    }

    (
        ProviderStatus {
            provider: "subdl".to_string(),
            ok: true,
            configured: true,
            count: out.len(),
            rate_limited: false,
            error: None,
        },
        out,
    )
}

async fn search_subsource(
    client: &Client,
    creds: &ProviderCredentials,
    parsed: &ParsedRelease,
    imdb_id: Option<&str>,
    langs: &[String],
) -> (ProviderStatus, Vec<SubtitleCandidate>) {
    let Some(api_key) = non_empty(&creds.subsource_api_key) else {
        return (
            ProviderStatus {
                provider: "subsource".to_string(),
                ok: false,
                configured: false,
                count: 0,
                rate_limited: false,
                error: Some("API key not configured".to_string()),
            },
            vec![],
        );
    };

    if imdb_id.is_none() && parsed.title.is_empty() {
        return (
            ProviderStatus {
                provider: "subsource".to_string(),
                ok: true,
                configured: true,
                count: 0,
                rate_limited: false,
                error: None,
            },
            vec![],
        );
    }

    let mut search_params: Vec<(&str, String)> = Vec::new();
    if let Some(imdb) = imdb_id {
        search_params.push(("searchType", "imdb".to_string()));
        search_params.push(("imdb", imdb.to_string()));
    } else {
        search_params.push(("searchType", "text".to_string()));
        search_params.push(("q", parsed.title.clone()));
    }
    if let Some(y) = parsed.year {
        search_params.push(("year", y.to_string()));
    }
    if let Some(s) = parsed.season {
        search_params.push(("season", s.to_string()));
        search_params.push(("type", "tvseries".to_string()));
    }

    let search_res = client
        .get("https://api.subsource.net/api/v1/movies/search")
        .header("X-API-Key", api_key)
        .header("Accept", "application/json")
        .query(&search_params)
        .send()
        .await;

    let resp = match search_res {
        Ok(r) => r,
        Err(e) => {
            return (
                ProviderStatus {
                    provider: "subsource".to_string(),
                    ok: false,
                    configured: true,
                    count: 0,
                    rate_limited: false,
                    error: Some(format!("Network error: {e}")),
                },
                vec![],
            )
        }
    };

    let code = resp.status();
    if code.as_u16() == 429 {
        return (
            ProviderStatus {
                provider: "subsource".to_string(),
                ok: false,
                configured: true,
                count: 0,
                rate_limited: true,
                error: Some("Rate limit reached (429)".to_string()),
            },
            vec![],
        );
    }
    if !code.is_success() {
        return (
            ProviderStatus {
                provider: "subsource".to_string(),
                ok: false,
                configured: true,
                count: 0,
                rate_limited: false,
                error: Some(format!("HTTP {code}")),
            },
            vec![],
        );
    }

    let search_json: Value = match resp.json().await {
        Ok(v) => v,
        Err(e) => {
            return (
                ProviderStatus {
                    provider: "subsource".to_string(),
                    ok: false,
                    configured: true,
                    count: 0,
                    rate_limited: false,
                    error: Some(format!("Invalid JSON: {e}")),
                },
                vec![],
            )
        }
    };

    let movies = search_json
        .get("data")
        .and_then(|v| v.as_array())
        .or_else(|| search_json.get("movies").and_then(|v| v.as_array()))
        .or_else(|| search_json.as_array());

    let Some(movie_id) = movies.and_then(|arr| pick_subsource_movie_id(arr, parsed)) else {
        return (
            ProviderStatus {
                provider: "subsource".to_string(),
                ok: true,
                configured: true,
                count: 0,
                rate_limited: false,
                error: None,
            },
            vec![],
        );
    };

    let lang_names: Vec<String> = langs
        .iter()
        .map(|l| subsource_lang_name(l).to_string())
        .collect();

    let subs_res = client
        .get("https://api.subsource.net/api/v1/subtitles")
        .header("X-API-Key", api_key)
        .header("Accept", "application/json")
        .query(&[
            ("movieId", movie_id),
            ("language", lang_names.join(",")),
            ("limit", "40".to_string()),
        ])
        .send()
        .await;

    let subs_resp = match subs_res {
        Ok(r) => r,
        Err(e) => {
            return (
                ProviderStatus {
                    provider: "subsource".to_string(),
                    ok: false,
                    configured: true,
                    count: 0,
                    rate_limited: false,
                    error: Some(format!("Network error: {e}")),
                },
                vec![],
            )
        }
    };

    if !subs_resp.status().is_success() {
        return (
            ProviderStatus {
                provider: "subsource".to_string(),
                ok: false,
                configured: true,
                count: 0,
                rate_limited: subs_resp.status().as_u16() == 429,
                error: Some(format!("HTTP {}", subs_resp.status())),
            },
            vec![],
        );
    }

    let subs_json: Value = match subs_resp.json().await {
        Ok(v) => v,
        Err(e) => {
            return (
                ProviderStatus {
                    provider: "subsource".to_string(),
                    ok: false,
                    configured: true,
                    count: 0,
                    rate_limited: false,
                    error: Some(format!("Invalid JSON: {e}")),
                },
                vec![],
            )
        }
    };

    let items = subs_json
        .get("data")
        .and_then(|v| v.as_array())
        .or_else(|| subs_json.get("subtitles").and_then(|v| v.as_array()))
        .or_else(|| subs_json.as_array());

    let mut out = Vec::new();
    if let Some(arr) = items {
        for item in arr {
            let sub_id = item
                .get("subtitleId")
                .or_else(|| item.get("id"))
                .and_then(|v| {
                    v.as_u64()
                        .map(|n| n.to_string())
                        .or_else(|| v.as_str().map(|s| s.to_string()))
                });
            let Some(sub_id) = sub_id else {
                continue;
            };
            let release_name = item
                .get("releaseInfo")
                .and_then(|v| v.as_array())
                .and_then(|a| a.first())
                .and_then(|v| v.as_str())
                .or_else(|| item.get("releaseInfo").and_then(|v| v.as_str()))
                .or_else(|| item.get("releaseName").and_then(|v| v.as_str()))
                .or_else(|| item.get("name").and_then(|v| v.as_str()))
                .unwrap_or("subtitle.zip")
                .to_string();
            let lang = normalize_lang(item.get("language").and_then(|v| v.as_str()).unwrap_or("en"));
            let downloads = item.get("downloads").and_then(|v| v.as_u64()).unwrap_or(0);
            let hi = item
                .get("hearingImpaired")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let uploader = item
                .get("uploader")
                .and_then(|u| u.get("username").or_else(|| Some(u)))
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());

            out.push(SubtitleCandidate {
                id: format!("subsrc-{sub_id}"),
                provider: "subsource".to_string(),
                language: lang,
                release_name: release_name.clone(),
                file_name: format!("{release_name}.zip"),
                hash_match: false,
                hearing_impaired: hi,
                downloads,
                rating: None,
                uploader,
                score: 0,
                match_reasons: vec![],
                download_token: sub_id,
            });
        }
    }

    (
        ProviderStatus {
            provider: "subsource".to_string(),
            ok: true,
            configured: true,
            count: out.len(),
            rate_limited: false,
            error: None,
        },
        out,
    )
}

fn pick_subsource_movie_id(arr: &[Value], parsed: &ParsedRelease) -> Option<String> {
    let mut best: Option<(i32, String)> = None;
    let target_title = parsed.title.to_ascii_lowercase();
    for m in arr {
        let id = m
            .get("movieId")
            .or_else(|| m.get("id"))
            .and_then(|v| {
                v.as_u64()
                    .map(|n| n.to_string())
                    .or_else(|| v.as_str().map(|s| s.to_string()))
            });
        let Some(id) = id else { continue };
        let mut s = 0;
        let title = m
            .get("title")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if title == target_title {
            s += 50;
        } else if title.contains(&target_title) {
            s += 20;
        }
        if let Some(y) = parsed.year {
            let my = m.get("releaseYear").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
            if my == y {
                s += 30;
            }
        }
        if best.as_ref().map(|(bs, _)| s > *bs).unwrap_or(true) {
            best = Some((s, id));
        }
    }
    best.map(|(_, id)| id)
}

pub async fn download_from_provider(
    state: &ProviderState,
    req: DownloadSubtitleRequest,
) -> Result<DownloadedSubtitlePayload, String> {
    let bytes = match req.provider.as_str() {
        "opensubtitles" => download_opensubtitles(state, &req).await?,
        "subdl" => download_direct(&state.client, &req.download_token, None).await?,
        "subsource" => {
            let api_key = non_empty(&req.credentials.subsource_api_key)
                .ok_or_else(|| "SubSource API key not configured.".to_string())?;
            let url = format!(
                "https://api.subsource.net/api/v1/subtitles/{}/download",
                req.download_token
            );
            download_direct(&state.client, &url, Some(("X-API-Key", api_key))).await?
        }
        other => return Err(format!("Unsupported provider: {other}")),
    };

    let is_zip = bytes.len() >= 4 && bytes[0] == 0x50 && bytes[1] == 0x4b;
    Ok(DownloadedSubtitlePayload {
        name: req.suggested_name,
        bytes,
        is_zip,
    })
}

async fn download_opensubtitles(
    state: &ProviderState,
    req: &DownloadSubtitleRequest,
) -> Result<Vec<u8>, String> {
    let api_key = non_empty(&req.credentials.opensubtitles_api_key)
        .ok_or_else(|| "OpenSubtitles API key not configured.".to_string())?;
    let file_id: u64 = req
        .download_token
        .parse()
        .map_err(|_| "Invalid OpenSubtitles file id.".to_string())?;

    let jwt = get_opensubtitles_jwt(state, api_key, &req.credentials).await;

    let mut post = state
        .client
        .post("https://api.opensubtitles.com/api/v1/download")
        .header("Api-Key", api_key)
        .header("Accept", "application/json")
        .json(&serde_json::json!({ "file_id": file_id }));

    if let Some(tok) = jwt {
        post = post.bearer_auth(tok);
    }

    let resp = post
        .send()
        .await
        .map_err(|e| format!("OpenSubtitles download error: {e}"))?;
    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("OpenSubtitles HTTP {status}: {body}"));
    }
    let json: Value = resp
        .json()
        .await
        .map_err(|e| format!("Invalid OpenSubtitles response: {e}"))?;
    let link = json
        .get("link")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "OpenSubtitles did not return a download link.".to_string())?;

    download_direct(&state.client, link, None).await
}

async fn get_opensubtitles_jwt(
    state: &ProviderState,
    api_key: &str,
    creds: &ProviderCredentials,
) -> Option<String> {
    let username = non_empty(&creds.opensubtitles_username)?;
    let password = non_empty(&creds.opensubtitles_password)?;

    if let Ok(guard) = state.os_jwt.lock() {
        if let Some((u, tok, at)) = guard.as_ref() {
            if u == username && at.elapsed() < Duration::from_secs(12 * 3600) {
                return Some(tok.clone());
            }
        }
    }

    let resp = state
        .client
        .post("https://api.opensubtitles.com/api/v1/login")
        .header("Api-Key", api_key)
        .header("Accept", "application/json")
        .json(&serde_json::json!({ "username": username, "password": password }))
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let json: Value = resp.json().await.ok()?;
    let token = json.get("token")?.as_str()?.to_string();
    if let Ok(mut guard) = state.os_jwt.lock() {
        *guard = Some((username.to_string(), token.clone(), Instant::now()));
    }
    Some(token)
}

async fn download_direct(
    client: &Client,
    url: &str,
    extra_header: Option<(&str, &str)>,
) -> Result<Vec<u8>, String> {
    let mut req = client.get(url);
    if let Some((k, v)) = extra_header {
        req = req.header(k, v);
    }
    let resp = req
        .send()
        .await
        .map_err(|e| format!("Download failed: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("Download HTTP {}", resp.status()));
    }
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Failed reading downloaded bytes: {e}"))?;
    Ok(bytes.to_vec())
}

pub async fn test_provider_connection(
    state: &ProviderState,
    provider: &str,
    creds: &ProviderCredentials,
) -> Result<String, String> {
    match provider {
        "opensubtitles" => {
            let key = non_empty(&creds.opensubtitles_api_key)
                .ok_or_else(|| "Enter OpenSubtitles API Key first.".to_string())?;
            let resp = state
                .client
                .get("https://api.opensubtitles.com/api/v1/infos/formats")
                .header("Api-Key", key)
                .header("Accept", "application/json")
                .send()
                .await
                .map_err(|e| format!("Network error: {e}"))?;
            if resp.status().is_success() {
                Ok("OpenSubtitles key is valid.".to_string())
            } else {
                Err(format!("OpenSubtitles returned HTTP {}", resp.status()))
            }
        }
        "subdl" => {
            let key = non_empty(&creds.subdl_api_key)
                .ok_or_else(|| "Enter SubDL API Key first.".to_string())?;
            let resp = state
                .client
                .get("https://api.subdl.com/api/v1/subtitles")
                .query(&[("api_key", key), ("imdb_id", "tt0111161"), ("languages", "EN")])
                .send()
                .await
                .map_err(|e| format!("Network error: {e}"))?;
            if resp.status().is_success() {
                Ok("SubDL key is valid.".to_string())
            } else {
                Err(format!("SubDL returned HTTP {}", resp.status()))
            }
        }
        "subsource" => {
            let key = non_empty(&creds.subsource_api_key)
                .ok_or_else(|| "Enter SubSource API Key first.".to_string())?;
            let resp = state
                .client
                .get("https://api.subsource.net/api/v1/movies/search")
                .header("X-API-Key", key)
                .header("Accept", "application/json")
                .query(&[("searchType", "text"), ("q", "Inception")])
                .send()
                .await
                .map_err(|e| format!("Network error: {e}"))?;
            if resp.status().is_success() {
                Ok("SubSource key is valid.".to_string())
            } else {
                Err(format!("SubSource returned HTTP {}", resp.status()))
            }
        }
        other => Err(format!("Unknown provider: {other}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scores_hash_and_release_group_highest() {
        let parsed = parse_release_info("Dune.Part.Two.2024.2160p.WEB-DL.x265-FLUX.mkv");
        let mut c1 = SubtitleCandidate {
            id: "1".into(),
            provider: "opensubtitles".into(),
            language: "en".into(),
            release_name: "Dune.Part.Two.2024.2160p.WEB-DL.H265-FLUX".into(),
            file_name: "dune.srt".into(),
            hash_match: true,
            hearing_impaired: false,
            downloads: 1200,
            rating: Some(9.5),
            uploader: None,
            score: 0,
            match_reasons: vec![],
            download_token: "1".into(),
        };
        let mut c2 = SubtitleCandidate {
            id: "2".into(),
            provider: "subdl".into(),
            language: "en".into(),
            release_name: "Dune.Part.Two.2024.1080p.BluRay-SPARKS".into(),
            file_name: "dune2.srt".into(),
            hash_match: false,
            hearing_impaired: true,
            downloads: 50,
            rating: None,
            uploader: None,
            score: 0,
            match_reasons: vec![],
            download_token: "2".into(),
        };
        score_candidate(&mut c1, &parsed);
        score_candidate(&mut c2, &parsed);
        assert!(c1.score > c2.score + 150);
        assert!(c1.match_reasons.contains(&"Hash match".to_string()));
        assert!(c1.match_reasons.contains(&"Group: FLUX".to_string()));
    }

    #[test]
    fn normalizes_russian_and_ukrainian_codes() {
        assert_eq!(normalize_lang("RU"), "ru");
        assert_eq!(normalize_lang("rus"), "ru");
        assert_eq!(normalize_lang("Russian"), "ru");
        assert_eq!(normalize_lang("UK"), "uk");
        assert_eq!(normalize_lang("ukr"), "uk");
        assert_eq!(normalize_lang("Ukrainian"), "uk");
        assert_eq!(subsource_lang_name("ru"), "russian");
        assert_eq!(subsource_lang_name("uk"), "ukrainian");
    }
}

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use axum::extract::multipart::MultipartError;
use axum::extract::{DefaultBodyLimit, State};
use axum::http::{HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Serialize;
use tinyasr::{lid, Models, Transcription, Word};
use tokio::io::AsyncReadExt;
use tokio::process::Command;
use tokio::sync::{OwnedSemaphorePermit, Semaphore};
use tracing::{error, info};

const MAX_UPLOAD_BYTES: usize = 12 * 1024 * 1024;
const MULTIPART_BODY_LIMIT: usize = MAX_UPLOAD_BYTES + 1024 * 1024;
const MAX_IN_FLIGHT_REQUESTS: usize = 5;
const MAX_AUDIO_SECONDS: f32 = 20.0;
const DECODE_TIMEOUT_SECS: u64 = 10;
const MAX_PROMPT_BYTES: usize = 4 * 1024;
const MAX_CONTEXT_PHRASES: usize = 32;
const DEFAULT_STT_PACKS: &str = "vi,en-es-it-pt";
const DEFAULT_LID_MIN_PROB: f32 = 0.5;

#[derive(Clone)]
struct LoadedPack {
    models: Arc<Models>,
}

#[derive(Clone)]
struct SttRegistry {
    packs: Arc<Vec<LoadedPack>>,
    lid: Arc<lid::Model>,
    lid_min_prob: f32,
    languages: Arc<Vec<String>>,
}

#[derive(Clone)]
struct AppState {
    registry: SttRegistry,
    api_key: Option<Arc<[u8]>>,
    admission: Arc<Semaphore>,
    inference: Arc<Semaphore>,
}

#[derive(Serialize)]
struct HealthResponse {
    status: &'static str,
    languages: Vec<String>,
    vm_rss_kib: Option<u64>,
}

#[derive(Serialize)]
struct TranscribeResponse {
    text: String,
    language: String,
    #[serde(rename = "lidProb", skip_serializing_if = "Option::is_none")]
    lid_prob: Option<f32>,
}

struct TempAudioFiles {
    input: PathBuf,
    output: PathBuf,
}

impl TempAudioFiles {
    fn new(request_id: uuid::Uuid, suffix: &str) -> Self {
        let dir = std::env::temp_dir();
        let stem = format!("vkara-stt-{request_id}");
        Self {
            input: dir.join(format!("{stem}-input.{suffix}")),
            output: dir.join(format!("{stem}-output.pcm")),
        }
    }
}

impl Drop for TempAudioFiles {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.input);
        let _ = std::fs::remove_file(&self.output);
    }
}

enum LanguageHint {
    Vietnamese,
    Auto,
    Locale(String),
}

struct LanguageChoice {
    transcribe_lang: String,
    used_language: String,
    lid_prob: Option<f32>,
    models: Arc<Models>,
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn read_vm_rss_kib() -> Option<u64> {
    let status = std::fs::read_to_string("/proc/self/status").ok()?;
    status
        .lines()
        .find(|line| line.starts_with("VmRSS:"))
        .and_then(|line| line.split_whitespace().nth(1))
        .and_then(|value| value.parse().ok())
}

fn sanitize_upload_suffix(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(8)
        .collect();
    if cleaned.is_empty() {
        "webm".to_string()
    } else {
        cleaned
    }
}

fn authorize(state: &AppState, headers: &axum::http::HeaderMap) -> Result<(), StatusCode> {
    let Some(expected) = state.api_key.as_ref() else {
        return Ok(());
    };
    let provided = headers
        .get("x-stt-api-key")
        .map(|v| v.as_bytes())
        .unwrap_or_default();
    if constant_time_eq(provided, expected) {
        Ok(())
    } else {
        Err(StatusCode::UNAUTHORIZED)
    }
}

fn parse_language_hint(raw: Option<&str>) -> LanguageHint {
    let lang = raw.unwrap_or("auto").trim().to_ascii_lowercase();
    if lang.is_empty() || lang == "auto" {
        return LanguageHint::Auto;
    }
    let base = lang
        .split(['-', '_'])
        .next()
        .unwrap_or(lang.as_str())
        .to_string();
    if base == "vi" {
        LanguageHint::Vietnamese
    } else if base == "auto" {
        LanguageHint::Auto
    } else {
        LanguageHint::Locale(base)
    }
}

fn parse_pack_ids(raw: &str) -> Vec<String> {
    raw.split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned)
        .collect()
}

fn tzf_filename(pack_id: &str) -> String {
    if pack_id.ends_with(".tzf") {
        pack_id.to_string()
    } else {
        format!("{pack_id}.tzf")
    }
}

fn collect_pack_languages(packs: &[LoadedPack]) -> Vec<String> {
    let mut langs = Vec::new();
    for pack in packs {
        for lang in pack.models.langs() {
            let code = lang.to_string();
            if !langs.iter().any(|existing| existing == &code) {
                langs.push(code);
            }
        }
    }
    langs.sort();
    langs
}

fn models_for_lang(packs: &[LoadedPack], lang: &str) -> Option<(Arc<Models>, String)> {
    for pack in packs {
        if Transcription::new(&pack.models, lang, 4).is_err() {
            continue;
        }
        for available in pack.models.langs() {
            let base = available.split('-').next().unwrap_or(available);
            if available.eq_ignore_ascii_case(lang) || base.eq_ignore_ascii_case(lang) {
                return Some((pack.models.clone(), available.to_string()));
            }
        }
        return Some((pack.models.clone(), lang.to_string()));
    }
    None
}

fn fallback_language(hint: &LanguageHint, packs: &[LoadedPack]) -> String {
    match hint {
        LanguageHint::Locale(code) => {
            if models_for_lang(packs, code).is_some() {
                code.clone()
            } else {
                "en".to_string()
            }
        }
        LanguageHint::Auto | LanguageHint::Vietnamese => "en".to_string(),
    }
}

fn choose_language(
    registry: &SttRegistry,
    hint: LanguageHint,
    pcm: &[f32],
) -> Result<LanguageChoice, StatusCode> {
    if matches!(hint, LanguageHint::Vietnamese) {
        let (models, transcribe_lang) = models_for_lang(&registry.packs, "vi")
            .ok_or(StatusCode::INTERNAL_SERVER_ERROR)?;
        return Ok(LanguageChoice {
            transcribe_lang: transcribe_lang.clone(),
            used_language: "vi".to_string(),
            lid_prob: None,
            models,
        });
    }

    let candidates = registry.languages.as_slice();
    let candidate_refs: Vec<&str> = candidates.iter().map(String::as_str).collect();
    let detect = registry.lid.detect(pcm, &candidate_refs);

    let fallback = fallback_language(&hint, &registry.packs);
    let (used_language, lid_prob) = match detect {
        Some((lang, prob)) if prob >= registry.lid_min_prob => (lang, Some(prob)),
        Some((_, prob)) => (fallback, Some(prob)),
        None => (fallback, None),
    };

    let (models, transcribe_lang) = models_for_lang(&registry.packs, &used_language)
        .or_else(|| models_for_lang(&registry.packs, "en"))
        .ok_or(StatusCode::INTERNAL_SERVER_ERROR)?;

    Ok(LanguageChoice {
        transcribe_lang,
        used_language,
        lid_prob,
        models,
    })
}

fn parse_context_phrases(prompt: Option<&str>) -> Vec<String> {
    let Some(prompt) = prompt else {
        return Vec::new();
    };
    if prompt.len() > MAX_PROMPT_BYTES {
        return Vec::new();
    }
    prompt
        .split(|c| c == '\n' || c == '|')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .take(MAX_CONTEXT_PHRASES)
        .map(ToOwned::to_owned)
        .collect()
}

fn response_from_multipart_error(err: MultipartError) -> Response {
    err.status().into_response()
}

async fn decode_audio_to_pcm(input_path: &Path, output_path: &Path) -> Result<Vec<f32>, StatusCode> {
    let output_str = output_path
        .to_str()
        .ok_or(StatusCode::INTERNAL_SERVER_ERROR)?;
    let input_str = input_path
        .to_str()
        .ok_or(StatusCode::INTERNAL_SERVER_ERROR)?;

    let mut child = Command::new("ffmpeg");
    child
        .args([
            "-nostdin",
            "-hide_banner",
            "-loglevel",
            "error",
            "-protocol_whitelist",
            "file,pipe",
            "-i",
            input_str,
            "-ac",
            "1",
            "-ar",
            "16000",
            "-f",
            "f32le",
            "-y",
            output_str,
        ])
        .kill_on_drop(true);

    let mut child = child
        .spawn()
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;

    let status = match tokio::time::timeout(Duration::from_secs(DECODE_TIMEOUT_SECS), child.wait()).await
    {
        Ok(Ok(status)) => status,
        Ok(Err(_)) => return Err(StatusCode::INTERNAL_SERVER_ERROR),
        Err(_) => {
            let _ = child.kill().await;
            return Err(StatusCode::REQUEST_TIMEOUT);
        }
    };

    if !status.success() {
        return Err(StatusCode::BAD_REQUEST);
    }

    let mut bytes = Vec::new();
    let mut file = tokio::fs::File::open(output_path)
        .await
        .map_err(|_| StatusCode::BAD_REQUEST)?;
    file.read_to_end(&mut bytes)
        .await
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;

    if bytes.len() % 4 != 0 {
        return Err(StatusCode::BAD_REQUEST);
    }

    let pcm: Vec<f32> = bytes
        .chunks_exact(4)
        .map(|chunk| f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]))
        .collect();

    let max_samples = (MAX_AUDIO_SECONDS * 16_000.0) as usize;
    if pcm.len() > max_samples {
        return Err(StatusCode::BAD_REQUEST);
    }

    Ok(pcm)
}

fn transcribe_pcm(
    models: &Models,
    lang: &str,
    pcm: &[f32],
    phrases: &[String],
) -> Result<String, StatusCode> {
    let mut tx = Transcription::new(models, lang, 4).map_err(|e| {
        error!("transcription init: {e}");
        StatusCode::INTERNAL_SERVER_ERROR
    })?;

    if !phrases.is_empty() {
        let refs: Vec<&str> = phrases.iter().map(String::as_str).collect();
        tx.set_context_phrases(&refs, 0.0);
    }

    tx.push(pcm);
    tx.finish();

    let mut parts = Vec::new();
    while let Some(words) = tx.next() {
        let chunk = words
            .iter()
            .map(|w: &Word| w.text.as_str())
            .collect::<Vec<_>>()
            .join(" ");
        if !chunk.is_empty() {
            parts.push(chunk);
        }
    }

    Ok(parts.join(" ").trim().to_string())
}

async fn health(State(state): State<AppState>) -> Json<HealthResponse> {
    Json(HealthResponse {
        status: "ok",
        languages: state.registry.languages.as_ref().clone(),
        vm_rss_kib: read_vm_rss_kib(),
    })
}

fn status_response(code: StatusCode) -> Response {
    code.into_response()
}

fn busy_response() -> Response {
    (
        StatusCode::SERVICE_UNAVAILABLE,
        [(axum::http::header::RETRY_AFTER, HeaderValue::from_static("1"))],
    )
        .into_response()
}

async fn transcribe(
    State(state): State<AppState>,
    headers: axum::http::HeaderMap,
    mut multipart: axum::extract::Multipart,
) -> Response {
    if authorize(&state, &headers).is_err() {
        return status_response(StatusCode::UNAUTHORIZED);
    }

    let Ok(_admission): Result<OwnedSemaphorePermit, _> =
        state.admission.clone().try_acquire_owned()
    else {
        return busy_response();
    };

    let mut file_bytes: Option<Vec<u8>> = None;
    let mut filename = "upload.webm".to_string();
    let mut language: Option<String> = None;
    let mut prompt: Option<String> = None;

    while let Some(field) = match multipart.next_field().await {
        Ok(f) => f,
        Err(err) => return response_from_multipart_error(err),
    } {
        let name = field.name().unwrap_or_default().to_string();
        match name.as_str() {
            "file" => {
                filename = field.file_name().unwrap_or("upload.webm").to_string();
                let data = match field.bytes().await {
                    Ok(d) => d,
                    Err(err) => return response_from_multipart_error(err),
                };
                if data.is_empty() {
                    return status_response(StatusCode::BAD_REQUEST);
                }
                if data.len() > MAX_UPLOAD_BYTES {
                    return status_response(StatusCode::PAYLOAD_TOO_LARGE);
                }
                file_bytes = Some(data.to_vec());
            }
            "language" => {
                let text = match field.text().await {
                    Ok(t) => t,
                    Err(err) => return response_from_multipart_error(err),
                };
                language = Some(text);
            }
            "prompt" => {
                let text = match field.text().await {
                    Ok(t) => t,
                    Err(err) => return response_from_multipart_error(err),
                };
                prompt = Some(text);
            }
            _ => {}
        }
    }

    let Some(bytes) = file_bytes else {
        return status_response(StatusCode::BAD_REQUEST);
    };
    let hint = parse_language_hint(language.as_deref());
    let phrases = parse_context_phrases(prompt.as_deref());

    let suffix = sanitize_upload_suffix(
        Path::new(&filename)
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("webm"),
    );
    let request_id = uuid::Uuid::new_v4();
    let temp_files = TempAudioFiles::new(request_id, &suffix);

    if tokio::fs::write(&temp_files.input, &bytes).await.is_err() {
        return status_response(StatusCode::INTERNAL_SERVER_ERROR);
    }

    let pcm = match decode_audio_to_pcm(&temp_files.input, &temp_files.output).await {
        Ok(p) => p,
        Err(code) => return status_response(code),
    };

    let inference_guard = match state.inference.acquire().await {
        Ok(guard) => guard,
        Err(_) => return status_response(StatusCode::INTERNAL_SERVER_ERROR),
    };

    let registry = state.registry.clone();
    let phrases_owned = phrases.clone();
    let transcribe_result = tokio::task::spawn_blocking(move || {
        let choice = choose_language(&registry, hint, &pcm)?;
        let text = transcribe_pcm(&choice.models, &choice.transcribe_lang, &pcm, &phrases_owned)?;
        Ok::<_, StatusCode>(TranscribeResponse {
            text,
            language: choice.used_language,
            lid_prob: choice.lid_prob,
        })
    })
    .await;

    drop(inference_guard);

    match transcribe_result {
        Ok(Ok(response)) => Json(response).into_response(),
        Ok(Err(code)) => status_response(code),
        Err(_) => status_response(StatusCode::INTERNAL_SERVER_ERROR),
    }
}

fn load_registry(models_dir: &Path, threads: usize) -> Result<SttRegistry, String> {
    let pack_ids = parse_pack_ids(
        &std::env::var("STT_PACKS").unwrap_or_else(|_| DEFAULT_STT_PACKS.to_string()),
    );
    if pack_ids.is_empty() {
        return Err("STT_PACKS is empty".into());
    }

    let vad_path = models_dir.join("silero_vad.onnx");
    let vad_bytes = std::fs::read(&vad_path).map_err(|e| format!("vad read: {e}"))?;
    let mut packs = Vec::new();
    for pack_id in pack_ids {
        let tzf_path = models_dir.join(tzf_filename(&pack_id));
        let mut models = Models::load_file(&tzf_path, &vad_path)
            .map_err(|e| format!("pack {pack_id}: {e}"))?;
        models.set_threads(threads);
        packs.push(LoadedPack {
            models: Arc::new(models),
        });
    }

    let lid_path = models_dir.join("tinylid.bin");
    let lid_bytes = std::fs::read(&lid_path).map_err(|e| format!("tinylid read: {e}"))?;
    let mut lid_model = lid::Model::from_bytes(&lid_bytes).map_err(|e| format!("tinylid: {e}"))?;
    lid_model
        .set_vad(&vad_bytes)
        .map_err(|e| format!("tinylid vad: {e}"))?;
    lid_model.set_threads(threads);

    let lid_min_prob = std::env::var("STT_LID_MIN_PROB")
        .ok()
        .and_then(|v| v.parse::<f32>().ok())
        .unwrap_or(DEFAULT_LID_MIN_PROB);

    let languages = collect_pack_languages(&packs);
    if languages.is_empty() {
        return Err("no languages loaded from STT_PACKS".into());
    }

    Ok(SttRegistry {
        packs: Arc::new(packs),
        lid: Arc::new(lid_model),
        lid_min_prob,
        languages: Arc::new(languages),
    })
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .init();

    let models_dir = std::env::var("STT_MODELS_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from("/models"));
    let threads = std::env::var("STT_THREADS")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(2);
    let bind_port = std::env::var("STT_PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(7860);

    let api_key = std::env::var("STT_API_KEY")
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
        .map(|v| Arc::from(v.into_bytes()));

    info!("loading TinyASR packs from {}", models_dir.display());
    let registry = load_registry(&models_dir, threads).expect("failed to load models");
    info!(
        "models loaded (threads={threads}, languages={}, lid_min_prob={})",
        registry.languages.join(","),
        registry.lid_min_prob
    );

    let state = AppState {
        registry,
        api_key,
        admission: Arc::new(Semaphore::new(MAX_IN_FLIGHT_REQUESTS)),
        inference: Arc::new(Semaphore::new(1)),
    };

    let app = Router::new()
        .route("/health", get(health))
        .route("/v1/audio/transcriptions", post(transcribe))
        .layer(DefaultBodyLimit::max(MULTIPART_BODY_LIMIT))
        .with_state(state);

    let addr = format!("0.0.0.0:{bind_port}");
    info!("listening on {addr}");
    let listener = tokio::net::TcpListener::bind(&addr)
        .await
        .expect("bind failed");
    axum::serve(listener, app).await.expect("server failed");
}
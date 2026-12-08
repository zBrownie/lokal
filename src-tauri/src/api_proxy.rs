use bytes::Bytes;
use futures_util::StreamExt;
use http_body_util::{BodyExt, StreamBody};
use hyper::body::{Frame, Incoming};
use hyper::server::conn::http1;
use hyper::service::service_fn;
use hyper::{HeaderMap, Request, Response, StatusCode};
use hyper_util::rt::TokioIo;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::convert::Infallible;
use std::net::SocketAddr;
use std::pin::Pin;
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};
use tokio::net::TcpListener;
use tokio::sync::{mpsc, oneshot};

pub type ProxyBody =
    StreamBody<Pin<Box<dyn futures_util::Stream<Item = Result<Frame<Bytes>, std::io::Error>> + Send>>>;

/// Métricas da última requisição e contadores acumulados do proxy da API local.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiUsageStats {
    pub prompt_tokens: u64,
    pub completion_tokens: u64,
    pub total_tokens: u64,
    pub tokens_per_sec: Option<f64>,
    pub request_count: u64,
    pub active_requests: u32,
    pub last_endpoint: Option<String>,
    pub last_updated_ms: Option<u64>,
}

#[derive(Clone)]
pub struct ApiUsageTracker {
    inner: Arc<Mutex<ApiUsageStats>>,
}

impl ApiUsageTracker {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(Mutex::new(ApiUsageStats::default())),
        }
    }

    pub fn snapshot(&self) -> ApiUsageStats {
        self.inner.lock().map(|g| g.clone()).unwrap_or_default()
    }

    pub fn reset(&self, app: &AppHandle) {
        if let Ok(mut guard) = self.inner.lock() {
            *guard = ApiUsageStats::default();
        }
        let _ = app.emit("api-usage-updated", self.snapshot());
        crate::refresh_tray(app);
    }

    fn start_request(&self, app: &AppHandle, endpoint: &str) {
        if let Ok(mut guard) = self.inner.lock() {
            guard.active_requests = guard.active_requests.saturating_add(1);
            guard.request_count = guard.request_count.saturating_add(1);
            guard.last_endpoint = Some(endpoint.to_string());
        }
        let _ = app.emit("api-usage-updated", self.snapshot());
        crate::refresh_tray(app);
    }

    fn finish_request(&self, app: &AppHandle) {
        if let Ok(mut guard) = self.inner.lock() {
            guard.active_requests = guard.active_requests.saturating_sub(1);
        }
        let _ = app.emit("api-usage-updated", self.snapshot());
        crate::refresh_tray(app);
    }

    fn record_usage(
        &self,
        app: &AppHandle,
        prompt_tokens: Option<u64>,
        completion_tokens: Option<u64>,
        total_tokens: Option<u64>,
        tokens_per_sec: Option<f64>,
    ) {
        let mut changed = false;
        if let Ok(mut guard) = self.inner.lock() {
            if let Some(p) = prompt_tokens {
                guard.prompt_tokens = p;
                changed = true;
            }
            if let Some(c) = completion_tokens {
                guard.completion_tokens = c;
                changed = true;
            }
            if prompt_tokens.is_some() || completion_tokens.is_some() || total_tokens.is_some() {
                guard.total_tokens = total_tokens
                    .unwrap_or_else(|| guard.prompt_tokens.saturating_add(guard.completion_tokens));
                changed = true;
            }
            if let Some(tps) = tokens_per_sec {
                guard.tokens_per_sec = Some((tps * 10.0).round() / 10.0);
                changed = true;
            }
            if changed {
                let now_ms = SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .map(|d| d.as_millis() as u64)
                    .unwrap_or(0);
                guard.last_updated_ms = Some(now_ms);
            }
        }
        if changed {
            let _ = app.emit("api-usage-updated", self.snapshot());
            crate::refresh_tray(app);
        }
    }
}

pub struct ProxyHandle {
    pub port: u16,
    shutdown_tx: Option<oneshot::Sender<()>>,
}

impl ProxyHandle {
    pub fn stop(&mut self) {
        if let Some(tx) = self.shutdown_tx.take() {
            let _ = tx.send(());
        }
    }
}

impl Drop for ProxyHandle {
    fn drop(&mut self) {
        self.stop();
    }
}

struct ActiveRequestGuard {
    tracker: ApiUsageTracker,
    app: AppHandle,
    tracked: bool,
}

impl Drop for ActiveRequestGuard {
    fn drop(&mut self) {
        if self.tracked {
            self.tracker.finish_request(&self.app);
        }
    }
}

fn empty_or_text_body(text: String) -> ProxyBody {
    let bytes = Bytes::from(text);
    let stream = futures_util::stream::once(async move { Ok(Frame::data(bytes)) });
    StreamBody::new(Box::pin(stream))
}

fn is_tracked_completion_path(path: &str) -> bool {
    matches!(
        path,
        "/v1/chat/completions" | "/v1/completions" | "/v1/messages"
    )
}

fn is_hop_by_hop(name: &str) -> bool {
    matches!(
        name,
        "host"
            | "connection"
            | "keep-alive"
            | "proxy-authenticate"
            | "proxy-authorization"
            | "te"
            | "trailers"
            | "transfer-encoding"
            | "upgrade"
            | "content-length"
    )
}

/// Garante `stream_options.include_usage = true` quando um cliente externo pede
/// streaming em endpoints OpenAI sem especificar `stream_options`, para que o
/// `llama-server` sempre devolva a contagem exata de tokens no chunk final.
fn maybe_inject_include_usage(path: &str, body: Bytes) -> Bytes {
    if path != "/v1/chat/completions" && path != "/v1/completions" {
        return body;
    }
    let Ok(mut val) = serde_json::from_slice::<Value>(&body) else {
        return body;
    };
    let Some(obj) = val.as_object_mut() else {
        return body;
    };
    if obj.get("stream").and_then(|v| v.as_bool()) != Some(true) {
        return body;
    }
    if obj.contains_key("stream_options") {
        return body;
    }
    obj.insert(
        "stream_options".to_string(),
        serde_json::json!({ "include_usage": true }),
    );
    serde_json::to_vec(&val).map(Bytes::from).unwrap_or(body)
}

fn extract_usage_from_json(val: &Value) -> (Option<u64>, Option<u64>, Option<u64>, Option<f64>) {
    let mut prompt = None;
    let mut completion = None;
    let mut total = None;
    let mut tps = None;

    // OpenAI / Anthropic top-level `usage`
    if let Some(u) = val.get("usage").and_then(|v| v.as_object()) {
        prompt = u
            .get("prompt_tokens")
            .or_else(|| u.get("input_tokens"))
            .and_then(|v| v.as_u64());
        completion = u
            .get("completion_tokens")
            .or_else(|| u.get("output_tokens"))
            .and_then(|v| v.as_u64());
        total = u.get("total_tokens").and_then(|v| v.as_u64());
    }

    // Anthropic `message_start`: `message.usage.input_tokens`
    if prompt.is_none() {
        if let Some(u) = val
            .get("message")
            .and_then(|m| m.get("usage"))
            .and_then(|v| v.as_object())
        {
            prompt = u.get("input_tokens").and_then(|v| v.as_u64());
        }
    }

    // Fallback para `timings` nativo do llama-server
    if let Some(t) = val.get("timings").and_then(|v| v.as_object()) {
        if prompt.is_none() {
            prompt = t.get("prompt_n").and_then(|v| v.as_u64());
        }
        if completion.is_none() {
            completion = t.get("predicted_n").and_then(|v| v.as_u64());
        }
        tps = t.get("predicted_per_second").and_then(|v| v.as_f64());
    }

    (prompt, completion, total, tps)
}

fn inspect_sse_lines(
    sse_buf: &mut String,
    chunk: &[u8],
    tracker: &ApiUsageTracker,
    app: &AppHandle,
) {
    sse_buf.push_str(&String::from_utf8_lossy(chunk));
    while let Some(pos) = sse_buf.find('\n') {
        let line = sse_buf[..pos].trim().to_string();
        sse_buf.drain(..=pos);
        if let Some(data) = line.strip_prefix("data:") {
            let trimmed = data.trim();
            if trimmed.is_empty() || trimmed == "[DONE]" {
                continue;
            }
            if let Ok(val) = serde_json::from_str::<Value>(trimmed) {
                let (p, c, t, tps) = extract_usage_from_json(&val);
                if p.is_some() || c.is_some() || t.is_some() || tps.is_some() {
                    tracker.record_usage(app, p, c, t, tps);
                }
            }
        }
    }
}

async fn handle_request(
    req: Request<Incoming>,
    client: reqwest::Client,
    upstream_port: u16,
    tracker: ApiUsageTracker,
    app: AppHandle,
) -> Result<Response<ProxyBody>, Infallible> {
    let method = req.method().clone();
    let uri = req.uri().clone();
    let path = uri.path().to_string();
    let path_and_query = uri
        .path_and_query()
        .map(|pq| pq.as_str().to_string())
        .unwrap_or_else(|| path.clone());

    let tracked = is_tracked_completion_path(&path) && method == hyper::Method::POST;
    if tracked {
        tracker.start_request(&app, &path);
    }
    let guard = ActiveRequestGuard {
        tracker: tracker.clone(),
        app: app.clone(),
        tracked,
    };

    let req_headers = req.headers().clone();
    let body_bytes = match req.collect().await {
        Ok(collected) => collected.to_bytes(),
        Err(e) => {
            return Ok(Response::builder()
                .status(StatusCode::BAD_REQUEST)
                .body(empty_or_text_body(format!(
                    "Erro ao ler corpo da requisição: {e}"
                )))
                .unwrap());
        }
    };

    let forward_body = if tracked {
        maybe_inject_include_usage(&path, body_bytes)
    } else {
        body_bytes
    };

    let upstream_url = format!("http://127.0.0.1:{upstream_port}{path_and_query}");
    let reqwest_method =
        reqwest::Method::from_bytes(method.as_str().as_bytes()).unwrap_or(reqwest::Method::GET);
    let mut builder = client.request(reqwest_method, &upstream_url);

    let mut has_auth = false;
    let mut x_api_key: Option<String> = None;
    for (name, value) in req_headers.iter() {
        let lower = name.as_str().to_ascii_lowercase();
        if lower == "authorization" {
            has_auth = true;
        } else if lower == "x-api-key" {
            if let Ok(v) = value.to_str() {
                x_api_key = Some(v.to_string());
            }
        }
        if is_hop_by_hop(&lower) {
            continue;
        }
        builder = builder.header(name.as_str(), value.as_bytes());
    }

    // Clientes Anthropic (como Claude Code) enviam `x-api-key`; repassa também como Bearer
    if !has_auth {
        if let Some(key) = x_api_key {
            builder = builder.header("authorization", format!("Bearer {key}"));
        }
    }

    if !forward_body.is_empty() {
        builder = builder.body(forward_body);
    }

    let upstream_resp = match builder.send().await {
        Ok(r) => r,
        Err(e) => {
            return Ok(Response::builder()
                .status(StatusCode::BAD_GATEWAY)
                .body(empty_or_text_body(format!(
                    "Erro ao conectar ao servidor interno: {e}"
                )))
                .unwrap());
        }
    };

    let status =
        StatusCode::from_u16(upstream_resp.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let mut resp_headers = HeaderMap::new();
    let mut is_sse = false;

    for (name, value) in upstream_resp.headers().iter() {
        let lower = name.as_str().to_ascii_lowercase();
        if lower == "content-type" {
            if let Ok(ct) = value.to_str() {
                if ct.to_ascii_lowercase().contains("text/event-stream") {
                    is_sse = true;
                }
            }
        }
        if is_hop_by_hop(&lower) {
            continue;
        }
        if let (Ok(hn), Ok(hv)) = (
            hyper::header::HeaderName::from_bytes(name.as_str().as_bytes()),
            hyper::header::HeaderValue::from_bytes(value.as_bytes()),
        ) {
            resp_headers.append(hn, hv);
        }
    }

    let (tx, rx) = mpsc::unbounded_channel::<Result<Frame<Bytes>, std::io::Error>>();

    tokio::spawn(async move {
        let _guard = guard;
        let mut stream = upstream_resp.bytes_stream();
        let mut sse_buf = String::new();
        let mut json_buf: Vec<u8> = Vec::new();

        while let Some(item) = stream.next().await {
            match item {
                Ok(chunk) => {
                    if tracked {
                        if is_sse {
                            inspect_sse_lines(&mut sse_buf, &chunk, &tracker, &app);
                        } else if json_buf.len() + chunk.len() <= 2 * 1024 * 1024 {
                            json_buf.extend_from_slice(&chunk);
                        }
                    }
                    if tx.send(Ok(Frame::data(chunk))).is_err() {
                        break;
                    }
                }
                Err(e) => {
                    let _ = tx.send(Err(std::io::Error::new(std::io::ErrorKind::Other, e)));
                    break;
                }
            }
        }

        if tracked && !is_sse && !json_buf.is_empty() {
            if let Ok(val) = serde_json::from_slice::<Value>(&json_buf) {
                let (p, c, t, tps) = extract_usage_from_json(&val);
                if p.is_some() || c.is_some() || t.is_some() || tps.is_some() {
                    tracker.record_usage(&app, p, c, t, tps);
                }
            }
        }
    });

    let body_stream = futures_util::stream::unfold(rx, |mut rx| async move {
        rx.recv().await.map(|item| (item, rx))
    });
    let mut response = Response::new(StreamBody::new(Box::pin(body_stream) as _));
    *response.status_mut() = status;
    *response.headers_mut() = resp_headers;
    Ok(response)
}

pub async fn start_proxy(
    host: &str,
    port: u16,
    upstream_port: u16,
    tracker: ApiUsageTracker,
    app: AppHandle,
) -> Result<ProxyHandle, String> {
    let addr: SocketAddr = format!("{host}:{port}")
        .parse()
        .map_err(|e| format!("Endereço de proxy inválido: {e}"))?;
    let listener = TcpListener::bind(addr)
        .await
        .map_err(|e| format!("Não foi possível abrir a porta {port}: {e}"))?;
    let bound_port = listener
        .local_addr()
        .map_err(|e| format!("Erro ao obter porta do proxy: {e}"))?
        .port();

    let (shutdown_tx, mut shutdown_rx) = oneshot::channel::<()>();
    let client = reqwest::Client::builder()
        .pool_max_idle_per_host(8)
        .build()
        .map_err(|e| format!("Erro ao criar cliente HTTP do proxy: {e}"))?;

    tokio::spawn(async move {
        loop {
            tokio::select! {
                _ = &mut shutdown_rx => break,
                accepted = listener.accept() => {
                    let Ok((stream, _)) = accepted else {
                        break;
                    };
                    let io = TokioIo::new(stream);
                    let client = client.clone();
                    let tracker = tracker.clone();
                    let app = app.clone();

                    tokio::spawn(async move {
                        let service = service_fn(move |req| {
                            handle_request(req, client.clone(), upstream_port, tracker.clone(), app.clone())
                        });
                        if let Err(err) = http1::Builder::new().serve_connection(io, service).await {
                            let msg = err.to_string();
                            if !msg.contains("connection closed") {
                                eprintln!("[Lokal Proxy] Conexão encerrada: {msg}");
                            }
                        }
                    });
                }
            }
        }
    });

    Ok(ProxyHandle {
        port: bound_port,
        shutdown_tx: Some(shutdown_tx),
    })
}

use reqwest::cookie::{CookieStore, Jar};
use reqwest::header::{HeaderMap, HeaderName, HeaderValue, ACCEPT, ACCEPT_LANGUAGE, CONTENT_TYPE};
use serde::Deserialize;
use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock, RwLock};
use tokio_util::sync::CancellationToken;
use url::Url;

mod backup_import;

#[derive(Deserialize)]
struct FetchArgs {
    url: String,
    #[serde(default)]
    method: String,
    #[serde(default)]
    headers: HashMap<String, String>,
    #[serde(default)]
    body: Option<String>,
}

#[derive(Deserialize)]
struct WebdavArgs {
    url: String,
    method: String,
    username: String,
    password: String,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    headers: HashMap<String, String>,
}

/// 极简 base64 编码（避免引入 base64 crate 依赖，仅用于 Basic Auth 头）
fn base64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = *chunk.get(1).unwrap_or(&0) as u32;
        let b2 = *chunk.get(2).unwrap_or(&0) as u32;
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((n >> 12) & 0x3F) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[((n >> 6) & 0x3F) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(n & 0x3F) as usize] as char
        } else {
            '='
        });
    }
    out
}

#[derive(Deserialize)]
struct SetCookieArgs {
    url: String,
    name: String,
    value: String,
    #[serde(default)]
    domain: Option<String>,
    #[serde(default)]
    path: Option<String>,
}

#[derive(Deserialize)]
struct ClearCookieArgs {
    #[serde(default)]
    domain: Option<String>,
}

/// 共享 HTTP 客户端与 cookie jar。清空 cookie 时整体重建 jar + client，确保不残留旧 cookie。
struct HttpState {
    jar: Arc<Jar>,
    client: reqwest::Client,
}

static HTTP_STATE: OnceLock<RwLock<HttpState>> = OnceLock::new();

fn build_http_client(jar: Arc<Jar>) -> reqwest::Client {
    reqwest::Client::builder()
        .cookie_provider(jar)
        .connect_timeout(std::time::Duration::from_secs(10))
        .timeout(std::time::Duration::from_secs(60))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
        .default_headers({
            let mut h = HeaderMap::new();
            h.insert(ACCEPT, HeaderValue::from_static(
                "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8"
            ));
            h.insert(ACCEPT_LANGUAGE, HeaderValue::from_static("zh-CN,zh;q=0.9,en;q=0.8"));
            h.insert("Cache-Control", HeaderValue::from_static("no-cache"));
            h.insert("Pragma", HeaderValue::from_static("no-cache"));
            h
        })
        .build()
        .expect("failed to build HTTP client")
}

fn get_http_state() -> &'static RwLock<HttpState> {
    HTTP_STATE.get_or_init(|| {
        let jar = Arc::new(Jar::default());
        let client = build_http_client(jar.clone());
        RwLock::new(HttpState { jar, client })
    })
}

fn get_cookie_jar() -> Arc<Jar> {
    get_http_state().read().unwrap().jar.clone()
}

fn get_http_client() -> reqwest::Client {
    get_http_state().read().unwrap().client.clone()
}

/// 重建空 cookie jar 与配套 client（reqwest Client 内部为 Arc，克隆开销很小）。
fn reset_cookie_jar() -> Arc<Jar> {
    let mut state = get_http_state().write().unwrap();
    let jar = Arc::new(Jar::default());
    state.client = build_http_client(jar.clone());
    state.jar = jar.clone();
    jar
}

fn build_set_cookie(name: &str, value: &str, domain: Option<&str>, path: Option<&str>) -> String {
    let mut s = format!("{}={}", name, value);
    if let Some(d) = domain {
        s.push_str(&format!("; Domain={}", d));
    }
    if let Some(p) = path {
        s.push_str(&format!("; Path={}", p));
    }
    s
}

const MAX_HTTP_BODY: usize = 20 * 1024 * 1024;

/// 读取响应体，超过 20MB 直接报错（避免 XSS 借 http_fetch 拉取超大内容）。
async fn read_body_limited(resp: reqwest::Response) -> Result<String, String> {
    if let Some(len) = resp.content_length() {
        if len as usize > MAX_HTTP_BODY {
            return Err(format!("响应体过大（{} 字节，上限 20MB）", len));
        }
    }
    let mut resp = resp;
    let mut buf: Vec<u8> = Vec::with_capacity(8 * 1024);
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| format!("读取响应失败: {}", e))?
    {
        if buf.len() + chunk.len() > MAX_HTTP_BODY {
            return Err("响应体超过 20MB 限制".to_string());
        }
        buf.extend_from_slice(&chunk);
    }
    Ok(String::from_utf8_lossy(&buf).to_string())
}

#[tauri::command]
async fn http_fetch(
    url: String,
    method: Option<String>,
    headers: Option<HashMap<String, String>>,
    body: Option<String>,
) -> Result<String, String> {
    // 只允许 http/https，防止借 http_fetch 访问 file: 等本地协议
    let parsed = Url::parse(&url).map_err(|e| format!("无效 URL: {}", e))?;
    match parsed.scheme() {
        "http" | "https" => {}
        other => return Err(format!("不支持的协议: {}（仅允许 http/https）", other)),
    }
    let client = get_http_client();
    let method = method.unwrap_or_default();
    let headers = headers.unwrap_or_default();

    if let Ok(parsed_url) = Url::parse(&url) {
        let domain = parsed_url.domain().unwrap_or("");
        let sent = get_cookie_jar().cookies(&parsed_url);
        let sent_count = sent
            .as_ref()
            .map(|v| v.as_bytes().split(|&b| b == b';').count())
            .unwrap_or(0);
        println!(
            "[http_fetch] -> domain={} path={} | cookies_sent={}",
            domain,
            parsed_url.path().chars().take(80).collect::<String>(),
            sent_count
        );
    }

    let method = match method.to_uppercase().as_str() {
        "POST" => reqwest::Method::POST,
        "PUT" => reqwest::Method::PUT,
        "DELETE" => reqwest::Method::DELETE,
        "PATCH" => reqwest::Method::PATCH,
        _ => reqwest::Method::GET,
    };

    let mut req = client.request(method, &url);
    for (key, value) in &headers {
        if key.eq_ignore_ascii_case("cookie") {
            println!("[http_fetch] Ignoring user-supplied Cookie header");
            continue;
        }
        if let Ok(name) = key.parse::<HeaderName>() {
            if let Ok(val) = HeaderValue::from_str(value) {
                req = req.header(name, val);
            }
        }
    }

    if let Some(ref b) = body {
        if !headers
            .keys()
            .any(|k| k.eq_ignore_ascii_case("content-type"))
        {
            req = req.header(CONTENT_TYPE, "application/json");
        }
        req = req.body(b.clone());
    }

    let resp = req.send().await.map_err(|e| format!("请求失败: {}", e))?;
    let status = resp.status();

    if let Ok(parsed_url) = Url::parse(&url) {
        let after = get_cookie_jar().cookies(&parsed_url);
        let after_count = after
            .as_ref()
            .map(|v| v.as_bytes().split(|&b| b == b';').count())
            .unwrap_or(0);
        println!(
            "[http_fetch] <- {} | status={} | cookies_now={}",
            parsed_url.domain().unwrap_or("?"),
            status,
            after_count
        );
    }

    if !status.is_success() {
        let body_text = read_body_limited(resp).await.unwrap_or_default();
        let snippet: String = body_text.chars().take(500).collect();
        return Err(format!("HTTP {}: {}", status, snippet));
    }

    read_body_limited(resp).await
}

/// WebDAV 请求：GET（下载）/ PUT（上传覆盖）/ MKCOL（建目录）。
/// 始终返回 (status, body)，HTTP 4xx/5xx 不回 Err，由前端根据状态码决策（404=文件不存在、409=需先建目录、405=目录已存在）。
#[tauri::command]
async fn webdav_request(args: WebdavArgs) -> Result<(u16, String), String> {
    let client = get_http_client();
    let method = match args.method.to_uppercase().as_str() {
        "PUT" => reqwest::Method::PUT,
        "DELETE" => reqwest::Method::DELETE,
        "MKCOL" => reqwest::Method::from_bytes(b"MKCOL").expect("valid method"),
        "PROPFIND" => reqwest::Method::from_bytes(b"PROPFIND").expect("valid method"),
        _ => reqwest::Method::GET,
    };

    let auth = format!(
        "Basic {}",
        base64_encode(format!("{}:{}", args.username, args.password).as_bytes())
    );

    let mut req = client
        .request(method, &args.url)
        .header(reqwest::header::AUTHORIZATION, auth);

    for (key, value) in &args.headers {
        if key.eq_ignore_ascii_case("cookie") {
            continue;
        }
        if let Ok(name) = key.parse::<HeaderName>() {
            if let Ok(val) = HeaderValue::from_str(value) {
                req = req.header(name, val);
            }
        }
    }

    if let Some(ref b) = args.body {
        if !args
            .headers
            .keys()
            .any(|k| k.eq_ignore_ascii_case("content-type"))
        {
            req = req.header(CONTENT_TYPE, "application/json");
        }
        req = req.body(b.clone());
    }

    let resp = req.send().await.map_err(|e| format!("请求失败: {}", e))?;
    let status = resp.status().as_u16();
    let body = resp.text().await.unwrap_or_default();
    println!(
        "[webdav] {} {} -> {}",
        args.method.to_uppercase(),
        &args.url.chars().take(120).collect::<String>(),
        status
    );
    Ok((status, body))
}

#[tauri::command]
fn http_set_cookie(args: SetCookieArgs) -> Result<String, String> {
    let parsed_url = Url::parse(&args.url).map_err(|e| format!("无效 URL: {}", e))?;
    let domain = args
        .domain
        .clone()
        .or_else(|| parsed_url.domain().map(|s| s.to_string()));
    let set_cookie = build_set_cookie(
        &args.name,
        &args.value,
        domain.as_deref(),
        args.path.as_deref(),
    );
    let jar = get_cookie_jar();
    jar.add_cookie_str(&set_cookie, &parsed_url);
    let after = jar.cookies(&parsed_url);
    let count = after
        .as_ref()
        .map(|v| v.as_bytes().split(|&b| b == b';').count())
        .unwrap_or(0);
    println!(
        "[http_set_cookie] Set {} for {} | now={} cookies",
        args.name,
        parsed_url.domain().unwrap_or("?"),
        count
    );
    Ok(format!(
        "已为 {} 设置 cookie (当前共 {} 个)",
        parsed_url.domain().unwrap_or("?"),
        count
    ))
}

#[tauri::command]
fn http_list_cookies(url: String) -> Result<String, String> {
    let parsed_url = Url::parse(&url).map_err(|e| format!("无效 URL: {}", e))?;
    let jar = get_cookie_jar();
    let cookies = jar.cookies(&parsed_url);
    let mut out = String::new();
    let domain = parsed_url.domain().unwrap_or("?");
    match cookies {
        Some(v) => {
            let mut count = 0usize;
            for part in v.as_bytes().split(|&b| b == b';') {
                let s = String::from_utf8_lossy(part).trim().to_string();
                if !s.is_empty() {
                    out.push_str(&format!(
                        "  - {}\n",
                        s.chars().take(120).collect::<String>()
                    ));
                    count += 1;
                }
            }
            if count == 0 {
                out.push_str("  (empty)\n");
            }
            out.insert_str(0, &format!("domain={} | count={}\n", domain, count));
        }
        None => {
            out = format!("domain={} | count=0\n  (none)\n", domain);
        }
    }
    // 只打印域名，避免把 cookie 值写进日志
    println!("[http_list_cookies] domain={} (values suppressed)", domain);
    Ok(out)
}

#[tauri::command]
fn http_clear_cookies(args: ClearCookieArgs) -> Result<String, String> {
    // reqwest 的 Jar 不支持按域名清空，旧实现只让 5 个固定名字的 cookie 过期，其余残留。
    // 这里直接整体重建 jar + client，确保不残留任意名字的 cookie。
    reset_cookie_jar();
    let scope = args
        .domain
        .filter(|d| !d.is_empty())
        .map(|d| d.chars().take(80).collect::<String>())
        .unwrap_or_else(|| "全部域名".to_string());
    println!("[http_clear_cookies] cookie jar reset ({})", scope);
    Ok(format!("已清空全部 cookie（范围：{}）", scope))
}

/// Android-only: exit the app (plugin:app|exit is blocked by ACL, custom commands are not)
#[tauri::command]
fn exit_app(app: tauri::AppHandle) {
    app.exit(0);
}
// 注意：tauri.localhost 资源（安卓/桌面 debug exe）由 generate_context! 编译期嵌入 dist，
// 改前端后必须触发 lib 重编译（touch/注释变更），否则增量构建不会重新嵌入

/// 进行中的流式聊天请求（request_id → 取消令牌），供 chat_stream_abort 中断
static STREAM_CANCELS: OnceLock<Mutex<HashMap<String, CancellationToken>>> = OnceLock::new();
fn get_stream_cancels() -> &'static Mutex<HashMap<String, CancellationToken>> {
    STREAM_CANCELS.get_or_init(|| Mutex::new(HashMap::new()))
}

/// 复用同一个 Client：只有连接超时，不设总时长（长文生成可超过 10 分钟）
static STREAM_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
fn stream_client() -> &'static reqwest::Client {
    STREAM_CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .connect_timeout(std::time::Duration::from_secs(15))
            .build()
            .expect("stream client")
    })
}

fn token_for(id: &str) -> CancellationToken {
    get_stream_cancels()
        .lock()
        .unwrap()
        .entry(id.to_string())
        .or_insert_with(CancellationToken::new)
        .clone()
}

/// 增量 UTF-8 解码器：SSE 字节块可能把多字节字符截断，必须跨块保留残余字节。
struct Utf8StreamDecoder {
    pending: Vec<u8>,
}

impl Utf8StreamDecoder {
    fn new() -> Self {
        Self {
            pending: Vec::new(),
        }
    }

    fn push(&mut self, bytes: &[u8]) -> String {
        self.pending.extend_from_slice(bytes);
        let mut out = String::new();
        loop {
            match std::str::from_utf8(&self.pending) {
                Ok(s) => {
                    out.push_str(s);
                    self.pending.clear();
                    break;
                }
                Err(e) => {
                    let valid = e.valid_up_to();
                    if valid > 0 {
                        out.push_str(std::str::from_utf8(&self.pending[..valid]).unwrap_or(""));
                        self.pending.drain(..valid);
                    }
                    match e.error_len() {
                        Some(n) => {
                            out.push('\u{FFFD}');
                            self.pending.drain(..n);
                        }
                        None => break, // 半个字符，等待后续字节
                    }
                }
            }
        }
        out
    }

    fn finish(&mut self) -> String {
        if self.pending.is_empty() {
            return String::new();
        }
        let out = String::from_utf8_lossy(&self.pending).to_string();
        self.pending.clear();
        out
    }
}

/// 发送一条完整 SSE 行：只转发 data 负载（含 [DONE]），空行/注释行忽略。
fn emit_sse_line(ch: &tauri::ipc::Channel<String>, line: &str) -> Result<(), String> {
    let trimmed = line.trim();
    if trimmed.is_empty() || trimmed.starts_with(':') {
        return Ok(());
    }
    if let Some(rest) = trimmed.strip_prefix("data:") {
        let payload = rest.trim_start();
        if !payload.is_empty() {
            ch.send(payload.to_string())
                .map_err(|e| format!("通道发送失败: {}", e))?;
        }
    }
    Ok(())
}

/// 聊天流式请求：Rust 端直连（绕过 WebView2 CORS），按 SSE 行解析后经 Channel 转发给前端。
/// 结构化命令错误：前端按 code 处理，不再靠正则解析 message（P3-7）
#[derive(serde::Serialize)]
struct CommandError {
    code: String,
    status: Option<u16>,
    message: String,
}

impl CommandError {
    fn from_message(message: String) -> Self {
        let (code, status) = classify_stream_error(&message);
        Self {
            code: code.to_string(),
            status,
            message,
        }
    }
}

fn classify_stream_error(msg: &str) -> (&'static str, Option<u16>) {
    if let Some(rest) = msg.strip_prefix("API error ") {
        // "API error 400 Bad Request: ..."：取第一个空白分隔的 token 才是状态码
        let status = rest
            .split_whitespace()
            .next()
            .and_then(|s| s.parse::<u16>().ok());
        return ("ai_service", status);
    }
    if msg.contains("超时")
        || msg.contains("请求失败")
        || msg.contains("读取响应失败")
        || msg.contains("通道发送失败")
    {
        return ("network", None);
    }
    ("internal", None)
}

/// 中断：chat_stream_abort 取消令牌，连接建立阶段/读流阶段都能立即退出；120s 无数据读超时兜底。
#[tauri::command]
async fn chat_completions_stream(
    request_id: String,
    url: String,
    api_key: String,
    body: String,
    on_chunk: tauri::ipc::Channel<String>,
) -> Result<(), CommandError> {
    // 先登记：abort 可能早于本命令到达
    let token = token_for(&request_id);
    let result = run_stream(&url, &api_key, body, &on_chunk, &token).await;
    get_stream_cancels().lock().unwrap().remove(&request_id);
    println!(
        "[chat_stream] {} -> {}",
        url.chars().take(80).collect::<String>(),
        if result.is_ok() { "ok" } else { "aborted/err" }
    );
    result.map_err(CommandError::from_message)
}

async fn run_stream(
    url: &str,
    key: &str,
    body: String,
    ch: &tauri::ipc::Channel<String>,
    token: &CancellationToken,
) -> Result<(), String> {
    if token.is_cancelled() {
        return Ok(());
    }
    let send = stream_client()
        .post(url)
        .bearer_auth(key)
        .header(CONTENT_TYPE, "application/json")
        .body(body)
        .send();
    let mut resp = tokio::select! {
        _ = token.cancelled() => return Ok(()),
        r = send => r.map_err(|e| format!("请求失败: {}", e))?,
    };
    let status = resp.status();
    if !status.is_success() {
        let text = resp.text().await.unwrap_or_default();
        return Err(format!(
            "API error {}: {}",
            status,
            text.chars().take(400).collect::<String>()
        ));
    }
    let mut decoder = Utf8StreamDecoder::new();
    let mut line_buf = String::new();
    loop {
        tokio::select! {
            _ = token.cancelled() => return Ok(()),
            r = tokio::time::timeout(std::time::Duration::from_secs(120), resp.chunk()) => match r {
                Err(_) => return Err("读取超时（120 秒无数据）".into()),
                Ok(Ok(Some(bytes))) => {
                    line_buf.push_str(&decoder.push(&bytes));
                    while let Some(pos) = line_buf.find('\n') {
                        let line: String = line_buf.drain(..=pos).collect();
                        emit_sse_line(ch, line.trim_end_matches(['\r', '\n']))?;
                    }
                }
                Ok(Ok(None)) => {
                    line_buf.push_str(&decoder.finish());
                    let rest = line_buf.trim_end_matches(['\r', '\n']);
                    if !rest.is_empty() {
                        emit_sse_line(ch, rest)?;
                    }
                    return Ok(());
                }
                Ok(Err(e)) => return Err(format!("读取响应失败: {}", e)),
            }
        }
    }
}

/// 中断进行中的流式请求（前端 AbortController / 组件卸载触发）
#[tauri::command]
fn chat_stream_abort(request_id: String) {
    token_for(&request_id).cancel();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_sql::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            http_fetch,
            webdav_request,
            http_set_cookie,
            http_list_cookies,
            http_clear_cookies,
            chat_completions_stream,
            chat_stream_abort,
            exit_app,
            backup_import::backup_import_transaction,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

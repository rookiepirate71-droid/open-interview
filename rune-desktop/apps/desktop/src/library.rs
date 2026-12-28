use crate::state::AppState;
use oi_vault::{AuthorizationDecision, ProviderId, SecretKey};
use serde::Deserialize;
use std::{
    io::{BufRead, BufReader},
    net::{TcpStream, ToSocketAddrs},
    time::{Duration, Instant},
};

#[derive(Deserialize, Debug)]
pub struct Model {
    pub name: String,
    #[serde(default)]
    pub size: u64,
    #[serde(default)]
    pub details: serde_json::Value,
}
#[derive(Deserialize)]
struct Inventory {
    models: Vec<Model>,
}

#[derive(Default)]
pub struct Library {
    pub items: Vec<Model>,
    pub status: String,
    pub busy: bool,
    pub confirm: Option<Action>,
    pub api: String,
    pub tls: String,
    pub testing: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Action {
    Refresh,
    Pull(String),
    Remove(String),
}

pub(super) fn client(timeout: u64) -> ureq::Agent {
    ureq::Agent::config_builder()
        .proxy(None)
        .max_redirects(0)
        .timeout_global(Some(Duration::from_secs(timeout)))
        .build()
        .into()
}
fn problem(e: ureq::Error) -> String {
    match e {
        ureq::Error::StatusCode(code) => format!("HTTP {code}"),
        ureq::Error::Timeout(_) => "Timed out".into(),
        _ => "Connection failed".into(),
    }
}
pub(super) fn list(port: u16) -> Result<Vec<Model>, String> {
    let mut response = client(5)
        .get(format!("http://127.0.0.1:{port}/api/tags"))
        .call()
        .map_err(problem)?;
    let mut data: Inventory = response
        .body_mut()
        .with_config()
        .limit(1048576)
        .read_json()
        .map_err(|_| "Invalid Ollama model list")?;
    data.models.retain(|m| crate::account::valid_model(&m.name));
    data.models.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(data.models)
}
fn change(port: u16, action: &Action, mut progress: impl FnMut(String)) -> Result<(), String> {
    let base = format!("http://127.0.0.1:{port}/api");
    let name = match action {
        Action::Refresh => return Ok(()),
        Action::Pull(n) | Action::Remove(n) => n,
    };
    if !crate::account::valid_model(name) {
        return Err("Invalid tag".into());
    }
    if matches!(action, Action::Remove(_)) {
        let response = client(20)
            .delete(format!("{base}/delete"))
            .force_send_body()
            .send_json(serde_json::json!({"model":name}))
            .map_err(problem)?;
        if !response.status().is_success() {
            return Err("Delete failed".into());
        }
    } else {
        let mut response = client(3600)
            .post(format!("{base}/pull"))
            .send_json(serde_json::json!({"model":name,"stream":true}))
            .map_err(problem)?;
        let stream = response
            .body_mut()
            .with_config()
            .limit(32 * 1024 * 1024)
            .reader();
        let mut last = Instant::now();
        for line in BufReader::new(stream).lines() {
            let data: serde_json::Value =
                serde_json::from_str(&line.map_err(|_| "Transfer interrupted")?)
                    .map_err(|_| "Invalid download response")?;
            if data.get("error").is_some() {
                return Err(
                    "Ollama rejected the download. Check the tag and available disk space.".into(),
                );
            }
            if data["status"] == "success" {
                return Ok(());
            }
            if last.elapsed() >= Duration::from_millis(250) {
                if let (Some(done), Some(total)) =
                    (data["completed"].as_u64(), data["total"].as_u64())
                {
                    progress(format!(
                        "Downloading {name}   ·   {} / {} MiB in this layer",
                        done >> 20,
                        total >> 20
                    ));
                }
                last = Instant::now();
            }
        }
        return Err("Download incomplete. Retry to resume.".into());
    }
    Ok(())
}

impl AppState {
    pub fn library_action(&mut self, action: Action) {
        if self.library.busy || self.account.busy {
            return;
        }
        self.library.confirm = None;
        let Some(handle) = self.app_handle.clone() else {
            return;
        };
        let port = self.account.saved.port;
        self.library.busy = true;
        self.library.status = match &action {
            Action::Refresh => format!("Checking 127.0.0.1:{port}…"),
            Action::Pull(n) => format!("Requesting {n}…"),
            Action::Remove(n) => format!("Removing {n}…"),
        };
        let _ = rune::task::spawn("ollama-library", move || {
            let result = change(port, &action, |msg| {
                handle.update(move |s, _| s.library.status = msg)
            });
            let now = Instant::now();
            let inventory = list(port);
            let ms = now.elapsed().as_secs_f64() * 1000.;
            handle.update(move |s, _| {
                s.library.busy = false;
                let note = match result {
                    Ok(()) => match action {
                        Action::Refresh => String::new(),
                        Action::Remove(n) => format!("Removed {n}. "),
                        Action::Pull(n) => format!("Installed {n}. "),
                    },
                    Err(err) => format!("{err}. "),
                };
                s.library.status = match inventory {
                    Ok(items) => {
                        s.library.items = items;
                        format!(
                            "{note}Ollama   ·   {ms:.1} ms   ·   {} installed",
                            s.library.items.len()
                        )
                    }
                    Err(e) => {
                        s.library.items.clear();
                        format!(
                            "{note}{e}   ·   {ms:.1} ms   ·   Start Ollama and check port {port}."
                        )
                    }
                };
            });
        });
    }

    pub fn check_api(&mut self) {
        let provider = self.selected_provider;
        if self.library.testing {
            return;
        }
        let mut key = None;
        if !matches!(
            provider,
            ProviderId::LocalOllama | ProviderId::CustomOpenAiCompat
        ) {
            if !self.vault.state().cloud_audio_consent
                || !matches!(
                    self.vault.authorize_call(provider, 0.),
                    AuthorizationDecision::Allowed {
                        uses_cloud: true,
                        ..
                    }
                )
            {
                self.library.api =
                    "Cloud check blocked. Review consent, key and provider limits.".into();
                return;
            }
            key = self.vault.resolve_key_source(provider).map(|(k, _)| k);
            if key.is_none() {
                self.library.api = "Save a key before testing.".into();
                return;
            }
        }
        let Some(handle) = self.app_handle.clone() else {
            return;
        };
        self.library.testing = true;
        self.library.api = "Checking model list…".into();
        let port = self.account.saved.port;
        let _ = rune::task::spawn("provider-check", move || {
            let start = Instant::now();
            let result = probe(provider, port, key).unwrap_or_else(|message| message);
            let ms = start.elapsed().as_secs_f64() * 1000.;
            handle.update(move |s, _| {
                s.library.api = format!(
                    "{}   ·   {result}   ·   {ms:.1} ms",
                    provider.display_name()
                );
                s.library.testing = false;
            });
        });
    }

    pub fn check_tls(&mut self) {
        let Some(handle) = self.app_handle.clone() else {
            return;
        };
        if self.library.testing {
            return;
        }
        self.library.testing = true;
        self.library.tls = "Connecting to github.com…".into();
        let _ = rune::task::spawn("tls-check", move || {
            let start = Instant::now();
            let result = handshake().unwrap_or_else(|_| "Could not verify github.com".into());
            let ms = start.elapsed().as_secs_f64() * 1000.;
            handle.update(move |s, _| {
                s.library.testing = false;
                s.library.tls = format!("{result}   ·   {ms:.1} ms")
            });
        });
    }
}

fn probe(provider: ProviderId, port: u16, key: Option<SecretKey>) -> Result<String, String> {
    use ProviderId::*;
    if provider == LocalOllama {
        return list(port).map(|items| format!("{} installed", items.len()));
    }
    let agent = client(8);
    let request = match provider {
        CustomOpenAiCompat => agent.get("http://127.0.0.1:8000/v1/models"),
        _ => {
            let value = key.as_ref().ok_or("Missing key")?.expose_secret();
            match provider {
                OpenAiRealtime => agent
                    .get("https://api.openai.com/v1/models")
                    .header("Authorization", format!("Bearer {value}")),
                ElevenLabsRealtime => agent
                    .get("https://api.elevenlabs.io/v1/models")
                    .header("xi-api-key", value),
                GeminiLive => agent
                    .get("https://generativelanguage.googleapis.com/v1beta/models")
                    .header("x-goog-api-key", value),
                SarvamAi => agent
                    .get("https://api.sarvam.ai/v2/models")
                    .header("api-subscription-key", value),
                _ => return Err("Unknown provider".into()),
            }
        }
    };
    let mut response = request.call().map_err(problem)?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!("HTTP {status}"));
    }
    let data: serde_json::Value = response
        .body_mut()
        .with_config()
        .limit(4 * 1024 * 1024)
        .read_json()
        .map_err(|_| "Invalid response")?;
    let models = data
        .as_array()
        .or_else(|| data["data"].as_array())
        .or_else(|| data["models"].as_array())
        .ok_or("No model list")?;
    Ok(format!(
        "HTTP {}   ·   {} models",
        status.as_u16(),
        models.len()
    ))
}

pub fn handshake() -> std::io::Result<String> {
    use rustls::{ClientConfig, ClientConnection, RootCertStore};
    let timeout = Duration::from_secs(6);
    let addr = ("github.com", 443)
        .to_socket_addrs()?
        .find(|ip| ip.is_ipv4())
        .ok_or(std::io::ErrorKind::NotFound)?;
    let mut socket = TcpStream::connect_timeout(&addr, timeout)?;
    socket.set_read_timeout(Some(timeout))?;
    socket.set_write_timeout(Some(timeout))?;
    let config = ClientConfig::builder()
        .with_root_certificates(RootCertStore::from_iter(
            webpki_roots::TLS_SERVER_ROOTS.iter().cloned(),
        ))
        .with_no_client_auth();
    let mut tls = ClientConnection::new(
        config.into(),
        "github.com".try_into().map_err(std::io::Error::other)?,
    )
    .map_err(std::io::Error::other)?;
    tls.complete_io(&mut socket)?;
    let group = tls
        .negotiated_key_exchange_group()
        .ok_or(std::io::ErrorKind::InvalidData)?
        .name();
    let version = tls
        .protocol_version()
        .ok_or(std::io::ErrorKind::InvalidData)?;
    Ok(format!("github.com   ·   {version:?}   ·   {group:?}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{Read, Write},
        net::TcpListener,
    };
    #[test]
    fn lifecycle_uses_ollama_paths_and_validates_responses() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let worker = std::thread::spawn(move || {
            for (request, reply) in [
                (
                    "POST /api/pull",
                    "{\"status\":\"pulling\"}\n{\"status\":\"success\"}\n",
                ),
                (
                    "GET /api/tags",
                    r#"{"models":[{"name":"test:1","size":1024}]}"#,
                ),
                ("DELETE /api/delete", "{}"),
                ("GET /api/tags", r#"{"models":[]}"#),
                ("POST /api/pull", r#"{"error":"missing"}"#),
                ("GET /api/tags", "<html>invalid</html>"),
            ] {
                let (mut stream, _) = listener.accept().unwrap();
                let mut reader = BufReader::new(&stream);
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                assert!(line.starts_with(request));
                let mut size = 0;
                loop {
                    line.clear();
                    if reader.read_line(&mut line).unwrap() == 0 || line.trim().is_empty() {
                        break;
                    }
                    if let Some(n) = line.to_lowercase().strip_prefix("content-length:") {
                        size = n.trim().parse().unwrap()
                    }
                }
                let mut data = vec![0; size];
                reader.read_exact(&mut data).unwrap();
                if request.starts_with("GET") {
                    assert_eq!(size, 0)
                } else {
                    let value: serde_json::Value = serde_json::from_slice(&data).unwrap();
                    assert_eq!(value["model"], "test:1");
                    if request.starts_with("POST") {
                        assert_eq!(value["stream"], true)
                    }
                }
                write!(
                    stream,
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{reply}",
                    reply.len()
                )
                .unwrap();
            }
        });
        let pull = Action::Pull("test:1".into());
        change(port, &pull, |_| {}).unwrap();
        assert_eq!(list(port).unwrap()[0].size, 1024);
        change(port, &Action::Remove("test:1".into()), |_| {}).unwrap();
        assert!(list(port).unwrap().is_empty());
        assert!(change(port, &pull, |_| {}).is_err());
        assert!(probe(ProviderId::LocalOllama, port, None).is_err());
        worker.join().unwrap();
    }

    #[test]
    fn prefer_hybrid_key_exchange() {
        let provider = rustls::crypto::aws_lc_rs::default_provider();
        assert_eq!(
            provider.kx_groups[0].name(),
            rustls::NamedGroup::X25519MLKEM768
        );
    }
}

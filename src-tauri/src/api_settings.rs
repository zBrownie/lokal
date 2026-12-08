use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};
use uuid::Uuid;

/// Porta padrão do servidor OpenAI-compatível exposto pelo Lokal.
pub const DEFAULT_API_PORT: u16 = 8080;
const SETTINGS_FILE: &str = "api_settings.json";

fn default_language() -> String {
    "pt-BR".to_string()
}

pub fn normalize_language(raw: &str) -> String {
    if raw.trim().to_ascii_lowercase().starts_with("en") {
        "en".to_string()
    } else {
        "pt-BR".to_string()
    }
}

/// Configurações persistentes da API local (porta fixa + chave estável),
/// para que ferramentas externas (VS Code, scripts, Open WebUI...) consigam
/// se conectar sempre no mesmo endereço.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiSettings {
    pub port: u16,
    pub api_key: String,
    /// Escuta em 0.0.0.0 para permitir acesso de outros dispositivos da rede local
    #[serde(default)]
    pub allow_lan: bool,
    /// Ao fechar a janela, mantém o Lokal (e o modelo) rodando na bandeja do sistema
    #[serde(default)]
    pub keep_running_in_tray: bool,
    /// Carrega automaticamente o último modelo usado ao abrir o Lokal
    #[serde(default)]
    pub auto_load_last_model: bool,
    #[serde(default)]
    pub last_model_path: Option<String>,
    #[serde(default)]
    pub last_ctx_size: Option<u32>,
    #[serde(default)]
    pub last_gpu_layers: Option<i32>,
    /// Idioma da interface ("pt-BR" ou "en")
    #[serde(default = "default_language")]
    pub language: String,
}

impl Default for ApiSettings {
    fn default() -> Self {
        Self {
            port: DEFAULT_API_PORT,
            api_key: generate_api_key(),
            allow_lan: false,
            keep_running_in_tray: false,
            auto_load_last_model: false,
            last_model_path: None,
            last_ctx_size: None,
            last_gpu_layers: None,
            language: default_language(),
        }
    }
}

pub fn generate_api_key() -> String {
    format!("lokal-{}", Uuid::new_v4().simple())
}

fn settings_path(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("Não foi possível localizar a pasta de dados do app: {e}"))?;
    Ok(base.join(SETTINGS_FILE))
}

fn validate_port(port: u16) -> Result<(), String> {
    if port < 1024 {
        return Err("Escolha uma porta entre 1024 e 65535.".to_string());
    }
    Ok(())
}

/// Carrega as configurações; se não existirem (ou estiverem inválidas),
/// cria uma nova chave e salva para manter estabilidade entre execuções.
pub fn load(app: &AppHandle) -> Result<ApiSettings, String> {
    let path = settings_path(app)?;
    if let Ok(raw) = fs::read_to_string(&path) {
        if let Ok(mut parsed) = serde_json::from_str::<ApiSettings>(&raw) {
            let mut dirty = false;
            if validate_port(parsed.port).is_err() {
                parsed.port = DEFAULT_API_PORT;
                dirty = true;
            }
            if parsed.api_key.trim().is_empty() {
                parsed.api_key = generate_api_key();
                dirty = true;
            }
            if dirty {
                save(app, &parsed)?;
            }
            return Ok(parsed);
        }
    }
    let settings = ApiSettings::default();
    save(app, &settings)?;
    Ok(settings)
}

pub fn save(app: &AppHandle, settings: &ApiSettings) -> Result<(), String> {
    let path = settings_path(app)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Não foi possível criar a pasta de dados: {e}"))?;
    }
    let json = serde_json::to_string_pretty(settings)
        .map_err(|e| format!("Erro ao serializar configurações da API: {e}"))?;
    fs::write(&path, json).map_err(|e| format!("Erro ao salvar configurações da API: {e}"))
}

pub fn set_port(app: &AppHandle, port: u16) -> Result<ApiSettings, String> {
    validate_port(port)?;
    let mut settings = load(app)?;
    settings.port = port;
    save(app, &settings)?;
    Ok(settings)
}

pub fn regenerate_key(app: &AppHandle) -> Result<ApiSettings, String> {
    let mut settings = load(app)?;
    settings.api_key = generate_api_key();
    save(app, &settings)?;
    Ok(settings)
}

pub fn set_allow_lan(app: &AppHandle, allow: bool) -> Result<ApiSettings, String> {
    let mut settings = load(app)?;
    settings.allow_lan = allow;
    save(app, &settings)?;
    Ok(settings)
}

pub fn set_keep_running_in_tray(app: &AppHandle, keep: bool) -> Result<ApiSettings, String> {
    let mut settings = load(app)?;
    settings.keep_running_in_tray = keep;
    save(app, &settings)?;
    Ok(settings)
}

pub fn set_auto_load_last_model(app: &AppHandle, enabled: bool) -> Result<ApiSettings, String> {
    let mut settings = load(app)?;
    settings.auto_load_last_model = enabled;
    save(app, &settings)?;
    Ok(settings)
}

pub fn set_language(app: &AppHandle, language: &str) -> Result<ApiSettings, String> {
    let mut settings = load(app)?;
    settings.language = normalize_language(language);
    save(app, &settings)?;
    Ok(settings)
}

pub fn record_last_model(
    app: &AppHandle,
    model_path: &str,
    ctx_size: u32,
    gpu_layers: i32,
) -> Result<(), String> {
    let mut settings = load(app)?;
    settings.last_model_path = Some(model_path.to_string());
    settings.last_ctx_size = Some(ctx_size);
    settings.last_gpu_layers = Some(gpu_layers);
    save(app, &settings)
}

/// Descobre o IP da máquina na rede local (interface usada para a rota padrão).
/// Um `connect` UDP não envia pacotes; apenas resolve a interface de saída.
pub fn detect_lan_ip() -> Option<String> {
    let socket = std::net::UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("8.8.8.8:80").ok()?;
    let ip = socket.local_addr().ok()?.ip();
    if ip.is_loopback() || ip.is_unspecified() {
        return None;
    }
    Some(ip.to_string())
}

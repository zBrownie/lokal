use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::Path;
use tauri::{AppHandle, Emitter, Manager};

const GITHUB_LATEST_RELEASE_API: &str =
    "https://api.github.com/repos/zBrownie/lokal/releases/latest";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub release_url: String,
    pub release_notes: String,
    pub installer_name: Option<String>,
    pub installer_url: Option<String>,
    pub installer_size: Option<u64>,
    pub sha256_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateProgress {
    pub stage: String, // "checking" | "downloading" | "verifying" | "installing" | "error"
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percent: f64,
    pub message: String,
}

#[derive(Debug, Deserialize)]
struct GhAsset {
    name: String,
    browser_download_url: String,
    size: u64,
}

#[derive(Debug, Deserialize)]
struct GhRelease {
    tag_name: String,
    html_url: String,
    body: Option<String>,
    assets: Vec<GhAsset>,
}

fn parse_semver(raw: &str) -> Option<((u64, u64, u64), bool)> {
    let cleaned = raw.trim().trim_start_matches(['v', 'V']);
    let (core, is_pre) = match cleaned.split_once('-') {
        Some((c, _)) => (c, true),
        None => (cleaned, false),
    };
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next()?.parse::<u64>().ok()?;
    let patch = parts.next()?.parse::<u64>().ok()?;
    Some(((major, minor, patch), is_pre))
}

pub fn is_newer_version(latest: &str, current: &str) -> bool {
    match (parse_semver(latest), parse_semver(current)) {
        (Some((l_core, l_pre)), Some((c_core, c_pre))) => {
            if l_core != c_core {
                l_core > c_core
            } else {
                // Versão estável (sem prerelease) é mais recente que prerelease da mesma versão
                !l_pre && c_pre
            }
        }
        _ => false,
    }
}

fn emit_progress(app: &AppHandle, progress: AppUpdateProgress) {
    let _ = app.emit("app-update-progress", progress);
}

fn build_github_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent(format!("Lokal-Updater/{}", env!("CARGO_PKG_VERSION")))
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|e| format!("Erro ao criar cliente HTTP: {e}"))
}

pub async fn check_for_app_update() -> Result<AppUpdateInfo, String> {
    let client = build_github_client()?;
    let resp = client
        .get(GITHUB_LATEST_RELEASE_API)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("Não foi possível consultar o GitHub Releases: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!(
            "O GitHub respondeu com status {} ao verificar atualizações.",
            resp.status()
        ));
    }

    let release: GhRelease = resp
        .json()
        .await
        .map_err(|e| format!("Erro ao interpretar resposta do GitHub: {e}"))?;

    let current_version = env!("CARGO_PKG_VERSION").to_string();
    let latest_version = release
        .tag_name
        .trim()
        .trim_start_matches(['v', 'V'])
        .to_string();
    let has_update = is_newer_version(&latest_version, &current_version);

    let installer_asset = release
        .assets
        .iter()
        .find(|a| a.name.to_lowercase().ends_with("-setup.exe"))
        .or_else(|| {
            release
                .assets
                .iter()
                .find(|a| a.name.to_lowercase().ends_with(".exe"))
        });

    let sha_asset = release
        .assets
        .iter()
        .find(|a| a.name.eq_ignore_ascii_case("SHA256SUMS.txt"));

    Ok(AppUpdateInfo {
        current_version,
        latest_version,
        has_update,
        release_url: release.html_url,
        release_notes: release.body.unwrap_or_default().trim().to_string(),
        installer_name: installer_asset.map(|a| a.name.clone()),
        installer_url: installer_asset.map(|a| a.browser_download_url.clone()),
        installer_size: installer_asset.map(|a| a.size),
        sha256_url: sha_asset.map(|a| a.browser_download_url.clone()),
    })
}

fn verify_sha256(file_path: &Path, expected_hex: &str) -> Result<(), String> {
    let mut file =
        File::open(file_path).map_err(|e| format!("Erro ao abrir instalador para verificação: {e}"))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = file
            .read(&mut buf)
            .map_err(|e| format!("Erro ao ler instalador para SHA-256: {e}"))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    let digest = hasher.finalize();
    let actual: String = digest.iter().map(|b| format!("{b:02x}")).collect();
    if !actual.eq_ignore_ascii_case(expected_hex.trim()) {
        return Err(format!(
            "Falha na verificação de integridade (SHA-256 diferente do publicado na release)."
        ));
    }
    Ok(())
}

pub async fn download_and_install_app_update(app: &AppHandle) -> Result<(), String> {
    emit_progress(
        app,
        AppUpdateProgress {
            stage: "checking".to_string(),
            downloaded_bytes: 0,
            total_bytes: 0,
            percent: 0.0,
            message: "Verificando release mais recente no GitHub...".to_string(),
        },
    );

    let info = check_for_app_update().await?;
    if !info.has_update {
        return Err(format!(
            "Você já está na versão mais recente (v{}).",
            info.current_version
        ));
    }

    let installer_url = info
        .installer_url
        .ok_or_else(|| "Nenhum instalador .exe encontrado nesta release do GitHub.".to_string())?;
    let installer_name = info
        .installer_name
        .unwrap_or_else(|| format!("Lokal_{}_x64-setup.exe", info.latest_version));

    let updates_dir = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("Não foi possível localizar a pasta de dados do app: {e}"))?
        .join("updates");
    fs::create_dir_all(&updates_dir)
        .map_err(|e| format!("Erro ao criar pasta de atualizações: {e}"))?;

    let target_path = updates_dir.join(&installer_name);

    let dl_client = reqwest::Client::builder()
        .user_agent(format!("Lokal-Updater/{}", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| format!("Erro ao criar cliente de download: {e}"))?;

    let resp = dl_client
        .get(&installer_url)
        .send()
        .await
        .map_err(|e| format!("Erro ao baixar instalador: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!(
            "Falha ao baixar instalador (HTTP {}).",
            resp.status()
        ));
    }

    let total_bytes = resp
        .content_length()
        .or(info.installer_size)
        .unwrap_or(0);
    let mut file =
        File::create(&target_path).map_err(|e| format!("Erro ao criar arquivo temporário: {e}"))?;
    let mut stream = resp.bytes_stream();
    let mut downloaded: u64 = 0;
    let mut last_emit = std::time::Instant::now();

    while let Some(chunk) = stream.next().await {
        let bytes = chunk.map_err(|e| format!("Erro durante download da atualização: {e}"))?;
        file.write_all(&bytes)
            .map_err(|e| format!("Erro ao gravar instalador: {e}"))?;
        downloaded += bytes.len() as u64;

        if last_emit.elapsed() >= std::time::Duration::from_millis(120) {
            let percent = if total_bytes > 0 {
                (downloaded as f64 / total_bytes as f64) * 100.0
            } else {
                0.0
            };
            emit_progress(
                app,
                AppUpdateProgress {
                    stage: "downloading".to_string(),
                    downloaded_bytes: downloaded,
                    total_bytes,
                    percent,
                    message: format!("Baixando Lokal v{}...", info.latest_version),
                },
            );
            last_emit = std::time::Instant::now();
        }
    }
    drop(file);

    if let Some(sha_url) = info.sha256_url {
        emit_progress(
            app,
            AppUpdateProgress {
                stage: "verifying".to_string(),
                downloaded_bytes: downloaded,
                total_bytes: downloaded,
                percent: 100.0,
                message: "Verificando integridade (SHA-256)...".to_string(),
            },
        );
        if let Ok(sha_resp) = dl_client.get(&sha_url).send().await {
            if sha_resp.status().is_success() {
                if let Ok(sums_text) = sha_resp.text().await {
                    if let Some(expected_line) = sums_text
                        .lines()
                        .find(|l| l.contains(&installer_name))
                    {
                        if let Some(expected_hash) = expected_line.split_whitespace().next() {
                            verify_sha256(&target_path, expected_hash)?;
                        }
                    }
                }
            }
        }
    }

    emit_progress(
        app,
        AppUpdateProgress {
            stage: "installing".to_string(),
            downloaded_bytes: downloaded,
            total_bytes: downloaded,
            percent: 100.0,
            message: format!("Abrindo instalador da versão v{}...", info.latest_version),
        },
    );

    if let Some(state) = app.try_state::<crate::engine::EngineState>() {
        state.stop_server_blocking();
    }
    if let Some(term) = app.try_state::<crate::terminal::TerminalState>() {
        term.stop_blocking();
    }

    std::process::Command::new(&target_path)
        .spawn()
        .map_err(|e| format!("Não foi possível abrir o instalador: {e}"))?;

    let app_clone = app.clone();
    tokio::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(350)).await;
        app_clone.exit(0);
    });

    Ok(())
}

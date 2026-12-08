use crate::hardware::HardwareProfile;
use crate::planner::{evaluate_model_fit, ModelFitReport};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use sysinfo::Disks;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::{watch, Mutex};

const DISK_SAFETY_MARGIN_BYTES: u64 = 512 * 1024 * 1024; // 512 MB livres extras

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum DownloadControl {
    Running,
    Pause,
    Cancel,
}

#[derive(Clone)]
pub struct DownloadManager {
    active: Arc<Mutex<HashMap<String, watch::Sender<DownloadControl>>>>,
}

impl DownloadManager {
    pub fn new() -> Self {
        Self {
            active: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub async fn is_active(&self, model_id: &str) -> bool {
        self.active.lock().await.contains_key(model_id)
    }

    pub async fn pause(&self, model_id: &str) -> bool {
        if let Some(tx) = self.active.lock().await.get(model_id) {
            let _ = tx.send(DownloadControl::Pause);
            return true;
        }
        false
    }

    pub async fn cancel(&self, model_id: &str) -> bool {
        if let Some(tx) = self.active.lock().await.get(model_id) {
            let _ = tx.send(DownloadControl::Cancel);
            return true;
        }
        false
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogModelItem {
    pub id: String,
    pub name: String,
    pub subtitle: String,
    pub description: String,
    pub category: String, // "diario" | "equilibrado" | "avancado" | "codigo" | "visao"
    pub category_label: String,
    pub repo_id: String,
    pub file_name: String,
    pub download_url: String,
    pub size_bytes: u64,
    pub size_gb: f64,
    pub supports_vision: bool,
    pub mmproj_file_name: Option<String>,
    pub mmproj_download_url: Option<String>,
    pub mmproj_size_bytes: Option<u64>,
    pub mmproj_installed: bool,
    pub recommended: bool,
    pub fit: ModelFitReport,
    pub installed: bool,
    pub local_path: Option<String>,
    pub partial_bytes: u64,
    pub downloading: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledModelItem {
    pub id: String,
    pub name: String,
    pub file_name: String,
    pub path: String,
    pub size_bytes: u64,
    pub size_gb: f64,
    pub source: String, // "catalog" | "huggingface" | "imported"
    pub managed: bool,
    pub supports_vision: bool,
    pub mmproj_path: Option<String>,
    pub fit: ModelFitReport,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageInfo {
    pub models_dir: String,
    pub available_bytes: u64,
    pub available_gb: f64,
    pub total_bytes: u64,
    pub total_gb: f64,
    pub used_by_models_bytes: u64,
    pub used_by_models_gb: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelsOverview {
    pub catalog: Vec<CatalogModelItem>,
    pub installed: Vec<InstalledModelItem>,
    pub storage: StorageInfo,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelDownloadRequest {
    pub model_id: String,
    pub display_name: String,
    pub file_name: String,
    pub download_url: String,
    pub expected_size_bytes: Option<u64>,
    pub mmproj_file_name: Option<String>,
    pub mmproj_download_url: Option<String>,
    pub mmproj_expected_size_bytes: Option<u64>,
    pub source: String, // "catalog" | "huggingface"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelDownloadProgress {
    pub model_id: String,
    pub stage: String, // "starting" | "downloading" | "paused" | "cancelled" | "done" | "error"
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percent: f64,
    pub speed_bytes_per_sec: f64,
    pub eta_seconds: Option<u64>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HfRepoSummary {
    pub repo_id: String,
    pub downloads: u64,
    pub likes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HfGgufFile {
    pub repo_id: String,
    pub file_name: String,
    pub download_url: String,
    pub size_bytes: u64,
    pub size_gb: f64,
    pub fit: ModelFitReport,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct ModelsRegistry {
    entries: Vec<RegistryEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct RegistryEntry {
    id: String,
    name: String,
    file_name: String,
    path: String,
    source: String,
    managed: bool,
}

struct CuratedSpec {
    id: &'static str,
    name: &'static str,
    subtitle: &'static str,
    description: &'static str,
    category: &'static str,
    category_label: &'static str,
    repo_id: &'static str,
    file_name: &'static str,
    size_bytes: u64,
    mmproj_remote_file: Option<&'static str>,
    mmproj_local_file: Option<&'static str>,
    mmproj_size_bytes: u64,
}

const CURATED_CATALOG: &[CuratedSpec] = &[
    CuratedSpec {
        id: "qwen3-1.7b",
        name: "Qwen 3 Mini",
        subtitle: "Ultra-leve · 1.7B",
        description: "Respostas instantâneas em praticamente qualquer computador, ideal para anotações e perguntas rápidas.",
        category: "diario",
        category_label: "Uso diário",
        repo_id: "unsloth/Qwen3-1.7B-GGUF",
        file_name: "Qwen3-1.7B-Q4_K_M.gguf",
        size_bytes: 1_107_409_472,
        mmproj_remote_file: None,
        mmproj_local_file: None,
        mmproj_size_bytes: 0,
    },
    CuratedSpec {
        id: "llama32-3b",
        name: "Llama 3.2 Rápido",
        subtitle: "Leve e ágil · 3B",
        description: "Modelo da Meta leve e direto ao ponto para conversas do dia a dia e resumos curtos.",
        category: "diario",
        category_label: "Uso diário",
        repo_id: "bartowski/Llama-3.2-3B-Instruct-GGUF",
        file_name: "Llama-3.2-3B-Instruct-Q4_K_M.gguf",
        size_bytes: 2_019_377_696,
        mmproj_remote_file: None,
        mmproj_local_file: None,
        mmproj_size_bytes: 0,
    },
    CuratedSpec {
        id: "qwen3-4b",
        name: "Qwen 3 Compacto",
        subtitle: "Rápido e inteligente · 4B",
        description: "Excelente português e raciocínio surpreendente ocupando pouco espaço e pouca memória.",
        category: "diario",
        category_label: "Uso diário",
        repo_id: "unsloth/Qwen3-4B-GGUF",
        file_name: "Qwen3-4B-Q4_K_M.gguf",
        size_bytes: 2_497_281_312,
        mmproj_remote_file: None,
        mmproj_local_file: None,
        mmproj_size_bytes: 0,
    },
    CuratedSpec {
        id: "gemma3-4b-vision",
        name: "Gemma 3 Visão Rápido",
        subtitle: "Lê imagens e prints · 4B",
        description: "Modelo multimodal leve do Google: analisa fotos, prints de tela, recibos e gráficos com rapidez.",
        category: "visao",
        category_label: "Visão",
        repo_id: "unsloth/gemma-3-4b-it-GGUF",
        file_name: "gemma-3-4b-it-Q4_K_M.gguf",
        size_bytes: 2_489_894_016,
        mmproj_remote_file: Some("mmproj-F16.gguf"),
        mmproj_local_file: Some("gemma-3-4b-it-Q4_K_M.mmproj.gguf"),
        mmproj_size_bytes: 851_251_328,
    },
    CuratedSpec {
        id: "qwen25-vl-7b",
        name: "Qwen 2.5 Visão & OCR",
        subtitle: "Excelente em imagens e textos · 7B",
        description: "Especialista em ler imagens, extrair texto de documentos escaneados (OCR), tabelas e capturas de tela.",
        category: "visao",
        category_label: "Visão",
        repo_id: "unsloth/Qwen2.5-VL-7B-Instruct-GGUF",
        file_name: "Qwen2.5-VL-7B-Instruct-Q4_K_M.gguf",
        size_bytes: 4_683_072_384,
        mmproj_remote_file: Some("mmproj-F16.gguf"),
        mmproj_local_file: Some("Qwen2.5-VL-7B-Instruct-Q4_K_M.mmproj.gguf"),
        mmproj_size_bytes: 1_354_163_040,
    },
    CuratedSpec {
        id: "qwen3-8b",
        name: "Qwen 3 Equilibrado",
        subtitle: "Melhor custo-benefício · 8B",
        description: "Ótimo equilíbrio entre velocidade e qualidade para textos, estudos, ideias e raciocínio.",
        category: "equilibrado",
        category_label: "Equilibrado",
        repo_id: "unsloth/Qwen3-8B-GGUF",
        file_name: "Qwen3-8B-Q4_K_M.gguf",
        size_bytes: 5_027_784_512,
        mmproj_remote_file: None,
        mmproj_local_file: None,
        mmproj_size_bytes: 0,
    },
    CuratedSpec {
        id: "qwen25-coder-7b",
        name: "Qwen 2.5 Programação",
        subtitle: "Especialista em código · 7B",
        description: "Focado em escrever, explicar, revisar e corrigir código em diversas linguagens.",
        category: "codigo",
        category_label: "Programação",
        repo_id: "Qwen/Qwen2.5-Coder-7B-Instruct-GGUF",
        file_name: "qwen2.5-coder-7b-instruct-q4_k_m.gguf",
        size_bytes: 4_683_073_536,
        mmproj_remote_file: None,
        mmproj_local_file: None,
        mmproj_size_bytes: 0,
    },
    CuratedSpec {
        id: "gemma3-12b",
        name: "Gemma 3 Escrita & Visão",
        subtitle: "Redação natural + Imagens · 12B",
        description: "Modelo multimodal do Google com excelente português, redação, tradução e compreensão de imagens.",
        category: "visao",
        category_label: "Visão & Avançado",
        repo_id: "unsloth/gemma-3-12b-it-GGUF",
        file_name: "gemma-3-12b-it-Q4_K_M.gguf",
        size_bytes: 7_300_778_336,
        mmproj_remote_file: Some("mmproj-F16.gguf"),
        mmproj_local_file: Some("gemma-3-12b-it-Q4_K_M.mmproj.gguf"),
        mmproj_size_bytes: 854_200_448,
    },
    CuratedSpec {
        id: "qwen3-14b",
        name: "Qwen 3 Avançado",
        subtitle: "Alta inteligência · 14B",
        description: "Para análises profundas, tarefas complexas e respostas muito detalhadas em GPUs de 12–16 GB+.",
        category: "avancado",
        category_label: "Avançado",
        repo_id: "unsloth/Qwen3-14B-GGUF",
        file_name: "Qwen3-14B-Q4_K_M.gguf",
        size_bytes: 9_001_753_984,
        mmproj_remote_file: None,
        mmproj_local_file: None,
        mmproj_size_bytes: 0,
    },
];

pub fn is_mmproj_filename(name: &str) -> bool {
    let lower = name.to_lowercase();
    lower.ends_with(".mmproj.gguf") || (lower.contains("mmproj") && lower.ends_with(".gguf"))
}

pub fn find_paired_mmproj(model_path: &Path) -> Option<PathBuf> {
    let parent = model_path.parent()?;
    let stem = model_path.file_stem()?.to_string_lossy();

    // 1) Padrão gerenciado do Lokal: <stem>.mmproj.gguf
    let paired = parent.join(format!("{stem}.mmproj.gguf"));
    if paired.exists() && paired.is_file() {
        return Some(paired);
    }

    // 2) Fallback para pastas externas (ex: usuário importou um GGUF junto com mmproj-F16.gguf)
    if let Ok(entries) = fs::read_dir(parent) {
        let mut candidates: Vec<PathBuf> = entries
            .flatten()
            .map(|e| e.path())
            .filter(|p| {
                p.is_file()
                    && p.file_name()
                        .map(|n| {
                            let l = n.to_string_lossy().to_lowercase();
                            l.starts_with("mmproj") && l.ends_with(".gguf")
                        })
                        .unwrap_or(false)
            })
            .collect();
        if candidates.len() == 1 {
            return candidates.pop();
        }
    }

    None
}

fn bytes_to_gb(bytes: u64) -> f64 {
    ((bytes as f64 / (1024.0 * 1024.0 * 1024.0)) * 100.0).round() / 100.0
}

pub fn models_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("Não foi possível localizar a pasta de dados do app: {e}"))?;
    let dir = base.join("models");
    fs::create_dir_all(&dir).map_err(|e| format!("Falha ao criar pasta de modelos: {e}"))?;
    Ok(dir)
}

fn registry_path(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("Não foi possível localizar a pasta de dados do app: {e}"))?;
    fs::create_dir_all(&base).map_err(|e| format!("Falha ao criar pasta de dados: {e}"))?;
    Ok(base.join("models-registry.json"))
}

fn read_registry(app: &AppHandle) -> ModelsRegistry {
    let Ok(path) = registry_path(app) else {
        return ModelsRegistry::default();
    };
    let Ok(content) = fs::read_to_string(path) else {
        return ModelsRegistry::default();
    };
    serde_json::from_str(&content).unwrap_or_default()
}

fn save_registry(app: &AppHandle, registry: &ModelsRegistry) -> Result<(), String> {
    let path = registry_path(app)?;
    let json = serde_json::to_string_pretty(registry)
        .map_err(|e| format!("Erro ao serializar registro de modelos: {e}"))?;
    fs::write(path, json).map_err(|e| format!("Erro ao salvar registro de modelos: {e}"))
}

fn sanitize_file_name(name: &str) -> String {
    let base = Path::new(name)
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "modelo.gguf".to_string());
    let cleaned: String = base
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    if cleaned.to_lowercase().ends_with(".gguf") {
        cleaned
    } else {
        format!("{cleaned}.gguf")
    }
}

pub fn get_storage_info(app: &AppHandle) -> Result<StorageInfo, String> {
    let dir = models_dir(app)?;
    let dir_str = dir.to_string_lossy().to_string();
    let dir_lower = dir_str.to_lowercase();

    let disks = Disks::new_with_refreshed_list();
    let mut best_match: Option<(usize, u64, u64)> = None;

    for disk in disks.list() {
        let mount = disk.mount_point().to_string_lossy().to_lowercase();
        if dir_lower.starts_with(&mount) {
            let len = mount.len();
            if best_match.map(|(l, _, _)| len > l).unwrap_or(true) {
                best_match = Some((len, disk.available_space(), disk.total_space()));
            }
        }
    }

    let (available_bytes, total_bytes) = best_match
        .map(|(_, avail, total)| (avail, total))
        .unwrap_or((0, 0));

    let mut used_by_models_bytes = 0u64;
    if let Ok(entries) = fs::read_dir(&dir) {
        for entry in entries.flatten() {
            if let Ok(meta) = entry.metadata() {
                if meta.is_file() {
                    used_by_models_bytes += meta.len();
                }
            }
        }
    }

    Ok(StorageInfo {
        models_dir: dir_str,
        available_bytes,
        available_gb: bytes_to_gb(available_bytes),
        total_bytes,
        total_gb: bytes_to_gb(total_bytes),
        used_by_models_bytes,
        used_by_models_gb: bytes_to_gb(used_by_models_bytes),
    })
}

fn is_recommended_for_hw(spec: &CuratedSpec, hw: &HardwareProfile, fit: &ModelFitReport) -> bool {
    if fit.status != "fast" && fit.status != "hybrid" {
        return false;
    }

    let vram = hw
        .primary_gpu
        .as_ref()
        .filter(|g| g.dedicated)
        .map(|g| g.vram_gb)
        .unwrap_or(0.0);

    if vram >= 12.0 {
        // GPUs fortes (como RX 9060 XT 16 GB): destaca 8B, Visão 12B e Avançado 14B
        matches!(spec.id, "qwen3-8b" | "gemma3-12b" | "qwen3-14b" | "qwen25-vl-7b")
    } else if vram >= 7.5 {
        matches!(spec.id, "qwen3-4b" | "qwen3-8b" | "qwen25-vl-7b" | "gemma3-4b-vision")
    } else if vram >= 3.5 || hw.total_ram_gb >= 15.0 {
        matches!(spec.id, "qwen3-1.7b" | "gemma3-4b-vision" | "qwen3-4b")
    } else {
        matches!(spec.id, "qwen3-1.7b" | "llama32-3b")
    }
}

pub async fn get_models_overview(
    app: &AppHandle,
    downloads: &DownloadManager,
    hw: &HardwareProfile,
) -> Result<ModelsOverview, String> {
    let dir = models_dir(app)?;
    let registry = read_registry(app);
    let storage = get_storage_info(app)?;

    let mut catalog = Vec::with_capacity(CURATED_CATALOG.len());
    let mut catalog_files: HashMap<String, &CuratedSpec> = HashMap::new();

    for spec in CURATED_CATALOG {
        catalog_files.insert(spec.file_name.to_lowercase(), spec);

        let final_path = dir.join(spec.file_name);
        let part_path = dir.join(format!("{}.part", spec.file_name));

        let supports_vision = spec.mmproj_local_file.is_some();
        let mmproj_path = spec.mmproj_local_file.map(|f| dir.join(f));
        let mmproj_part_path = spec
            .mmproj_local_file
            .map(|f| dir.join(format!("{f}.part")));

        let main_installed = final_path.exists();
        let mmproj_installed = mmproj_path.as_ref().map(|p| p.exists()).unwrap_or(true);
        let installed = main_installed && mmproj_installed;

        let mut partial_bytes = 0u64;
        if !main_installed && part_path.exists() {
            partial_bytes += fs::metadata(&part_path).map(|m| m.len()).unwrap_or(0);
        } else if main_installed && !mmproj_installed {
            partial_bytes += spec.size_bytes;
        }
        if !mmproj_installed {
            if let Some(mp_part) = &mmproj_part_path {
                if mp_part.exists() {
                    partial_bytes += fs::metadata(mp_part).map(|m| m.len()).unwrap_or(0);
                }
            }
        }

        let total_size_bytes = spec.size_bytes + spec.mmproj_size_bytes;
        let fit = evaluate_model_fit(hw, total_size_bytes);
        let recommended = is_recommended_for_hw(spec, hw, &fit);
        let downloading = downloads.is_active(spec.id).await;

        let download_url = format!(
            "https://huggingface.co/{}/resolve/main/{}",
            spec.repo_id, spec.file_name
        );
        let mmproj_download_url = spec
            .mmproj_remote_file
            .map(|rf| format!("https://huggingface.co/{}/resolve/main/{rf}", spec.repo_id));

        catalog.push(CatalogModelItem {
            id: spec.id.to_string(),
            name: spec.name.to_string(),
            subtitle: spec.subtitle.to_string(),
            description: spec.description.to_string(),
            category: spec.category.to_string(),
            category_label: spec.category_label.to_string(),
            repo_id: spec.repo_id.to_string(),
            file_name: spec.file_name.to_string(),
            download_url,
            size_bytes: total_size_bytes,
            size_gb: bytes_to_gb(total_size_bytes),
            supports_vision,
            mmproj_file_name: spec.mmproj_local_file.map(|s| s.to_string()),
            mmproj_download_url,
            mmproj_size_bytes: if spec.mmproj_size_bytes > 0 {
                Some(spec.mmproj_size_bytes)
            } else {
                None
            },
            mmproj_installed,
            recommended,
            fit,
            installed,
            local_path: if main_installed {
                Some(final_path.to_string_lossy().to_string())
            } else {
                None
            },
            partial_bytes,
            downloading,
        });
    }

    // Monta lista de modelos instalados (arquivos em models_dir + importados no registro)
    let mut installed = Vec::new();
    let mut seen_paths: HashMap<String, bool> = HashMap::new();

    // 1) Arquivos .gguf na pasta gerenciada do app
    if let Ok(entries) = fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let Some(file_name) = path.file_name().map(|n| n.to_string_lossy().to_string()) else {
                continue;
            };
            if !file_name.to_lowercase().ends_with(".gguf") || is_mmproj_filename(&file_name) {
                continue;
            }
            let paired_mmproj = find_paired_mmproj(&path);
            let mmproj_size = paired_mmproj
                .as_ref()
                .and_then(|p| fs::metadata(p).ok())
                .map(|m| m.len())
                .unwrap_or(0);
            let size_bytes = entry.metadata().map(|m| m.len()).unwrap_or(0) + mmproj_size;
            let path_str = path.to_string_lossy().to_string();
            seen_paths.insert(path_str.to_lowercase(), true);

            let (id, name, source) = if let Some(spec) = catalog_files.get(&file_name.to_lowercase()) {
                (
                    spec.id.to_string(),
                    spec.name.to_string(),
                    "catalog".to_string(),
                )
            } else if let Some(reg) = registry
                .entries
                .iter()
                .find(|e| e.path.eq_ignore_ascii_case(&path_str))
            {
                (reg.id.clone(), reg.name.clone(), reg.source.clone())
            } else {
                let clean_name = file_name
                    .trim_end_matches(".gguf")
                    .replace(['-', '_'], " ");
                (
                    format!("local-{}", file_name.to_lowercase()),
                    clean_name,
                    "huggingface".to_string(),
                )
            };

            installed.push(InstalledModelItem {
                id,
                name,
                file_name,
                path: path_str,
                size_bytes,
                size_gb: bytes_to_gb(size_bytes),
                source,
                managed: true,
                supports_vision: paired_mmproj.is_some(),
                mmproj_path: paired_mmproj.map(|p| p.to_string_lossy().to_string()),
                fit: evaluate_model_fit(hw, size_bytes),
            });
        }
    }

    // 2) Modelos externos importados pelo usuário
    for reg in &registry.entries {
        if reg.managed || seen_paths.contains_key(&reg.path.to_lowercase()) {
            continue;
        }
        let path = Path::new(&reg.path);
        if !path.exists() {
            continue;
        }
        let paired_mmproj = find_paired_mmproj(path);
        let mmproj_size = paired_mmproj
            .as_ref()
            .and_then(|p| fs::metadata(p).ok())
            .map(|m| m.len())
            .unwrap_or(0);
        let size_bytes = fs::metadata(path).map(|m| m.len()).unwrap_or(0) + mmproj_size;
        seen_paths.insert(reg.path.to_lowercase(), true);

        installed.push(InstalledModelItem {
            id: reg.id.clone(),
            name: reg.name.clone(),
            file_name: reg.file_name.clone(),
            path: reg.path.clone(),
            size_bytes,
            size_gb: bytes_to_gb(size_bytes),
            source: reg.source.clone(),
            managed: false,
            supports_vision: paired_mmproj.is_some(),
            mmproj_path: paired_mmproj.map(|p| p.to_string_lossy().to_string()),
            fit: evaluate_model_fit(hw, size_bytes),
        });
    }

    installed.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));

    Ok(ModelsOverview {
        catalog,
        installed,
        storage,
    })
}

pub fn register_imported_model(app: &AppHandle, model_path: &str) -> Result<(), String> {
    let path = Path::new(model_path);
    if !path.exists() || !path.is_file() {
        return Err("O arquivo selecionado não foi encontrado.".to_string());
    }
    let file_name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .ok_or_else(|| "Nome de arquivo inválido.".to_string())?;
    if !file_name.to_lowercase().ends_with(".gguf") {
        return Err("Selecione um arquivo no formato .gguf.".to_string());
    }

    let mut registry = read_registry(app);
    if registry
        .entries
        .iter()
        .any(|e| e.path.eq_ignore_ascii_case(model_path))
    {
        return Ok(());
    }

    let display_name = file_name
        .trim_end_matches(".gguf")
        .trim_end_matches(".GGUF")
        .replace(['-', '_'], " ");

    registry.entries.push(RegistryEntry {
        id: format!("import-{}", uuid::Uuid::new_v4()),
        name: display_name,
        file_name,
        path: model_path.to_string(),
        source: "imported".to_string(),
        managed: false,
    });

    save_registry(app, &registry)
}

pub fn delete_installed_model(app: &AppHandle, model_path: &str) -> Result<(), String> {
    let dir = models_dir(app)?;
    let target = Path::new(model_path);

    // Só apaga do disco se o arquivo pertencer à pasta gerenciada do app
    let is_inside_managed_dir = target
        .parent()
        .map(|p| p.to_string_lossy().eq_ignore_ascii_case(&dir.to_string_lossy()))
        .unwrap_or(false);

    if is_inside_managed_dir && target.exists() {
        if let Some(paired) = find_paired_mmproj(target) {
            let _ = fs::remove_file(paired);
        }
        fs::remove_file(target)
            .map_err(|e| format!("Não foi possível apagar o arquivo do modelo: {e}"))?;
    }

    let mut registry = read_registry(app);
    registry
        .entries
        .retain(|e| !e.path.eq_ignore_ascii_case(model_path));
    save_registry(app, &registry)?;

    Ok(())
}

pub async fn cancel_or_cleanup_download(
    app: &AppHandle,
    downloads: &DownloadManager,
    model_id: &str,
    file_name: &str,
) -> Result<(), String> {
    let was_active = downloads.cancel(model_id).await;
    if !was_active {
        let dir = models_dir(app)?;
        let safe_name = sanitize_file_name(file_name);
        let part_path = dir.join(format!("{safe_name}.part"));
        if part_path.exists() {
            let _ = fs::remove_file(&part_path);
        }
        let stem = Path::new(&safe_name)
            .file_stem()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_default();
        if !stem.is_empty() {
            let mmproj_part = dir.join(format!("{stem}.mmproj.gguf.part"));
            if mmproj_part.exists() {
                let _ = fs::remove_file(&mmproj_part);
            }
        }
        emit_model_progress(
            app,
            ModelDownloadProgress {
                model_id: model_id.to_string(),
                stage: "cancelled".to_string(),
                downloaded_bytes: 0,
                total_bytes: 0,
                percent: 0.0,
                speed_bytes_per_sec: 0.0,
                eta_seconds: None,
                message: "Download cancelado e arquivos temporários removidos.".to_string(),
            },
        );
    }
    Ok(())
}

fn emit_model_progress(app: &AppHandle, progress: ModelDownloadProgress) {
    let _ = app.emit("model-download-progress", progress);
}

enum SingleDownloadOutcome {
    Done(u64),
    Paused,
    Cancelled,
}

async fn download_single_file_resumable(
    app: &AppHandle,
    client: &reqwest::Client,
    rx: &mut watch::Receiver<DownloadControl>,
    model_id: &str,
    label: &str,
    url: &str,
    final_path: &Path,
    expected_file_size: u64,
    progress_offset: u64,
    grand_total: u64,
) -> Result<SingleDownloadOutcome, String> {
    if final_path.exists() {
        let len = fs::metadata(final_path).map(|m| m.len()).unwrap_or(expected_file_size);
        return Ok(SingleDownloadOutcome::Done(len));
    }

    let part_path = PathBuf::from(format!("{}.part", final_path.to_string_lossy()));
    let mut existing_bytes = if part_path.exists() {
        fs::metadata(&part_path).map(|m| m.len()).unwrap_or(0)
    } else {
        0
    };

    let mut request_builder = client.get(url);
    if existing_bytes > 0 {
        request_builder = request_builder.header("Range", format!("bytes={existing_bytes}-"));
    }

    let mut resp = request_builder
        .send()
        .await
        .map_err(|e| format!("Erro de conexão ao baixar {label}: {e}"))?;

    if resp.status().as_u16() == 416 && existing_bytes > 0 {
        let _ = fs::remove_file(&part_path);
        existing_bytes = 0;
        resp = client
            .get(url)
            .send()
            .await
            .map_err(|e| format!("Erro de conexão ao reiniciar download de {label}: {e}"))?;
    }

    let resp = resp
        .error_for_status()
        .map_err(|e| format!("O servidor recusou o download de {label}: {e}"))?;

    let is_partial = resp.status().as_u16() == 206;
    let content_len = resp.content_length().unwrap_or(0);

    let file_total = if is_partial && content_len > 0 {
        existing_bytes + content_len
    } else if content_len > 0 {
        content_len
    } else {
        expected_file_size
    };

    if !is_partial && existing_bytes > 0 {
        existing_bytes = 0;
    }

    let effective_grand_total = grand_total.max(progress_offset + file_total);

    if file_total > existing_bytes {
        let remaining = file_total - existing_bytes;
        let storage = get_storage_info(app)?;
        if storage.available_bytes > 0
            && storage.available_bytes < remaining.saturating_add(DISK_SAFETY_MARGIN_BYTES)
        {
            return Err(format!(
                "Espaço insuficiente em disco. Precisamos de {:.1} GB livres, mas há {:.1} GB disponíveis.",
                bytes_to_gb(remaining + DISK_SAFETY_MARGIN_BYTES),
                storage.available_gb
            ));
        }
    }

    let mut file = if is_partial && existing_bytes > 0 {
        OpenOptions::new()
            .create(true)
            .append(true)
            .open(&part_path)
            .map_err(|e| format!("Erro ao abrir arquivo parcial: {e}"))?
    } else {
        OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .open(&part_path)
            .map_err(|e| format!("Erro ao criar arquivo de download: {e}"))?
    };

    let mut downloaded = existing_bytes;
    let mut stream = resp.bytes_stream();
    let started_at = std::time::Instant::now();
    let started_bytes = downloaded;
    let mut last_emit = std::time::Instant::now();

    loop {
        let control = *rx.borrow();
        if control == DownloadControl::Pause {
            let _ = file.flush();
            let combined = progress_offset + downloaded;
            let percent = if effective_grand_total > 0 {
                ((combined as f64 / effective_grand_total as f64) * 100.0).min(100.0)
            } else {
                0.0
            };
            emit_model_progress(
                app,
                ModelDownloadProgress {
                    model_id: model_id.to_string(),
                    stage: "paused".to_string(),
                    downloaded_bytes: combined,
                    total_bytes: effective_grand_total,
                    percent,
                    speed_bytes_per_sec: 0.0,
                    eta_seconds: None,
                    message: "Download pausado. Você pode retomar quando quiser.".to_string(),
                },
            );
            return Ok(SingleDownloadOutcome::Paused);
        }
        if control == DownloadControl::Cancel {
            drop(file);
            let _ = fs::remove_file(&part_path);
            emit_model_progress(
                app,
                ModelDownloadProgress {
                    model_id: model_id.to_string(),
                    stage: "cancelled".to_string(),
                    downloaded_bytes: 0,
                    total_bytes: effective_grand_total,
                    percent: 0.0,
                    speed_bytes_per_sec: 0.0,
                    eta_seconds: None,
                    message: "Download cancelado.".to_string(),
                },
            );
            return Ok(SingleDownloadOutcome::Cancelled);
        }

        let next_chunk = tokio::select! {
            _ = rx.changed() => continue,
            chunk = stream.next() => chunk,
        };

        let Some(chunk_res) = next_chunk else {
            break;
        };

        let bytes = chunk_res
            .map_err(|e| format!("Conexão interrompida (você pode clicar em Retomar): {e}"))?;
        file.write_all(&bytes)
            .map_err(|e| format!("Erro ao gravar arquivo no disco: {e}"))?;
        downloaded += bytes.len() as u64;

        if last_emit.elapsed().as_millis() >= 150 || (file_total > 0 && downloaded >= file_total) {
            let elapsed = started_at.elapsed().as_secs_f64().max(0.1);
            let speed = (downloaded.saturating_sub(started_bytes)) as f64 / elapsed;
            let combined = progress_offset + downloaded;
            let percent = if effective_grand_total > 0 {
                ((combined as f64 / effective_grand_total as f64) * 100.0).min(100.0)
            } else {
                0.0
            };
            let eta_seconds = if effective_grand_total > combined && speed > 1024.0 {
                Some(((effective_grand_total - combined) as f64 / speed).round() as u64)
            } else {
                None
            };

            emit_model_progress(
                app,
                ModelDownloadProgress {
                    model_id: model_id.to_string(),
                    stage: "downloading".to_string(),
                    downloaded_bytes: combined,
                    total_bytes: effective_grand_total,
                    percent,
                    speed_bytes_per_sec: speed,
                    eta_seconds,
                    message: format!("Baixando {label}..."),
                },
            );
            last_emit = std::time::Instant::now();
        }
    }

    file.flush()
        .map_err(|e| format!("Erro ao finalizar gravação de {label}: {e}"))?;
    drop(file);

    fs::rename(&part_path, final_path)
        .map_err(|e| format!("Erro ao finalizar arquivo de {label}: {e}"))?;

    Ok(SingleDownloadOutcome::Done(downloaded))
}

pub async fn download_model(
    app: &AppHandle,
    downloads: &DownloadManager,
    req: ModelDownloadRequest,
) -> Result<String, String> {
    let (tx, mut rx) = watch::channel(DownloadControl::Running);
    {
        let mut guard = downloads.active.lock().await;
        if guard.contains_key(&req.model_id) {
            return Err("Este modelo já está sendo baixado.".to_string());
        }
        guard.insert(req.model_id.clone(), tx);
    }

    let result = async {
        let dir = models_dir(app)?;
        let safe_name = sanitize_file_name(&req.file_name);
        let final_path = dir.join(&safe_name);

        let mmproj_spec = match (&req.mmproj_file_name, &req.mmproj_download_url) {
            (Some(name), Some(url)) if !name.trim().is_empty() && !url.trim().is_empty() => {
                let safe_mp = sanitize_file_name(name);
                Some((dir.join(&safe_mp), url.clone(), req.mmproj_expected_size_bytes.unwrap_or(0)))
            }
            _ => None,
        };

        let main_expected = req.expected_size_bytes.unwrap_or(0);
        let mmproj_expected = mmproj_spec.as_ref().map(|(_, _, sz)| *sz).unwrap_or(0);
        let grand_total = main_expected + mmproj_expected;

        if final_path.exists()
            && mmproj_spec
                .as_ref()
                .map(|(p, _, _)| p.exists())
                .unwrap_or(true)
        {
            return Ok(final_path.to_string_lossy().to_string());
        }

        // Checagem prévia de espaço livre
        if grand_total > 0 {
            let mut already = 0u64;
            if final_path.exists() {
                already += fs::metadata(&final_path).map(|m| m.len()).unwrap_or(0);
            } else {
                let p = PathBuf::from(format!("{}.part", final_path.to_string_lossy()));
                if p.exists() {
                    already += fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
                }
            }
            if let Some((mp_path, _, _)) = &mmproj_spec {
                if mp_path.exists() {
                    already += fs::metadata(mp_path).map(|m| m.len()).unwrap_or(0);
                } else {
                    let p = PathBuf::from(format!("{}.part", mp_path.to_string_lossy()));
                    if p.exists() {
                        already += fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
                    }
                }
            }

            let remaining = grand_total.saturating_sub(already);
            let storage = get_storage_info(app)?;
            if storage.available_bytes > 0
                && storage.available_bytes < remaining.saturating_add(DISK_SAFETY_MARGIN_BYTES)
            {
                return Err(format!(
                    "Espaço insuficiente em disco. Faltam {:.1} GB livres, mas há apenas {:.1} GB disponíveis.",
                    bytes_to_gb(remaining + DISK_SAFETY_MARGIN_BYTES),
                    storage.available_gb
                ));
            }
        }

        emit_model_progress(
            app,
            ModelDownloadProgress {
                model_id: req.model_id.clone(),
                stage: "starting".to_string(),
                downloaded_bytes: 0,
                total_bytes: grand_total,
                percent: 0.0,
                speed_bytes_per_sec: 0.0,
                eta_seconds: None,
                message: format!("Preparando download de {}...", req.display_name),
            },
        );

        let client = reqwest::Client::builder()
            .user_agent(concat!("Lokal/", env!("CARGO_PKG_VERSION")))
            .build()
            .map_err(|e| format!("Falha ao preparar cliente de download: {e}"))?;

        let main_bytes = match download_single_file_resumable(
            app,
            &client,
            &mut rx,
            &req.model_id,
            &req.display_name,
            &req.download_url,
            &final_path,
            main_expected,
            0,
            grand_total,
        )
        .await?
        {
            SingleDownloadOutcome::Done(b) => b,
            SingleDownloadOutcome::Paused => return Ok("PAUSED".to_string()),
            SingleDownloadOutcome::Cancelled => return Ok("CANCELLED".to_string()),
        };

        let mut total_downloaded = main_bytes;
        if let Some((mp_path, mp_url, mp_expected)) = mmproj_spec {
            let mp_label = format!("{} (módulo de visão)", req.display_name);
            match download_single_file_resumable(
                app,
                &client,
                &mut rx,
                &req.model_id,
                &mp_label,
                &mp_url,
                &mp_path,
                mp_expected,
                main_bytes,
                main_bytes + mp_expected,
            )
            .await?
            {
                SingleDownloadOutcome::Done(b) => total_downloaded += b,
                SingleDownloadOutcome::Paused => return Ok("PAUSED".to_string()),
                SingleDownloadOutcome::Cancelled => return Ok("CANCELLED".to_string()),
            }
        }

        let final_str = final_path.to_string_lossy().to_string();
        let mut registry = read_registry(app);
        registry
            .entries
            .retain(|e| !e.path.eq_ignore_ascii_case(&final_str));
        registry.entries.push(RegistryEntry {
            id: req.model_id.clone(),
            name: req.display_name.clone(),
            file_name: safe_name,
            path: final_str.clone(),
            source: req.source.clone(),
            managed: true,
        });
        let _ = save_registry(app, &registry);

        emit_model_progress(
            app,
            ModelDownloadProgress {
                model_id: req.model_id.clone(),
                stage: "done".to_string(),
                downloaded_bytes: total_downloaded,
                total_bytes: total_downloaded,
                percent: 100.0,
                speed_bytes_per_sec: 0.0,
                eta_seconds: Some(0),
                message: format!("{} pronto para uso!", req.display_name),
            },
        );

        Ok(final_str)
    }
    .await;

    {
        let mut guard = downloads.active.lock().await;
        guard.remove(&req.model_id);
    }

    if let Err(err) = &result {
        emit_model_progress(
            app,
            ModelDownloadProgress {
                model_id: req.model_id.clone(),
                stage: "error".to_string(),
                downloaded_bytes: 0,
                total_bytes: 0,
                percent: 0.0,
                speed_bytes_per_sec: 0.0,
                eta_seconds: None,
                message: err.clone(),
            },
        );
    }

    result
}

#[derive(Deserialize)]
struct HfApiModel {
    id: String,
    #[serde(default)]
    downloads: u64,
    #[serde(default)]
    likes: u64,
}

#[derive(Deserialize)]
struct HfTreeItem {
    path: String,
    #[serde(default)]
    size: u64,
    #[serde(rename = "type")]
    item_type: String,
}

pub async fn search_huggingface_gguf(query: &str) -> Result<Vec<HfRepoSummary>, String> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }

    let client = reqwest::Client::builder()
        .user_agent(concat!("Lokal/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| format!("Falha ao inicializar busca: {e}"))?;

    let resp: Vec<HfApiModel> = client
        .get("https://huggingface.co/api/models")
        .query(&[
            ("search", trimmed),
            ("filter", "gguf"),
            ("sort", "downloads"),
            ("direction", "-1"),
            ("limit", "12"),
        ])
        .send()
        .await
        .map_err(|e| format!("Erro ao buscar no Hugging Face: {e}"))?
        .error_for_status()
        .map_err(|e| format!("Hugging Face retornou erro: {e}"))?
        .json()
        .await
        .map_err(|e| format!("Erro ao ler resultados da busca: {e}"))?;

    Ok(resp
        .into_iter()
        .map(|m| HfRepoSummary {
            repo_id: m.id,
            downloads: m.downloads,
            likes: m.likes,
        })
        .collect())
}

pub async fn list_hf_repo_gguf_files(
    repo_id: &str,
    hw: &HardwareProfile,
) -> Result<Vec<HfGgufFile>, String> {
    let client = reqwest::Client::builder()
        .user_agent(concat!("Lokal/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| format!("Falha ao inicializar cliente: {e}"))?;

    let url = format!("https://huggingface.co/api/models/{repo_id}/tree/main");
    let items: Vec<HfTreeItem> = client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("Erro ao listar arquivos do repositório: {e}"))?
        .error_for_status()
        .map_err(|e| format!("Repositório indisponível ou privado: {e}"))?
        .json()
        .await
        .map_err(|e| format!("Erro ao ler arquivos do repositório: {e}"))?;

    let mut files: Vec<HfGgufFile> = items
        .into_iter()
        .filter(|i| {
            let lower = i.path.to_lowercase();
            i.item_type == "file"
                && lower.ends_with(".gguf")
                && !lower.contains("mmproj")
                && !lower.contains("-00001-of-")
                && !lower.contains("-00002-of-")
        })
        .map(|i| {
            let download_url = format!("https://huggingface.co/{repo_id}/resolve/main/{}", i.path);
            HfGgufFile {
                repo_id: repo_id.to_string(),
                file_name: i.path,
                download_url,
                size_bytes: i.size,
                size_gb: bytes_to_gb(i.size),
                fit: evaluate_model_fit(hw, i.size),
            }
        })
        .collect();

    files.sort_by_key(|f| f.size_bytes);
    Ok(files)
}

use crate::hardware::HardwareProfile;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineRecommendation {
    pub backend: String,
    pub backend_label: String,
    pub recommended_tier: String,
    pub default_gpu_layers: i32,
    pub default_ctx_size: u32,
    pub default_threads: usize,
    pub flash_attention: bool,
    pub summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelFitReport {
    pub status: String, // "fast" | "hybrid" | "heavy"
    pub label: String,
    pub detail: String,
    pub suggested_gpu_layers: i32,
    pub suggested_ctx_size: u32,
}

pub fn recommend_engine(hw: &HardwareProfile) -> EngineRecommendation {
    let default_threads = hw.physical_cores.max(1);

    if let Some(gpu) = &hw.primary_gpu {
        if gpu.dedicated && gpu.vram_gb >= 3.5 {
            let (backend, backend_label) = if gpu.vendor == "NVIDIA" && hw.has_cuda {
                ("cuda".to_string(), format!("GPU NVIDIA ({}) via CUDA", gpu.name))
            } else if hw.has_vulkan {
                (
                    "vulkan".to_string(),
                    format!("GPU {} ({}) via Vulkan", gpu.vendor, gpu.name),
                )
            } else {
                (
                    "cpu".to_string(),
                    "Processador (driver gráfico Vulkan não encontrado)".to_string(),
                )
            };

            let use_gpu = backend != "cpu";
            let (recommended_tier, default_ctx_size, summary) = if !use_gpu {
                (
                    "Leve (3B–4B)".to_string(),
                    4096,
                    "Sem aceleração gráfica ativa. Recomendamos atualizar o driver da GPU ou usar modelos leves."
                        .to_string(),
                )
            } else if gpu.vram_gb >= 14.0 {
                (
                    "Avançado (8B a 24B na GPU)".to_string(),
                    8192,
                    format!(
                        "Excelente! Sua {} com {:.0} GB de VRAM roda modelos de 8B a 14B com folga e até 24B direto na GPU.",
                        gpu.name, gpu.vram_gb
                    ),
                )
            } else if gpu.vram_gb >= 7.5 {
                (
                    "Equilibrado (7B–8B na GPU)".to_string(),
                    8192,
                    format!(
                        "Ótimo conjunto! Sua {} ({:.0} GB de VRAM) roda modelos de 7B a 8B com excelente velocidade.",
                        gpu.name, gpu.vram_gb
                    ),
                )
            } else {
                (
                    "Leve (3B–4B na GPU)".to_string(),
                    4096,
                    format!(
                        "Sua {} ({:.1} GB de VRAM) é ideal para modelos rápidos de 3B a 4B.",
                        gpu.name, gpu.vram_gb
                    ),
                )
            };

            return EngineRecommendation {
                backend,
                backend_label,
                recommended_tier,
                default_gpu_layers: if use_gpu { 99 } else { 0 },
                default_ctx_size,
                default_threads,
                flash_attention: use_gpu,
                summary,
            };
        }
    }

    let (recommended_tier, summary) = if hw.total_ram_gb >= 15.0 {
        (
            "Leve / Equilibrado (CPU)".to_string(),
            format!(
                "Nenhuma GPU dedicada forte foi detectada. Usando seus {:.0} GB de RAM e {} núcleos para rodar modelos leves (3B–8B).",
                hw.total_ram_gb, hw.physical_cores
            ),
        )
    } else {
        (
            "Ultra-leve (1B–3B na CPU)".to_string(),
            format!(
                "Computador com {:.0} GB de RAM sem GPU dedicada. Recomendamos modelos compactos de 1B a 3B para respostas fluidas.",
                hw.total_ram_gb
            ),
        )
    };

    EngineRecommendation {
        backend: "cpu".to_string(),
        backend_label: format!("Processador ({})", hw.cpu_name),
        recommended_tier,
        default_gpu_layers: 0,
        default_ctx_size: 4096,
        default_threads,
        flash_attention: false,
        summary,
    }
}

pub fn evaluate_model_fit(hw: &HardwareProfile, file_size_bytes: u64) -> ModelFitReport {
    let model_gb = file_size_bytes as f64 / (1024.0 * 1024.0 * 1024.0);
    // Margem aproximada de 20% + 1.2 GB para cache de contexto e overhead
    let estimated_needed_gb = model_gb * 1.18 + 1.2;

    if let Some(gpu) = &hw.primary_gpu {
        if gpu.dedicated && (hw.has_vulkan || (gpu.vendor == "NVIDIA" && hw.has_cuda)) {
            if estimated_needed_gb <= gpu.vram_gb {
                return ModelFitReport {
                    status: "fast".to_string(),
                    label: "Roda rápido na sua GPU".to_string(),
                    detail: format!(
                        "Arquivo de {:.1} GB cabe com folga nos {:.0} GB de VRAM da {}.",
                        model_gb, gpu.vram_gb, gpu.name
                    ),
                    suggested_gpu_layers: 99,
                    suggested_ctx_size: if gpu.vram_gb - estimated_needed_gb >= 3.0 {
                        8192
                    } else {
                        4096
                    },
                };
            }

            let combined_gb = gpu.vram_gb + (hw.total_ram_gb * 0.7);
            if estimated_needed_gb <= combined_gb {
                let ratio = ((gpu.vram_gb - 1.5).max(1.0) / model_gb).clamp(0.15, 0.85);
                let suggested_layers = (ratio * 48.0).round() as i32;
                return ModelFitReport {
                    status: "hybrid".to_string(),
                    label: "Roda em modo híbrido (GPU + RAM)".to_string(),
                    detail: format!(
                        "O modelo ({:.1} GB) excede a VRAM ({:.0} GB), mas cabe combinando GPU + memória RAM.",
                        model_gb, gpu.vram_gb
                    ),
                    suggested_gpu_layers: suggested_layers.max(8),
                    suggested_ctx_size: 4096,
                };
            }
        }
    }

    if estimated_needed_gb <= hw.total_ram_gb * 0.75 {
        return ModelFitReport {
            status: "hybrid".to_string(),
            label: "Roda no processador (RAM)".to_string(),
            detail: format!(
                "Vai rodar usando a memória RAM ({:.0} GB). Respostas serão mais lentas que na GPU.",
                hw.total_ram_gb
            ),
            suggested_gpu_layers: 0,
            suggested_ctx_size: 4096,
        };
    }

    ModelFitReport {
        status: "heavy".to_string(),
        label: "Pesado demais para este PC".to_string(),
        detail: format!(
            "Este modelo ({:.1} GB) pode travar ou fechar por falta de memória.",
            model_gb
        ),
        suggested_gpu_layers: 0,
        suggested_ctx_size: 2048,
    }
}

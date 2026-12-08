use serde::{Deserialize, Serialize};
use std::path::Path;
use sysinfo::System;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GpuInfo {
    pub name: String,
    pub vendor: String,
    pub vram_bytes: u64,
    pub vram_gb: f64,
    pub dedicated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HardwareProfile {
    pub cpu_name: String,
    pub physical_cores: usize,
    pub logical_cores: usize,
    pub total_ram_bytes: u64,
    pub available_ram_bytes: u64,
    pub total_ram_gb: f64,
    pub available_ram_gb: f64,
    pub gpus: Vec<GpuInfo>,
    pub primary_gpu: Option<GpuInfo>,
    pub has_vulkan: bool,
    pub has_cuda: bool,
    pub os: String,
    pub arch: String,
}

fn bytes_to_gb(bytes: u64) -> f64 {
    ((bytes as f64 / (1024.0 * 1024.0 * 1024.0)) * 100.0).round() / 100.0
}

#[cfg(windows)]
fn detect_gpus() -> Vec<GpuInfo> {
    use windows::Win32::Graphics::Dxgi::{
        CreateDXGIFactory1, IDXGIAdapter1, IDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE,
    };

    let mut gpus = Vec::new();

    unsafe {
        let Ok(factory) = CreateDXGIFactory1::<IDXGIFactory1>() else {
            return gpus;
        };

        let mut index = 0u32;
        while let Ok(adapter) = factory.EnumAdapters1(index) {
            index += 1;
            let adapter: IDXGIAdapter1 = adapter;
            let Ok(desc) = adapter.GetDesc1() else {
                continue;
            };

            if (desc.Flags & DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32) != 0 {
                continue;
            }

            let name_len = desc
                .Description
                .iter()
                .position(|&c| c == 0)
                .unwrap_or(desc.Description.len());
            let name = String::from_utf16_lossy(&desc.Description[..name_len])
                .trim()
                .to_string();

            if name.is_empty() {
                continue;
            }

            let vendor = match desc.VendorId {
                0x1002 => "AMD",
                0x10DE => "NVIDIA",
                0x8086 => "Intel",
                _ => "Outro",
            }
            .to_string();

            let vram_bytes = desc.DedicatedVideoMemory as u64;
            let dedicated = vram_bytes >= 512 * 1024 * 1024;

            gpus.push(GpuInfo {
                name,
                vendor,
                vram_bytes,
                vram_gb: bytes_to_gb(vram_bytes),
                dedicated,
            });
        }
    }

    gpus.sort_by(|a, b| b.vram_bytes.cmp(&a.vram_bytes));
    gpus
}

#[cfg(not(windows))]
fn detect_gpus() -> Vec<GpuInfo> {
    Vec::new()
}

fn detect_runtimes() -> (bool, bool) {
    #[cfg(windows)]
    {
        let has_vulkan = Path::new(r"C:\Windows\System32\vulkan-1.dll").exists();
        let has_cuda = Path::new(r"C:\Windows\System32\nvcuda.dll").exists();
        (has_vulkan, has_cuda)
    }
    #[cfg(not(windows))]
    {
        (false, false)
    }
}

pub fn detect_hardware() -> HardwareProfile {
    let mut sys = System::new_all();
    sys.refresh_cpu_all();
    sys.refresh_memory();

    let cpu_name = sys
        .cpus()
        .first()
        .map(|c| c.brand().trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Processador desconhecido".to_string());

    let logical_cores = sys.cpus().len().max(1);
    let physical_cores = sys.physical_core_count().unwrap_or(logical_cores).max(1);

    let total_ram_bytes = sys.total_memory();
    let available_ram_bytes = sys.available_memory();

    let gpus = detect_gpus();
    let primary_gpu = gpus.first().cloned();
    let (has_vulkan, has_cuda) = detect_runtimes();

    HardwareProfile {
        cpu_name,
        physical_cores,
        logical_cores,
        total_ram_bytes,
        available_ram_bytes,
        total_ram_gb: bytes_to_gb(total_ram_bytes),
        available_ram_gb: bytes_to_gb(available_ram_bytes),
        gpus,
        primary_gpu,
        has_vulkan,
        has_cuda,
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
    }
}

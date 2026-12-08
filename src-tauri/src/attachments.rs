use serde::Serialize;
use std::fs;
use std::path::Path;

const MAX_FILE_SIZE_BYTES: u64 = 25 * 1024 * 1024; // 25 MB
const DEFAULT_MAX_EXTRACTED_CHARS: usize = 32_000;
const ABSOLUTE_MAX_EXTRACTED_CHARS: usize = 180_000;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentPayload {
    pub path: String,
    pub file_name: String,
    pub extension: String,
    pub char_count: usize,
    pub estimated_tokens: usize,
    pub truncated: bool,
    pub content: String,
}

pub async fn read_attachment_file(
    file_path: String,
    max_chars: Option<usize>,
) -> Result<AttachmentPayload, String> {
    let limit = max_chars
        .unwrap_or(DEFAULT_MAX_EXTRACTED_CHARS)
        .clamp(4_000, ABSOLUTE_MAX_EXTRACTED_CHARS);
    tokio::task::spawn_blocking(move || read_attachment_sync(&file_path, limit))
        .await
        .map_err(|e| format!("Erro interno ao ler anexo: {e}"))?
}

fn read_attachment_sync(file_path: &str, max_chars: usize) -> Result<AttachmentPayload, String> {
    let path = Path::new(file_path);
    if !path.exists() || !path.is_file() {
        return Err("O arquivo anexado não foi encontrado.".to_string());
    }

    let meta = fs::metadata(path)
        .map_err(|e| format!("Não foi possível ler os detalhes do arquivo: {e}"))?;
    if meta.len() > MAX_FILE_SIZE_BYTES {
        return Err("Este arquivo é muito grande (limite de 25 MB por anexo).".to_string());
    }

    let file_name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "documento".to_string());

    let extension = path
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();

    let raw_text = if extension == "pdf" {
        let bytes = fs::read(path).map_err(|e| format!("Erro ao abrir PDF: {e}"))?;
        let extracted = std::panic::catch_unwind(|| pdf_extract::extract_text_from_mem(&bytes))
            .map_err(|_| {
                "Este PDF usa um formato protegido ou incompatível para extração de texto."
                    .to_string()
            })?
            .map_err(|e| format!("Não foi possível extrair texto deste PDF: {e}"))?;

        if extracted.trim().is_empty() {
            return Err(
                "Este PDF não contém texto selecionável (pode ser um documento escaneado como imagem)."
                    .to_string(),
            );
        }
        extracted
    } else {
        let bytes = fs::read(path).map_err(|e| format!("Erro ao ler arquivo: {e}"))?;
        // Detecta binário óbvio (bytes nulos nos primeiros 4 KB)
        if bytes.iter().take(4096).any(|&b| b == 0) {
            return Err(
                "Formato não suportado. Anexe arquivos PDF, texto (.txt, .md, .csv, .json) ou código-fonte."
                    .to_string(),
            );
        }
        String::from_utf8_lossy(&bytes).to_string()
    };

    let normalized = raw_text.replace("\r\n", "\n").trim().to_string();
    let total_chars = normalized.chars().count();
    let truncated = total_chars > max_chars;

    let content = if truncated {
        let head: String = normalized.chars().take(max_chars).collect();
        format!(
            "{head}\n\n[... conteúdo truncado automaticamente para caber na memória da conversa ...]"
        )
    } else {
        normalized
    };

    let char_count = content.chars().count();
    let estimated_tokens = ((char_count as f64) / 3.8).ceil() as usize;

    Ok(AttachmentPayload {
        path: file_path.to_string(),
        file_name,
        extension,
        char_count,
        estimated_tokens,
        truncated,
        content,
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageAttachmentPayload {
    pub file_name: String,
    pub mime_type: String,
    pub data_url: String,
    pub size_bytes: u64,
}

fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;

        out.push(TABLE[((triple >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3F) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((triple >> 6) & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(triple & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

pub async fn read_image_file(file_path: String) -> Result<ImageAttachmentPayload, String> {
    tokio::task::spawn_blocking(move || read_image_sync(&file_path))
        .await
        .map_err(|e| format!("Erro interno ao ler imagem: {e}"))?
}

fn read_image_sync(file_path: &str) -> Result<ImageAttachmentPayload, String> {
    let path = Path::new(file_path);
    if !path.exists() || !path.is_file() {
        return Err("A imagem selecionada não foi encontrada.".to_string());
    }

    let meta = fs::metadata(path)
        .map_err(|e| format!("Não foi possível ler os detalhes da imagem: {e}"))?;
    if meta.len() > 15 * 1024 * 1024 {
        return Err("A imagem é muito grande (limite de 15 MB).".to_string());
    }

    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();

    let mime_type = match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        _ => {
            return Err(
                "Formato de imagem não suportado. Use PNG, JPG, JPEG, WEBP ou GIF.".to_string(),
            );
        }
    };

    let bytes = fs::read(path).map_err(|e| format!("Erro ao abrir imagem: {e}"))?;
    let encoded = encode_base64(&bytes);
    let data_url = format!("data:{mime_type};base64,{encoded}");

    let file_name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "imagem.png".to_string());

    Ok(ImageAttachmentPayload {
        file_name,
        mime_type: mime_type.to_string(),
        data_url,
        size_bytes: meta.len(),
    })
}

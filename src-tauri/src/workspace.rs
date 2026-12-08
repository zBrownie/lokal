use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

const MAX_TREE_NODES: usize = 2500;
const MAX_EDITOR_FILE_BYTES: u64 = 2 * 1024 * 1024; // 2 MB

// Pastas pesadas aparecem na árvore, mas seus filhos são carregados sob demanda ao expandir
const LAZY_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    ".venv",
    "venv",
    "__pycache__",
    "dist",
    "build",
    ".next",
    ".nuxt",
    ".turbo",
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceNode {
    pub name: String,
    pub relative_path: String,
    pub is_dir: bool,
    pub size_bytes: u64,
    pub modified_ms: u64,
    pub children_loaded: bool,
    pub children: Vec<WorkspaceNode>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFileContent {
    pub relative_path: String,
    pub file_name: String,
    pub extension: String,
    pub content: String,
    pub size_bytes: u64,
    pub line_count: usize,
    pub modified_ms: u64,
}

fn canonical_root(workspace_dir: &str) -> Result<PathBuf, String> {
    let trimmed = workspace_dir.trim();
    if trimmed.is_empty() {
        return Err("Nenhuma pasta vinculada.".to_string());
    }
    let root = Path::new(trimmed);
    if !root.exists() || !root.is_dir() {
        return Err("A pasta vinculada não existe.".to_string());
    }
    fs::canonicalize(root).map_err(|e| format!("Erro ao abrir pasta vinculada: {e}"))
}

fn sanitize_rel(rel: &str) -> Result<PathBuf, String> {
    let trimmed = rel.trim().trim_start_matches(['/', '\\']);
    let mut clean = PathBuf::new();
    for comp in Path::new(trimmed).components() {
        match comp {
            Component::Normal(p) => clean.push(p),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err("Caminho inválido fora da pasta autorizada.".to_string());
            }
        }
    }
    Ok(clean)
}

fn modified_ms_of(meta: &fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn build_tree_recursive(
    root: &Path,
    dir: &Path,
    depth: usize,
    max_depth: usize,
    counter: &mut usize,
) -> Vec<WorkspaceNode> {
    if depth > max_depth || *counter >= MAX_TREE_NODES {
        return Vec::new();
    }

    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };

    let mut dirs = Vec::new();
    let mut files = Vec::new();

    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if path.is_dir() {
            dirs.push((name, path, entry));
        } else if path.is_file() {
            files.push((name, path, entry));
        }
    }

    dirs.sort_by(|a, b| a.0.to_lowercase().cmp(&b.0.to_lowercase()));
    files.sort_by(|a, b| a.0.to_lowercase().cmp(&b.0.to_lowercase()));

    let mut nodes = Vec::new();

    for (name, path, entry) in dirs {
        if *counter >= MAX_TREE_NODES {
            break;
        }
        *counter += 1;
        let rel = path
            .strip_prefix(root)
            .unwrap_or(&path)
            .to_string_lossy()
            .replace('\\', "/");
        let modified_ms = entry
            .metadata()
            .map(|m| modified_ms_of(&m))
            .unwrap_or(0);

        let is_lazy = LAZY_DIRS.iter().any(|d| d.eq_ignore_ascii_case(&name));
        let can_recurse = !is_lazy && depth < max_depth && *counter < MAX_TREE_NODES;
        let children = if can_recurse {
            build_tree_recursive(root, &path, depth + 1, max_depth, counter)
        } else {
            Vec::new()
        };

        nodes.push(WorkspaceNode {
            name,
            relative_path: rel,
            is_dir: true,
            size_bytes: 0,
            modified_ms,
            children_loaded: can_recurse,
            children,
        });
    }

    for (name, path, entry) in files {
        if *counter >= MAX_TREE_NODES {
            break;
        }
        *counter += 1;
        let rel = path
            .strip_prefix(root)
            .unwrap_or(&path)
            .to_string_lossy()
            .replace('\\', "/");
        let (size_bytes, modified_ms) = entry
            .metadata()
            .map(|m| (m.len(), modified_ms_of(&m)))
            .unwrap_or((0, 0));

        nodes.push(WorkspaceNode {
            name,
            relative_path: rel,
            is_dir: false,
            size_bytes,
            modified_ms,
            children_loaded: true,
            children: Vec::new(),
        });
    }

    nodes
}

pub async fn list_workspace_tree(workspace_dir: String) -> Result<Vec<WorkspaceNode>, String> {
    tokio::task::spawn_blocking(move || {
        let root = canonical_root(&workspace_dir)?;
        let mut counter = 0usize;
        Ok(build_tree_recursive(&root, &root, 0, 8, &mut counter))
    })
    .await
    .map_err(|e| format!("Erro interno ao listar pasta: {e}"))?
}

pub async fn list_workspace_dir(
    workspace_dir: String,
    relative_path: String,
) -> Result<Vec<WorkspaceNode>, String> {
    tokio::task::spawn_blocking(move || {
        let root = canonical_root(&workspace_dir)?;
        let clean_rel = sanitize_rel(&relative_path)?;
        let target = root.join(&clean_rel);
        if !target.exists() || !target.is_dir() {
            return Err("Pasta não encontrada.".to_string());
        }
        let canon = fs::canonicalize(&target)
            .map_err(|e| format!("Erro ao acessar pasta: {e}"))?;
        if !canon.starts_with(&root) {
            return Err("Caminho fora da pasta autorizada.".to_string());
        }
        let mut counter = 0usize;
        Ok(build_tree_recursive(&root, &canon, 0, 1, &mut counter))
    })
    .await
    .map_err(|e| format!("Erro interno ao listar subpasta: {e}"))?
}

pub async fn read_workspace_text_file(
    workspace_dir: String,
    relative_path: String,
) -> Result<WorkspaceFileContent, String> {
    tokio::task::spawn_blocking(move || {
        let root = canonical_root(&workspace_dir)?;
        let clean_rel = sanitize_rel(&relative_path)?;
        if clean_rel.as_os_str().is_empty() {
            return Err("Informe o caminho do arquivo.".to_string());
        }
        let target = root.join(&clean_rel);
        if !target.exists() || !target.is_file() {
            return Err("Arquivo não encontrado.".to_string());
        }
        let canon = fs::canonicalize(&target)
            .map_err(|e| format!("Erro ao abrir arquivo: {e}"))?;
        if !canon.starts_with(&root) {
            return Err("Acesso bloqueado fora da pasta autorizada.".to_string());
        }

        let meta = fs::metadata(&canon)
            .map_err(|e| format!("Erro ao ler metadados do arquivo: {e}"))?;
        if meta.len() > MAX_EDITOR_FILE_BYTES {
            return Err(
                "Este arquivo é muito grande para o editor integrado (limite de 2 MB)."
                    .to_string(),
            );
        }

        let bytes = fs::read(&canon).map_err(|e| format!("Erro ao ler arquivo: {e}"))?;
        if bytes.iter().take(4096).any(|&b| b == 0) {
            return Err(
                "Este arquivo é binário (ex.: PDF, imagem ou executável) e não pode ser aberto no editor de texto/código."
                    .to_string(),
            );
        }

        let content = String::from_utf8_lossy(&bytes).replace("\r\n", "\n");
        let line_count = content.lines().count().max(1);
        let file_name = canon
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| relative_path.clone());
        let extension = canon
            .extension()
            .map(|e| e.to_string_lossy().to_lowercase())
            .unwrap_or_default();

        Ok(WorkspaceFileContent {
            relative_path: clean_rel.to_string_lossy().replace('\\', "/"),
            file_name,
            extension,
            content,
            size_bytes: meta.len(),
            line_count,
            modified_ms: modified_ms_of(&meta),
        })
    })
    .await
    .map_err(|e| format!("Erro interno ao ler arquivo: {e}"))?
}

pub async fn write_workspace_text_file(
    workspace_dir: String,
    relative_path: String,
    content: String,
) -> Result<WorkspaceFileContent, String> {
    tokio::task::spawn_blocking(move || {
        let root = canonical_root(&workspace_dir)?;
        let clean_rel = sanitize_rel(&relative_path)?;
        if clean_rel.as_os_str().is_empty() {
            return Err("Nome de arquivo inválido.".to_string());
        }
        let target = root.join(&clean_rel);
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Erro ao criar pasta destino: {e}"))?;
            let canon_parent = fs::canonicalize(parent)
                .map_err(|e| format!("Erro ao validar pasta destino: {e}"))?;
            if !canon_parent.starts_with(&root) {
                return Err("Destino bloqueado fora da pasta autorizada.".to_string());
            }
        }

        fs::write(&target, &content).map_err(|e| format!("Erro ao salvar arquivo: {e}"))?;

        let meta = fs::metadata(&target)
            .map_err(|e| format!("Erro ao ler metadados após salvar: {e}"))?;
        let line_count = content.lines().count().max(1);
        let file_name = target
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| relative_path.clone());
        let extension = target
            .extension()
            .map(|e| e.to_string_lossy().to_lowercase())
            .unwrap_or_default();

        Ok(WorkspaceFileContent {
            relative_path: clean_rel.to_string_lossy().replace('\\', "/"),
            file_name,
            extension,
            content,
            size_bytes: meta.len(),
            line_count,
            modified_ms: modified_ms_of(&meta),
        })
    })
    .await
    .map_err(|e| format!("Erro interno ao salvar arquivo: {e}"))?
}

pub async fn create_workspace_entry(
    workspace_dir: String,
    relative_path: String,
    is_dir: bool,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let root = canonical_root(&workspace_dir)?;
        let clean_rel = sanitize_rel(&relative_path)?;
        if clean_rel.as_os_str().is_empty() {
            return Err("Informe um nome válido.".to_string());
        }
        let target = root.join(&clean_rel);
        if target.exists() {
            return Err("Já existe um arquivo ou pasta com esse nome.".to_string());
        }
        if is_dir {
            fs::create_dir_all(&target).map_err(|e| format!("Erro ao criar pasta: {e}"))?;
        } else {
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("Erro ao criar subpasta: {e}"))?;
            }
            fs::write(&target, "").map_err(|e| format!("Erro ao criar arquivo: {e}"))?;
        }
        Ok(())
    })
    .await
    .map_err(|e| format!("Erro interno ao criar item: {e}"))?
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotFile {
    pub relative_path: String,
    pub existed: bool,
    pub previous_content: String,
}

pub async fn restore_workspace_snapshot(
    workspace_dir: String,
    files: Vec<SnapshotFile>,
) -> Result<usize, String> {
    tokio::task::spawn_blocking(move || {
        let root = canonical_root(&workspace_dir)?;
        let mut restored = 0usize;

        for item in files {
            let clean_rel = sanitize_rel(&item.relative_path)?;
            if clean_rel.as_os_str().is_empty() {
                continue;
            }
            let target = root.join(&clean_rel);

            if item.existed {
                if let Some(parent) = target.parent() {
                    fs::create_dir_all(parent)
                        .map_err(|e| format!("Erro ao recriar pasta destino: {e}"))?;
                    let canon_parent = fs::canonicalize(parent)
                        .map_err(|e| format!("Erro ao validar pasta destino: {e}"))?;
                    if !canon_parent.starts_with(&root) {
                        return Err("Destino bloqueado fora da pasta autorizada.".to_string());
                    }
                }
                fs::write(&target, &item.previous_content)
                    .map_err(|e| format!("Erro ao restaurar {}: {e}", item.relative_path))?;
                restored += 1;
            } else if target.exists() && target.is_file() {
                let canon_target = fs::canonicalize(&target)
                    .map_err(|e| format!("Erro ao validar arquivo criado: {e}"))?;
                if !canon_target.starts_with(&root) {
                    return Err("Destino bloqueado fora da pasta autorizada.".to_string());
                }
                fs::remove_file(&canon_target)
                    .map_err(|e| format!("Erro ao remover {}: {e}", item.relative_path))?;
                restored += 1;
            }
        }

        Ok(restored)
    })
    .await
    .map_err(|e| format!("Erro interno ao restaurar checkpoint: {e}"))?
}

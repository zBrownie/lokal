use crate::tools::ToolExecutionResult;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use tauri::{AppHandle, Manager};
use tokio::process::Command;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

// ============================================================================
// Estruturas de Skills (SKILL.md) e Plugins (HTTP / Script / MCP HTTP)
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillItem {
    pub id: String,
    pub name: String,
    pub trigger: String, // ex: "revisar" (usado como /revisar)
    pub description: String,
    pub instructions: String,
    pub enabled: bool,
    pub always_active: bool,
    pub builtin: bool,
    pub file_path: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveSkillRequest {
    pub id: Option<String>,
    pub name: String,
    pub trigger: String,
    pub description: String,
    pub instructions: String,
    pub enabled: bool,
    pub always_active: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginParameter {
    pub name: String,
    pub param_type: String, // "string" | "number" | "boolean"
    pub description: String,
    pub required: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpDiscoveredTool {
    pub name: String,
    pub description: String,
    pub input_schema: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginItem {
    pub id: String,
    pub name: String,
    pub description: String,
    pub kind: String, // "http" | "script" | "mcp_http"
    pub enabled: bool,
    pub builtin: bool,
    pub requires_approval: bool,
    // Campos para tipo "http" e "script"
    pub tool_name: Option<String>,
    pub parameters: Vec<PluginParameter>,
    // Campos para "http"
    pub http_method: Option<String>,
    pub url_template: Option<String>,
    pub headers: HashMap<String, String>,
    pub body_template: Option<String>,
    // Campos para "script"
    pub command: Option<String>,
    pub args_template: Vec<String>,
    // Campos para "mcp_http"
    pub mcp_endpoint: Option<String>,
    pub mcp_tools: Vec<McpDiscoveredTool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistrySkillResult {
    pub id: String,
    pub source: String,
    pub skill_id: String,
    pub name: String,
    pub installs: u64,
    pub skills_sh_url: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionsOverview {
    pub skills: Vec<SkillItem>,
    pub plugins: Vec<PluginItem>,
    pub skills_dir: String,
    pub plugins_dir: String,
}

// ============================================================================
// Pastas e seeds iniciais (curados em português para usuários leigos)
// ============================================================================

fn skills_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("Falha ao obter pasta de dados: {e}"))?;
    let dir = base.join("skills");
    fs::create_dir_all(&dir).map_err(|e| format!("Falha ao criar pasta de skills: {e}"))?;
    Ok(dir)
}

fn plugins_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("Falha ao obter pasta de dados: {e}"))?;
    let dir = base.join("plugins");
    fs::create_dir_all(&dir).map_err(|e| format!("Falha ao criar pasta de plugins: {e}"))?;
    Ok(dir)
}

fn slugify(input: &str) -> String {
    let s: String = input
        .trim()
        .to_lowercase()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() {
                c
            } else if c == '-' || c == '_' || c == ' ' {
                '-'
            } else {
                match c {
                    'á' | 'à' | 'ã' | 'â' => 'a',
                    'é' | 'ê' => 'e',
                    'í' => 'i',
                    'ó' | 'õ' | 'ô' => 'o',
                    'ú' => 'u',
                    'ç' => 'c',
                    _ => '-',
                }
            }
        })
        .collect();
    let collapsed = s
        .split('-')
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    if collapsed.is_empty() {
        format!("item-{}", uuid::Uuid::new_v4().simple())
    } else {
        collapsed
    }
}

fn serialize_skill_md(skill: &SkillItem) -> String {
    format!(
        "---\nname: {}\ntrigger: {}\ndescription: {}\nenabled: {}\nalways_active: {}\nbuiltin: {}\n---\n\n{}\n",
        skill.name.replace('\n', " "),
        skill.trigger.replace('\n', " "),
        skill.description.replace('\n', " "),
        skill.enabled,
        skill.always_active,
        skill.builtin,
        skill.instructions.trim()
    )
}

fn parse_skill_md(id: &str, path: &Path, raw: &str) -> SkillItem {
    let normalized = raw.replace("\r\n", "\n");
    let mut name = id.replace('-', " ");
    let mut trigger = slugify(id);
    let mut description = String::new();
    let mut enabled = true;
    let mut always_active = false;
    let mut builtin = false;
    let mut instructions = normalized.trim().to_string();

    if let Some(rest) = normalized.strip_prefix("---\n") {
        if let Some(end_idx) = rest.find("\n---") {
            let frontmatter = &rest[..end_idx];
            let body = rest[end_idx + 4..].trim();
            instructions = body.to_string();

            for line in frontmatter.lines() {
                if let Some((k, v)) = line.split_once(':') {
                    let key = k.trim().to_lowercase();
                    let val = v.trim().trim_matches('"').trim_matches('\'').to_string();
                    match key.as_str() {
                        "name" if !val.is_empty() => name = val,
                        "trigger" if !val.is_empty() => {
                            trigger = val.trim_start_matches('/').to_lowercase()
                        }
                        "description" => description = val,
                        "enabled" => enabled = val.eq_ignore_ascii_case("true"),
                        "always_active" | "alwaysactive" => {
                            always_active = val.eq_ignore_ascii_case("true")
                        }
                        "builtin" => builtin = val.eq_ignore_ascii_case("true"),
                        _ => {}
                    }
                }
            }
        }
    }

    if description.is_empty() {
        description = instructions
            .lines()
            .find(|l| !l.trim().is_empty())
            .unwrap_or("Skill personalizada")
            .chars()
            .take(110)
            .collect();
    }

    SkillItem {
        id: id.to_string(),
        name,
        trigger,
        description,
        instructions,
        enabled,
        always_active,
        builtin,
        file_path: path.to_string_lossy().to_string(),
    }
}

fn ensure_default_seeds(app: &AppHandle) -> Result<(), String> {
    let base = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("Falha ao acessar pasta de dados: {e}"))?;
    let sdir = skills_dir(app)?;

    // Garante sempre que a skill "thinking" e "find-skills" existam para instalações existentes (seed v2)
    let marker_v2 = base.join(".extensions_seeded_v2");
    if !marker_v2.exists() {
        let thinking_seeds = vec![
            SkillItem {
                id: "thinking".to_string(),
                name: "Thinking (Raciocínio + Find Skills)".to_string(),
                trigger: "pensar".to_string(),
                description: "Raciocina passo a passo dentro de <think> e pode buscar/instalar novas skills do skills.sh durante o pensamento.".to_string(),
                instructions: "Você está em modo **Thinking** (raciocínio estruturado com auto-extensão de skills):\n1. Antes de responder ao usuário, raciocine cuidadosamente passo a passo dentro de um bloco `<think>...</think>`.\n2. Dentro do seu raciocínio, avalie se a tarefa envolve um domínio especializado (ex.: React, Next.js, Tailwind, testes, SQL, design, automação, DevOps, revisão de código) onde uma skill do ecossistema `skills.sh` melhoraria muito a qualidade da resposta.\n3. Se identificar que uma skill especializada ajudaria e ela ainda não estiver instalada, chame a ferramenta `find_skills` com termos específicos em inglês (ex.: `react performance`, `tailwind design`, `playwright testing`).\n4. Avalie os resultados priorizando skills com mais instalações (>1.000) e fontes confiáveis (`vercel-labs`, `anthropics`, `microsoft`). Se encontrar uma ótima skill, chame `install_skill_from_registry` para instalá-la agora (o app pedirá aprovação ao usuário) e aplique imediatamente as instruções dela na sua resposta final!\n5. Se nenhuma skill for necessária ou encontrada, resolva a tarefa diretamente com o máximo de clareza em português do Brasil.".to_string(),
                enabled: true,
                always_active: false,
                builtin: true,
                file_path: String::new(),
            },
            SkillItem {
                id: "find-skills".to_string(),
                name: "Find Skills (skills.sh)".to_string(),
                trigger: "find-skills".to_string(),
                description: "Descobre e instala novas skills do ecossistema aberto skills.sh (vercel-labs/skills).".to_string(),
                instructions: "Ajude o usuário a descobrir e instalar skills do ecossistema aberto `skills.sh`:\n1. Use `find_skills` com palavras-chave específicas em inglês para pesquisar no registro `skills.sh`.\n2. Verifique a qualidade (número de instalações e fonte confiável como `vercel-labs`, `anthropics`, etc.).\n3. Apresente as melhores opções ao usuário com nome, fonte, número de instalações e link `https://skills.sh/...`.\n4. Se o usuário quiser instalar (ou pediu para resolver já com uma skill), chame `install_skill_from_registry` informando `source` e `skill_id` para instalar diretamente no aplicativo.".to_string(),
                enabled: true,
                always_active: false,
                builtin: true,
                file_path: String::new(),
            },
        ];

        for mut sk in thinking_seeds {
            let folder = sdir.join(&sk.id);
            let _ = fs::create_dir_all(&folder);
            let path = folder.join("SKILL.md");
            if !path.exists() {
                sk.file_path = path.to_string_lossy().to_string();
                let _ = fs::write(&path, serialize_skill_md(&sk));
            }
        }
        let _ = fs::write(&marker_v2, "1");
    }

    let marker = base.join(".extensions_seeded_v1");
    if marker.exists() {
        return Ok(());
    }
    let default_skills = vec![
        SkillItem {
            id: "revisor-ptbr".to_string(),
            name: "Revisor Profissional PT-BR".to_string(),
            trigger: "revisar".to_string(),
            description: "Corrige gramática, melhora a clareza e deixa o texto mais natural.".to_string(),
            instructions: "Atue como um revisor de textos em português do Brasil.\n1. Apresente primeiro a versão revisada e natural do texto.\n2. Em seguida, liste em tópicos curtos as principais melhorias feitas (gramática, clareza e tom).\n3. Preserve o sentido original e evite palavras rebuscadas sem necessidade.".to_string(),
            enabled: true,
            always_active: false,
            builtin: true,
            file_path: String::new(),
        },
        SkillItem {
            id: "resumidor-executivo".to_string(),
            name: "Resumidor Executivo".to_string(),
            trigger: "resumir".to_string(),
            description: "Transforma textos e PDFs longos em tópicos diretos e itens de ação.".to_string(),
            instructions: "Resuma o conteúdo fornecido de forma executiva em português:\n- **Resumo em 2 frases**: a ideia central.\n- **Pontos-chave**: 3 a 6 tópicos objetivos.\n- **Ações ou próximos passos** (se aplicável).\nSeja direto e não omita números, datas ou valores importantes.".to_string(),
            enabled: true,
            always_active: false,
            builtin: true,
            file_path: String::new(),
        },
        SkillItem {
            id: "tutor-didatico".to_string(),
            name: "Tutor Didático".to_string(),
            trigger: "explicar".to_string(),
            description: "Explica temas complexos passo a passo com exemplos do dia a dia.".to_string(),
            instructions: "Explique o assunto pedido de forma clara e acessível para iniciantes:\n1. Comece com uma explicação simples em linguagem cotidiana.\n2. Use uma analogia prática do dia a dia.\n3. Detalhe passo a passo os conceitos principais sem jargão desnecessário.\n4. Termine com um mini resumo de 1 frase.".to_string(),
            enabled: true,
            always_active: false,
            builtin: true,
            file_path: String::new(),
        },
        SkillItem {
            id: "analisador-documentos".to_string(),
            name: "Analisador de Contratos e Documentos".to_string(),
            trigger: "analisar".to_string(),
            description: "Destaca prazos, valores, multas, obrigações e alertas em PDFs e contratos.".to_string(),
            instructions: "Analise cuidadosamente o documento fornecido e organize a resposta em:\n- **Objetivo do documento**\n- **Valores, prazos e datas importantes**\n- **Obrigações principais**\n- **Pontos de atenção / riscos** (multas, renovação automática, cláusulas restritivas)\nObs.: deixe claro que é uma análise informativa e não substitui revisão jurídica profissional.".to_string(),
            enabled: true,
            always_active: false,
            builtin: true,
            file_path: String::new(),
        },
    ];

    for mut sk in default_skills {
        let folder = sdir.join(&sk.id);
        let _ = fs::create_dir_all(&folder);
        let path = folder.join("SKILL.md");
        if !path.exists() {
            sk.file_path = path.to_string_lossy().to_string();
            let _ = fs::write(&path, serialize_skill_md(&sk));
        }
    }

    let pdir = plugins_dir(app)?;
    let default_plugins = vec![
        PluginItem {
            id: "viacep-br".to_string(),
            name: "Consulta de CEP (ViaCEP)".to_string(),
            description: "Busca endereço completo (rua, bairro, cidade e UF) de qualquer CEP brasileiro.".to_string(),
            kind: "http".to_string(),
            enabled: false,
            builtin: true,
            requires_approval: false,
            tool_name: Some("consultar_cep".to_string()),
            parameters: vec![PluginParameter {
                name: "cep".to_string(),
                param_type: "string".to_string(),
                description: "CEP brasileiro com 8 dígitos (somente números, ex: 01001000)".to_string(),
                required: true,
            }],
            http_method: Some("GET".to_string()),
            url_template: Some("https://viacep.com.br/ws/{{cep}}/json/".to_string()),
            headers: HashMap::new(),
            body_template: None,
            command: None,
            args_template: Vec::new(),
            mcp_endpoint: None,
            mcp_tools: Vec::new(),
        },
        PluginItem {
            id: "cotacao-moedas".to_string(),
            name: "Cotação de Moedas (Tempo Real)".to_string(),
            description: "Consulta a cotação atual de Dólar (USD-BRL), Euro (EUR-BRL) ou Bitcoin (BTC-BRL).".to_string(),
            kind: "http".to_string(),
            enabled: false,
            builtin: true,
            requires_approval: false,
            tool_name: Some("cotacao_moeda".to_string()),
            parameters: vec![PluginParameter {
                name: "par".to_string(),
                param_type: "string".to_string(),
                description: "Par de moedas no formato USD-BRL, EUR-BRL ou BTC-BRL".to_string(),
                required: true,
            }],
            http_method: Some("GET".to_string()),
            url_template: Some("https://economia.awesomeapi.com.br/json/last/{{par}}".to_string()),
            headers: HashMap::new(),
            body_template: None,
            command: None,
            args_template: Vec::new(),
            mcp_endpoint: None,
            mcp_tools: Vec::new(),
        },
    ];

    for pl in default_plugins {
        let path = pdir.join(format!("{}.json", pl.id));
        if !path.exists() {
            if let Ok(json_str) = serde_json::to_string_pretty(&pl) {
                let _ = fs::write(&path, json_str);
            }
        }
    }

    let _ = fs::write(marker, "1");
    Ok(())
}

// ============================================================================
// CRUD de Skills e Plugins
// ============================================================================

pub fn get_extensions_overview(app: &AppHandle) -> Result<ExtensionsOverview, String> {
    ensure_default_seeds(app)?;
    let sdir = skills_dir(app)?;
    let pdir = plugins_dir(app)?;

    let mut skills = Vec::new();
    if let Ok(entries) = fs::read_dir(&sdir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                let md_path = path.join("SKILL.md");
                if md_path.exists() {
                    if let Ok(raw) = fs::read_to_string(&md_path) {
                        let id = entry.file_name().to_string_lossy().to_string();
                        skills.push(parse_skill_md(&id, &md_path, &raw));
                    }
                }
            } else if path
                .extension()
                .map(|e| e.eq_ignore_ascii_case("md"))
                .unwrap_or(false)
            {
                if let Ok(raw) = fs::read_to_string(&path) {
                    let id = path
                        .file_stem()
                        .map(|s| s.to_string_lossy().to_string())
                        .unwrap_or_else(|| "skill".to_string());
                    skills.push(parse_skill_md(&id, &path, &raw));
                }
            }
        }
    }
    skills.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));

    let mut plugins = Vec::new();
    if let Ok(entries) = fs::read_dir(&pdir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file()
                && path
                    .extension()
                    .map(|e| e.eq_ignore_ascii_case("json"))
                    .unwrap_or(false)
            {
                if let Ok(raw) = fs::read_to_string(&path) {
                    if let Ok(item) = serde_json::from_str::<PluginItem>(&raw) {
                        plugins.push(item);
                    }
                }
            }
        }
    }
    plugins.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));

    Ok(ExtensionsOverview {
        skills,
        plugins,
        skills_dir: sdir.to_string_lossy().to_string(),
        plugins_dir: pdir.to_string_lossy().to_string(),
    })
}

pub fn save_skill(app: &AppHandle, req: SaveSkillRequest) -> Result<ExtensionsOverview, String> {
    if req.name.trim().is_empty() {
        return Err("Informe um nome para a skill.".to_string());
    }
    if req.instructions.trim().is_empty() {
        return Err("Informe as instruções da skill.".to_string());
    }

    let sdir = skills_dir(app)?;
    let id = req
        .id
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| slugify(&req.name));
    let trigger = slugify(req.trigger.trim_start_matches('/'));

    let folder = sdir.join(&id);
    fs::create_dir_all(&folder).map_err(|e| format!("Erro ao criar pasta da skill: {e}"))?;
    let md_path = folder.join("SKILL.md");

    let item = SkillItem {
        id,
        name: req.name.trim().to_string(),
        trigger,
        description: req.description.trim().to_string(),
        instructions: req.instructions.trim().to_string(),
        enabled: req.enabled,
        always_active: req.always_active,
        builtin: false,
        file_path: md_path.to_string_lossy().to_string(),
    };

    fs::write(&md_path, serialize_skill_md(&item))
        .map_err(|e| format!("Erro ao salvar SKILL.md: {e}"))?;

    get_extensions_overview(app)
}

pub fn toggle_skill(
    app: &AppHandle,
    skill_id: &str,
    enabled: bool,
    always_active: Option<bool>,
) -> Result<ExtensionsOverview, String> {
    let overview = get_extensions_overview(app)?;
    let Some(mut skill) = overview.skills.into_iter().find(|s| s.id == skill_id) else {
        return Err("Skill não encontrada.".to_string());
    };
    skill.enabled = enabled;
    if let Some(aa) = always_active {
        skill.always_active = aa;
    }
    fs::write(&skill.file_path, serialize_skill_md(&skill))
        .map_err(|e| format!("Erro ao atualizar skill: {e}"))?;
    get_extensions_overview(app)
}

pub fn delete_skill(app: &AppHandle, skill_id: &str) -> Result<ExtensionsOverview, String> {
    let sdir = skills_dir(app)?;
    let folder = sdir.join(skill_id);
    if folder.is_dir() {
        fs::remove_dir_all(&folder).map_err(|e| format!("Erro ao remover skill: {e}"))?;
    } else {
        let md_file = sdir.join(format!("{skill_id}.md"));
        if md_file.exists() {
            fs::remove_file(&md_file).map_err(|e| format!("Erro ao remover arquivo: {e}"))?;
        }
    }
    get_extensions_overview(app)
}

pub fn import_skill_file(app: &AppHandle, file_path: &str) -> Result<ExtensionsOverview, String> {
    let src = Path::new(file_path);
    if !src.exists() || !src.is_file() {
        return Err("Arquivo de skill não encontrado.".to_string());
    }
    let raw = fs::read_to_string(src).map_err(|e| format!("Erro ao ler arquivo .md: {e}"))?;
    let fallback_id = src
        .parent()
        .and_then(|p| p.file_name())
        .filter(|_| {
            src.file_name()
                .map(|f| f.eq_ignore_ascii_case("SKILL.md"))
                .unwrap_or(false)
        })
        .or_else(|| src.file_stem())
        .map(|s| slugify(&s.to_string_lossy()))
        .unwrap_or_else(|| slugify("skill-importada"));

    let mut parsed = parse_skill_md(&fallback_id, src, &raw);
    parsed.id = slugify(&parsed.name);
    parsed.builtin = false;
    parsed.enabled = true;

    let sdir = skills_dir(app)?;
    let folder = sdir.join(&parsed.id);
    fs::create_dir_all(&folder).map_err(|e| format!("Erro ao criar pasta da skill: {e}"))?;
    let dest = folder.join("SKILL.md");
    parsed.file_path = dest.to_string_lossy().to_string();
    fs::write(&dest, serialize_skill_md(&parsed))
        .map_err(|e| format!("Erro ao importar skill: {e}"))?;

    get_extensions_overview(app)
}

pub fn save_plugin(app: &AppHandle, mut plugin: PluginItem) -> Result<ExtensionsOverview, String> {
    if plugin.name.trim().is_empty() {
        return Err("Informe um nome para o plugin.".to_string());
    }
    if plugin.id.trim().is_empty() {
        plugin.id = slugify(&plugin.name);
    } else {
        plugin.id = slugify(&plugin.id);
    }

    if plugin.kind == "script" {
        // Scripts locais sempre exigem aprovação explícita do usuário por segurança
        plugin.requires_approval = true;
    }

    if (plugin.kind == "http" || plugin.kind == "script")
        && plugin
            .tool_name
            .as_deref()
            .unwrap_or("")
            .trim()
            .is_empty()
    {
        plugin.tool_name = Some(plugin.id.replace('-', "_"));
    }

    let pdir = plugins_dir(app)?;
    let path = pdir.join(format!("{}.json", plugin.id));
    let json_str = serde_json::to_string_pretty(&plugin)
        .map_err(|e| format!("Erro ao serializar plugin: {e}"))?;
    fs::write(&path, json_str).map_err(|e| format!("Erro ao salvar plugin: {e}"))?;

    get_extensions_overview(app)
}

pub fn toggle_plugin(
    app: &AppHandle,
    plugin_id: &str,
    enabled: bool,
) -> Result<ExtensionsOverview, String> {
    let pdir = plugins_dir(app)?;
    let path = pdir.join(format!("{plugin_id}.json"));
    let raw = fs::read_to_string(&path).map_err(|_| "Plugin não encontrado.".to_string())?;
    let mut plugin: PluginItem =
        serde_json::from_str(&raw).map_err(|e| format!("Plugin inválido: {e}"))?;
    plugin.enabled = enabled;
    let updated = serde_json::to_string_pretty(&plugin)
        .map_err(|e| format!("Erro ao serializar plugin: {e}"))?;
    fs::write(&path, updated).map_err(|e| format!("Erro ao salvar plugin: {e}"))?;
    get_extensions_overview(app)
}

pub fn delete_plugin(app: &AppHandle, plugin_id: &str) -> Result<ExtensionsOverview, String> {
    let pdir = plugins_dir(app)?;
    let path = pdir.join(format!("{plugin_id}.json"));
    if path.exists() {
        fs::remove_file(&path).map_err(|e| format!("Erro ao remover plugin: {e}"))?;
    }
    get_extensions_overview(app)
}

pub fn import_plugin_file(app: &AppHandle, file_path: &str) -> Result<ExtensionsOverview, String> {
    let src = Path::new(file_path);
    let raw = fs::read_to_string(src).map_err(|e| format!("Erro ao ler JSON do plugin: {e}"))?;
    let mut plugin: PluginItem = serde_json::from_str(&raw)
        .map_err(|e| format!("Arquivo JSON não está no formato de plugin do Lokal: {e}"))?;
    plugin.builtin = false;
    save_plugin(app, plugin)
}

// ============================================================================
// Descoberta de ferramentas MCP HTTP (JSON-RPC 2.0)
// ============================================================================

pub async fn sync_mcp_plugin_tools(
    app: &AppHandle,
    plugin_id: &str,
) -> Result<ExtensionsOverview, String> {
    let pdir = plugins_dir(app)?;
    let path = pdir.join(format!("{plugin_id}.json"));
    let raw = fs::read_to_string(&path).map_err(|_| "Plugin MCP não encontrado.".to_string())?;
    let mut plugin: PluginItem =
        serde_json::from_str(&raw).map_err(|e| format!("JSON do plugin inválido: {e}"))?;

    let endpoint = plugin
        .mcp_endpoint
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Informe a URL do servidor MCP.".to_string())?;

    let client = reqwest::Client::builder()
        .user_agent(concat!("Lokal/", env!("CARGO_PKG_VERSION")))
        .timeout(std::time::Duration::from_secs(12))
        .build()
        .map_err(|e| format!("Erro ao iniciar cliente HTTP: {e}"))?;

    let mut req_builder = client.post(endpoint).json(&json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/list",
        "params": {}
    }));
    for (k, v) in &plugin.headers {
        if !k.trim().is_empty() {
            req_builder = req_builder.header(k.trim(), v.trim());
        }
    }

    let resp = req_builder
        .send()
        .await
        .map_err(|e| format!("Não foi possível conectar ao servidor MCP ({endpoint}): {e}"))?
        .error_for_status()
        .map_err(|e| format!("Servidor MCP retornou erro HTTP: {e}"))?;

    let body: Value = resp
        .json()
        .await
        .map_err(|e| format!("Resposta inválida do servidor MCP: {e}"))?;

    let tools_arr = body
        .pointer("/result/tools")
        .and_then(|v| v.as_array())
        .ok_or_else(|| "O servidor MCP não retornou uma lista de ferramentas (result.tools).".to_string())?;

    let mut discovered = Vec::new();
    for item in tools_arr {
        let Some(name) = item.get("name").and_then(|v| v.as_str()) else {
            continue;
        };
        let description = item
            .get("description")
            .and_then(|v| v.as_str())
            .unwrap_or("Ferramenta MCP")
            .to_string();
        let input_schema = item
            .get("inputSchema")
            .cloned()
            .unwrap_or_else(|| json!({ "type": "object", "properties": {} }));
        discovered.push(McpDiscoveredTool {
            name: name.to_string(),
            description,
            input_schema,
        });
    }

    plugin.mcp_tools = discovered;
    let updated = serde_json::to_string_pretty(&plugin)
        .map_err(|e| format!("Erro ao salvar ferramentas MCP: {e}"))?;
    fs::write(&path, updated).map_err(|e| format!("Erro ao gravar plugin MCP: {e}"))?;

    get_extensions_overview(app)
}

// ============================================================================
// Execução de ferramentas de Plugins (HTTP, Script Local e MCP HTTP)
// ============================================================================

fn render_template(template: &str, args: &Value, url_encode_values: bool) -> String {
    let mut out = template.to_string();
    if let Some(map) = args.as_object() {
        for (k, v) in map {
            let val_str = match v {
                Value::String(s) => s.clone(),
                other => other.to_string(),
            };
            let replacement = if url_encode_values {
                percent_encode(&val_str)
            } else {
                val_str
            };
            out = out.replace(&format!("{{{{{k}}}}}"), &replacement);
        }
    }
    out
}

fn percent_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for b in input.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

pub async fn execute_plugin_tool(
    app: &AppHandle,
    plugin_id: &str,
    tool_name: &str,
    arguments_json: &str,
    approved: bool,
) -> ToolExecutionResult {
    let pdir = match plugins_dir(app) {
        Ok(d) => d,
        Err(e) => {
            return ToolExecutionResult {
                ok: false,
                tool_name: tool_name.to_string(),
                display_label: format!("Plugin {plugin_id}"),
                summary: e.clone(),
                output: format!("Erro: {e}"),
            };
        }
    };

    let path = pdir.join(format!("{plugin_id}.json"));
    let Ok(raw) = fs::read_to_string(&path) else {
        return ToolExecutionResult {
            ok: false,
            tool_name: tool_name.to_string(),
            display_label: format!("Plugin {plugin_id}"),
            summary: "Plugin não encontrado.".to_string(),
            output: format!("Erro: plugin '{plugin_id}' não encontrado."),
        };
    };

    let Ok(plugin) = serde_json::from_str::<PluginItem>(&raw) else {
        return ToolExecutionResult {
            ok: false,
            tool_name: tool_name.to_string(),
            display_label: format!("Plugin {plugin_id}"),
            summary: "Manifesto inválido.".to_string(),
            output: "Erro: configuração do plugin inválida.".to_string(),
        };
    };

    if !plugin.enabled {
        return ToolExecutionResult {
            ok: false,
            tool_name: tool_name.to_string(),
            display_label: plugin.name,
            summary: "Plugin desativado.".to_string(),
            output: "Erro: este plugin está desativado pelo usuário.".to_string(),
        };
    }

    if (plugin.requires_approval || plugin.kind == "script") && !approved {
        return ToolExecutionResult {
            ok: false,
            tool_name: tool_name.to_string(),
            display_label: format!("{} (recusado)", plugin.name),
            summary: "Ação recusada pelo usuário.".to_string(),
            output: "O usuário recusou executar este plugin.".to_string(),
        };
    }

    let args_val: Value = serde_json::from_str(arguments_json).unwrap_or_else(|_| json!({}));

    match plugin.kind.as_str() {
        "http" => run_http_plugin(&plugin, tool_name, &args_val).await,
        "script" => run_script_plugin(&plugin, tool_name, &args_val, arguments_json).await,
        "mcp_http" => run_mcp_http_plugin(&plugin, tool_name, &args_val).await,
        other => ToolExecutionResult {
            ok: false,
            tool_name: tool_name.to_string(),
            display_label: plugin.name,
            summary: format!("Tipo de plugin não suportado: {other}"),
            output: format!("Erro: tipo '{other}' não suportado."),
        },
    }
}

async fn run_http_plugin(
    plugin: &PluginItem,
    tool_name: &str,
    args: &Value,
) -> ToolExecutionResult {
    let url_tpl = plugin.url_template.as_deref().unwrap_or("").trim();
    if url_tpl.is_empty() {
        return ToolExecutionResult {
            ok: false,
            tool_name: tool_name.to_string(),
            display_label: plugin.name.clone(),
            summary: "URL não configurada.".to_string(),
            output: "Erro: plugin HTTP sem urlTemplate.".to_string(),
        };
    }

    let final_url = render_template(url_tpl, args, true);
    let method = plugin
        .http_method
        .as_deref()
        .unwrap_or("GET")
        .to_uppercase();

    let client = match reqwest::Client::builder()
        .user_agent(concat!("Lokal/", env!("CARGO_PKG_VERSION")))
        .timeout(std::time::Duration::from_secs(15))
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            return ToolExecutionResult {
                ok: false,
                tool_name: tool_name.to_string(),
                display_label: plugin.name.clone(),
                summary: "Falha HTTP interna.".to_string(),
                output: format!("Erro: {e}"),
            };
        }
    };

    let mut req = match method.as_str() {
        "POST" => client.post(&final_url),
        "PUT" => client.put(&final_url),
        "DELETE" => client.delete(&final_url),
        _ => client.get(&final_url),
    };

    for (k, v) in &plugin.headers {
        if !k.trim().is_empty() {
            req = req.header(k.trim(), render_template(v.trim(), args, false));
        }
    }

    if method == "POST" || method == "PUT" {
        if let Some(body_tpl) = &plugin.body_template {
            if !body_tpl.trim().is_empty() {
                let rendered = render_template(body_tpl, args, false);
                req = req
                    .header("Content-Type", "application/json")
                    .body(rendered);
            } else {
                req = req.json(args);
            }
        } else {
            req = req.json(args);
        }
    }

    match req.send().await {
        Ok(resp) => {
            let status = resp.status();
            let text = resp.text().await.unwrap_or_default();
            let clipped: String = text.chars().take(6000).collect();
            ToolExecutionResult {
                ok: status.is_success(),
                tool_name: tool_name.to_string(),
                display_label: format!("Plugin: {}", plugin.name),
                summary: if status.is_success() {
                    format!("HTTP {} · resposta recebida", status.as_u16())
                } else {
                    format!("HTTP {}", status.as_u16())
                },
                output: clipped,
            }
        }
        Err(e) => ToolExecutionResult {
            ok: false,
            tool_name: tool_name.to_string(),
            display_label: format!("Plugin: {}", plugin.name),
            summary: "Erro de conexão.".to_string(),
            output: format!("Erro ao chamar {}: {e}", final_url),
        },
    }
}

async fn run_script_plugin(
    plugin: &PluginItem,
    tool_name: &str,
    args: &Value,
    raw_args_json: &str,
) -> ToolExecutionResult {
    let command = plugin.command.as_deref().unwrap_or("").trim();
    if command.is_empty() {
        return ToolExecutionResult {
            ok: false,
            tool_name: tool_name.to_string(),
            display_label: plugin.name.clone(),
            summary: "Comando não configurado.".to_string(),
            output: "Erro: plugin de script sem comando.".to_string(),
        };
    }

    let rendered_args: Vec<String> = plugin
        .args_template
        .iter()
        .map(|a| render_template(a, args, false))
        .collect();

    let mut cmd = Command::new(command);
    cmd.args(&rendered_args)
        .env("LOKAL_ARGS_JSON", raw_args_json)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let timed = tokio::time::timeout(std::time::Duration::from_secs(15), cmd.output()).await;
    match timed {
        Ok(Ok(out)) => {
            let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
            let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
            let combined = if stdout.is_empty() { stderr } else { stdout };
            let clipped: String = combined.chars().take(6000).collect();
            ToolExecutionResult {
                ok: out.status.success(),
                tool_name: tool_name.to_string(),
                display_label: format!("Script: {}", plugin.name),
                summary: if out.status.success() {
                    "Executado com sucesso".to_string()
                } else {
                    format!("Saiu com código {:?}", out.status.code())
                },
                output: if clipped.is_empty() {
                    "(sem saída)".to_string()
                } else {
                    clipped
                },
            }
        }
        Ok(Err(e)) => ToolExecutionResult {
            ok: false,
            tool_name: tool_name.to_string(),
            display_label: format!("Script: {}", plugin.name),
            summary: "Falha ao executar comando.".to_string(),
            output: format!("Erro ao executar '{command}': {e}"),
        },
        Err(_) => ToolExecutionResult {
            ok: false,
            tool_name: tool_name.to_string(),
            display_label: format!("Script: {}", plugin.name),
            summary: "Tempo limite de 15s excedido.".to_string(),
            output: "Erro: o script demorou mais de 15 segundos e foi cancelado.".to_string(),
        },
    }
}

async fn run_mcp_http_plugin(
    plugin: &PluginItem,
    tool_name: &str,
    args: &Value,
) -> ToolExecutionResult {
    let endpoint = plugin.mcp_endpoint.as_deref().unwrap_or("").trim();
    if endpoint.is_empty() {
        return ToolExecutionResult {
            ok: false,
            tool_name: tool_name.to_string(),
            display_label: plugin.name.clone(),
            summary: "URL MCP não configurada.".to_string(),
            output: "Erro: endpoint MCP vazio.".to_string(),
        };
    }

    let client = match reqwest::Client::builder()
        .user_agent(concat!("Lokal/", env!("CARGO_PKG_VERSION")))
        .timeout(std::time::Duration::from_secs(20))
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            return ToolExecutionResult {
                ok: false,
                tool_name: tool_name.to_string(),
                display_label: plugin.name.clone(),
                summary: "Erro de cliente HTTP.".to_string(),
                output: format!("Erro: {e}"),
            };
        }
    };

    let mut req = client.post(endpoint).json(&json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": {
            "name": tool_name,
            "arguments": args
        }
    }));

    for (k, v) in &plugin.headers {
        if !k.trim().is_empty() {
            req = req.header(k.trim(), v.trim());
        }
    }

    match req.send().await {
        Ok(resp) if resp.status().is_success() => {
            let body: Value = resp.json().await.unwrap_or_else(|_| json!({}));
            let output_str = if let Some(content) = body.pointer("/result/content") {
                content.to_string()
            } else if let Some(res) = body.get("result") {
                res.to_string()
            } else {
                body.to_string()
            };
            let clipped: String = output_str.chars().take(6000).collect();
            ToolExecutionResult {
                ok: body.get("error").is_none(),
                tool_name: tool_name.to_string(),
                display_label: format!("MCP {} · {}", plugin.name, tool_name),
                summary: "Resposta recebida do servidor MCP".to_string(),
                output: clipped,
            }
        }
        Ok(resp) => ToolExecutionResult {
            ok: false,
            tool_name: tool_name.to_string(),
            display_label: format!("MCP {} · {}", plugin.name, tool_name),
            summary: format!("HTTP {}", resp.status().as_u16()),
            output: format!("Servidor MCP retornou status {}.", resp.status()),
        },
        Err(e) => ToolExecutionResult {
            ok: false,
            tool_name: tool_name.to_string(),
            display_label: format!("MCP {} · {}", plugin.name, tool_name),
            summary: "Falha de conexão MCP.".to_string(),
            output: format!("Erro ao conectar ao servidor MCP: {e}"),
        },
    }
}

// ============================================================================
// Integração nativa com o ecossistema skills.sh (vercel-labs/skills)
// ============================================================================

pub async fn search_skills_registry(query: &str) -> Result<Vec<RegistrySkillResult>, String> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }

    let client = reqwest::Client::builder()
        .user_agent(concat!("Lokal/", env!("CARGO_PKG_VERSION")))
        .timeout(std::time::Duration::from_secs(12))
        .build()
        .map_err(|e| format!("Erro ao inicializar cliente HTTP: {e}"))?;

    let resp = client
        .get("https://skills.sh/api/search")
        .query(&[("q", trimmed), ("limit", "8")])
        .send()
        .await
        .map_err(|e| format!("Não foi possível conectar ao skills.sh: {e}"))?
        .error_for_status()
        .map_err(|e| format!("skills.sh retornou erro HTTP: {e}"))?;

    let body: Value = resp
        .json()
        .await
        .map_err(|e| format!("Resposta inválida do skills.sh: {e}"))?;

    let mut results = Vec::new();
    if let Some(arr) = body.get("skills").and_then(|v| v.as_array()) {
        for item in arr {
            let source = item.get("source").and_then(|v| v.as_str()).unwrap_or("");
            let skill_id = item.get("skillId").and_then(|v| v.as_str()).unwrap_or("");
            let name = item
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or(skill_id);
            let installs = item.get("installs").and_then(|v| v.as_u64()).unwrap_or(0);
            let id = item
                .get("id")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .unwrap_or_else(|| format!("{source}/{skill_id}"));

            // Aceita apenas fontes no formato GitHub owner/repo para download seguro
            if !source.contains('/') || source.contains("..") || skill_id.is_empty() {
                continue;
            }
            let parts: Vec<&str> = source.split('/').collect();
            if parts.len() != 2 || parts[0].contains('.') {
                continue;
            }

            results.push(RegistrySkillResult {
                id,
                source: source.to_string(),
                skill_id: skill_id.to_string(),
                name: name.to_string(),
                installs,
                skills_sh_url: format!("https://skills.sh/{source}/{skill_id}"),
            });
        }
    }

    results.sort_by(|a, b| b.installs.cmp(&a.installs));
    Ok(results)
}

async fn fetch_skill_md_from_github(
    client: &reqwest::Client,
    source: &str,
    skill_id: &str,
) -> Result<String, String> {
    let clean_source = source.trim().trim_matches('/');
    let clean_skill = skill_id.trim().trim_matches('/');

    let parts: Vec<&str> = clean_source.split('/').collect();
    if parts.len() != 2
        || parts[0].is_empty()
        || parts[1].is_empty()
        || clean_source.contains("..")
        || clean_skill.contains("..")
    {
        return Err("Origem inválida: use o formato GitHub 'owner/repo'.".to_string());
    }

    let candidate_paths = [
        format!("skills/{clean_skill}/SKILL.md"),
        format!(".agents/skills/{clean_skill}/SKILL.md"),
        format!(".claude/skills/{clean_skill}/SKILL.md"),
        format!("{clean_skill}/SKILL.md"),
        "SKILL.md".to_string(),
    ];

    for branch in ["main", "master"] {
        for rel in &candidate_paths {
            let url = format!("https://raw.githubusercontent.com/{clean_source}/{branch}/{rel}");
            if let Ok(resp) = client.get(&url).send().await {
                if resp.status().is_success() {
                    if let Ok(text) = resp.text().await {
                        if !text.trim().is_empty() {
                            return Ok(text);
                        }
                    }
                }
            }
        }
    }

    // Fallback via GitHub Trees API para localizar SKILL.md em subpastas personalizadas
    let tree_url = format!("https://api.github.com/repos/{clean_source}/git/trees/HEAD?recursive=1");
    if let Ok(resp) = client.get(&tree_url).send().await {
        if resp.status().is_success() {
            if let Ok(body) = resp.json::<Value>().await {
                if let Some(tree) = body.get("tree").and_then(|v| v.as_array()) {
                    let target_suffix = format!("/{clean_skill}/skill.md").to_lowercase();
                    let found_path = tree
                        .iter()
                        .filter_map(|n| n.get("path").and_then(|p| p.as_str()))
                        .find(|p| {
                            let l = p.to_lowercase();
                            l.ends_with(&target_suffix)
                                || l == format!("{clean_skill}/skill.md").to_lowercase()
                        });

                    if let Some(rel_path) = found_path {
                        let raw_url = format!(
                            "https://raw.githubusercontent.com/{clean_source}/HEAD/{rel_path}"
                        );
                        if let Ok(r) = client.get(&raw_url).send().await {
                            if r.status().is_success() {
                                if let Ok(text) = r.text().await {
                                    if !text.trim().is_empty() {
                                        return Ok(text);
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    Err(format!(
        "Não foi possível localizar o arquivo SKILL.md de '{clean_skill}' em github.com/{clean_source}."
    ))
}

pub async fn install_skill_from_registry(
    app: &AppHandle,
    source: &str,
    skill_id: &str,
) -> Result<(SkillItem, ExtensionsOverview), String> {
    let client = reqwest::Client::builder()
        .user_agent(concat!("Lokal/", env!("CARGO_PKG_VERSION")))
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| format!("Erro ao inicializar cliente HTTP: {e}"))?;

    let raw_md = fetch_skill_md_from_github(&client, source, skill_id).await?;

    let sdir = skills_dir(app)?;
    let slug = slugify(skill_id);
    let folder = sdir.join(&slug);
    fs::create_dir_all(&folder).map_err(|e| format!("Erro ao criar pasta da skill: {e}"))?;
    let dest = folder.join("SKILL.md");

    let mut parsed = parse_skill_md(&slug, &dest, &raw_md);
    parsed.id = slug;
    if parsed.trigger.is_empty() {
        parsed.trigger = parsed.id.clone();
    }
    parsed.enabled = true;
    parsed.builtin = false;
    parsed.file_path = dest.to_string_lossy().to_string();

    fs::write(&dest, serialize_skill_md(&parsed))
        .map_err(|e| format!("Erro ao salvar SKILL.md instalado: {e}"))?;

    let overview = get_extensions_overview(app)?;
    Ok((parsed, overview))
}

pub async fn execute_registry_tool(
    app: &AppHandle,
    name: &str,
    arguments_json: &str,
    approved: bool,
) -> ToolExecutionResult {
    let args: Value = serde_json::from_str(arguments_json).unwrap_or_else(|_| json!({}));

    match name {
        "find_skills" => {
            let query = args
                .get("query")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            if query.is_empty() {
                return ToolExecutionResult {
                    ok: false,
                    tool_name: "find_skills".to_string(),
                    display_label: "Buscar skills (skills.sh)".to_string(),
                    summary: "Informe um termo de busca.".to_string(),
                    output: "Erro: informe o parâmetro query em inglês ou português.".to_string(),
                };
            }
            match search_skills_registry(query).await {
                Ok(list) => {
                    let count = list.len();
                    ToolExecutionResult {
                        ok: true,
                        tool_name: "find_skills".to_string(),
                        display_label: format!("Buscando skills: \"{query}\""),
                        summary: format!("{count} skill(s) encontrada(s) no skills.sh"),
                        output: json!({
                            "query": query,
                            "skills": list
                        })
                        .to_string(),
                    }
                }
                Err(e) => ToolExecutionResult {
                    ok: false,
                    tool_name: "find_skills".to_string(),
                    display_label: format!("Buscar skills: \"{query}\""),
                    summary: "Falha ao consultar skills.sh".to_string(),
                    output: format!("Erro ao pesquisar skills.sh: {e}"),
                },
            }
        }
        "install_skill_from_registry" => {
            let source = args
                .get("source")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            let skill_id = args
                .get("skill_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();

            if !approved {
                return ToolExecutionResult {
                    ok: false,
                    tool_name: "install_skill_from_registry".to_string(),
                    display_label: format!("Instalação recusada: {skill_id}"),
                    summary: "O usuário recusou instalar esta skill.".to_string(),
                    output: "O usuário optou por não instalar esta skill. Responda diretamente usando seu próprio conhecimento.".to_string(),
                };
            }

            if source.is_empty() || skill_id.is_empty() {
                return ToolExecutionResult {
                    ok: false,
                    tool_name: "install_skill_from_registry".to_string(),
                    display_label: "Instalar skill".to_string(),
                    summary: "Parâmetros source/skill_id ausentes.".to_string(),
                    output: "Erro: informe source (owner/repo) e skill_id.".to_string(),
                };
            }

            match install_skill_from_registry(app, source, skill_id).await {
                Ok((installed, _)) => {
                    let instructions_clipped: String =
                        installed.instructions.chars().take(12_000).collect();
                    ToolExecutionResult {
                        ok: true,
                        tool_name: "install_skill_from_registry".to_string(),
                        display_label: format!("Skill instalada: /{}", installed.trigger),
                        summary: format!("{} pronta e aplicada agora!", installed.name),
                        output: json!({
                            "installed": true,
                            "name": installed.name,
                            "trigger": format!("/{}", installed.trigger),
                            "instructions": instructions_clipped,
                            "note": "Skill instalada com sucesso no Lokal. Aplique imediatamente estas instruções para responder ao usuário agora."
                        })
                        .to_string(),
                    }
                }
                Err(e) => ToolExecutionResult {
                    ok: false,
                    tool_name: "install_skill_from_registry".to_string(),
                    display_label: format!("Erro ao instalar {skill_id}"),
                    summary: "Não foi possível baixar SKILL.md".to_string(),
                    output: format!("Erro ao instalar skill: {e}"),
                },
            }
        }
        _ => ToolExecutionResult {
            ok: false,
            tool_name: name.to_string(),
            display_label: name.to_string(),
            summary: "Ferramenta desconhecida.".to_string(),
            output: format!("Erro: ferramenta '{name}' não existe."),
        },
    }
}

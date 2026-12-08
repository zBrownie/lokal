use crate::attachments;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::net::IpAddr;
use std::path::{Component, Path, PathBuf};
use std::process::Stdio;
use tokio::process::Command;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolExecutionResult {
    pub ok: bool,
    pub tool_name: String,
    pub display_label: String,
    pub summary: String,
    pub output: String,
}

pub async fn execute_tool(
    name: &str,
    arguments_json: &str,
    web_enabled: bool,
    terminal_enabled: bool,
    workspace_dir: Option<&str>,
    write_approved: bool,
) -> ToolExecutionResult {
    let trimmed_args = arguments_json.trim();
    let args: Value = if trimmed_args.is_empty() {
        json!({})
    } else {
        match serde_json::from_str(trimmed_args) {
            Ok(v) => v,
            Err(e) => {
                return ToolExecutionResult {
                    ok: false,
                    tool_name: name.to_string(),
                    display_label: format!("Argumentos inválidos em {name}"),
                    summary: "JSON de argumentos inválido.".to_string(),
                    output: format!(
                        "Erro: os argumentos enviados para '{name}' não são um JSON válido ({e}). Corrija a sintaxe JSON e chame a ferramenta novamente."
                    ),
                };
            }
        }
    };

    match name {
        "get_current_datetime" => tool_current_datetime(),
        "calculate" => {
            let expr = args
                .get("expression")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            tool_calculate(expr)
        }
        "web_search" => {
            if !web_enabled {
                return ToolExecutionResult {
                    ok: false,
                    tool_name: name.to_string(),
                    display_label: "Pesquisa na Web bloqueada".to_string(),
                    summary: "O modo Web está desativado pelo usuário.".to_string(),
                    output: "Erro: a pesquisa na web está desativada. Responda apenas com seu conhecimento local ou peça ao usuário para ativar o botão Web.".to_string(),
                };
            }
            let query = args
                .get("query")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            tool_web_search(query).await
        }
        "fetch_webpage" => {
            if !web_enabled {
                return ToolExecutionResult {
                    ok: false,
                    tool_name: name.to_string(),
                    display_label: "Leitura de página bloqueada".to_string(),
                    summary: "O modo Web está desativado pelo usuário.".to_string(),
                    output: "Erro: acesso à internet desativado pelo usuário.".to_string(),
                };
            }
            let url = args
                .get("url")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            tool_fetch_webpage(url).await
        }
        "list_workspace_files" => {
            let sub = args.get("subfolder").and_then(|v| v.as_str()).unwrap_or("");
            tool_list_workspace_files(workspace_dir, sub).await
        }
        "search_in_workspace" => {
            let query = args
                .get("query")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            tool_search_in_workspace(workspace_dir, query).await
        }
        "read_workspace_file" => {
            let rel_path = args
                .get("relative_path")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            tool_read_workspace_file(workspace_dir, rel_path).await
        }
        "save_workspace_file" => {
            if !write_approved {
                return ToolExecutionResult {
                    ok: false,
                    tool_name: name.to_string(),
                    display_label: "Gravação não autorizada".to_string(),
                    summary: "O usuário não aprovou a gravação do arquivo.".to_string(),
                    output: "Erro: o usuário recusou salvar este arquivo.".to_string(),
                };
            }
            let rel_path = args
                .get("relative_path")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            let content = args
                .get("content")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            tool_save_workspace_file(workspace_dir, rel_path, content).await
        }
        "edit_workspace_file" => {
            if !write_approved {
                return ToolExecutionResult {
                    ok: false,
                    tool_name: name.to_string(),
                    display_label: "Edição não autorizada".to_string(),
                    summary: "Edição bloqueada no modo atual.".to_string(),
                    output: "Erro: a edição de arquivos não está autorizada neste modo.".to_string(),
                };
            }
            let rel_path = args
                .get("relative_path")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            let target = args
                .get("target_text")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let replacement = args
                .get("replacement_text")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            tool_edit_workspace_file(workspace_dir, rel_path, target, replacement).await
        }
        "run_terminal_command" => {
            if !terminal_enabled {
                return ToolExecutionResult {
                    ok: false,
                    tool_name: name.to_string(),
                    display_label: "Terminal desativado".to_string(),
                    summary: "O modo Terminal está desligado.".to_string(),
                    output: "Erro: a execução de comandos no terminal está desativada. Peça ao usuário para ligar o botão Terminal.".to_string(),
                };
            }
            if !write_approved {
                return ToolExecutionResult {
                    ok: false,
                    tool_name: name.to_string(),
                    display_label: "Comando recusado".to_string(),
                    summary: "O usuário recusou executar o comando.".to_string(),
                    output: "O usuário recusou a execução deste comando no terminal.".to_string(),
                };
            }
            let command = args
                .get("command")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            let working_dir = args
                .get("working_directory")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let timeout_secs = args
                .get("timeout_seconds")
                .and_then(|v| v.as_u64())
                .unwrap_or(30)
                .clamp(5, 120);
            tool_run_terminal_command(command, working_dir, workspace_dir, timeout_secs).await
        }
        _ => ToolExecutionResult {
            ok: false,
            tool_name: name.to_string(),
            display_label: format!("Ferramenta desconhecida: {name}"),
            summary: "Ferramenta não suportada.".to_string(),
            output: format!(
                "Erro: ferramenta '{name}' não existe. Use uma das ferramentas disponíveis: list_workspace_files, search_in_workspace, read_workspace_file, save_workspace_file, edit_workspace_file, run_terminal_command, web_search, fetch_webpage, calculate, get_current_datetime."
            ),
        },
    }
}

// ============================================================================
// 1. Data e hora local
// ============================================================================

#[cfg(windows)]
fn tool_current_datetime() -> ToolExecutionResult {
    use windows::Win32::System::SystemInformation::GetLocalTime;

    let st = unsafe { GetLocalTime() };
    let weekday = match st.wDayOfWeek {
        0 => "domingo",
        1 => "segunda-feira",
        2 => "terça-feira",
        3 => "quarta-feira",
        4 => "quinta-feira",
        5 => "sexta-feira",
        6 => "sábado",
        _ => "",
    };
    let month_name = match st.wMonth {
        1 => "janeiro",
        2 => "fevereiro",
        3 => "março",
        4 => "abril",
        5 => "maio",
        6 => "junho",
        7 => "julho",
        8 => "agosto",
        9 => "setembro",
        10 => "outubro",
        11 => "novembro",
        12 => "dezembro",
        _ => "",
    };

    let formatted = format!(
        "{}, {:02} de {} de {:04}, {:02}:{:02}:{:02}",
        weekday, st.wDay, month_name, st.wYear, st.wHour, st.wMinute, st.wSecond
    );
    let iso = format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}",
        st.wYear, st.wMonth, st.wDay, st.wHour, st.wMinute, st.wSecond
    );

    let output = json!({
        "local_datetime": formatted,
        "iso": iso,
        "year": st.wYear,
        "month": st.wMonth,
        "day": st.wDay,
        "weekday": weekday,
        "hour": st.wHour,
        "minute": st.wMinute
    })
    .to_string();

    ToolExecutionResult {
        ok: true,
        tool_name: "get_current_datetime".to_string(),
        display_label: "Data e hora local".to_string(),
        summary: formatted,
        output,
    }
}

#[cfg(not(windows))]
fn tool_current_datetime() -> ToolExecutionResult {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let summary = format!("Unix timestamp: {secs}");
    ToolExecutionResult {
        ok: true,
        tool_name: "get_current_datetime".to_string(),
        display_label: "Data e hora".to_string(),
        summary: summary.clone(),
        output: json!({ "unix_seconds": secs }).to_string(),
    }
}

// ============================================================================
// 2. Calculadora matemática segura (recursive-descent parser)
// ============================================================================

struct ExprParser<'a> {
    chars: &'a [u8],
    pos: usize,
}

impl<'a> ExprParser<'a> {
    fn new(input: &'a str) -> Self {
        Self {
            chars: input.as_bytes(),
            pos: 0,
        }
    }

    fn skip_ws(&mut self) {
        while self.pos < self.chars.len() && self.chars[self.pos].is_ascii_whitespace() {
            self.pos += 1;
        }
    }

    fn peek(&mut self) -> Option<u8> {
        self.skip_ws();
        self.chars.get(self.pos).copied()
    }

    fn parse_expr(&mut self) -> Result<f64, String> {
        let mut left = self.parse_term()?;
        while let Some(c) = self.peek() {
            match c {
                b'+' => {
                    self.pos += 1;
                    left += self.parse_term()?;
                }
                b'-' => {
                    self.pos += 1;
                    left -= self.parse_term()?;
                }
                _ => break,
            }
        }
        Ok(left)
    }

    fn parse_term(&mut self) -> Result<f64, String> {
        let mut left = self.parse_power()?;
        while let Some(c) = self.peek() {
            match c {
                b'*' => {
                    self.pos += 1;
                    left *= self.parse_power()?;
                }
                b'/' => {
                    self.pos += 1;
                    let right = self.parse_power()?;
                    if right == 0.0 {
                        return Err("Divisão por zero.".to_string());
                    }
                    left /= right;
                }
                b'%' => {
                    self.pos += 1;
                    let right = self.parse_power()?;
                    if right == 0.0 {
                        return Err("Módulo por zero.".to_string());
                    }
                    left %= right;
                }
                _ => break,
            }
        }
        Ok(left)
    }

    fn parse_power(&mut self) -> Result<f64, String> {
        let base = self.parse_unary()?;
        if self.peek() == Some(b'^') {
            self.pos += 1;
            let exp = self.parse_power()?;
            Ok(base.powf(exp))
        } else {
            Ok(base)
        }
    }

    fn parse_unary(&mut self) -> Result<f64, String> {
        match self.peek() {
            Some(b'+') => {
                self.pos += 1;
                self.parse_unary()
            }
            Some(b'-') => {
                self.pos += 1;
                Ok(-self.parse_unary()?)
            }
            _ => self.parse_postfix(),
        }
    }

    fn parse_postfix(&mut self) -> Result<f64, String> {
        let mut val = self.parse_primary()?;
        // Suporta sufixo de porcentagem (ex: 15% = 0.15) quando não seguido de dígito/'('
        self.skip_ws();
        if self.chars.get(self.pos) == Some(&b'%') {
            let next_non_ws = self.chars[self.pos + 1..]
                .iter()
                .find(|&&b| !b.is_ascii_whitespace())
                .copied();
            let is_binary_mod = matches!(
                next_non_ws,
                Some(b'0'..=b'9' | b'(' | b'.' | b'a'..=b'z' | b'A'..=b'Z')
            );
            if !is_binary_mod {
                self.pos += 1;
                val /= 100.0;
            }
        }
        Ok(val)
    }

    fn parse_primary(&mut self) -> Result<f64, String> {
        self.skip_ws();
        let Some(&c) = self.chars.get(self.pos) else {
            return Err("Expressão incompleta.".to_string());
        };

        if c == b'(' {
            self.pos += 1;
            let val = self.parse_expr()?;
            if self.peek() != Some(b')') {
                return Err("Parêntese não fechado.".to_string());
            }
            self.pos += 1;
            return Ok(val);
        }

        if c.is_ascii_digit() || c == b'.' {
            let start = self.pos;
            while self.pos < self.chars.len()
                && (self.chars[self.pos].is_ascii_digit() || self.chars[self.pos] == b'.')
            {
                self.pos += 1;
            }
            // Notação científica opcional (ex: 1e6, 2.5e-3)
            if self.pos < self.chars.len()
                && (self.chars[self.pos] == b'e' || self.chars[self.pos] == b'E')
            {
                let saved = self.pos;
                self.pos += 1;
                if self.pos < self.chars.len()
                    && (self.chars[self.pos] == b'+' || self.chars[self.pos] == b'-')
                {
                    self.pos += 1;
                }
                let exp_start = self.pos;
                while self.pos < self.chars.len() && self.chars[self.pos].is_ascii_digit() {
                    self.pos += 1;
                }
                if self.pos == exp_start {
                    self.pos = saved;
                }
            }
            let num_str = std::str::from_utf8(&self.chars[start..self.pos])
                .map_err(|_| "Número inválido.".to_string())?;
            return num_str
                .parse::<f64>()
                .map_err(|_| format!("Número inválido: {num_str}"));
        }

        if c.is_ascii_alphabetic() {
            let start = self.pos;
            while self.pos < self.chars.len() && self.chars[self.pos].is_ascii_alphabetic() {
                self.pos += 1;
            }
            let ident = std::str::from_utf8(&self.chars[start..self.pos])
                .unwrap_or("")
                .to_lowercase();

            if ident == "pi" {
                return Ok(std::f64::consts::PI);
            }
            if ident == "e" {
                return Ok(std::f64::consts::E);
            }

            if self.peek() != Some(b'(') {
                return Err(format!("Símbolo desconhecido: {ident}"));
            }
            self.pos += 1;
            let mut args = vec![self.parse_expr()?];
            while self.peek() == Some(b',') {
                self.pos += 1;
                args.push(self.parse_expr()?);
            }
            if self.peek() != Some(b')') {
                return Err(format!("Parêntese não fechado em {ident}(...)"));
            }
            self.pos += 1;

            return match ident.as_str() {
                "sqrt" => Ok(args[0].sqrt()),
                "abs" => Ok(args[0].abs()),
                "round" => Ok(args[0].round()),
                "floor" => Ok(args[0].floor()),
                "ceil" => Ok(args[0].ceil()),
                "sin" => Ok(args[0].sin()),
                "cos" => Ok(args[0].cos()),
                "tan" => Ok(args[0].tan()),
                "ln" => Ok(args[0].ln()),
                "log" | "log10" => Ok(args[0].log10()),
                "pow" if args.len() >= 2 => Ok(args[0].powf(args[1])),
                "min" => Ok(args.into_iter().fold(f64::INFINITY, f64::min)),
                "max" => Ok(args.into_iter().fold(f64::NEG_INFINITY, f64::max)),
                _ => Err(format!("Função matemática não suportada: {ident}")),
            };
        }

        Err(format!("Caractere inesperado na expressão: '{}'", c as char))
    }
}

fn tool_calculate(expression: &str) -> ToolExecutionResult {
    if expression.is_empty() {
        return ToolExecutionResult {
            ok: false,
            tool_name: "calculate".to_string(),
            display_label: "Calculadora".to_string(),
            summary: "Expressão vazia.".to_string(),
            output: "Erro: informe uma expressão matemática válida.".to_string(),
        };
    }

    // Normaliza operadores comuns (** -> ^, × -> *, ÷ -> /, vírgula decimal se não houver função)
    let mut normalized = expression
        .replace("**", "^")
        .replace('×', "*")
        .replace('÷', "/")
        .replace('−', "-");

    if !normalized.contains("min(")
        && !normalized.contains("max(")
        && !normalized.contains("pow(")
    {
        normalized = normalized.replace(',', ".");
    }

    let mut parser = ExprParser::new(&normalized);
    match parser.parse_expr() {
        Ok(val) if parser.peek().is_none() && val.is_finite() => {
            let formatted = if (val - val.round()).abs() < 1e-10 && val.abs() < 1e15 {
                format!("{}", val.round() as i64)
            } else {
                // Remove zeros à direita desnecessários
                let s = format!("{val:.8}");
                s.trim_end_matches('0').trim_end_matches('.').to_string()
            };

            ToolExecutionResult {
                ok: true,
                tool_name: "calculate".to_string(),
                display_label: format!("Cálculo: {expression}"),
                summary: format!("{expression} = {formatted}"),
                output: json!({
                    "expression": expression,
                    "result": val,
                    "formatted": formatted
                })
                .to_string(),
            }
        }
        Ok(_) => ToolExecutionResult {
            ok: false,
            tool_name: "calculate".to_string(),
            display_label: format!("Cálculo: {expression}"),
            summary: "Expressão inválida ou resultado infinito.".to_string(),
            output: format!("Erro ao avaliar expressão: {expression}"),
        },
        Err(e) => ToolExecutionResult {
            ok: false,
            tool_name: "calculate".to_string(),
            display_label: format!("Cálculo: {expression}"),
            summary: e.clone(),
            output: format!("Erro ao calcular '{expression}': {e}"),
        },
    }
}

// ============================================================================
// 3. Busca na Web e Leitura de Páginas (somente quando Web está ativado)
// ============================================================================

fn decode_html_entities(input: &str) -> String {
    input
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&nbsp;", " ")
        .replace("&#x27;", "'")
}

fn strip_html_tags(html: &str) -> String {
    let mut out = String::with_capacity(html.len() / 2);
    let mut in_tag = false;
    let mut last_space = false;

    for ch in html.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => {
                in_tag = false;
                if !last_space {
                    out.push(' ');
                    last_space = true;
                }
            }
            _ if !in_tag => {
                if ch.is_whitespace() {
                    if !last_space {
                        out.push(' ');
                        last_space = true;
                    }
                } else {
                    out.push(ch);
                    last_space = false;
                }
            }
            _ => {}
        }
    }

    decode_html_entities(out.trim())
}

fn remove_tag_blocks(html: &str, tag: &str) -> String {
    let lower = html.to_lowercase();
    let open = format!("<{tag}");
    let close = format!("</{tag}>");
    let mut result = String::with_capacity(html.len());
    let mut cursor = 0usize;

    while let Some(rel_start) = lower[cursor..].find(&open) {
        let start = cursor + rel_start;
        result.push_str(&html[cursor..start]);
        if let Some(rel_end) = lower[start..].find(&close) {
            cursor = start + rel_end + close.len();
        } else {
            cursor = html.len();
            break;
        }
    }
    if cursor < html.len() {
        result.push_str(&html[cursor..]);
    }
    result
}

fn extract_attr<'a>(tag: &'a str, attr: &str) -> Option<&'a str> {
    let needle = format!("{attr}=\"");
    let start = tag.find(&needle)? + needle.len();
    let rest = &tag[start..];
    let end = rest.find('"')?;
    Some(&rest[..end])
}

fn parse_ddg_html(html: &str) -> Vec<Value> {
    let mut results = Vec::new();
    let marker = "class=\"result__a\"";
    let mut pos = 0usize;

    while let Some(found) = html[pos..].find(marker) {
        let idx = pos + found;
        let tag_start = html[..idx].rfind('<').unwrap_or(idx);
        let Some(tag_end_rel) = html[tag_start..].find('>') else {
            break;
        };
        let tag_end = tag_start + tag_end_rel;
        let a_tag = &html[tag_start..=tag_end];

        let href = extract_attr(a_tag, "href").unwrap_or("");
        let clean_url = if let Some(uddg_idx) = href.find("uddg=") {
            let encoded = &href[uddg_idx + 5..];
            let end = encoded.find('&').unwrap_or(encoded.len());
            url_decode(&encoded[..end])
        } else {
            decode_html_entities(href)
        };

        let title = if let Some(close_rel) = html[tag_end + 1..].find("</a>") {
            strip_html_tags(&html[tag_end + 1..tag_end + 1 + close_rel])
        } else {
            String::new()
        };

        let search_window_end = (tag_end + 2000).min(html.len());
        let window = &html[tag_end..search_window_end];
        let snippet = if let Some(snip_idx) = window.find("result__snippet") {
            if let Some(gt) = window[snip_idx..].find('>') {
                let text_start = snip_idx + gt + 1;
                let text_end = window[text_start..]
                    .find("</a>")
                    .or_else(|| window[text_start..].find("</div>"))
                    .or_else(|| window[text_start..].find("</span>"))
                    .unwrap_or_else(|| (window.len() - text_start).min(400));
                strip_html_tags(&window[text_start..text_start + text_end])
            } else {
                String::new()
            }
        } else {
            String::new()
        };

        if !title.is_empty() && clean_url.starts_with("http") {
            results.push(json!({
                "title": title,
                "url": clean_url,
                "snippet": snippet
            }));
            if results.len() >= 5 {
                break;
            }
        }

        pos = tag_end + 1;
    }

    results
}

fn url_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        } else if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

async fn tool_web_search(query: &str) -> ToolExecutionResult {
    if query.is_empty() {
        return ToolExecutionResult {
            ok: false,
            tool_name: "web_search".to_string(),
            display_label: "Pesquisa na Web".to_string(),
            summary: "Consulta vazia.".to_string(),
            output: "Erro: informe um termo de pesquisa.".to_string(),
        };
    }

    let client = match reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
        .timeout(std::time::Duration::from_secs(12))
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            return ToolExecutionResult {
                ok: false,
                tool_name: "web_search".to_string(),
                display_label: format!("Pesquisa: {query}"),
                summary: "Erro interno de rede.".to_string(),
                output: format!("Erro ao criar cliente HTTP: {e}"),
            };
        }
    };

    // 1) Tenta DuckDuckGo HTML (sem API key)
    let mut results = Vec::new();
    if let Ok(resp) = client
        .post("https://html.duckduckgo.com/html/")
        .form(&[("q", query), ("kl", "br-pt")])
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(body) = resp.text().await {
                results = parse_ddg_html(&body);
            }
        }
    }

    // 2) Fallback: Wikipédia em Português (útil se DDG bloquear ou retornar vazio)
    if results.is_empty() {
        if let Ok(resp) = client
            .get("https://pt.wikipedia.org/w/api.php")
            .query(&[
                ("action", "query"),
                ("list", "search"),
                ("srsearch", query),
                ("utf8", "1"),
                ("format", "json"),
                ("srlimit", "5"),
            ])
            .send()
            .await
        {
            if let Ok(json_body) = resp.json::<Value>().await {
                if let Some(arr) = json_body["query"]["search"].as_array() {
                    for item in arr {
                        let title = item["title"].as_str().unwrap_or("");
                        let snippet = strip_html_tags(item["snippet"].as_str().unwrap_or(""));
                        if !title.is_empty() {
                            let url = format!(
                                "https://pt.wikipedia.org/wiki/{}",
                                title.replace(' ', "_")
                            );
                            results.push(json!({
                                "title": title,
                                "url": url,
                                "snippet": snippet
                            }));
                        }
                    }
                }
            }
        }
    }

    if results.is_empty() {
        return ToolExecutionResult {
            ok: false,
            tool_name: "web_search".to_string(),
            display_label: format!("Pesquisa: {query}"),
            summary: "Nenhum resultado encontrado.".to_string(),
            output: json!({
                "query": query,
                "results": [],
                "note": "Nenhum resultado retornado. Tente reformular a busca ou responda com o que você sabe."
            })
            .to_string(),
        };
    }

    let count = results.len();
    ToolExecutionResult {
        ok: true,
        tool_name: "web_search".to_string(),
        display_label: format!("Pesquisa na Web: {query}"),
        summary: format!("{count} resultados encontrados"),
        output: json!({
            "query": query,
            "results": results
        })
        .to_string(),
    }
}

fn is_blocked_host(host: &str) -> bool {
    let lower = host.to_lowercase();
    if lower == "localhost"
        || lower.ends_with(".local")
        || lower.ends_with(".internal")
        || lower == "0.0.0.0"
    {
        return true;
    }
    if let Ok(ip) = lower.parse::<IpAddr>() {
        return match ip {
            IpAddr::V4(v4) => {
                v4.is_loopback()
                    || v4.is_private()
                    || v4.is_link_local()
                    || v4.is_unspecified()
            }
            IpAddr::V6(v6) => v6.is_loopback() || v6.is_unspecified(),
        };
    }
    false
}

async fn tool_fetch_webpage(url_str: &str) -> ToolExecutionResult {
    let Ok(parsed) = reqwest::Url::parse(url_str) else {
        return ToolExecutionResult {
            ok: false,
            tool_name: "fetch_webpage".to_string(),
            display_label: "Leitura de página".to_string(),
            summary: "URL inválida.".to_string(),
            output: format!("Erro: URL inválida ({url_str})."),
        };
    };

    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return ToolExecutionResult {
            ok: false,
            tool_name: "fetch_webpage".to_string(),
            display_label: "Leitura de página".to_string(),
            summary: "Apenas links http/https são permitidos.".to_string(),
            output: "Erro: apenas URLs http ou https são suportadas.".to_string(),
        };
    }

    let host = parsed.host_str().unwrap_or("").to_string();
    if host.is_empty() || is_blocked_host(&host) {
        return ToolExecutionResult {
            ok: false,
            tool_name: "fetch_webpage".to_string(),
            display_label: "Leitura de página bloqueada".to_string(),
            summary: "Endereços locais ou privados não são permitidos.".to_string(),
            output: "Erro: acesso a endereços locais/privados bloqueado por segurança.".to_string(),
        };
    }

    let redirect_policy = reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() >= 5 {
            return attempt.error("Muitos redirecionamentos HTTP (máx. 5).");
        }
        let next = attempt.url();
        if next.scheme() != "http" && next.scheme() != "https" {
            return attempt.error("Redirecionamento para esquema não permitido.");
        }
        let next_host = next.host_str().unwrap_or("");
        if next_host.is_empty() || is_blocked_host(next_host) {
            return attempt.error("Redirecionamento para endereço local/privado bloqueado por segurança.");
        }
        attempt.follow()
    });

    let client = match reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
        .redirect(redirect_policy)
        .timeout(std::time::Duration::from_secs(12))
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            return ToolExecutionResult {
                ok: false,
                tool_name: "fetch_webpage".to_string(),
                display_label: format!("Lendo {host}"),
                summary: "Erro de cliente HTTP.".to_string(),
                output: format!("Erro: {e}"),
            };
        }
    };

    match client.get(parsed).send().await {
        Ok(resp) if resp.status().is_success() => {
            let body = resp.text().await.unwrap_or_default();
            let cleaned = remove_tag_blocks(&body, "script");
            let cleaned = remove_tag_blocks(&cleaned, "style");
            let cleaned = remove_tag_blocks(&cleaned, "noscript");
            let text = strip_html_tags(&cleaned);
            let truncated: String = text.chars().take(6000).collect();

            ToolExecutionResult {
                ok: true,
                tool_name: "fetch_webpage".to_string(),
                display_label: format!("Página lida: {host}"),
                summary: format!("{} caracteres extraídos", truncated.chars().count()),
                output: json!({
                    "url": url_str,
                    "content": truncated
                })
                .to_string(),
            }
        }
        Ok(resp) => ToolExecutionResult {
            ok: false,
            tool_name: "fetch_webpage".to_string(),
            display_label: format!("Erro ao abrir {host}"),
            summary: format!("HTTP {}", resp.status().as_u16()),
            output: format!("Não foi possível ler a página (status HTTP {}).", resp.status()),
        },
        Err(e) => ToolExecutionResult {
            ok: false,
            tool_name: "fetch_webpage".to_string(),
            display_label: format!("Erro ao abrir {host}"),
            summary: "Falha de conexão.".to_string(),
            output: format!("Erro ao acessar {url_str}: {e}"),
        },
    }
}

// ============================================================================
// 4. Pasta local autorizada pelo usuário (Nível 2 - Sandboxed)
// ============================================================================

const IGNORED_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    ".venv",
    "venv",
    "__pycache__",
    "dist",
    "build",
    ".next",
];

fn canonical_workspace_root(workspace_dir: Option<&str>) -> Result<PathBuf, String> {
    let raw = workspace_dir
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            "Nenhuma pasta local foi vinculada pelo usuário nesta conversa.".to_string()
        })?;
    let root = Path::new(raw);
    if !root.exists() || !root.is_dir() {
        return Err("A pasta vinculada não foi encontrada no disco.".to_string());
    }
    fs::canonicalize(root).map_err(|e| format!("Falha ao acessar pasta autorizada: {e}"))
}

fn sanitize_relative_path(rel: &str) -> Result<PathBuf, String> {
    let trimmed = rel.trim().trim_start_matches(['/', '\\']);
    let mut clean = PathBuf::new();
    for comp in Path::new(trimmed).components() {
        match comp {
            Component::Normal(part) => clean.push(part),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(
                    "Caminho bloqueado por segurança: apenas arquivos dentro da pasta autorizada são permitidos."
                        .to_string(),
                );
            }
        }
    }
    Ok(clean)
}

fn resolve_existing_inside(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let clean_rel = sanitize_relative_path(rel)?;
    let candidate = if clean_rel.as_os_str().is_empty() {
        root.to_path_buf()
    } else {
        root.join(clean_rel)
    };
    if !candidate.exists() {
        return Err(format!("Arquivo ou pasta não encontrado: {rel}"));
    }
    let canon = fs::canonicalize(&candidate)
        .map_err(|e| format!("Não foi possível abrir o caminho '{rel}': {e}"))?;
    if !canon.starts_with(root) {
        return Err("Acesso bloqueado: o caminho aponta para fora da pasta autorizada.".to_string());
    }
    Ok(canon)
}

fn collect_workspace_files_recursive(
    root: &Path,
    dir: &Path,
    depth: usize,
    max_depth: usize,
    out: &mut Vec<(String, PathBuf, u64)>,
    limit: usize,
) {
    if depth > max_depth || out.len() >= limit {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut items: Vec<_> = entries.flatten().collect();
    items.sort_by_key(|e| e.file_name());

    for entry in items {
        if out.len() >= limit {
            break;
        }
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if path.is_dir() {
            if IGNORED_DIRS
                .iter()
                .any(|d| d.eq_ignore_ascii_case(&name))
                || name.starts_with('.')
            {
                continue;
            }
            collect_workspace_files_recursive(root, &path, depth + 1, max_depth, out, limit);
        } else if path.is_file() {
            let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
            let rel = path
                .strip_prefix(root)
                .unwrap_or(&path)
                .to_string_lossy()
                .replace('\\', "/");
            out.push((rel, path, size));
        }
    }
}

async fn tool_list_workspace_files(
    workspace_dir: Option<&str>,
    subfolder: &str,
) -> ToolExecutionResult {
    let root = match canonical_workspace_root(workspace_dir) {
        Ok(r) => r,
        Err(e) => {
            return ToolExecutionResult {
                ok: false,
                tool_name: "list_workspace_files".to_string(),
                display_label: "Pasta local".to_string(),
                summary: e.clone(),
                output: format!("Erro: {e}"),
            };
        }
    };

    let target_dir = match resolve_existing_inside(&root, subfolder) {
        Ok(d) if d.is_dir() => d,
        Ok(_) => {
            return ToolExecutionResult {
                ok: false,
                tool_name: "list_workspace_files".to_string(),
                display_label: "Listar arquivos".to_string(),
                summary: "O caminho informado não é uma pasta.".to_string(),
                output: "Erro: o caminho informado não é uma pasta.".to_string(),
            };
        }
        Err(e) => {
            return ToolExecutionResult {
                ok: false,
                tool_name: "list_workspace_files".to_string(),
                display_label: "Listar arquivos".to_string(),
                summary: e.clone(),
                output: format!("Erro: {e}"),
            };
        }
    };

    let root_clone = root.clone();
    let target_clone = target_dir.clone();
    let files = tokio::task::spawn_blocking(move || {
        let mut found = Vec::new();
        collect_workspace_files_recursive(&root_clone, &target_clone, 0, 3, &mut found, 120);
        found
    })
    .await
    .unwrap_or_default();

    let count = files.len();
    let list_json: Vec<Value> = files
        .into_iter()
        .map(|(rel, _, size)| {
            json!({
                "path": rel,
                "size_kb": ((size as f64 / 1024.0) * 10.0).round() / 10.0
            })
        })
        .collect();

    ToolExecutionResult {
        ok: true,
        tool_name: "list_workspace_files".to_string(),
        display_label: if subfolder.trim().is_empty() {
            "Listando arquivos da pasta".to_string()
        } else {
            format!("Listando pasta: {subfolder}")
        },
        summary: format!("{count} arquivos encontrados"),
        output: json!({
            "total_listed": count,
            "files": list_json
        })
        .to_string(),
    }
}

fn extract_searchable_text(path: &Path, size: u64) -> Option<String> {
    if size > 15 * 1024 * 1024 {
        return None;
    }
    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();

    if ext == "pdf" {
        let bytes = fs::read(path).ok()?;
        let text = std::panic::catch_unwind(|| pdf_extract::extract_text_from_mem(&bytes))
            .ok()?
            .ok()?;
        return Some(text);
    }

    let text_exts = [
        "txt", "md", "csv", "json", "xml", "html", "htm", "log", "yaml", "yml", "toml", "ini",
        "js", "jsx", "ts", "tsx", "py", "rs", "java", "c", "cpp", "h", "cs", "go", "php", "rb",
        "sh", "ps1", "sql", "css",
    ];
    if !text_exts.contains(&ext.as_str()) {
        return None;
    }

    let bytes = fs::read(path).ok()?;
    if bytes.iter().take(2048).any(|&b| b == 0) {
        return None;
    }
    Some(String::from_utf8_lossy(&bytes).to_string())
}

fn make_snippet_around(text: &str, query_lower: &str) -> Option<String> {
    let lower = text.to_lowercase();
    let idx = lower.find(query_lower)?;
    // Evita cortar no meio de caractere UTF-8 multi-byte
    let mut start = idx.saturating_sub(140);
    while start > 0 && !text.is_char_boundary(start) {
        start -= 1;
    }
    let mut end = (idx + query_lower.len() + 220).min(text.len());
    while end < text.len() && !text.is_char_boundary(end) {
        end += 1;
    }
    let snippet = text[start..end]
        .replace(['\r', '\n'], " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    Some(snippet)
}

async fn tool_search_in_workspace(
    workspace_dir: Option<&str>,
    query: &str,
) -> ToolExecutionResult {
    if query.is_empty() {
        return ToolExecutionResult {
            ok: false,
            tool_name: "search_in_workspace".to_string(),
            display_label: "Buscar nos documentos".to_string(),
            summary: "Termo de busca vazio.".to_string(),
            output: "Erro: informe uma palavra ou termo para buscar nos arquivos.".to_string(),
        };
    }

    let root = match canonical_workspace_root(workspace_dir) {
        Ok(r) => r,
        Err(e) => {
            return ToolExecutionResult {
                ok: false,
                tool_name: "search_in_workspace".to_string(),
                display_label: format!("Buscar: {query}"),
                summary: e.clone(),
                output: format!("Erro: {e}"),
            };
        }
    };

    let q_lower = query.to_lowercase();
    let matches = tokio::task::spawn_blocking(move || {
        let mut all_files = Vec::new();
        collect_workspace_files_recursive(&root, &root, 0, 3, &mut all_files, 150);

        let mut results = Vec::new();
        for (rel, path, size) in all_files {
            if results.len() >= 10 {
                break;
            }
            let name_match = rel.to_lowercase().contains(&q_lower);
            let content_snippet = extract_searchable_text(&path, size)
                .and_then(|txt| make_snippet_around(&txt, &q_lower));

            if name_match || content_snippet.is_some() {
                results.push(json!({
                    "path": rel,
                    "matched_in_filename": name_match,
                    "snippet": content_snippet.unwrap_or_default()
                }));
            }
        }
        results
    })
    .await
    .unwrap_or_default();

    let count = matches.len();
    ToolExecutionResult {
        ok: true,
        tool_name: "search_in_workspace".to_string(),
        display_label: format!("Busca na pasta: \"{query}\""),
        summary: if count == 0 {
            "Nenhuma ocorrência encontrada".to_string()
        } else {
            format!("{count} arquivo(s) encontrado(s)")
        },
        output: json!({
            "query": query,
            "matches": matches
        })
        .to_string(),
    }
}

async fn tool_read_workspace_file(
    workspace_dir: Option<&str>,
    relative_path: &str,
) -> ToolExecutionResult {
    if relative_path.is_empty() {
        return ToolExecutionResult {
            ok: false,
            tool_name: "read_workspace_file".to_string(),
            display_label: "Ler arquivo".to_string(),
            summary: "Caminho do arquivo vazio.".to_string(),
            output: "Erro: informe o relative_path do arquivo a ler.".to_string(),
        };
    }

    let root = match canonical_workspace_root(workspace_dir) {
        Ok(r) => r,
        Err(e) => {
            return ToolExecutionResult {
                ok: false,
                tool_name: "read_workspace_file".to_string(),
                display_label: format!("Ler {relative_path}"),
                summary: e.clone(),
                output: format!("Erro: {e}"),
            };
        }
    };

    let target = match resolve_existing_inside(&root, relative_path) {
        Ok(p) if p.is_file() => p,
        Ok(_) => {
            return ToolExecutionResult {
                ok: false,
                tool_name: "read_workspace_file".to_string(),
                display_label: format!("Ler {relative_path}"),
                summary: "O caminho informado é uma pasta, não um arquivo.".to_string(),
                output: "Erro: informe o caminho de um arquivo, não de uma pasta.".to_string(),
            };
        }
        Err(e) => {
            return ToolExecutionResult {
                ok: false,
                tool_name: "read_workspace_file".to_string(),
                display_label: format!("Ler {relative_path}"),
                summary: e.clone(),
                output: format!("Erro: {e}"),
            };
        }
    };

    match attachments::read_attachment_file(target.to_string_lossy().to_string(), Some(20_000)).await
    {
        Ok(payload) => ToolExecutionResult {
            ok: true,
            tool_name: "read_workspace_file".to_string(),
            display_label: format!("Arquivo lido: {}", payload.file_name),
            summary: format!("~{} tokens", payload.estimated_tokens),
            output: json!({
                "path": relative_path,
                "truncated": payload.truncated,
                "content": payload.content
            })
            .to_string(),
        },
        Err(e) => ToolExecutionResult {
            ok: false,
            tool_name: "read_workspace_file".to_string(),
            display_label: format!("Erro ao ler {relative_path}"),
            summary: e.clone(),
            output: format!("Erro ao ler arquivo: {e}"),
        },
    }
}

async fn tool_save_workspace_file(
    workspace_dir: Option<&str>,
    relative_path: &str,
    content: &str,
) -> ToolExecutionResult {
    if relative_path.is_empty() {
        return ToolExecutionResult {
            ok: false,
            tool_name: "save_workspace_file".to_string(),
            display_label: "Salvar arquivo".to_string(),
            summary: "Nome de arquivo vazio.".to_string(),
            output: "Erro: informe o relative_path do arquivo a salvar.".to_string(),
        };
    }

    let root = match canonical_workspace_root(workspace_dir) {
        Ok(r) => r,
        Err(e) => {
            return ToolExecutionResult {
                ok: false,
                tool_name: "save_workspace_file".to_string(),
                display_label: format!("Salvar {relative_path}"),
                summary: e.clone(),
                output: format!("Erro: {e}"),
            };
        }
    };

    let clean_rel = match sanitize_relative_path(relative_path) {
        Ok(p) if !p.as_os_str().is_empty() => p,
        Ok(_) => {
            return ToolExecutionResult {
                ok: false,
                tool_name: "save_workspace_file".to_string(),
                display_label: "Salvar arquivo".to_string(),
                summary: "Nome de arquivo inválido.".to_string(),
                output: "Erro: nome de arquivo inválido.".to_string(),
            };
        }
        Err(e) => {
            return ToolExecutionResult {
                ok: false,
                tool_name: "save_workspace_file".to_string(),
                display_label: format!("Salvar {relative_path}"),
                summary: e.clone(),
                output: format!("Erro: {e}"),
            };
        }
    };

    let full_path = root.join(&clean_rel);
    if let Some(parent) = full_path.parent() {
        if let Err(e) = fs::create_dir_all(parent) {
            return ToolExecutionResult {
                ok: false,
                tool_name: "save_workspace_file".to_string(),
                display_label: format!("Salvar {relative_path}"),
                summary: "Não foi possível criar subpasta.".to_string(),
                output: format!("Erro ao criar pasta destino: {e}"),
            };
        }
        if let Ok(canon_parent) = fs::canonicalize(parent) {
            if !canon_parent.starts_with(&root) {
                return ToolExecutionResult {
                    ok: false,
                    tool_name: "save_workspace_file".to_string(),
                    display_label: "Gravação bloqueada".to_string(),
                    summary: "Destino fora da pasta autorizada.".to_string(),
                    output: "Erro: destino fora da pasta autorizada.".to_string(),
                };
            }
        }
    }

    match fs::write(&full_path, content) {
        Ok(_) => ToolExecutionResult {
            ok: true,
            tool_name: "save_workspace_file".to_string(),
            display_label: format!("Arquivo salvo: {}", clean_rel.to_string_lossy()),
            summary: format!("{} bytes gravados", content.len()),
            output: json!({
                "saved": true,
                "path": clean_rel.to_string_lossy().replace('\\', "/"),
                "bytes": content.len()
            })
            .to_string(),
        },
        Err(e) => ToolExecutionResult {
            ok: false,
            tool_name: "save_workspace_file".to_string(),
            display_label: format!("Erro ao salvar {relative_path}"),
            summary: e.to_string(),
            output: format!("Erro ao gravar arquivo: {e}"),
        },
    }
}

// ============================================================================
// 5. Execução de comandos no Terminal (PowerShell no Windows / sh no Unix)
// ============================================================================

async fn tool_run_terminal_command(
    command: &str,
    working_directory: Option<&str>,
    workspace_dir: Option<&str>,
    timeout_secs: u64,
) -> ToolExecutionResult {
    if command.is_empty() {
        return ToolExecutionResult {
            ok: false,
            tool_name: "run_terminal_command".to_string(),
            display_label: "Terminal".to_string(),
            summary: "Comando vazio.".to_string(),
            output: "Erro: informe um comando para executar no terminal.".to_string(),
        };
    }

    let resolved_cwd: Option<PathBuf> = working_directory
        .map(PathBuf::from)
        .filter(|p| p.exists() && p.is_dir())
        .or_else(|| {
            workspace_dir
                .map(PathBuf::from)
                .filter(|p| p.exists() && p.is_dir())
        })
        .or_else(|| {
            std::env::var_os("USERPROFILE")
                .or_else(|| std::env::var_os("HOME"))
                .map(PathBuf::from)
                .filter(|p| p.exists() && p.is_dir())
        });

    let short_cmd: String = command.chars().take(60).collect();
    let display_label = if command.chars().count() > 60 {
        format!("Terminal: {short_cmd}...")
    } else {
        format!("Terminal: {short_cmd}")
    };

    #[cfg(windows)]
    let mut cmd = {
        let wrapped = format!(
            "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $OutputEncoding = [System.Text.Encoding]::UTF8; {command}"
        );
        let mut c = Command::new("powershell.exe");
        c.args(["-NoProfile", "-NonInteractive", "-Command", &wrapped])
            .creation_flags(CREATE_NO_WINDOW);
        c
    };

    #[cfg(not(windows))]
    let mut cmd = {
        let mut c = Command::new("sh");
        c.args(["-c", command]);
        c
    };

    if let Some(cwd) = &resolved_cwd {
        cmd.current_dir(cwd);
    }

    cmd.stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    let timed = tokio::time::timeout(
        std::time::Duration::from_secs(timeout_secs),
        cmd.output(),
    )
    .await;

    match timed {
        Ok(Ok(out)) => {
            let exit_code = out.status.code().unwrap_or(-1);
            let stdout_raw = String::from_utf8_lossy(&out.stdout).trim().to_string();
            let stderr_raw = String::from_utf8_lossy(&out.stderr).trim().to_string();

            let stdout_clipped: String = stdout_raw.chars().take(7_000).collect();
            let stderr_clipped: String = stderr_raw.chars().take(2_500).collect();
            let truncated = stdout_raw.chars().count() > 7_000 || stderr_raw.chars().count() > 2_500;

            let summary = if out.status.success() {
                if stdout_clipped.is_empty() {
                    "Concluído (sem saída)".to_string()
                } else {
                    format!("Concluído (código 0 · {} chars)", stdout_raw.chars().count())
                }
            } else {
                format!("Falhou (código {exit_code})")
            };

            ToolExecutionResult {
                ok: out.status.success(),
                tool_name: "run_terminal_command".to_string(),
                display_label,
                summary,
                output: json!({
                    "command": command,
                    "cwd": resolved_cwd.map(|p| p.to_string_lossy().to_string()),
                    "exit_code": exit_code,
                    "stdout": stdout_clipped,
                    "stderr": stderr_clipped,
                    "truncated": truncated
                })
                .to_string(),
            }
        }
        Ok(Err(e)) => ToolExecutionResult {
            ok: false,
            tool_name: "run_terminal_command".to_string(),
            display_label,
            summary: "Falha ao abrir terminal.".to_string(),
            output: format!("Erro ao iniciar shell para executar comando: {e}"),
        },
        Err(_) => ToolExecutionResult {
            ok: false,
            tool_name: "run_terminal_command".to_string(),
            display_label,
            summary: format!("Tempo limite de {timeout_secs}s excedido"),
            output: format!(
                "Erro: o comando excedeu o limite de {timeout_secs} segundos e foi encerrado."
            ),
        },
    }
}

async fn tool_edit_workspace_file(
    workspace_dir: Option<&str>,
    relative_path: &str,
    target_text: &str,
    replacement_text: &str,
) -> ToolExecutionResult {
    if relative_path.is_empty() || target_text.is_empty() {
        return ToolExecutionResult {
            ok: false,
            tool_name: "edit_workspace_file".to_string(),
            display_label: "Editar arquivo".to_string(),
            summary: "Parâmetros obrigatórios ausentes.".to_string(),
            output: "Erro: informe relative_path e target_text para editar o arquivo.".to_string(),
        };
    }

    let root = match canonical_workspace_root(workspace_dir) {
        Ok(r) => r,
        Err(e) => {
            return ToolExecutionResult {
                ok: false,
                tool_name: "edit_workspace_file".to_string(),
                display_label: format!("Editar {relative_path}"),
                summary: e.clone(),
                output: format!("Erro: {e}"),
            };
        }
    };

    let target = match resolve_existing_inside(&root, relative_path) {
        Ok(p) if p.is_file() => p,
        Ok(_) => {
            return ToolExecutionResult {
                ok: false,
                tool_name: "edit_workspace_file".to_string(),
                display_label: format!("Editar {relative_path}"),
                summary: "O caminho não é um arquivo.".to_string(),
                output: "Erro: o caminho informado não é um arquivo.".to_string(),
            };
        }
        Err(e) => {
            return ToolExecutionResult {
                ok: false,
                tool_name: "edit_workspace_file".to_string(),
                display_label: format!("Editar {relative_path}"),
                summary: e.clone(),
                output: format!("Erro: {e}"),
            };
        }
    };

    let original = match fs::read_to_string(&target) {
        Ok(s) => s,
        Err(e) => {
            return ToolExecutionResult {
                ok: false,
                tool_name: "edit_workspace_file".to_string(),
                display_label: format!("Editar {relative_path}"),
                summary: "Falha ao ler arquivo.".to_string(),
                output: format!("Erro ao ler arquivo para edição: {e}"),
            };
        }
    };

    if !original.contains(target_text) {
        return ToolExecutionResult {
            ok: false,
            tool_name: "edit_workspace_file".to_string(),
            display_label: format!("Editar {relative_path}"),
            summary: "Trecho alvo não encontrado.".to_string(),
            output: "Erro: o target_text não foi encontrado exatamente no arquivo. Leia o arquivo primeiro com read_workspace_file ou use save_workspace_file.".to_string(),
        };
    }

    let updated = original.replacen(target_text, replacement_text, 1);
    match fs::write(&target, &updated) {
        Ok(_) => ToolExecutionResult {
            ok: true,
            tool_name: "edit_workspace_file".to_string(),
            display_label: format!("Arquivo editado: {relative_path}"),
            summary: format!("{} bytes atualizados", updated.len()),
            output: json!({
                "edited": true,
                "path": relative_path,
                "bytes": updated.len()
            })
            .to_string(),
        },
        Err(e) => ToolExecutionResult {
            ok: false,
            tool_name: "edit_workspace_file".to_string(),
            display_label: format!("Erro ao editar {relative_path}"),
            summary: e.to_string(),
            output: format!("Erro ao gravar edição no arquivo: {e}"),
        },
    }
}

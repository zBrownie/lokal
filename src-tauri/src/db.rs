use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Conversation {
    pub id: String,
    pub title: String,
    pub model_name: Option<String>,
    pub profile_id: String,
    pub system_prompt: String,
    pub workspace_dir: Option<String>,
    pub permission_mode: String, // "plan" | "edit" | "yolo"
    pub created_at: i64,
    pub updated_at: i64,
    pub message_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessage {
    pub id: String,
    pub conversation_id: String,
    pub role: String, // "user" | "assistant"
    pub content: String,
    pub reasoning: Option<String>,
    pub tool_events: Option<String>,
    pub images_json: Option<String>,
    pub tokens_per_sec: Option<f64>,
    pub completion_tokens: Option<i64>,
    pub prompt_tokens: Option<i64>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddMessageRequest {
    pub conversation_id: String,
    pub role: String,
    pub content: String,
    pub reasoning: Option<String>,
    pub tool_events: Option<String>,
    pub images_json: Option<String>,
    pub tokens_per_sec: Option<f64>,
    pub completion_tokens: Option<i64>,
    pub prompt_tokens: Option<i64>,
    pub model_name: Option<String>,
}

pub struct DbState {
    conn: Mutex<Option<Connection>>,
}

impl DbState {
    pub fn new() -> Self {
        Self {
            conn: Mutex::new(None),
        }
    }

    fn db_path(app: &AppHandle) -> Result<PathBuf, String> {
        let base = app
            .path()
            .app_local_data_dir()
            .map_err(|e| format!("Não foi possível localizar pasta de dados: {e}"))?;
        fs::create_dir_all(&base).map_err(|e| format!("Falha ao criar pasta de dados: {e}"))?;
        Ok(base.join("history.db"))
    }

    fn with_conn<F, T>(&self, app: &AppHandle, f: F) -> Result<T, String>
    where
        F: FnOnce(&Connection) -> Result<T, String>,
    {
        let mut guard = self
            .conn
            .lock()
            .map_err(|_| "Falha ao acessar banco de dados local.".to_string())?;

        if guard.is_none() {
            let path = Self::db_path(app)?;
            let conn = Connection::open(&path)
                .map_err(|e| format!("Falha ao abrir banco de histórico SQLite: {e}"))?;

            conn.execute_batch(
                "PRAGMA journal_mode = WAL;
                 PRAGMA foreign_keys = ON;
                 CREATE TABLE IF NOT EXISTS conversations (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    model_name TEXT,
                    profile_id TEXT NOT NULL DEFAULT 'balanced',
                    system_prompt TEXT NOT NULL DEFAULT '',
                    workspace_dir TEXT,
                    permission_mode TEXT NOT NULL DEFAULT 'edit',
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL
                 );
                 CREATE TABLE IF NOT EXISTS messages (
                    id TEXT PRIMARY KEY,
                    conversation_id TEXT NOT NULL,
                    role TEXT NOT NULL,
                    content TEXT NOT NULL,
                    reasoning TEXT,
                    tool_events TEXT,
                    images_json TEXT,
                    tokens_per_sec REAL,
                    completion_tokens INTEGER,
                    prompt_tokens INTEGER,
                    created_at INTEGER NOT NULL,
                    FOREIGN KEY(conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
                 );
                 CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, created_at);",
            )
            .map_err(|e| format!("Erro ao inicializar tabelas do histórico: {e}"))?;

            // Migração segura para bancos criados anteriormente
            let _ = conn.execute("ALTER TABLE messages ADD COLUMN tool_events TEXT", []);
            let _ = conn.execute("ALTER TABLE messages ADD COLUMN images_json TEXT", []);
            let _ = conn.execute("ALTER TABLE conversations ADD COLUMN workspace_dir TEXT", []);
            let _ = conn.execute(
                "ALTER TABLE conversations ADD COLUMN permission_mode TEXT NOT NULL DEFAULT 'edit'",
                [],
            );

            *guard = Some(conn);
        }

        let conn = guard.as_ref().unwrap();
        f(conn)
    }
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn make_short_title(text: &str) -> String {
    let effective = if let Some(idx) = text.find("\n<<<END_ATTACHMENTS>>>\n") {
        &text[idx + "\n<<<END_ATTACHMENTS>>>\n".len()..]
    } else {
        text
    };
    let first_line = effective.lines().next().unwrap_or(effective).trim();
    let cleaned: String = first_line.split_whitespace().collect::<Vec<_>>().join(" ");
    if cleaned.is_empty() {
        return "Nova conversa".to_string();
    }
    let mut chars = cleaned.chars();
    let truncated: String = chars.by_ref().take(48).collect();
    if chars.next().is_some() {
        format!("{truncated}...")
    } else {
        truncated
    }
}

pub fn list_conversations(app: &AppHandle, db: &DbState) -> Result<Vec<Conversation>, String> {
    db.with_conn(app, |conn| {
        let mut stmt = conn
            .prepare(
                "SELECT c.id, c.title, c.model_name, c.profile_id, c.system_prompt, c.workspace_dir, c.permission_mode, c.created_at, c.updated_at,
                        (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS msg_count
                 FROM conversations c
                 ORDER BY c.updated_at DESC",
            )
            .map_err(|e| format!("Erro ao consultar conversas: {e}"))?;

        let rows = stmt
            .query_map([], |row| {
                Ok(Conversation {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    model_name: row.get(2)?,
                    profile_id: row.get(3)?,
                    system_prompt: row.get(4)?,
                    workspace_dir: row.get(5)?,
                    permission_mode: row.get(6)?,
                    created_at: row.get(7)?,
                    updated_at: row.get(8)?,
                    message_count: row.get(9)?,
                })
            })
            .map_err(|e| format!("Erro ao ler conversas: {e}"))?;

        let mut list = Vec::new();
        for item in rows {
            list.push(item.map_err(|e| format!("Erro ao mapear conversa: {e}"))?);
        }
        Ok(list)
    })
}

pub fn create_conversation(
    app: &AppHandle,
    db: &DbState,
    title: Option<String>,
    model_name: Option<String>,
    profile_id: Option<String>,
    system_prompt: Option<String>,
    workspace_dir: Option<String>,
    permission_mode: Option<String>,
) -> Result<Conversation, String> {
    db.with_conn(app, |conn| {
        let id = Uuid::new_v4().to_string();
        let now = now_ms();
        let title = title
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty())
            .unwrap_or_else(|| "Nova conversa".to_string());
        let profile_id = profile_id.unwrap_or_else(|| "balanced".to_string());
        let system_prompt = system_prompt.unwrap_or_default();
        let permission_mode = match permission_mode.as_deref() {
            Some("plan") => "plan",
            Some("yolo") => "yolo",
            _ => "edit",
        }
        .to_string();

        conn.execute(
            "INSERT INTO conversations (id, title, model_name, profile_id, system_prompt, workspace_dir, permission_mode, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![id, title, model_name, profile_id, system_prompt, workspace_dir, permission_mode, now, now],
        )
        .map_err(|e| format!("Erro ao criar conversa: {e}"))?;

        Ok(Conversation {
            id,
            title,
            model_name,
            profile_id,
            system_prompt,
            workspace_dir,
            permission_mode,
            created_at: now,
            updated_at: now,
            message_count: 0,
        })
    })
}

pub fn get_conversation_messages(
    app: &AppHandle,
    db: &DbState,
    conversation_id: &str,
) -> Result<Vec<ChatMessage>, String> {
    db.with_conn(app, |conn| {
        let mut stmt = conn
            .prepare(
                "SELECT id, conversation_id, role, content, reasoning, tool_events, images_json, tokens_per_sec, completion_tokens, prompt_tokens, created_at
                 FROM messages
                 WHERE conversation_id = ?1
                 ORDER BY created_at ASC, rowid ASC",
            )
            .map_err(|e| format!("Erro ao consultar mensagens: {e}"))?;

        let rows = stmt
            .query_map(params![conversation_id], |row| {
                Ok(ChatMessage {
                    id: row.get(0)?,
                    conversation_id: row.get(1)?,
                    role: row.get(2)?,
                    content: row.get(3)?,
                    reasoning: row.get(4)?,
                    tool_events: row.get(5)?,
                    images_json: row.get(6)?,
                    tokens_per_sec: row.get(7)?,
                    completion_tokens: row.get(8)?,
                    prompt_tokens: row.get(9)?,
                    created_at: row.get(10)?,
                })
            })
            .map_err(|e| format!("Erro ao ler mensagens: {e}"))?;

        let mut list = Vec::new();
        for item in rows {
            list.push(item.map_err(|e| format!("Erro ao mapear mensagem: {e}"))?);
        }
        Ok(list)
    })
}

pub fn add_message(
    app: &AppHandle,
    db: &DbState,
    req: AddMessageRequest,
) -> Result<ChatMessage, String> {
    db.with_conn(app, |conn| {
        let id = Uuid::new_v4().to_string();
        let now = now_ms();

        conn.execute(
            "INSERT INTO messages (id, conversation_id, role, content, reasoning, tool_events, images_json, tokens_per_sec, completion_tokens, prompt_tokens, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![
                id,
                req.conversation_id,
                req.role,
                req.content,
                req.reasoning,
                req.tool_events,
                req.images_json,
                req.tokens_per_sec,
                req.completion_tokens,
                req.prompt_tokens,
                now
            ],
        )
        .map_err(|e| format!("Erro ao salvar mensagem: {e}"))?;

        // Se for a primeira mensagem do usuário e o título ainda for padrão, gera um título automático
        if req.role == "user" {
            let current_title: Result<String, _> = conn.query_row(
                "SELECT title FROM conversations WHERE id = ?1",
                params![req.conversation_id],
                |row| row.get(0),
            );
            if let Ok(t) = current_title {
                if t == "Nova conversa" {
                    let auto_title = make_short_title(&req.content);
                    let _ = conn.execute(
                        "UPDATE conversations SET title = ?1 WHERE id = ?2",
                        params![auto_title, req.conversation_id],
                    );
                }
            }
        }

        if let Some(model_name) = &req.model_name {
            let _ = conn.execute(
                "UPDATE conversations SET updated_at = ?1, model_name = ?2 WHERE id = ?3",
                params![now, model_name, req.conversation_id],
            );
        } else {
            let _ = conn.execute(
                "UPDATE conversations SET updated_at = ?1 WHERE id = ?2",
                params![now, req.conversation_id],
            );
        }

        Ok(ChatMessage {
            id,
            conversation_id: req.conversation_id,
            role: req.role,
            content: req.content,
            reasoning: req.reasoning,
            tool_events: req.tool_events,
            images_json: req.images_json,
            tokens_per_sec: req.tokens_per_sec,
            completion_tokens: req.completion_tokens,
            prompt_tokens: req.prompt_tokens,
            created_at: now,
        })
    })
}

pub fn rename_conversation(
    app: &AppHandle,
    db: &DbState,
    conversation_id: &str,
    title: &str,
) -> Result<(), String> {
    let cleaned = title.trim();
    if cleaned.is_empty() {
        return Err("O título da conversa não pode ficar vazio.".to_string());
    }
    db.with_conn(app, |conn| {
        conn.execute(
            "UPDATE conversations SET title = ?1 WHERE id = ?2",
            params![cleaned, conversation_id],
        )
        .map_err(|e| format!("Erro ao renomear conversa: {e}"))?;
        Ok(())
    })
}

pub fn update_conversation_settings(
    app: &AppHandle,
    db: &DbState,
    conversation_id: &str,
    profile_id: &str,
    system_prompt: &str,
) -> Result<(), String> {
    db.with_conn(app, |conn| {
        conn.execute(
            "UPDATE conversations SET profile_id = ?1, system_prompt = ?2 WHERE id = ?3",
            params![profile_id, system_prompt, conversation_id],
        )
        .map_err(|e| format!("Erro ao atualizar configurações da conversa: {e}"))?;
        Ok(())
    })
}

pub fn set_conversation_workspace(
    app: &AppHandle,
    db: &DbState,
    conversation_id: &str,
    workspace_dir: Option<String>,
) -> Result<(), String> {
    db.with_conn(app, |conn| {
        conn.execute(
            "UPDATE conversations SET workspace_dir = ?1 WHERE id = ?2",
            params![workspace_dir, conversation_id],
        )
        .map_err(|e| format!("Erro ao vincular pasta à conversa: {e}"))?;
        Ok(())
    })
}

pub fn set_conversation_permission_mode(
    app: &AppHandle,
    db: &DbState,
    conversation_id: &str,
    permission_mode: &str,
) -> Result<(), String> {
    let valid = match permission_mode {
        "plan" | "edit" | "yolo" => permission_mode,
        _ => return Err("Modo de permissão inválido.".to_string()),
    };
    db.with_conn(app, |conn| {
        conn.execute(
            "UPDATE conversations SET permission_mode = ?1 WHERE id = ?2",
            params![valid, conversation_id],
        )
        .map_err(|e| format!("Erro ao atualizar modo de permissão: {e}"))?;
        Ok(())
    })
}

pub fn delete_conversation(
    app: &AppHandle,
    db: &DbState,
    conversation_id: &str,
) -> Result<(), String> {
    db.with_conn(app, |conn| {
        conn.execute(
            "DELETE FROM conversations WHERE id = ?1",
            params![conversation_id],
        )
        .map_err(|e| format!("Erro ao excluir conversa: {e}"))?;
        Ok(())
    })
}

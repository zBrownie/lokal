use serde::Serialize;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::Arc;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::Mutex;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalOutputEvent {
    pub stream: String, // "stdout" | "stderr" | "system"
    pub text: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalStatus {
    pub running: bool,
    pub cwd: String,
}

struct ActiveShell {
    child: Child,
    stdin: ChildStdin,
    pid: Option<u32>,
    cwd: String,
}

#[derive(Clone)]
pub struct TerminalState {
    inner: Arc<Mutex<Option<ActiveShell>>>,
}

impl TerminalState {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(Mutex::new(None)),
        }
    }

    pub fn stop_blocking(&self) {
        if let Ok(mut guard) = self.inner.try_lock() {
            if let Some(mut shell) = guard.take() {
                #[cfg(windows)]
                if let Some(pid) = shell.pid {
                    let _ = std::process::Command::new("taskkill")
                        .args(["/F", "/T", "/PID", &pid.to_string()])
                        .stdout(Stdio::null())
                        .stderr(Stdio::null())
                        .spawn();
                }
                let _ = shell.child.start_kill();
            }
        }
    }
}

fn strip_ansi_codes(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '\x1b' {
            if chars.peek() == Some(&'[') {
                chars.next();
                for c in chars.by_ref() {
                    if ('@'..='~').contains(&c) {
                        break;
                    }
                }
                continue;
            }
            if chars.peek() == Some(&']') {
                chars.next();
                for c in chars.by_ref() {
                    if c == '\x07' {
                        break;
                    }
                }
                continue;
            }
        }
        out.push(ch);
    }
    out
}

fn resolve_initial_cwd(requested: Option<&str>) -> String {
    if let Some(dir) = requested {
        let p = PathBuf::from(dir.trim());
        if p.exists() && p.is_dir() {
            return p.to_string_lossy().to_string();
        }
    }
    if let Some(home) = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")) {
        let p = PathBuf::from(home);
        if p.exists() && p.is_dir() {
            return p.to_string_lossy().to_string();
        }
    }
    std::env::current_dir()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|_| ".".to_string())
}

fn emit_term(app: &AppHandle, stream: &str, text: String) {
    if text.is_empty() {
        return;
    }
    let _ = app.emit(
        "terminal-output",
        TerminalOutputEvent {
            stream: stream.to_string(),
            text,
        },
    );
}

pub async fn start_terminal(
    app: &AppHandle,
    state: &TerminalState,
    cwd: Option<String>,
) -> Result<TerminalStatus, String> {
    {
        let mut guard = state.inner.lock().await;
        if let Some(shell) = guard.as_mut() {
            if let Ok(None) = shell.child.try_wait() {
                return Ok(TerminalStatus {
                    running: true,
                    cwd: shell.cwd.clone(),
                });
            }
            *guard = None;
        }
    }

    let resolved_cwd = resolve_initial_cwd(cwd.as_deref());

    #[cfg(windows)]
    let mut cmd = {
        let mut c = Command::new("powershell.exe");
        c.args(["-NoLogo", "-NoProfile", "-NoExit", "-Command", "-"])
            .creation_flags(CREATE_NO_WINDOW);
        c
    };

    #[cfg(not(windows))]
    let mut cmd = {
        let mut c = Command::new("sh");
        c
    };

    cmd.current_dir(&resolved_cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Não foi possível iniciar o terminal PowerShell: {e}"))?;

    let pid = child.id();
    let mut stdin = child
        .stdin
        .take()
        .ok_or_else(|| "Falha ao conectar entrada do terminal.".to_string())?;

    // Configura UTF-8 para acentos em português
    #[cfg(windows)]
    {
        let init_cmd = "[Console]::InputEncoding = [System.Text.Encoding]::UTF8; [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $OutputEncoding = [System.Text.Encoding]::UTF8\r\n";
        let _ = stdin.write_all(init_cmd.as_bytes()).await;
        let _ = stdin.flush().await;
    }

    if let Some(mut stdout) = child.stdout.take() {
        let app_clone = app.clone();
        tokio::spawn(async move {
            let mut buf = [0u8; 4096];
            while let Ok(n) = stdout.read(&mut buf).await {
                if n == 0 {
                    break;
                }
                let raw = String::from_utf8_lossy(&buf[..n]).replace("\r\n", "\n");
                let cleaned = strip_ansi_codes(&raw);
                emit_term(&app_clone, "stdout", cleaned);
            }
        });
    }

    if let Some(mut stderr) = child.stderr.take() {
        let app_clone = app.clone();
        tokio::spawn(async move {
            let mut buf = [0u8; 4096];
            while let Ok(n) = stderr.read(&mut buf).await {
                if n == 0 {
                    break;
                }
                let raw = String::from_utf8_lossy(&buf[..n]).replace("\r\n", "\n");
                let cleaned = strip_ansi_codes(&raw);
                emit_term(&app_clone, "stderr", cleaned);
            }
        });
    }

    {
        let mut guard = state.inner.lock().await;
        *guard = Some(ActiveShell {
            child,
            stdin,
            pid,
            cwd: resolved_cwd.clone(),
        });
    }

    emit_term(
        app,
        "system",
        format!("PowerShell pronto em {resolved_cwd}\n"),
    );

    Ok(TerminalStatus {
        running: true,
        cwd: resolved_cwd,
    })
}

pub async fn send_terminal_command(
    app: &AppHandle,
    state: &TerminalState,
    command: String,
    fallback_cwd: Option<String>,
) -> Result<(), String> {
    // Garante sessão ativa
    let needs_start = {
        let mut guard = state.inner.lock().await;
        match guard.as_mut() {
            Some(shell) => matches!(shell.child.try_wait(), Ok(Some(_))),
            None => true,
        }
    };
    if needs_start {
        start_terminal(app, state, fallback_cwd).await?;
    }

    let mut guard = state.inner.lock().await;
    let Some(shell) = guard.as_mut() else {
        return Err("Sessão do terminal não está ativa.".to_string());
    };

    let line = format!("{command}\r\n");
    shell
        .stdin
        .write_all(line.as_bytes())
        .await
        .map_err(|e| format!("Erro ao enviar comando ao terminal: {e}"))?;
    shell
        .stdin
        .flush()
        .await
        .map_err(|e| format!("Erro ao confirmar comando no terminal: {e}"))?;

    Ok(())
}

pub async fn restart_terminal(
    app: &AppHandle,
    state: &TerminalState,
    cwd: Option<String>,
) -> Result<TerminalStatus, String> {
    let prev_cwd = {
        let mut guard = state.inner.lock().await;
        if let Some(mut shell) = guard.take() {
            let saved_cwd = shell.cwd.clone();
            #[cfg(windows)]
            if let Some(pid) = shell.pid {
                let _ = Command::new("taskkill")
                    .args(["/F", "/T", "/PID", &pid.to_string()])
                    .creation_flags(CREATE_NO_WINDOW)
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status()
                    .await;
            }
            let _ = shell.child.kill().await;
            let _ = shell.child.wait().await;
            Some(saved_cwd)
        } else {
            None
        }
    };

    emit_term(app, "system", "\n--- Sessão reiniciada ---\n".to_string());
    start_terminal(app, state, cwd.or(prev_cwd)).await
}

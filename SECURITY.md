# Política de Segurança — Lokal

## Privacidade e Execução Local

O **Lokal** foi projetado para rodar modelos de linguagem (GGUF) **100% localmente** no seu computador usando [`llama.cpp`](https://github.com/ggml-org/llama.cpp):

- O servidor local `llama-server` escuta exclusivamente em `127.0.0.1` (loopback) com chave `--api-key` aleatória (UUID v4) gerada a cada sessão.
- Conversas, anexos, modelos e skills permanecem armazenados localmente em `%LOCALAPPDATA%\com.lokal.app`.
- Conexões externas ocorrem apenas quando você solicita explicitamente:
  - Download ou atualização do motor `llama.cpp` (GitHub Releases);
  - Busca ou download de modelos (Hugging Face);
  - Busca ou instalação de skills (`skills.sh` / GitHub);
  - Ferramenta **Pesquisa Web / Leitura de páginas** (quando ativada no chat);
  - Plugins **HTTP** ou **MCP HTTP** habilitados pelo usuário.

## Controles de Segurança Embutidos

- **Content Security Policy (CSP):** restritiva no WebView Tauri para mitigar XSS.
- **Sanitização de links Markdown:** bloqueia esquemas não seguros como `javascript:` e `file:`.
- **Proteção contra SSRF:** `fetch_webpage` bloqueia endereços locais/privados (`127.0.0.1`, redes RFC 1918, link-local), inclusive em redirecionamentos HTTP.
- **Sandbox de pasta vinculada:** leitura e edição de arquivos validam o caminho canônico e bloqueiam *path traversal* (`..`).
- **Prevenção contra Zip Slip:** extração dos pacotes do motor grava apenas nomes de arquivos no diretório dedicado.

## Avisos Importantes de Uso

- **Modo YOLO e Terminal Integrado:** o modo **YOLO** permite que o modelo execute comandos PowerShell e edite arquivos sem confirmação prévia. Utilize-o apenas em pastas de projeto onde você confia nas ações automatizadas e possua backup/Git.
- **Plugins `script` e Skills de terceiros:** plugins do tipo **Script Local** executam comandos no seu sistema operacional, e skills instruem o comportamento do modelo. Importe apenas arquivos JSON/`SKILL.md` de fontes confiáveis.

## Como Reportar uma Vulnerabilidade

Se encontrar uma falha de segurança no Lokal:

1. **Não** abra uma issue pública com detalhes exploráveis.
2. Utilize a aba **Security → Advisories** (Private Vulnerability Reporting) do repositório no GitHub ou entre em contato diretamente pelo e-mail: `bru.nomoraes@hotmail.com`.
3. Inclua passos para reproduzir, versão afetada e impacto estimado.

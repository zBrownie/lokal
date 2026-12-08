<p align="center">
  <img src="public/lokal-logo.png" alt="Lokal Logo" width="96" height="96" />
</p>

<h1 align="center">Lokal</h1>

<p align="center">
  <strong>Sua IA privada rodando 100% no seu computador com <code>llama.cpp</code></strong>
</p>

<p align="center">
  Aplicativo desktop para Windows construído com <strong>Tauri v2 + React + TypeScript + Rust</strong> para baixar, gerenciar e conversar com modelos GGUF locais — sem precisar de linha de comando.
</p>

---

## Principais Recursos

- **Motor `llama.cpp` automático:** detecta CPU, RAM e VRAM real da GPU via Windows DXGI, escolhe o melhor backend (**Vulkan**, **CUDA** ou **CPU**), baixa o motor em 1 clique e aplica recuperação automática de memória (OOM).
- **Catálogo de Modelos & Visão Multimodal:** modelos GGUF curados (incluindo modelos de visão com download automático do `.mmproj.gguf`), busca no Hugging Face, importação de `.gguf` local e downloads retomáveis com pausa/retomada.
- **Chat local completo:**
  - Histórico persistente em SQLite local;
  - Streaming com Markdown, blocos de código copiáveis e raciocínio recolhível (`Thinking`);
  - Janela de contexto ajustável (`4K` até `64K`, com quantização automática de KV cache `q8_0` a partir de `16K`);
  - Anexos locais: PDFs, código/texto e imagens (botão, `Ctrl+V` ou arrastar e soltar);
  - Cache automático de rascunho e preferências entre abas.
- **API Local compatível com OpenAI:** use o modelo carregado em outras ferramentas (Continue/Cline no VS Code, Open WebUI, scripts Python/JS, n8n) com porta fixa configurável (padrão `http://127.0.0.1:8080/v1`) e API key persistente, sem precisar usar o chat. Opcionalmente acessível por outros dispositivos da rede local e com modo "só servidor" rodando na bandeja do sistema.
- **3 Modos de Permissão:**
  - **Plano:** somente leitura e planejamento (permite instalar skills com confirmação);
  - **Editar:** cria e edita arquivos na pasta vinculada pelo usuário;
  - **YOLO:** execução autônoma com acesso ao terminal.
- **Explorador de Arquivos & Editor de Código:** árvore da pasta vinculada atualizada em tempo real, editor multi-abas com `Ctrl+S` e painéis redimensionáveis.
- **Terminal Integrado (`Ctrl+J`):** console PowerShell embutido dentro da aplicação.
- **Skills & Plugins:** suporte a arquivos `SKILL.md` (com busca e instalação nativa do catálogo `skills.sh`), plugins **HTTP**, **MCP HTTP** e **Scripts locais**.

---

## Requisitos para Desenvolvimento (Windows)

- **Windows 10 ou 11** (64-bit)
- **Node.js** 20+ e `npm`
- **Rust** (via [rustup](https://rustup.rs/))
- **Visual Studio Build Tools** (carga de trabalho *Desktop development with C++* + Windows SDK)
- **WebView2 Runtime** (já incluso no Windows 11)

---

## Como Rodar em Desenvolvimento

```bash
# 1. Instalar dependências do frontend
npm install

# 2. Iniciar o aplicativo em modo de desenvolvimento
npm run tauri dev
```

## Como Gerar o Instalador Windows (`.exe` NSIS)

```bash
npm run tauri build
```

O instalador será gerado em `src-tauri/target/release/bundle/nsis/`.

---

## Versionamento e Releases Automáticas (`.exe` no GitHub)

O projeto segue [Versionamento Semântico (SemVer)](https://semver.org/lang/pt-BR/) com sincronização automática entre `package.json`, `package-lock.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` e `CHANGELOG.md`:

```bash
npm run version:patch              # 0.1.0 -> 0.1.1
npm run version:minor              # 0.1.0 -> 0.2.0
npm run version:major              # 0.1.0 -> 1.0.0
npm run version:set -- 0.2.0-beta.1
```

### Como publicar uma nova versão com instalador `.exe`
1. Crie uma branch e faça suas alterações.
2. Atualize a versão com `npm run version:patch` (ou `minor`/`major`) e descreva as mudanças em [CHANGELOG.md](CHANGELOG.md).
3. Abra um **Pull Request** para a branch `main` (o CI valida o build automaticamente).
4. Ao fazer **merge do PR na `main`**, o workflow [`.github/workflows/release.yml`](.github/workflows/release.yml) compila automaticamente o instalador Windows (`Lokal_<versão>_x64-setup.exe`), gera o `SHA256SUMS.txt` e publica a nova **Release no GitHub** com o changelog da versão pronto para download.

Consulte [CHANGELOG.md](CHANGELOG.md) para o histórico de versões.

---

## Arquitetura Resumida

- `src/` — Interface React + TypeScript + Tailwind CSS v4 (Chat, Modelos & Motor, Skills & Plugins, Explorer/Editor, Terminal Integrado).
- `src-tauri/src/` — Backend Rust (detecção de hardware DXGI, gerenciador do `llama-server`, downloads retomáveis, SQLite, ferramentas sandboxed, skills/plugins e terminal PowerShell).
- `scripts/bump-version.mjs` — Script de versionamento sincronizado.

---

## Segurança e Privacidade

Consulte [SECURITY.md](SECURITY.md) para detalhes sobre privacidade local, proteções aplicadas e como reportar vulnerabilidades.

## Licença

Distribuído sob a licença **MIT**. Veja [LICENSE](LICENSE) para mais informações.

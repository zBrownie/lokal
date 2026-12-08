# Changelog

Todas as mudanças relevantes do **Lokal** são documentadas neste arquivo.

Este projeto segue o padrão [Versionamento Semântico (SemVer)](https://semver.org/lang/pt-BR/) e [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/).

## [Não lançado]

### Adicionado
- **Aba API Local:** expõe o modelo carregado como API compatível com OpenAI para uso em outras ferramentas (VS Code, Open WebUI, scripts, n8n), com Base URL, API key e nome do modelo copiáveis, além de exemplos prontos em cURL, Python e JavaScript.
- **Porta fixa configurável** (padrão `8080`, com troca automática para uma porta livre se ela estiver ocupada) e **API key persistente** entre reinícios, com opção de gerar uma nova chave.
- O modelo é publicado com um nome amigável (`--alias`) em `/v1/models`.
- **Acesso pela rede local (opcional):** a API pode aceitar conexões de outros dispositivos da mesma rede (celular, notebook), continuando protegida pela API key, com o endereço da rede exibido na aba API Local.
- **Modo só servidor:** opção para não abrir o Chat automaticamente ao carregar um modelo, opção para continuar rodando na **bandeja do sistema** ao fechar a janela e opção para carregar automaticamente o último modelo ao abrir o Lokal.
- **Ícone na bandeja do sistema** com tooltip e menu de contexto em tempo real (mostrando a IA ativa e o uso de contexto atual), além das ações Abrir Lokal, Parar modelo carregado e Sair.
- **Instância única:** abrir o atalho do Lokal quando ele já estiver rodando (inclusive na bandeja) traz a janela existente para frente em vez de abrir outra cópia.
- **Fallback de chamadas de ferramenta em texto:** modelos como `qwen2.5-coder` que emitem chamadas de ferramenta em blocos ```` ```json ``` ```` ou `<tool_call>` no conteúdo passam a ter suas ferramentas detectadas e executadas normalmente no Chat.
- **Medidor de contexto ao vivo na API Local:** proxy HTTP em Rust acompanha em tempo real os tokens de prompt, resposta, velocidade (`tok/s`) e percentual do contexto usado por ferramentas externas (como Claude Code, VS Code ou scripts) nos endpoints `/v1/chat/completions`, `/v1/completions` e `/v1/messages`.
- **Modo agêntico aprimorado:** limite de rodadas por resposta ampliado de 5 para 25 (com botão **Continuar tarefa** ao atingir o teto), compactação automática de saídas antigas de ferramentas em sessões longas, leitura automática de `AGENTS.md` ou `LOKAL.md`, prévia de diff antes de aplicar edições no modo Editar, checkpoint com botão **Desfazer alterações** e tolerância a falhas/JSON inválido em tool calls.
- **Atualização do app direto pelo GitHub Releases:** verificação automática e manual de novas versões em `zBrownie/lokal`, exibição das notas da release, download com barra de progresso, validação SHA-256 via `SHA256SUMS.txt` e abertura automática do instalador `.exe`.








## [0.5.1] - 2026-12-08

### Alterado
- Exibe aviso na interface quando o modelo/template rejeita o envio de ferramentas (`tools`) e cai no fallback somente texto.
- Reforça o prompt de sistema do modo **Editar** para instruir o uso direto de `save_workspace_file` e evitar respostas com comandos manuais (`mkdir`, `touch`, etc.).
- Atualização de versão para v0.5.1.

## [0.5.0] - 2026-12-08

### Alterado
- Atualização de versão para v0.5.0.

## [0.4.0] - 2026-12-08

### Alterado
- Atualização de versão para v0.4.0.

## [0.3.3] - 2026-12-08

### Alterado
- Atualização de versão para v0.3.3.

## [0.3.2] - 2026-12-08

### Alterado
- Atualização de versão para v0.3.2.

## [0.3.1] - 2026-12-08

### Alterado
- Atualização de versão para v0.3.1.

## [0.3.0] - 2026-12-08

### Alterado
- Atualização de versão para v0.3.0.

## [0.2.0] - 2026-12-08

### Adicionado
- **Design System Atelier (Claro e Escuro):** nova identidade visual com paletas dedicadas (**Atelier Claro** em porcelana/cobalto e **Atelier Escuro** em ardósia prussiana/cobalto) e seletor de tema salvo automaticamente no menu lateral.
- **Janela integrada sem barra extra do Windows:** controles nativos inline (**Minimizar**, **Maximizar/Restaurar** e **Fechar**) alinhados à barra superior com arraste de janela (`data-tauri-drag-region`).
- **Tipografia offline embutida:** fontes **Plus Jakarta Sans** e **JetBrains Mono** empacotadas localmente via `@fontsource`, funcionando 100% offline com CSP restrita.

### Alterado
- Cabeçalho do **Explorer** simplificado e alinhado aos controles da janela, com espaçamento automático quando o editor ou o Explorer é alternado.
- Barras de rolagem finas harmonizadas com o tema ativo e contraste escuro preservado no Terminal Integrado (`Ctrl+J`).

## [0.1.0] - 2026-12-07

### Adicionado
- **Motor local `llama.cpp` automático:** detecção de hardware (CPU, RAM e GPU via DXGI), download e atualização automática do `llama-server`, suporte a Vulkan/CUDA/CPU e recuperação automática de memória (OOM).
- **Catálogo de Modelos & Visão:** biblioteca curada de modelos GGUF (incluindo modelos multimodais com `.mmproj` automático), busca no Hugging Face, importação local e downloads retomáveis com pausa/retomada.
- **Chat local completo:** histórico em SQLite, streaming com suporte a Markdown/blocos de código, raciocínio recolhível (`Thinking`), cache de rascunho e preferências, gestão de contexto (`4K`–`64K`) com resumo/limpeza rápida e anexos (PDF, texto, código e imagens via botão, `Ctrl+V` ou arrastar e soltar).
- **Modos de permissão:** **Plano** (somente leitura + instalação de skills com confirmação), **Editar** (edição na pasta vinculada) e **YOLO** (execução autônoma com terminal).
- **Explorador de Arquivos & Editor de Código:** visualização em tempo real da pasta vinculada, editor multi-abas com numeração de linhas, `Ctrl+S` e larguras redimensionáveis.
- **Terminal Integrado:** painel PowerShell embutido com atalho `Ctrl+J`.
- **Skills & Plugins:** suporte a `SKILL.md` (com busca e instalação nativa do catálogo `skills.sh`), plugins HTTP, MCP HTTP e scripts locais.
- **Identidade visual Lokal:** logo próprio, ícones multi-resolução para Windows e unificação das abas **Motor & Sistema** e **Modelos**.

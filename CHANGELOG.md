# Changelog

Todas as mudanças relevantes do **Lokal** são documentadas neste arquivo.

Este projeto segue o padrão [Versionamento Semântico (SemVer)](https://semver.org/lang/pt-BR/) e [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/).

## [Não lançado]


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

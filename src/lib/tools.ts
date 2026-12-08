import type { PermissionMode, PluginItem } from "./tauri";

export interface OpenAiToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface PluginToolBinding {
  exposedName: string;
  pluginId: string;
  pluginName: string;
  pluginKind: string;
  actualToolName: string;
  requiresApproval: boolean;
}

export interface ToolEventRecord {
  id: string;
  toolName: string;
  label: string;
  summary: string;
  ok: boolean;
  running?: boolean;
  outputPreview?: string;
}

const OFFLINE_TOOLS: OpenAiToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "get_current_datetime",
      description:
        "Retorna a data, o dia da semana e a hora atual local do computador do usuário. Use sempre que perguntarem que dia ou que horas são, ou para cálculos envolvendo a data de hoje.",
      parameters: {
        type: "object",
        properties: {},
        required: [],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "calculate",
      description:
        "Calcula expressões matemáticas com precisão exata. Suporta +, -, *, /, ^, %, parênteses, pi, e, sqrt, abs, round, floor, ceil, sin, cos, tan, log, ln, min, max. Use para contas financeiras, porcentagens e cálculos numéricos.",
      parameters: {
        type: "object",
        properties: {
          expression: {
            type: "string",
            description:
              "Expressão matemática a avaliar, por exemplo: '(1250 * 1.15) / 12' ou 'sqrt(144) + 15% * 200'",
          },
        },
        required: ["expression"],
      },
    },
  },
];

const WEB_TOOLS: OpenAiToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "web_search",
      description:
        "Pesquisa informações atualizadas na internet (notícias, cotações, fatos recentes, documentação). Retorna títulos, links e trechos dos resultados.",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Termo de busca objetivo e claro",
          },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "fetch_webpage",
      description:
        "Lê o conteúdo textual de uma página web pública (http/https) para obter detalhes completos após uma pesquisa.",
      parameters: {
        type: "object",
        properties: {
          url: {
            type: "string",
            description: "URL completa começando com http:// ou https://",
          },
        },
        required: ["url"],
      },
    },
  },
];

const WORKSPACE_READ_TOOLS: OpenAiToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "list_workspace_files",
      description:
        "Lista os arquivos disponíveis na pasta local autorizada pelo usuário nesta conversa.",
      parameters: {
        type: "object",
        properties: {
          subfolder: {
            type: "string",
            description:
              "Subpasta relativa opcional (deixe vazio para listar a raiz da pasta autorizada)",
          },
        },
        required: [],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_in_workspace",
      description:
        "Pesquisa uma palavra ou termo nos nomes e dentro do conteúdo de documentos (inclusive PDFs, TXT, Markdown, CSV e código) da pasta autorizada pelo usuário.",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Palavra-chave ou frase curta para procurar",
          },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_workspace_file",
      description:
        "Lê o conteúdo completo de um arquivo (PDF, TXT, MD, CSV, JSON ou código) dentro da pasta autorizada pelo usuário.",
      parameters: {
        type: "object",
        properties: {
          relative_path: {
            type: "string",
            description:
              "Caminho relativo do arquivo dentro da pasta autorizada (ex.: 'contrato.pdf' ou 'notas/resumo.txt')",
          },
        },
        required: ["relative_path"],
      },
    },
  },
];

const WORKSPACE_WRITE_TOOLS: OpenAiToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "save_workspace_file",
      description:
        "Cria um novo arquivo ou sobrescreve um arquivo existente dentro da pasta autorizada pelo usuário.",
      parameters: {
        type: "object",
        properties: {
          relative_path: {
            type: "string",
            description:
              "Nome ou caminho relativo do arquivo a salvar (ex.: 'resumo.md' ou 'src/app.ts')",
          },
          content: {
            type: "string",
            description: "Conteúdo textual completo a gravar no arquivo",
          },
        },
        required: ["relative_path", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "edit_workspace_file",
      description:
        "Edita um arquivo existente na pasta autorizada substituindo um trecho exato (target_text) por outro (replacement_text). Prefira esta ferramenta ao alterar arquivos já existentes.",
      parameters: {
        type: "object",
        properties: {
          relative_path: {
            type: "string",
            description: "Caminho relativo do arquivo existente",
          },
          target_text: {
            type: "string",
            description: "Trecho exato atual presente no arquivo a substituir",
          },
          replacement_text: {
            type: "string",
            description: "Novo texto que substituirá target_text",
          },
        },
        required: ["relative_path", "target_text", "replacement_text"],
      },
    },
  },
];

const SKILL_REGISTRY_READ_TOOLS: OpenAiToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "find_skills",
      description:
        "Pesquisa skills especializadas no ecossistema aberto skills.sh (vercel-labs/skills). Use durante o raciocínio (thinking) quando a tarefa envolver um domínio específico (ex.: React, Next.js, Tailwind, testes, SQL, design, revisão de código) ou quando o usuário pedir para encontrar/instalar uma skill.",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description:
              "Palavras-chave específicas em inglês para buscar no skills.sh (ex.: 'react performance', 'tailwind css', 'playwright testing')",
          },
        },
        required: ["query"],
      },
    },
  },
];

const SKILL_REGISTRY_WRITE_TOOLS: OpenAiToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "install_skill_from_registry",
      description:
        "Instala uma skill encontrada no skills.sh diretamente no aplicativo (baixando o SKILL.md do GitHub) e retorna imediatamente suas instruções para você aplicar nesta resposta.",
      parameters: {
        type: "object",
        properties: {
          source: {
            type: "string",
            description: "Repositório GitHub no formato 'owner/repo' (ex.: 'vercel-labs/agent-skills')",
          },
          skill_id: {
            type: "string",
            description: "ID da skill dentro do repositório (ex.: 'vercel-react-best-practices')",
          },
        },
        required: ["source", "skill_id"],
      },
    },
  },
];

const TERMINAL_TOOLS: OpenAiToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "run_terminal_command",
      description:
        "Executa um comando no terminal do Windows (PowerShell) para rodar comandos de projeto (npm, cargo, git, python, etc.), buscar arquivos no computador ou consultar informações do sistema. O aplicativo SEMPRE pedirá aprovação explícita ao usuário antes de executar.",
      parameters: {
        type: "object",
        properties: {
          command: {
            type: "string",
            description:
              "Comando PowerShell válido no Windows (ex.: 'Get-ChildItem C:\\Projetos\\meu-app' ou 'git status')",
          },
          working_directory: {
            type: "string",
            description:
              "Pasta opcional onde executar o comando (se omitida, usa a pasta vinculada ou o perfil do usuário)",
          },
          timeout_seconds: {
            type: "number",
            description:
              "Tempo máximo em segundos (padrão 30, mínimo 5, máximo 120)",
          },
        },
        required: ["command"],
      },
    },
  },
];

export function isPotentiallyDangerousCommand(command: string): boolean {
  const lower = ` ${command.toLowerCase()} `;
  const riskyPatterns = [
    "remove-item",
    " del ",
    " erase ",
    " rd ",
    " rmdir ",
    " rm ",
    "format-",
    "format ",
    "shutdown",
    "restart-computer",
    "stop-computer",
    "reg delete",
    "clear-disk",
    "diskpart",
    "bcdedit",
    "set-executionpolicy",
    "stop-process",
    "taskkill",
    "icacls",
    "takeown",
    "-recurse -force",
    "-force -recurse",
  ];
  return riskyPatterns.some((pat) => lower.includes(pat));
}

export function buildPluginTools(plugins: PluginItem[]): {
  definitions: OpenAiToolDefinition[];
  bindings: Record<string, PluginToolBinding>;
} {
  const definitions: OpenAiToolDefinition[] = [];
  const bindings: Record<string, PluginToolBinding> = {};

  for (const pl of plugins) {
    if (!pl.enabled) continue;

    if (pl.kind === "mcp_http") {
      for (const mt of pl.mcpTools) {
        const exposedName = `plugin_${pl.id.replace(/[^a-zA-Z0-9_]/g, "_")}__${mt.name.replace(/[^a-zA-Z0-9_]/g, "_")}`;
        definitions.push({
          type: "function",
          function: {
            name: exposedName,
            description: `[${pl.name}] ${mt.description}`,
            parameters:
              mt.inputSchema && typeof mt.inputSchema === "object"
                ? mt.inputSchema
                : { type: "object", properties: {} },
          },
        });
        bindings[exposedName] = {
          exposedName,
          pluginId: pl.id,
          pluginName: pl.name,
          pluginKind: pl.kind,
          actualToolName: mt.name,
          requiresApproval: pl.requiresApproval,
        };
      }
      continue;
    }

    const rawToolName = (pl.toolName || pl.id).replace(/[^a-zA-Z0-9_]/g, "_");
    const exposedName = rawToolName.startsWith("plugin_")
      ? rawToolName
      : `plugin_${rawToolName}`;

    const properties: Record<string, Record<string, unknown>> = {};
    const required: string[] = [];
    for (const p of pl.parameters) {
      if (!p.name.trim()) continue;
      properties[p.name.trim()] = {
        type: p.paramType || "string",
        description: p.description || p.name,
      };
      if (p.required) required.push(p.name.trim());
    }

    definitions.push({
      type: "function",
      function: {
        name: exposedName,
        description: `${pl.name}: ${pl.description}`,
        parameters: {
          type: "object",
          properties,
          required,
        },
      },
    });
    bindings[exposedName] = {
      exposedName,
      pluginId: pl.id,
      pluginName: pl.name,
      pluginKind: pl.kind,
      actualToolName: rawToolName,
      requiresApproval: pl.requiresApproval || pl.kind === "script",
    };
  }

  return { definitions, bindings };
}

export function getToolsForSession(
  toolsEnabled: boolean,
  webEnabled: boolean,
  hasWorkspace: boolean,
  plugins: PluginItem[] = [],
  includeSkillRegistry = false,
  terminalEnabled = false,
  permissionMode: PermissionMode = "edit"
): {
  definitions: OpenAiToolDefinition[];
  pluginBindings: Record<string, PluginToolBinding>;
} {
  const isPlan = permissionMode === "plan";
  const isYolo = permissionMode === "yolo";

  const definitions: OpenAiToolDefinition[] = [];
  if (toolsEnabled) definitions.push(...OFFLINE_TOOLS);
  if (webEnabled) definitions.push(...WEB_TOOLS);
  if (hasWorkspace) {
    definitions.push(...WORKSPACE_READ_TOOLS);
    if (!isPlan) {
      definitions.push(...WORKSPACE_WRITE_TOOLS);
    }
  }
  if (includeSkillRegistry) {
    definitions.push(...SKILL_REGISTRY_READ_TOOLS);
    definitions.push(...SKILL_REGISTRY_WRITE_TOOLS);
  }
  if (!isPlan && (terminalEnabled || isYolo)) {
    definitions.push(...TERMINAL_TOOLS);
  }

  // No modo Plano, expõe apenas plugins HTTP somente-leitura (GET sem aprovação)
  const allowedPlugins = isPlan
    ? plugins.filter(
        (p) =>
          p.enabled &&
          p.kind === "http" &&
          (p.httpMethod ?? "GET").toUpperCase() === "GET" &&
          !p.requiresApproval
      )
    : plugins;

  const { definitions: pluginDefs, bindings: pluginBindings } =
    buildPluginTools(allowedPlugins);
  definitions.push(...pluginDefs);

  return { definitions, pluginBindings };
}

export function formatToolRunningLabel(
  toolName: string,
  rawArgs: string
): string {
  try {
    const parsed = JSON.parse(rawArgs || "{}");
    if (toolName === "get_current_datetime") {
      return "Consultando data e hora local...";
    }
    if (toolName === "calculate" && parsed.expression) {
      return `Calculando ${String(parsed.expression)}...`;
    }
    if (toolName === "web_search" && parsed.query) {
      return `Pesquisando na web por "${String(parsed.query)}"...`;
    }
    if (toolName === "fetch_webpage" && parsed.url) {
      return `Lendo página ${String(parsed.url)}...`;
    }
    if (toolName === "list_workspace_files") {
      return parsed.subfolder
        ? `Listando pasta "${String(parsed.subfolder)}"...`
        : "Listando arquivos da pasta vinculada...";
    }
    if (toolName === "search_in_workspace" && parsed.query) {
      return `Buscando "${String(parsed.query)}" nos documentos da pasta...`;
    }
    if (toolName === "read_workspace_file" && parsed.relative_path) {
      return `Lendo arquivo ${String(parsed.relative_path)}...`;
    }
    if (toolName === "save_workspace_file" && parsed.relative_path) {
      return `Salvando arquivo ${String(parsed.relative_path)}...`;
    }
    if (toolName === "edit_workspace_file" && parsed.relative_path) {
      return `Editando arquivo ${String(parsed.relative_path)}...`;
    }
    if (toolName === "find_skills" && parsed.query) {
      return `Procurando skills no skills.sh por "${String(parsed.query)}"...`;
    }
    if (toolName === "install_skill_from_registry" && parsed.skill_id) {
      return `Instalando skill ${String(parsed.skill_id)}...`;
    }
    if (toolName === "run_terminal_command" && parsed.command) {
      const cmd = String(parsed.command);
      return `Executando no terminal: ${cmd.length > 55 ? `${cmd.slice(0, 55)}...` : cmd}`;
    }
  } catch {
    // fallback
  }
  return `Executando ferramenta ${toolName}...`;
}

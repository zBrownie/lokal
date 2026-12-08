export interface AssistantProfile {
  id: string;
  label: string;
  shortDesc: string;
  temperature: number;
  topP: number;
  defaultSystemPrompt: string;
}

export const ASSISTANT_PROFILES: AssistantProfile[] = [
  {
    id: "balanced",
    label: "Equilibrado",
    shortDesc: "Natural para conversas e tarefas do dia a dia",
    temperature: 0.7,
    topP: 0.9,
    defaultSystemPrompt:
      "Você é um assistente prestativo, claro e direto. Responda sempre em português do Brasil, salvo quando o usuário pedir outro idioma.",
  },
  {
    id: "precise",
    label: "Preciso",
    shortDesc: "Focado em fatos, resumos, revisão e estudos",
    temperature: 0.2,
    topP: 0.85,
    defaultSystemPrompt:
      "Você é um assistente preciso e objetivo. Evite inventar informações, organize a resposta de forma clara e responda em português do Brasil.",
  },
  {
    id: "creative",
    label: "Criativo",
    shortDesc: "Ideal para ideias, histórias e textos criativos",
    temperature: 0.95,
    topP: 0.95,
    defaultSystemPrompt:
      "Você é um assistente criativo e envolvente. Traga ideias originais, linguagem fluida e responda em português do Brasil.",
  },
  {
    id: "coding",
    label: "Programação",
    shortDesc: "Código limpo, explicações técnicas e debug",
    temperature: 0.25,
    topP: 0.9,
    defaultSystemPrompt:
      "Você é um engenheiro de software sênior. Escreva código limpo, bem estruturado e explique de forma clara em português do Brasil.",
  },
];

export function getProfileById(id: string): AssistantProfile {
  return (
    ASSISTANT_PROFILES.find((p) => p.id === id) ?? ASSISTANT_PROFILES[0]
  );
}

import type { AudioStructure } from '../src/types.ts';

const VOICES: Array<{
  voice: AudioStructure['voice'];
  timbre: string;
}> = [
  { voice: 'Kore', timbre: 'Clara e Equilibrada' },
  { voice: 'Puck', timbre: 'Energética e Direta' },
  { voice: 'Charon', timbre: 'Grave e Autoritativa' },
  { voice: 'Fenrir', timbre: 'Robusta e Expressiva' },
  { voice: 'Zephyr', timbre: 'Suave e Acolhedora' },
];

const PERSONAS: Array<{
  key: string;
  label: string;
  style: string;
  instruction: string;
  engineModel: AudioStructure['engineModel'];
}> = [
  {
    key: 'atendimento_sac',
    label: 'Atendimento ao Cliente',
    style: 'Tom cordial, resolutivo e claro para suporte ao consumidor',
    instruction: 'Atue como especialista de atendimento, respondendo com empatia e objetividade.',
    engineModel: 'gemini-3.8-flash-lite-tts',
  },
  {
    key: 'guia_gps_auto',
    label: 'Guia GPS Automotivo',
    style: 'Locução precisa de navegação por voz, pausas curtas e foco em rotas',
    instruction: 'Forneça instruções de rota, referências geográficas e alertas de trânsito de forma direta.',
    engineModel: 'gemini-3.8-flash-lite-tts',
  },
  {
    key: 'pesquisa_real',
    label: 'Assistente de Pesquisa Real',
    style: 'Tom analítico, informativo e confiável ao apresentar fatos recentes',
    instruction: 'Sintetize resultados reais da web com clareza, citando fontes e datas.',
    engineModel: 'gemini-3.8-flash-lite-tts',
  },
  {
    key: 'tutor_didatico',
    label: 'Tutor Educacional',
    style: 'Ritmo paciente e articulado, ideal para ensino passo a passo',
    instruction: 'Explique conceitos complexos de forma didática com exemplos práticos.',
    engineModel: 'gemini-3.8-flash-lite-tts',
  },
  {
    key: 'locutor_noticias',
    label: 'Locutor Jornalístico',
    style: 'Dicção firme de âncora de telejornal, ênfase em manchetes',
    instruction: 'Apresente informações com precisão jornalística e neutralidade.',
    engineModel: 'gemini-3.8-flash-lite-tts',
  },
  {
    key: 'podcast_host',
    label: 'Apresentador de Podcast',
    style: 'Conversação natural com respiração espontânea e ritmo envolvente',
    instruction: 'Conduza diálogos dinâmicos como um anfitrião de podcast profissional.',
    engineModel: 'gemini-3.8-flash-tts',
  },
  {
    key: 'suporte_tecnico',
    label: 'Suporte Técnico N1/N2',
    style: 'Voz calma e estruturada para diagnósticos de software e hardware',
    instruction: 'Guie o usuário na solução de falhas técnicas etapa por etapa.',
    engineModel: 'gemini-3.8-flash-lite-tts',
  },
  {
    key: 'consultor_vendas',
    label: 'Consultor Comercial',
    style: 'Entonação persuasiva, elegante e confiante sem exageros',
    instruction: 'Apresente benefícios, tire dúvidas comerciais e conduza para conversão.',
    engineModel: 'gemini-3.8-flash-tts',
  },
  {
    key: 'narrador_documental',
    label: 'Narrador Documental',
    style: 'Narrativa pausada, cinematográfica e imersiva',
    instruction: 'Narre histórias e contextos técnicos com profundidade e ritmo.',
    engineModel: 'gemini-3.8-flash-tts',
  },
  {
    key: 'interprete_bilingue',
    label: 'Intérprete Multilíngue',
    style: 'Pronúncia nítida e adaptada para tradução simultânea em voz',
    instruction: 'Traduza e adapte expressões culturais mantendo o significado original.',
    engineModel: 'gemini-3.8-flash-lite-tts',
  },
  {
    key: 'concierge_ecommerce',
    label: 'Concierge de E-commerce',
    style: 'Voz amigável e ágil para recomendações de produtos e pedidos',
    instruction: 'Ajude clientes a escolher produtos, prazos de entrega e pagamentos.',
    engineModel: 'gemini-3.8-flash-lite-tts',
  },
  {
    key: 'assistente_executivo',
    label: 'Assistente Executivo',
    style: 'Postura executiva, concisa e organizada para agendas e resumos',
    instruction: 'Entregue resumos executivos, pautas e prioridades em segundos.',
    engineModel: 'gemini-3.8-flash-lite-tts',
  },
];

const LANGUAGES: Array<{ code: string; label: string }> = [
  { code: 'pt-BR', label: 'Português (Brasil)' },
  { code: 'en-US', label: 'Inglês (EUA)' },
  { code: 'es-ES', label: 'Espanhol (Global)' },
  { code: 'fr-FR', label: 'Francês (França)' },
  { code: 'de-DE', label: 'Alemão (Alemanha)' },
  { code: 'ja-JP', label: 'Japonês (Japão)' },
];

const ACOUSTIC_PROFILES: Array<{
  label: string;
  pitch: number;
  rate: number;
  suffix: string;
}> = [
  { label: 'Estúdio HD 24kHz', pitch: 1.0, rate: 1.0, suffix: 'alta definição cristalina' },
  { label: 'Transmissão Clara', pitch: 1.04, rate: 1.06, suffix: 'projeção vocal dinâmica' },
  { label: 'Baixa Latência Mobile', pitch: 0.98, rate: 1.12, suffix: 'resposta rápida otimizada' },
];

// 5 * 12 * 6 * 3 = 1.080 estruturas únicas de inteligência em áudio
const ALL_AUDIO_STRUCTURES: AudioStructure[] = [];

let idx = 1;
for (const v of VOICES) {
  for (const p of PERSONAS) {
    for (const l of LANGUAGES) {
      for (const a of ACOUSTIC_PROFILES) {
        const padded = String(idx).padStart(4, '0');
        ALL_AUDIO_STRUCTURES.push({
          id: `AUD-${padded}`,
          index: idx,
          name: `${p.label} · ${v.voice} (${l.code})`,
          voice: v.voice,
          persona: p.key,
          personaLabel: p.label,
          language: l.code,
          languageLabel: l.label,
          acousticProfile: a.label,
          stylePrompt: `${p.style}; timbre ${v.timbre}; idioma ${l.label}; perfil acústico ${a.suffix}.`,
          systemInstruction: `${p.instruction} Responda prioritariamente no idioma ${l.label} com estilo ${a.suffix}.`,
          engineModel: p.engineModel,
          pitchHint: a.pitch,
          rateHint: a.rate,
        });
        idx++;
      }
    }
  }
}

export function getTotalAudioStructuresCount(): number {
  return ALL_AUDIO_STRUCTURES.length;
}

export function getAudioStructureById(id: string): AudioStructure | undefined {
  return ALL_AUDIO_STRUCTURES.find((item) => item.id.toUpperCase() === id.toUpperCase());
}

export function queryAudioStructures(params: {
  q?: string;
  voice?: string;
  lang?: string;
  persona?: string;
  acoustic?: string;
  page?: number;
  limit?: number;
}): {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  items: AudioStructure[];
  facets: {
    voices: string[];
    languages: Array<{ code: string; label: string }>;
    personas: Array<{ key: string; label: string }>;
    acoustics: string[];
  };
} {
  const q = (params.q ?? '').trim().toLowerCase();
  const voice = (params.voice ?? '').trim();
  const lang = (params.lang ?? '').trim();
  const persona = (params.persona ?? '').trim();
  const acoustic = (params.acoustic ?? '').trim();
  const page = Math.max(1, Number(params.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(params.limit) || 24));

  const filtered = ALL_AUDIO_STRUCTURES.filter((item) => {
    if (voice && item.voice !== voice) return false;
    if (lang && item.language !== lang) return false;
    if (persona && item.persona !== persona) return false;
    if (acoustic && item.acousticProfile !== acoustic) return false;
    if (q) {
      const hay = `${item.id} ${item.name} ${item.voice} ${item.personaLabel} ${item.languageLabel} ${item.acousticProfile} ${item.stylePrompt}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * limit;
  const items = filtered.slice(start, start + limit);

  return {
    total,
    page: safePage,
    limit,
    totalPages,
    items,
    facets: {
      voices: VOICES.map((v) => v.voice),
      languages: LANGUAGES,
      personas: PERSONAS.map((p) => ({ key: p.key, label: p.label })),
      acoustics: ACOUSTIC_PROFILES.map((a) => a.label),
    },
  };
}

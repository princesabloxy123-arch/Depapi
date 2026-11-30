import { getTotalAudioStructuresCount, queryAudioStructures } from './audio-structures.ts';
import { ALL_KEY_FUNCTIONS, gatewayStore } from './store.ts';
import type { AudioStructure, FreeAiProvider } from '../src/types.ts';

export interface CompiledArchitectureManifest {
  robotName: string;
  architectureVersion: string;
  generatedAt: string;
  geminiHydrogenFreeQuotaArchitecture: {
    primaryModel: string;
    reserveModels: string[];
    audioModels: string[];
    transcriptionModels: string[];
    capabilities: Array<{
      modality: string;
      primaryEngine: string;
      geminiFreeReserve: string;
      zeroQuotaOpenBackups: string[];
    }>;
  };
  compiledCapabilities: string[];
  totalCompiledProviders: number;
  freeGeminiProvidersCount: number;
  zeroQuotaBackupProvidersCount: number;
  providers: FreeAiProvider[];
  audioStructuresSummary: {
    total: number;
    voices: string[];
    languages: Array<{ code: string; label: string }>;
    personas: Array<{ key: string; label: string }>;
    acoustics: string[];
    sampleIds: string[];
  };
  audioStructuresFull?: AudioStructure[];
  endpoints: {
    robotUniversalLink: string;
    sweepEndpoint: string;
    customApiBase: string;
    architectureManifest: string;
    universalRealtime: string;
    unifiedGateway: string;
    audioSynthesize: string;
    audioTranscribe: string;
    realSearch: string;
    googleGps: string;
    photoAi: string;
    videoAi: string;
    audioStructuresCatalog: string;
    ping: string;
    wsEndpoint: string;
  };
}

export function buildCompiledArchitectureManifest(
  baseUrl: string,
  options?: { includeAllAudioStructures?: boolean }
): CompiledArchitectureManifest {
  const state = gatewayStore.getState();
  const wsProto = baseUrl.startsWith('https://') ? 'wss://' : 'ws://';
  const hostPart = baseUrl.replace(/^https?:\/\//, '');

  const catalogMeta = queryAudioStructures({ page: 1, limit: options?.includeAllAudioStructures ? 100 : 12 });
  let fullAudio: AudioStructure[] | undefined;
  if (options?.includeAllAudioStructures) {
    fullAudio = [];
    const totalPages = catalogMeta.totalPages;
    for (let p = 1; p <= totalPages; p += 1) {
      const pageRes = queryAudioStructures({ page: p, limit: 100 });
      fullAudio.push(...pageRes.items);
    }
  }

  return {
    robotName: 'Hismiler AI Mesh Robot · Gemini Hydrogen Architecture',
    architectureVersion: '3.0-hydrogen-full-backup',
    generatedAt: new Date().toISOString(),
    geminiHydrogenFreeQuotaArchitecture: {
      primaryModel: 'gemini-4-hydrogen',
      reserveModels: ['gemini-3.1-flash-lite'],
      audioModels: ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'],
      transcriptionModels: ['gemini-3.5-transcribe', 'gemini-4-hydrogen'],
      capabilities: [
        {
          modality: 'Busca Universal em Tempo Real (Todas Juntas)',
          primaryEngine: 'gemini-4-hydrogen [universal-mesh]',
          geminiFreeReserve: 'gemini-3.1-flash-lite',
          zeroQuotaOpenBackups: [
            'open-universal-mesh-v2',
            'ddg-wiki-open-rest',
            'osm-nominatim-v1',
            'wikimedia-commons-image-api',
            'archive-wikimedia-video-v1',
          ],
        },
        {
          modality: 'Texto & Raciocínio Conversacional',
          primaryEngine: 'gemini-4-hydrogen',
          geminiFreeReserve: 'gemini-3.1-flash-lite',
          zeroQuotaOpenBackups: ['openai-fast (Pollinations Open)', 'mistral (Pollinations Open)'],
        },
        {
          modality: 'Pesquisa Real Web & Clima ao Vivo',
          primaryEngine: 'gemini-4-hydrogen [googleSearch]',
          geminiFreeReserve: 'gemini-3.1-flash-lite [googleSearch]',
          zeroQuotaOpenBackups: ['ddg-wiki-open-rest', 'open-meteo-forecast-v1'],
        },
        {
          modality: 'GPS Padrão Google Maps & Rotas',
          primaryEngine: 'gemini-4-hydrogen [googleMaps]',
          geminiFreeReserve: 'gemini-3.1-flash-lite [googleMaps]',
          zeroQuotaOpenBackups: ['osm-nominatim-v1', 'osrm-router-v1'],
        },
        {
          modality: 'Foto, Visão Multimodal & Geração de Imagem',
          primaryEngine: 'gemini-4-hydrogen [multimodal-vision]',
          geminiFreeReserve: 'gemini-3.1-flash-lite [vision]',
          zeroQuotaOpenBackups: ['wikimedia-commons-image-api', 'flux (Pollinations Open Image)'],
        },
        {
          modality: 'Vídeo IA & Clipes Reais',
          primaryEngine: 'gemini-4-hydrogen [video-intel]',
          geminiFreeReserve: 'gemini-3.1-flash-lite [video-intel]',
          zeroQuotaOpenBackups: ['archive-wikimedia-video-v1'],
        },
        {
          modality: 'Áudio, Alto-Falante Neural & 1.080+ Estruturas de Voz',
          primaryEngine: 'gemini-3.8-flash-lite-tts',
          geminiFreeReserve: 'gemini-3.8-flash-tts',
          zeroQuotaOpenBackups: ['webaudio-speaker-boost-v1', 'open-voice-http-tts'],
        },
        {
          modality: 'Escuta & Transcrição de Áudio',
          primaryEngine: 'gemini-3.5-transcribe',
          geminiFreeReserve: 'gemini-4-hydrogen',
          zeroQuotaOpenBackups: ['browser-web-speech-stt'],
        },
      ],
    },
    compiledCapabilities: [...ALL_KEY_FUNCTIONS],
    totalCompiledProviders: state.providers.length,
    freeGeminiProvidersCount: state.providers.filter((p) => p.tier === 'free_gemini').length,
    zeroQuotaBackupProvidersCount: state.providers.filter((p) => p.tier === 'open_zero_quota').length,
    providers: state.providers,
    audioStructuresSummary: {
      total: getTotalAudioStructuresCount(),
      voices: catalogMeta.facets.voices,
      languages: catalogMeta.facets.languages,
      personas: catalogMeta.facets.personas,
      acoustics: catalogMeta.facets.acoustics,
      sampleIds: catalogMeta.items.slice(0, 12).map((item) => item.id),
    },
    ...(fullAudio ? { audioStructuresFull: fullAudio } : {}),
    endpoints: {
      robotUniversalLink: `${baseUrl}/api/v1/robot`,
      sweepEndpoint: `${baseUrl}/api/v1/sweep`,
      customApiBase: `${baseUrl}/api/v1/custom`,
      architectureManifest: `${baseUrl}/api/v1/architecture`,
      universalRealtime: `${baseUrl}/api/v1/universal`,
      unifiedGateway: `${baseUrl}/api/v1/gateway`,
      audioSynthesize: `${baseUrl}/api/v1/audio/synthesize`,
      audioTranscribe: `${baseUrl}/api/v1/audio/transcribe`,
      realSearch: `${baseUrl}/api/v1/search`,
      googleGps: `${baseUrl}/api/v1/gps`,
      photoAi: `${baseUrl}/api/v1/photo`,
      videoAi: `${baseUrl}/api/v1/video`,
      audioStructuresCatalog: `${baseUrl}/api/v1/structures/audio`,
      ping: `${baseUrl}/api/v1/ping`,
      wsEndpoint: `${wsProto}${hostPart}/ws`,
    },
  };
}

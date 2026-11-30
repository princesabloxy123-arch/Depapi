import React from 'react';
import type { AdminDashboardState } from '../types.ts';

interface ActivationGuidePanelProps {
  dashboard: AdminDashboardState;
}

export const ActivationGuidePanel: React.FC<ActivationGuidePanelProps> = ({ dashboard }) => {
  const fixedKey = dashboard.apiKeys.find((k) => k.isFixedStandard)?.key || 'SUA_CHAVE_HMK';

  const steps = [
    {
      num: '01.',
      title: 'Desbloqueie e Gerencie o Acesso Administrativo',
      body: 'O painel administrativo é protegido pela senha mestre definida no servidor (ou configurada no primeiro acesso). Somente após digitar a senha você consegue gerar novas chaves, liberar ou pausar APIs e enxergar os sites e usuários conectados em tempo real.',
    },
    {
      num: '02.',
      title: 'Busca Universal em Tempo Real Já Ativa em Todas as Chaves',
      body: 'Tanto as APIs já geradas quanto as novas APIs criadas no gerador já possuem o motor de Busca Universal em Tempo Real integrado, consultando simultaneamente Texto, Pesquisa Real, Foto, Vídeo, GPS Padrão Google e Áudio com saída amplificada para Alto-Falante.',
    },
    {
      num: '03.',
      title: 'Conecte Seu Outro Site ou App Sem Ligar Direto no Gemini',
      body: `Configure seu app externo para chamar ${dashboard.fixedEndpoints.universalRealtime} ou ${dashboard.fixedEndpoints.unifiedGateway} enviando o header "x-api-key: ${fixedKey}". Nunca coloque chaves do Google Gemini no frontend do seu app cliente: a nossa plataforma central faz a ponte segura com 22+ motores de backup.`,
    },
    {
      num: '04.',
      title: 'Identifique Seu Site e Usuários em Tempo Real no Painel',
      body: 'Ao fazer requisições ou abrir uma conexão WebSocket no endereço fixo, envie os headers opcionais "x-project-name", "x-site-url" e "x-user-id". Automaticamente o domínio do site e cada pessoa utilizando a API naquele momento aparecem na aba "Conexões em Tempo Real".',
    },
    {
      num: '05.',
      title: 'Escudo Anti-Bloqueio de Cota (Backup Foto, GPS, Vídeo, Áudio e Texto)',
      body: 'Se a cota gratuita do Gemini atingir o limite e pedir upgrade, o Escudo Anti-Cota detecta o erro 429 e transfere cada modalidade automaticamente para o backup gratuito sem cota: Pollinations (Texto e Foto), DuckDuckGo/Wikipedia/Open-Meteo (Pesquisa), Nominatim/OSRM (GPS), Archive.org/Wikimedia (Vídeo e Foto) e WebAudio/WebSpeech (Alto-Falante).',
    },
  ];

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <h2 className="text-lg font-semibold text-slate-900">
          Como Fazer, Conectar e Ativar Suas APIs na Plataforma
        </h2>
        <p className="text-sm text-slate-600 mt-1 leading-relaxed">
          Siga o roteiro abaixo para colocar a API Universal em funcionamento exato em qualquer
          site, aplicativo mobile ou sistema externo em menos de dois minutos.
        </p>

        <div className="mt-6 divide-y divide-slate-100">
          {steps.map((s) => (
            <div key={s.num} className="py-5 first:pt-2 last:pb-2">
              <h3 className="text-sm font-semibold text-slate-900 mb-1.5">
                {s.num} {s.title}
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">{s.body}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <h3 className="text-sm font-semibold text-slate-900 mb-2">
          Exemplo Rápido de Busca Universal (Foto + GPS + Vídeo + Alto-Falante + Texto)
        </h3>
        <pre className="bg-slate-950 text-slate-100 rounded-lg p-4 text-xs font-mono overflow-x-auto leading-relaxed">
          <code>{`// 1. Verificar conexão do seu site com a nossa API
fetch("${dashboard.fixedEndpoints.ping}", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "x-api-key": "${fixedKey}",
    "x-project-name": "Meu Site Comercial",
    "x-site-url": window.location.origin,
    "x-user-id": "visitante-01"
  }
}).then(r => r.json()).then(console.log);

// 2. Busca Universal em Tempo Real (retorna texto, fotos, vídeos, GPS e áudio)
fetch("${dashboard.fixedEndpoints.universalRealtime}", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "x-api-key": "${fixedKey}",
    "x-project-name": "Meu Site Comercial",
    "x-site-url": window.location.origin,
    "x-user-id": "visitante-01"
  },
  body: JSON.stringify({
    query: "Avenida Paulista São Paulo rotas e pontos turísticos",
    structureId: "AUD-0019",
    includeAudio: true,
    speakerBoost: true
  })
}).then(r => r.json()).then(console.log);`}</code>
        </pre>
      </div>
    </div>
  );
};

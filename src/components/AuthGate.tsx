import React, { useState } from 'react';
import { KeyRound, Lock, ShieldCheck, ArrowRight } from 'lucide-react';

interface AuthGateProps {
  mode: 'claim' | 'login';
  source: 'env' | 'claimed' | 'unclaimed';
  onAuthenticated: (token: string, passcode: string) => void;
}

export const AuthGate: React.FC<AuthGateProps> = ({ mode, source, onAuthenticated }) => {
  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!passcode.trim()) {
      setError('Informe a senha para continuar.');
      return;
    }

    if (mode === 'claim' && passcode !== confirmPasscode) {
      setError('As duas senhas digitadas não coincidem.');
      return;
    }

    setLoading(true);
    try {
      const endpoint = mode === 'claim' ? '/api/admin/claim' : '/api/admin/login';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: passcode.trim() }),
      });
      const rawText = await res.text();
      let data: { token?: string; message?: string } = {};
      try {
        data = JSON.parse(rawText) as { token?: string; message?: string };
      } catch {
        setError(
          `O servidor respondeu com formato inválido (HTTP ${res.status}). Verifique se as rotas /api estão ativas.`
        );
        return;
      }
      if (!res.ok || !data.token) {
        setError(data.message || `Falha na verificação da senha (HTTP ${res.status}).`);
        return;
      }
      onAuthenticated(data.token, passcode.trim());
    } catch {
      setError('Não foi possível alcançar o servidor do gateway. Verifique sua conexão ou o deploy da API.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center items-center px-6 py-12">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-8">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
            {mode === 'claim' ? <KeyRound className="w-5 h-5" /> : <Lock className="w-5 h-5" />}
          </div>
          <div>
            <h1 className="text-xl font-semibold text-slate-900 tracking-tight">
              Hismiler AI Mesh
            </h1>
            <p className="text-xs text-slate-500">
              Controle de APIs · Malha Gratuita · Tempo Real
            </p>
          </div>
        </div>

        <div className="border-t border-slate-100 pt-6">
          <h2 className="text-base font-semibold text-slate-900 mb-1.5">
            {mode === 'claim'
              ? 'Configurar Senha Mestre de Liberação'
              : 'Desbloquear Painel Administrativo'}
          </h2>
          <p className="text-sm text-slate-600 mb-6 leading-relaxed">
            {mode === 'claim'
              ? 'Primeiro acesso detectado. Defina sua senha administrativa (por exemplo, a senha mestre do seu projeto) para liberar o gerador de APIs e o monitoramento ao vivo.'
              : source === 'env'
                ? 'A senha mestre está configurada via variável de ambiente do servidor. Digite-a para liberar o controle das APIs.'
                : 'Digite sua senha administrativa para gerar chaves, controlar acessos e visualizar conexões em tempo real.'}
          </p>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="admin-passcode"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                {mode === 'claim' ? 'Nova senha de liberação' : 'Senha de acesso'}
              </label>
              <input
                id="admin-passcode"
                type="password"
                autoFocus
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder="Digite a senha de acesso"
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              />
            </div>

            {mode === 'claim' && (
              <div>
                <label
                  htmlFor="admin-passcode-confirm"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Confirmar senha
                </label>
                <input
                  id="admin-passcode-confirm"
                  type="password"
                  value={confirmPasscode}
                  onChange={(e) => setConfirmPasscode(e.target.value)}
                  placeholder="Repita a senha definida"
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                />
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="px-3.5 py-2.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-medium rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              <span>
                {loading
                  ? 'Verificando...'
                  : mode === 'claim'
                    ? 'Definir Senha e Liberar APIs'
                    : 'Liberar Acesso ao Painel'}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          <div className="mt-6 pt-5 border-t border-slate-100 flex items-start gap-2.5 text-xs text-slate-500">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              A verificação ocorre exclusivamente no servidor com hash criptográfico. Chaves de API e
              credenciais de IA nunca são expostas no navegador.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};

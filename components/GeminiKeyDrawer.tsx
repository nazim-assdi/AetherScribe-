import React, { useEffect, useState } from 'react';
import { AIProvider, AIProviderKeys } from '../services/geminiService';
interface GeminiKeyDrawerProps {
  isOpen: boolean;
  apiKeys: AIProviderKeys;
  onSave: (provider: AIProvider, value: string) => Promise<string | null>;
  onClose: () => void;
}
const PROVIDERS: { id: AIProvider; name: string; description: string; url: string; placeholder: string }[] = [
  { id: 'deepseek', name: 'DeepSeek', description: 'DeepSeek V4 Pro · Primary writing model', url: 'https://platform.deepseek.com/api_keys', placeholder: 'DeepSeek API key' },
  { id: 'gemini', name: 'Google Gemini', description: 'Gemini 4 Argon · Paid API fallback', url: 'https://aistudio.google.com/app/apikey', placeholder: 'Gemini API key' },
  { id: 'openai', name: 'OpenAI', description: 'GPT-6.2 Astra · Final fallback model', url: 'https://platform.openai.com/api-keys', placeholder: 'OpenAI API key' },
];
const isLocalDesktop = (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') &&
  (window.location.port === '3000' || window.location.port === '4179');
const VISIBLE_PROVIDERS = isLocalDesktop ? PROVIDERS : PROVIDERS.filter((provider) => provider.id === 'gemini');

const GeminiKeyDrawer: React.FC<GeminiKeyDrawerProps> = ({ isOpen, apiKeys, onSave, onClose }) => {
  const [drafts, setDrafts] = useState<Record<AIProvider, string>>({ deepseek: '', gemini: '', openai: '' });
  const [editing, setEditing] = useState<Record<AIProvider, boolean>>({ deepseek: false, gemini: false, openai: false });
  const [visible, setVisible] = useState<Record<AIProvider, boolean>>({ deepseek: false, gemini: false, openai: false });
  const [saving, setSaving] = useState<AIProvider | null>(null);
  const [errors, setErrors] = useState<Partial<Record<AIProvider, string>>>({});
  useEffect(() => {
    if (!isOpen) return;
    setDrafts({ deepseek: '', gemini: '', openai: '' });
    setVisible({ deepseek: false, gemini: false, openai: false });
    setEditing({ deepseek: !apiKeys.deepseek, gemini: !apiKeys.gemini, openai: !apiKeys.openai });
    setErrors({});
  }, [isOpen, apiKeys.deepseek, apiKeys.gemini, apiKeys.openai]);
  if (!isOpen) return null;
  const save = async (provider: AIProvider) => {
    const key = drafts[provider].trim();
    if (!key || saving) return;
    setSaving(provider); setErrors((current) => ({ ...current, [provider]: '' }));
    try {
      const error = await onSave(provider, key);
      if (error) { setErrors((current) => ({ ...current, [provider]: error })); return; }
      setEditing((current) => ({ ...current, [provider]: false }));
      setDrafts((current) => ({ ...current, [provider]: '' }));
      setVisible((current) => ({ ...current, [provider]: false }));
    } catch (error) {
      setErrors((current) => ({ ...current, [provider]: error instanceof Error ? error.message : 'Could not verify this API key.' }));
    } finally { setSaving(null); }
  };
  const remove = async (provider: AIProvider) => {
    if (saving) return;
    setSaving(provider); setErrors((current) => ({ ...current, [provider]: '' }));
    try {
      const error = await onSave(provider, '');
      if (error) { setErrors((current) => ({ ...current, [provider]: error })); return; }
      setEditing((current) => ({ ...current, [provider]: true }));
      setDrafts((current) => ({ ...current, [provider]: '' }));
    } catch (error) {
      setErrors((current) => ({ ...current, [provider]: error instanceof Error ? error.message : 'Could not remove this API key.' }));
    } finally { setSaving(null); }
  };
  return (
    <div className="fixed inset-0 z-[90] flex justify-end bg-black/70 backdrop-blur-sm" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="h-full w-full max-w-lg overflow-y-auto border-l border-zinc-700 bg-zinc-950 p-6 shadow-2xl">
        <div className="mb-7 flex items-center justify-between gap-4">
          <div><p className="text-xs font-bold uppercase tracking-[0.2em] text-indigo-400">AetherScribe Settings</p><h2 className="mt-2 text-2xl font-black text-white">AI Provider Keys</h2><p className="mt-1 text-xs text-zinc-400">{isLocalDesktop ? 'Primary: DeepSeek · Fallback: Gemini → OpenAI' : 'Browser edition: Gemini API'}</p></div>
          <button type="button" onClick={onClose} aria-label="Close settings" className="rounded-xl border border-zinc-700 px-3 py-2 text-zinc-300 hover:bg-zinc-800">✕</button>
        </div>
        <div className="space-y-4">
          {VISIBLE_PROVIDERS.map((provider) => (
            <article key={provider.id} className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
              <div className="mb-3 flex items-start justify-between gap-3">
                <div><h3 className="text-base font-bold text-white">{provider.name}</h3><p className="mt-0.5 text-xs text-zinc-400">{provider.description}</p></div>
                {apiKeys[provider.id] && !editing[provider.id] ? <span className="rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-300">Connected</span> : <span className="rounded-full border border-zinc-700 px-2.5 py-1 text-[11px] text-zinc-400">Not connected</span>}
              </div>
              <a href={provider.url} target="_blank" rel="noreferrer" className="mb-3 inline-flex text-xs font-semibold text-indigo-300 hover:text-indigo-200">Get {provider.name} API key ↗</a>
              {apiKeys[provider.id] && !editing[provider.id] ? (
                <div className="flex items-center gap-2">
                  <code className="flex-1 rounded-lg bg-zinc-950 px-3 py-2.5 text-xs tracking-widest text-zinc-400">••••••••••••••••••••••</code>
                  <button type="button" onClick={() => { setDrafts((v) => ({ ...v, [provider.id]: '' })); setEditing((v) => ({ ...v, [provider.id]: true })); }} className="rounded-lg border border-zinc-700 px-3 py-2.5 text-xs font-semibold text-zinc-200 hover:bg-zinc-800">Change</button>
                  <button type="button" onClick={() => void remove(provider.id)} disabled={saving !== null} className="rounded-lg border border-red-500/20 px-3 py-2.5 text-xs font-semibold text-red-300 hover:bg-red-500/10 disabled:opacity-40">Remove</button>
                </div>
              ) : (
                <div>
                  <div className="flex gap-2">
                    <input aria-label={provider.name + ' API key'} type={visible[provider.id] ? 'text' : 'password'} autoComplete="off" value={drafts[provider.id]} onChange={(event) => setDrafts((v) => ({ ...v, [provider.id]: event.target.value }))} placeholder={provider.placeholder} className="min-w-0 flex-1 rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-3 text-sm text-white outline-none focus:border-indigo-500" />
                    <button type="button" onClick={() => setVisible((v) => ({ ...v, [provider.id]: !v[provider.id] }))} className="rounded-xl border border-zinc-700 px-3 text-xs font-semibold text-zinc-300">{visible[provider.id] ? 'Hide' : 'Show'}</button>
                  </div>
                  {errors[provider.id] && <p role="alert" className="mt-2 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs leading-relaxed text-red-300">{errors[provider.id]}</p>}
                  <button type="button" disabled={drafts[provider.id].trim().length < 8 || saving !== null} onClick={() => void save(provider.id)} className="mt-3 w-full rounded-xl bg-indigo-600 px-4 py-3 text-sm font-bold text-white hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40">{saving === provider.id ? 'Checking API key…' : 'Verify & Save ' + provider.name + ' Key'}</button>
                </div>
              )}
              {errors[provider.id] && apiKeys[provider.id] && !editing[provider.id] && <p role="alert" className="mt-2 text-xs text-red-300">{errors[provider.id]}</p>}
            </article>
          ))}
        </div>
        <div className="mt-6 rounded-xl border border-amber-500/20 bg-amber-500/5 p-4 text-xs leading-relaxed text-amber-100/80">Windows desktop keys are encrypted with Windows secure storage and stay on this PC. Browser keys stay in the active tab's memory only. Keys are sent to the selected provider only when verifying or generating. They are never included in manuscript autosaves or exports. Fallback is attempted only for quota, rate-limit, network, or temporary server failures.</div>
        <button type="button" onClick={onClose} className="mt-5 w-full rounded-xl border border-zinc-700 px-4 py-3 text-sm font-semibold text-zinc-200 hover:bg-zinc-800">Close Settings</button>
      </section>
    </div>
  );
};
export default GeminiKeyDrawer;

import React, { useEffect, useRef, useState } from 'react';
import { AISettings } from '../types';
import { testAIConnection } from '../services/geminiService';
import Button from './Button';

interface AISettingsDrawerProps {
  isOpen: boolean;
  config: AISettings;
  onChange: (next: AISettings) => void;
  onClose: () => void;
}

const AISettingsDrawer: React.FC<AISettingsDrawerProps> = ({ isOpen, config, onChange, onClose }) => {
  const [showKey, setShowKey] = useState(false);
  const [testState, setTestState] = useState<'idle' | 'testing' | 'success' | 'error'>('idle');
  const [testMessage, setTestMessage] = useState('');
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    closeRef.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, onClose]);

  const update = (patch: Partial<AISettings>) => {
    onChange({ ...config, ...patch });
    setTestState('idle');
    setTestMessage('');
  };

  const handleTest = async () => {
    setTestState('testing');
    setTestMessage('');
    try {
      const result = await testAIConnection(config);
      setTestState('success');
      setTestMessage(`Connected to ${result.model}. ${result.message}`);
    } catch (error) {
      setTestState('error');
      setTestMessage(error instanceof Error ? error.message : 'Connection test failed.');
    }
  };

  if (!isOpen) return null;

  return (
    <div className="no-print fixed inset-0 z-[110]">
      <button type="button" aria-label="Close AI settings" onClick={onClose} className="absolute inset-0 bg-black/70 backdrop-blur-sm" />
      <aside role="dialog" aria-modal="true" aria-labelledby="ai-settings-title" className="absolute right-0 top-0 flex h-full w-full max-w-lg flex-col border-l border-zinc-800 bg-zinc-900 shadow-2xl">
        <header className="flex items-center justify-between gap-4 border-b border-zinc-800 px-6 py-5">
          <div>
            <h2 id="ai-settings-title" className="text-lg font-bold text-zinc-100">AI Model & API Settings</h2>
            <p className="mt-1 text-xs text-zinc-400">Connect the model that will write your books.</p>
          </div>
          <button ref={closeRef} type="button" onClick={onClose} aria-label="Close settings" className="flex h-10 w-10 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-white">✕</button>
        </header>

        <div className="flex-1 space-y-6 overflow-y-auto px-6 py-6">
          <section>
            <label htmlFor="ai-provider" className="mb-2 block text-sm font-semibold text-zinc-100">AI Provider</label>
            <select id="ai-provider" value={config.provider} onChange={(event) => update({ provider: event.target.value as AISettings['provider'] })} className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-sm text-white outline-none focus:ring-2 focus:ring-indigo-500">
              <option value="gemini">Google Gemini</option>
              <option value="openai-compatible">OpenAI-compatible API (OpenRouter, Groq, Together, etc.)</option>
            </select>
            <p className="mt-2 text-xs leading-relaxed text-zinc-500">Choose Gemini directly or any service that supports the OpenAI Chat Completions API format.</p>
          </section>

          {config.provider === 'openai-compatible' && (
            <section>
              <label htmlFor="ai-base-url" className="mb-2 block text-sm font-semibold text-zinc-100">API Base URL</label>
              <input id="ai-base-url" type="url" autoComplete="url" value={config.baseUrl} onChange={(event) => update({ baseUrl: event.target.value })} placeholder="https://openrouter.ai/api/v1" className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-sm text-white outline-none focus:ring-2 focus:ring-indigo-500" />
              <p className="mt-2 text-xs text-zinc-500">Enter the provider's API base URL, usually ending in /v1. HTTPS is required for hosted providers.</p>
            </section>
          )}

          <section>
            <label htmlFor="ai-model" className="mb-2 block text-sm font-semibold text-zinc-100">Model ID</label>
            <input id="ai-model" value={config.model} onChange={(event) => update({ model: event.target.value })} placeholder={config.provider === 'gemini' ? 'gemini-2.5-flash' : 'provider/model-name'} className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-sm text-white outline-none focus:ring-2 focus:ring-indigo-500" />
            <p className="mt-2 text-xs text-zinc-500">Use the exact model ID shown in your API provider dashboard.</p>
          </section>

          <section>
            <div className="mb-2 flex items-center justify-between gap-3">
              <label htmlFor="ai-api-key" className="block text-sm font-semibold text-zinc-100">API Key</label>
              <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Private</span>
            </div>
            <div className="flex gap-2">
              <input id="ai-api-key" type={showKey ? 'text' : 'password'} autoComplete="off" spellCheck={false} value={config.apiKey} onChange={(event) => update({ apiKey: event.target.value })} placeholder="Paste your API key" className="min-w-0 flex-1 rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-sm text-white outline-none focus:ring-2 focus:ring-indigo-500" />
              <Button type="button" variant="secondary" onClick={() => setShowKey((value) => !value)} className="px-3">{showKey ? 'Hide' : 'Show'}</Button>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-zinc-500">The key is saved in this app's local browser profile and sent to your AetherScribe server only when an AI request is made. It is not added to book project exports.</p>
          </section>

          {testMessage && (
            <div role="status" className={`rounded-xl border p-4 text-sm leading-relaxed ${testState === 'success' ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300' : 'border-red-500/30 bg-red-500/10 text-red-300'}`}>
              {testMessage}
            </div>
          )}

          <div className="rounded-xl border border-zinc-800 bg-zinc-950/50 p-4">
            <p className="text-xs font-semibold text-zinc-200">Key safety</p>
            <p className="mt-1 text-xs leading-relaxed text-zinc-500">Do not use this feature on a shared computer. Browser local storage is not an encrypted password vault. For a public multi-user web deployment, configure keys through a private server-side secret manager instead.</p>
          </div>
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-800 bg-zinc-900 px-6 py-4">
          <Button type="button" variant="secondary" onClick={handleTest} isLoading={testState === 'testing'}>Test Connection</Button>
          <Button type="button" variant="primary" onClick={onClose}>Save Settings</Button>
        </footer>
      </aside>
    </div>
  );
};

export default AISettingsDrawer;

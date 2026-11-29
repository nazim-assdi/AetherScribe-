import React, { useState } from 'react';

interface GeminiKeyDrawerProps {
  isOpen: boolean;
  apiKey: string;
  onSave: (value: string) => Promise<string | null>;
  onClose: () => void;
}

const GeminiKeyDrawer: React.FC<GeminiKeyDrawerProps> = ({ isOpen, apiKey, onSave, onClose }) => {
  const [draft, setDraft] = useState(apiKey);
  const [visible, setVisible] = useState(false);
  const [editing, setEditing] = useState(!apiKey);
  const [active, setActive] = useState(false);
  const [saving, setSaving] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  React.useEffect(() => {
    if (isOpen) {
      setDraft('');
      setVisible(false);
      setActive(Boolean(apiKey));
      setEditing(!apiKey);
      setValidationError(null);
    }
  }, [isOpen, apiKey]);

  if (!isOpen) return null;

  const removeSavedKey = async () => {
    if (saving) return;
    setSaving(true);
    setValidationError(null);
    try {
      const error = await onSave('');
      if (error) {
        setValidationError(error);
        return;
      }
      setActive(false);
      setDraft('');
      setEditing(true);
    } catch (error) {
      setValidationError(error instanceof Error ? error.message : "Could not remove the saved API key.");
    } finally {
      setSaving(false);
    }
  };

  const save = async () => {
    if (!draft.trim() || saving) return;
    setSaving(true);
    setValidationError(null);
    try {
      const error = await onSave(draft.trim());
      if (error) {
        setValidationError(error);
        return;
      }
      setActive(true);
      setEditing(false);
      setVisible(false);
    } catch (error) {
      setValidationError(error instanceof Error ? error.message : "Could not validate this API key.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[90] flex justify-end bg-black/70 backdrop-blur-sm" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="h-full w-full max-w-md overflow-y-auto border-l border-zinc-700 bg-zinc-950 p-6 shadow-2xl">
        <div className="mb-8 flex items-center justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-indigo-400">AetherScribe Settings</p>
            <h2 className="mt-2 text-2xl font-black text-white">Gemini API Key</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close settings" className="rounded-xl border border-zinc-700 px-3 py-2 text-zinc-300 hover:bg-zinc-800">✕</button>
        </div>

        <a href="https://aistudio.google.com/app/apikey" target="_blank" rel="noreferrer" className="mb-6 flex items-center justify-between rounded-2xl border border-indigo-500/30 bg-indigo-500/10 p-4 text-sm font-semibold text-indigo-300 hover:bg-indigo-500/20">
          <span>Get Gemini API Key from Google AI Studio</span><span aria-hidden="true">↗</span>
        </a>

        {apiKey && !editing ? (
          <div className="rounded-2xl border border-emerald-500/20 bg-emerald-500/5 p-5">
            <p className="mb-2 text-sm font-semibold text-emerald-300">API key active</p>
            <div className="flex items-center gap-2">
              <code className="flex-1 rounded-lg bg-zinc-900 px-3 py-3 text-sm tracking-widest text-zinc-300">••••••••••••••••••••••••</code>
              <button type="button" onClick={() => { setActive(false); setDraft(''); setEditing(true); }} className="rounded-lg border border-zinc-700 px-3 py-3 text-xs font-bold text-zinc-200 hover:bg-zinc-800">Change</button>
            </div>
            <button type="button" onClick={removeSavedKey} disabled={saving} className="mt-4 text-xs font-semibold text-red-400 hover:text-red-300">Remove saved key</button>
          </div>
        ) : (
          <div>
            <label htmlFor="gemini-api-key" className="mb-2 block text-sm font-semibold text-zinc-200">Paste your Gemini API key</label>
            <div className="flex gap-2">
              <input id="gemini-api-key" type={visible ? 'text' : 'password'} autoComplete="off" value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="AIza..." className="min-w-0 flex-1 rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-3 text-sm text-white outline-none focus:border-indigo-500" />
              <button type="button" onClick={() => setVisible((value) => !value)} className="rounded-xl border border-zinc-700 px-3 text-xs font-semibold text-zinc-300">{visible ? 'Hide' : 'Show'}</button>
            </div>
            {validationError && <p role="alert" className="mt-3 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs leading-relaxed text-red-300">{validationError}</p>}
            <button type="button" disabled={draft.trim().length < 20 || saving} onClick={save} className="mt-4 w-full rounded-xl bg-indigo-600 px-4 py-3 text-sm font-bold text-white hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40">{saving ? 'Verifying Gemini API Key…' : 'Verify & Save API Key'}</button>
          </div>
        )}

        <div className="mt-8 rounded-xl border border-amber-500/20 bg-amber-500/5 p-4 text-xs leading-relaxed text-amber-200/80">
          On Windows desktop, your key is encrypted with the operating system's secure storage and stays on this PC. In the browser edition, it is kept only in the active tab's memory and is cleared when the tab is closed or reloaded. The key is transmitted only when needed for verification and generation (over the local-only API connection in the desktop app, or HTTPS in the browser edition). It is never included in manuscript autosaves or exports.
        </div>
      </section>
    </div>
  );
};

export default GeminiKeyDrawer;

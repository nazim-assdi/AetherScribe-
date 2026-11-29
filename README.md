# AetherScribe — Professional AI Book Writing Studio

AetherScribe is a web and Windows desktop writing studio for planning, drafting, organizing, and exporting book manuscripts with Gemini.

## Current capabilities

- AI-generated book architecture and chapter drafts (3–12 chapters)
- Editorial tone, audience, and custom style direction
- Chapter-to-chapter continuity summaries
- Browser workspace autosave and recovery
- Portable project JSON, Markdown, and plain-text manuscript exports
- Print-to-PDF layout
- Express API with request-size limits, a basic per-IP rate limit, and a health endpoint
- Windows x64 installer built with Electron

## Requirements

- Node.js 22 or newer
- A Gemini API key for AI generation
- Windows x64 for the packaged desktop installer

## Run the web app locally

```bash
npm install
```

Create `.env.local` in the repository root:

```env
GEMINI_API_KEY=your_key_here
GEMINI_MODEL=gemini-2.5-flash
```

Then run `npm run dev` and open http://localhost:3000.

## Build the Windows installer

```bash
npm install
npm run build:desktop
```

The installer is written to `release/`. The current desktop target is Windows x64. GitHub Actions also uploads a web bundle containing the built frontend and Express server source.

## Configure the installed Windows app

The desktop app reads its private environment file from Electron's application user-data folder. On Windows this is normally:

```text
%APPDATA%\aetherscribe\.env
```

Add:

```env
GEMINI_API_KEY=your_key_here
GEMINI_MODEL=gemini-2.5-flash
```

Restart AetherScribe after changing the key. The key is read by the local server and is not sent to the React UI.

## Workspace and privacy

The browser edition autosaves the current manuscript to that browser's local storage. The desktop edition uses its own local browser profile. Use **Project** to download a portable JSON project backup. Never commit API keys or put them in manuscript files.

The built-in rate limiter is an in-memory safeguard for one app process, not a replacement for production authentication, distributed rate limiting, or per-user quotas on a public multi-user service.

## API health check

Visit `/api/health` while the server is running. It reports service status, model name, and whether a key is configured; it never returns the key.

## Build automation

GitHub Actions builds the web bundle and Windows x64 installer and publishes the installer as a workflow artifact.


## Configure your AI model in the app

Open **AI Settings** from the top bar. Choose **Google Gemini** or **OpenAI-compatible API**, enter the API key and exact model ID, then use **Test Connection** before saving. For OpenAI-compatible services, also enter the provider's API base URL (for example, the provider's documented `/v1` endpoint). The same settings are used for the outline and every chapter.

The API key is stored in the app's local browser profile and is not included in AetherScribe project exports. Browser local storage is not an encrypted password vault; avoid using this feature on shared computers. For a hosted, public multi-user site, use server-side secret management and user authentication rather than asking every visitor to enter a shared server key.

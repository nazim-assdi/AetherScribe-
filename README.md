# AetherScribe — Professional AI Book Writing Studio

AetherScribe is a web and Windows desktop writing studio for planning, drafting, organizing, and exporting book manuscripts with Gemini.

## Current capabilities

- AI-generated book architecture and chapter drafts (3–12 chapters)
- Editorial tone, audience, and custom style direction
- Chapter-to-chapter continuity summaries
- Browser workspace autosave and recovery
- Portable project JSON, Markdown, and plain-text manuscript exports
- Print-to-PDF layout
- Express API with request-size limits, per-IP rate limiting, CORS for the desktop client, and a health endpoint
- Windows x64 installer built with Electron

## Requirements

- Node.js 22 or newer
- A Gemini API key configured on the backend
- Windows x64 for the packaged desktop installer

## AI backend and API key security

The published Web app and Windows EXE send AI requests to the Render backend:

`https://aetherscribe-api-srai.onrender.com`

Set these variables in **Render Dashboard → your AetherScribe service → Environment**:

- `GEMINI_API_KEY`: your Gemini API key (keep this secret in Render)
- `GEMINI_MODEL`: `gemini-2.5-flash`

The API key is read only by the server process. It is not requested by the app, saved in browser local storage, included in project exports, or bundled into the Windows installer. Do not add the production key to frontend files or the desktop app.

The Blueprint configures CORS for the packaged desktop app's local origin. The Render-hosted Web app uses its own same-origin API.

## Run the web app locally

For local backend development only, create `.env.local` in the repository root:

```env
GEMINI_API_KEY=your_local_development_key
GEMINI_MODEL=gemini-2.5-flash
```

Then run:

```bash
npm install
npm run dev
```

Open http://localhost:3000. The local development server uses its local backend and the key in `.env.local`; this file must not be committed.

## Build the Windows installer

```bash
npm install
npm run build:desktop
```

The installer is written to `release/`. The current desktop target is Windows x64. Production desktop builds use the configured Render API URL and do not need a local `.env` file or a Gemini key on the user's PC.

GitHub Actions also uploads a web bundle containing the built frontend and Express server source.

## Workspace and privacy

The browser edition autosaves the current manuscript to that browser's local storage. The desktop edition uses its own local browser profile. Use **Project** to download a portable JSON project backup.

The built-in rate limiter is an in-memory safeguard for one app process, not a replacement for production authentication, distributed rate limiting, or per-user quotas on a public multi-user service.

## API health check

Visit `https://aetherscribe-api-srai.onrender.com/api/health` to inspect service status, model name, and whether a key is configured. The endpoint never returns the key.

## Build automation

GitHub Actions builds the web bundle and Windows x64 installer and publishes them as workflow artifacts.

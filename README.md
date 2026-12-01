# AetherScribe — Professional AI Book Writing Studio

AetherScribe is an AI-assisted book writing workspace for planning a manuscript, drafting chapters, preserving interrupted writing, and exporting print-ready files.

## Features

- AI-generated book outlines with 3–12 chapters
- Six editorial tones, audience targeting, and a custom style direction
- Multi-provider generation: DeepSeek primary, Gemini fallback, OpenAI final fallback
- High-quality Bengali chapter generation with chapter-to-chapter summaries
- Streaming chapter drafts with automatic workspace checkpoints
- Continue Writing after a quota, network, output-limit, or temporary model-capacity interruption
- Word-compatible DOC export and print-to-PDF
- Windows x64 Electron installer

## AI models

The local Windows and development server use quality-first models in this order: DeepSeek Flash (`deepseek-flash`, DeepSeek's lowest-cost current V4.1 Flash API model with thinking enabled), Gemini 4 Argon (`gemini-4-argon`), then GPT-6.2 Astra (`gpt-6.2-astra`, high reasoning). **DeepSeek Flash API usage is billed by tokens; it is low-cost, not a free/unlimited API tier.** DeepSeek allows up to 384K output tokens, Gemini and OpenAI use their supported output limits, and long chapters continue from saved text where necessary. All provider API keys are verified through their model-catalog endpoints without generating text or consuming model tokens. Quota, rate-limit, network, and temporary server errors trigger the next configured provider. Invalid keys and malformed requests are reported rather than silently sent to a different provider. Chapter streams preserve partial text before provider failover.

## API key handling

- **Windows desktop:** each provider key is entered and verified separately, encrypted through Electron's OS secure storage, and kept in the Windows user profile. The app calls its bundled API server on the local loopback address.
- **Browser edition:** the existing Gemini-only connection is preserved and continues to use the current Render API over HTTPS. This provider change is for the Windows desktop's bundled local backend; Render is not modified.
- API keys are not written into manuscript checkpoints or Word/PDF exports.

The app does not require a Gemini key to be committed to this repository.

## Resume and workspace recovery

A workspace checkpoint contains the book outline, completed chapters, language, editorial settings, and (while a chapter is being generated) the latest chapter text received by the app. Checkpoints are saved in the browser's local storage or the Windows app's local profile.

Choose **Continue Writing** after reopening the app or after a recoverable generation error. Completed chapters are not regenerated. When a model response hits its output limit, the bundled server continues from the accumulated chapter text; if the service stops before completion, the app resumes from its last received checkpoint. Text that never reached the app cannot be guaranteed to survive a sudden connection or process loss.

## Browser and Render deployment

The browser edition calls:

https://aetherscribe-api-srai.onrender.com

The latest fallback, streaming-resume, and request-handling changes in this repository must also be deployed to the Render service before the hosted browser edition receives them. The Render service was not changed as part of local Windows app maintenance.

## Run locally

Requirements: Node.js 22 or newer.

```bash
npm install
npm run dev
```

Open http://localhost:3000. Add one or more provider API keys in Settings.

## Build Windows x64 installer

```bash
npm install
npm run lint
npm run build:desktop
```

The Windows installer is written to release/. GitHub Actions runs the type-check and Windows installer build and uploads the installer as an artifact.

## Export notes

- **Word DOC** creates a Word-compatible HTML .doc file; it is not an OOXML .docx file.
- **PDF / Print** opens the system print dialog. Select “Save as PDF” as the destination.

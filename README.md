# AetherScribe — Professional AI Book Writing Studio

AetherScribe is an AI-assisted book writing workspace for planning a manuscript, drafting chapters, preserving interrupted writing, and exporting print-ready files.

## Features

- AI-generated book outlines with 3–12 chapters
- Six editorial tones, audience targeting, and a custom style direction
- High-thinking chapter generation with chapter-to-chapter summaries
- Streaming chapter drafts with automatic workspace checkpoints
- Continue Writing after a quota, network, output-limit, or temporary model-capacity interruption
- Word-compatible DOC export and print-to-PDF
- Windows x64 Electron installer

## AI models

The local Windows and development server use gemini-3.8-flash as the primary model and gemini-3.6-flash as a capacity fallback. Both use HIGH thinking. Temporary model-capacity errors receive exponential-backoff retries. Daily quota exhaustion is reported separately and is not retried indefinitely.

## API key handling

- **Windows desktop:** the key is entered by the user, verified, encrypted through Electron's OS secure storage, and kept in the Windows user profile. The app calls its bundled API server on the local loopback address.
- **Browser edition:** the key is kept in the active tab's memory and sent to the hosted API over HTTPS for verification and generation. Reloading the page requires entering the key again.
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

Open http://localhost:3000. Enter your Gemini API key in Settings.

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

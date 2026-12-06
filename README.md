# AetherScribe — Professional AI Book Writing Studio

AetherScribe is an AI-assisted book writing workspace for planning a manuscript, drafting chapters, preserving interrupted writing, and exporting print-ready files.

## Features

- AI-generated book outlines with 3–12 chapters
- Six editorial tones, audience targeting, and a custom style direction
- Strict Free Mode: Gemini 3.5 Flash-Lite only; no paid API fallback
- Bengali-first multilingual chapter generation with correct English, Arabic, scientific, and mathematical notation
- Mathematics typesetting: offline KaTeX rendering for inline/display LaTeX, structured Given/Find/Formula/Calculation/Final Answer/Check sections, and matching DOC/PDF output.
- Automatic chapter visuals: professionally art-directed, locally rendered SVG/HTML charts, flowcharts, timelines, comparison tables, concept maps with validated relationships, and schematic illustrations. A shared renderer keeps the live manuscript, Word-compatible DOC, and print/PDF export visually consistent.
- Streaming chapter drafts with automatic workspace checkpoints
- Continue Writing after a quota, network, output-limit, or temporary model-capacity interruption
- Word-compatible DOC export and print-to-PDF
- Official DeepSeek Chat launcher (free hosted chat; opens in the system browser and requires no API key)
- Windows x64 Electron installer

## AI models

The local Windows and development server run in strict Free Mode with Google Gemini 3.5 Flash-Lite (`gemini-3.5-flash-lite`) only. Gemini 3.5 Flash-Lite explicitly uses `ThinkingLevel.HIGH` for both book-outline and streaming chapter generation. Bengali is the default prose language, not an exclusive script: prompts preserve necessary English technical terms and quotations, Arabic source wording, and standard mathematical/scientific notation. The writing engine uses a genre-aware professional authoring framework: clear book architecture, distinct chapter purpose, natural authorial voice, purposeful pacing, relevant detail, and careful editing. Explanatory chapters follow a beginner-first method: familiar intuition, why/how, plain-language definition, precise concept, guided example, common mistake, practice, and recap when appropriate. Fiction uses scenes, character motivation, conflict, dialogue, pacing, and emotional depth rather than forced textbook structures. Mathematics is taught from first principles with defined symbols, reasons behind rules, stepwise worked examples, common traps, and answer checks. Mathematical expressions use local KaTeX typesetting; worked problems receive a clear step hierarchy and separately styled final answer/check sections. Chapter visuals are stored with each chapter and included in the live manuscript, browser print/PDF, and Word-compatible DOC export. Numerical charts must use chapter-supported or user-provided data; the model is told not to invent figures. The vector visuals are generated locally and do not consume image-generation API tokens. Strict Free Mode does not generate photorealistic AI images because Google's current image-generation API models do not offer a Free Tier. AI review improves reliability but cannot guarantee that every factual or mathematical error will be detected. The Author Console displays HIGH Thinking. DeepSeek and OpenAI API calls are disabled because those APIs are usage-billed, not permanent free API tiers. The app never falls back to a paid provider. Create the Gemini API key in a Google AI Studio project without a billing account to ensure the free quota cannot roll into paid usage. When the free quota or rate limit is reached, generation stops and the manuscript stays saved. Google's free-tier API data may be used to improve Google products; do not send confidential manuscripts through the free tier.

## DeepSeek Chat app

The **DeepSeek Chat** button in the top bar opens DeepSeek's official hosted chat at https://chat.deepseek.com/ in the system browser (Windows) or a new tab (browser edition). It uses the user's DeepSeek account and the official hosted chat service; it does not require a DeepSeek API key or add API token charges to AetherScribe. This is a separate chat service: conversations in that website are not automatically imported into AetherScribe, and it does not replace the API connection used by the book-generation workflow.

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

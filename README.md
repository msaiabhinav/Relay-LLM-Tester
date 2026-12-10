# Relay - LLM Comparison Lab

A developer-focused workspace for comparing large language models side by side using the same prompt. Relay streams independent responses through OpenRouter and exposes run-level telemetry, helping developers evaluate model behavior, latency, token usage, and estimated inference cost.

**Next.js 16 � React 19 � TypeScript � OpenRouter � SSE**

## Why Relay?

Comparing models manually means opening separate interfaces, repeating prompts, and reconstructing performance observations afterward. Relay brings the comparison and diagnostic workflow into one local workspace while keeping model requests independent.

## Features

- Compare up to **10 models concurrently** with independently streamed responses.
- Discover text-capable models through the live OpenRouter catalog, with a heuristic open-weight filter.
- Inspect endpoint availability, HTTP status, time to first token, elapsed time, token counts, and estimated cost.
- Retry individual models using the same API key or a different configured key slot.
- Cancel active comparisons and retain partial responses when a stream fails.
- Inspect per-model diagnostic timelines with credential redaction.

## Architecture

```mermaid
flowchart LR
    UI[React comparison workspace] --> Catalog[Model catalog API]
    UI --> Chat[Chat streaming API]
    Catalog --> OR[OpenRouter]
    Chat --> OR
    OR --> M1[Model A]
    OR --> M2[Model B]
    OR --> MN[Additional models]
    Chat -->|Server-sent events| UI
```

**Stack:** Next.js App Router, TypeScript, React, CSS, OpenRouter API, Server-Sent Events.

## Getting started

Requirements: Node.js 24 LTS (used for the test runner), npm, and an OpenRouter API key. Next.js itself supports Node.js 20.9 or newer.

```bash
npm ci
```

Copy `.env.example` to `.env.local` (PowerShell: `Copy-Item .env.example .env.local`; macOS/Linux: `cp .env.example .env.local`) and configure your own keys. Only the first key is required; the other three are optional retry slots.

```dotenv
OPENROUTER_API_KEY-1=YOUR_OPENROUTER_KEY
OPENROUTER_API_KEY-2=
OPENROUTER_API_KEY-3=
OPENROUTER_API_KEY-4=
```

```bash
npm run dev
```

Open http://localhost:4521, choose models, enter a prompt, and run a comparison. The Background view displays live diagnostics.

## Project structure

```text
app/
  api/chat/route.ts                 # Request validation and SSE endpoint
  api/models/route.ts               # Catalog endpoint
  globals.css                       # Application styles
  layout.tsx                        # Metadata and root layout
  page.tsx                          # Workspace entry point
components/
  icon.tsx                          # Shared UI icon component
features/comparison/
  comparison-workspace.tsx          # Comparison and diagnostic UI
  run-state.ts                      # Run state types and display utilities
lib/
  server/openrouter.ts              # Server-side inference integration
  models.ts                         # Catalog normalization and cost estimates
  types.ts                          # Shared API event contracts
tests/
  models.test.mjs                   # Catalog and pricing unit tests
docs/
  architecture.md                   # Request lifecycle and API contracts
.github/workflows/ci.yml            # GitHub Actions validation
.env.example                        # Placeholder-only configuration
```

## Development and checks

```bash
npm run lint
npm test
npm run typecheck
npm run build
npm start
```

The configured GitHub Actions workflow runs lint, unit tests, and the production build on pushes and pull requests. Unit tests use local fixtures and require no API credentials. The production start command defaults to port 3000.

For implementation details, see [Architecture and API](docs/architecture.md) and [Security](SECURITY.md).

## Security and limitations

- API keys are loaded server-side only; never commit `.env.local` or use public environment variables for credentials.
- Model discovery uses a heuristic, not a formal license verification. Check model licenses independently.
- Cost estimates depend on reported token usage and catalog pricing; actual charges can differ.
- Prompts are transmitted to OpenRouter and its underlying providers. Avoid sensitive information.
- This is a local evaluation tool, not a hardened multi-user service. Before public deployment, add authentication, request limits, spending controls, and retry limits; otherwise visitors could consume your API credits.

## Author

[Sai Abhinav Mullapudi](https://github.com/msaiabhinav)

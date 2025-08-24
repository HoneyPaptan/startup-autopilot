# Startup Auto‑Pilot

Full‑stack app that turns a startup idea into a concise analysis and content, then (optionally) creates a Notion page via Portia Notion MCP.

## Stack
- Backend: FastAPI (Python), Portia AI SDK, Inngest (Dev Server), SSE for realtime updates
- Frontend: React + TypeScript + Vite + Tailwind + Shadcn
- Tools: Portia Notion MCP (optional)

## Prerequisites
- Python 3.10+ (tested with 3.13)
- Node.js 18+
- Portia API key and Google API key

## Project layout
```
backend/    # FastAPI app, Portia integration, Inngest handler
frontend/   # Vite React app (Tailwind + Shadcn)
```

## Backend setup
```bash
cd backend
python -m venv venv
# bash/zsh
source venv/bin/activate
# fish
# source venv/bin/activate.fish

pip install -r requirements.txt

# Required
export PORTIA_API_KEY=... 
export GOOGLE_API_KEY=...

# Inngest (local dev)
export INNGEST_DEV=1
export INNGEST_SIGNING_KEY=signkey-test-12345678901234567890123456789012

# Notion (optional; enable only if your Portia Notion MCP is connected)
export PORTIA_USE_NOTION_TOOL=true
# One of the following parents is optional (if omitted, Portia will create a private workspace page)
export NOTION_PARENT_PAGE_ID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
# or
export NOTION_DATABASE_ID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx

python main.py
```

### Inngest Dev Server (separate terminal)
```bash
npx inngest-cli@latest dev -u http://localhost:8000/api/inngest --no-discovery
```

## Frontend setup
```bash
cd frontend
npm i
npm run dev
# App on http://localhost:5173 (or 5174)
```

## How it works
1. Enter a startup idea in the UI and click "Generate Analysis".
2. Backend creates a session and runs agents sequentially (Market Analysis → Content Generation → Notion page (optional)).
3. Frontend listens to SSE: `GET /analysis-stream/{session_id}` and renders progress in real time.

Agents are tuned for development speed:
- Market Analysis: a single concise paragraph
- Content Generation: a single short launch paragraph (exactly 1 emoji, 2 hashtags)
- Notion: creates a minimal page with `## Market` and `## Content` sections (when enabled)

## API (selected)
- `POST /start-analysis` – starts analysis (non‑blocking; SSE recommended)
- `POST /start-analysis-inngest` – enqueues analysis via Inngest (recommended in dev)
- `GET /analysis-stream/{session_id}` – SSE updates for progress/results
- `GET /analysis-progress/{session_id}` – current session snapshot (JSON)
- `GET /sessions` – list prior sessions
- `GET /sessions/{session_id}` – session details

### cURL (examples)
```bash
curl -X POST http://localhost:8000/start-analysis-inngest \
  -H "Content-Type: application/json" \
  -d '{"idea":"AI coffee for seniors","description":"voice UI"}'

curl http://localhost:8000/sessions | jq .
```

## Notion notes
- Ensure Portia Notion MCP is connected in your Portia dashboard and has permission to create pages in your workspace/database.
- Enable with `PORTIA_USE_NOTION_TOOL=true`.
- Optionally set `NOTION_PARENT_PAGE_ID` or `NOTION_DATABASE_ID` as the parent; otherwise a private page is created.
- On success the backend returns a clean Notion URL or a UUID page ID; the frontend shows an "Open" link when a URL is present.

## Troubleshooting
- MIME type for SSE: backend responds with `text/event-stream`; if the browser logs MIME errors, ensure the server is running and reachable.
- Inngest signing key: set `INNGEST_SIGNING_KEY` for local dev; run the Dev Server command above.
- Notion creation succeeds but shows error in UI: we now normalize Portia’s textual responses and extract the first URL; ensure the URL has no trailing punctuation.
- StepsOrError validation: prompts are intentionally minimal; if planning still fails, check keys/rate limits.

## Scripts you’ll use most
```bash
# Backend
cd backend && source venv/bin/activate && python main.py

# Frontend
cd frontend && npm run dev

# Inngest (separate terminal)
npx inngest-cli@latest dev -u http://localhost:8000/api/inngest --no-discovery
```

## License
MIT (for project scaffolding; verify any third‑party SDK licenses separately)



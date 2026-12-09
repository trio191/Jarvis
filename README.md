# JARVIS — WhatsApp AI assistant for businesses

JARVIS is a multi-tenant SaaS that lets any business owner connect their WhatsApp number, train an AI assistant on their own business, and let it answer customers 24/7. It runs on Groq (GPT-OSS 120B by default; any Groq model can be set with `GROQ_MODEL`).

Every owner signs up and gets a private workspace with its own WhatsApp connection, training, knowledge base, conversations and API key. One owner can never see or affect another's data.

![Dashboard](docs/screenshots/overview.png)

## Features

| Area | What it does |
|---|---|
| **WhatsApp connection** | The owner scans a QR code in the dashboard (WhatsApp *Linked devices*). Each business runs its own session in the gateway, and sessions reconnect automatically after a restart. |
| **Training** | Business description, location, hours, tone, reply language (auto / English / Urdu / Roman Urdu), instructions, always-do and never-do rules, greeting and a fallback message. |
| **FAQs and products** | Exact answers and the **only** prices JARVIS may quote. Out-of-stock items are marked. For large catalogues, only the most relevant items go into the prompt. |
| **Documents (RAG)** | Upload PDF, TXT, MD or CSV files, or paste text. Documents are split into overlapping chunks and indexed with PostgreSQL full-text search. For each message, the best-matching chunks are added to the prompt. |
| **General AI assistant** | Talks like ChatGPT or Claude on any topic, in the customer's language. It doesn't greet first, returns a salam, introduces itself when asked, and only brings up the business when the customer does. |
| **Voice, images and video** | Voice notes are transcribed with Whisper (`whisper-large-v3-turbo`). Photos and screenshots are described by a vision model (`qwen/qwen3.8-27b`, including the text in them). Videos are split by ffmpeg into the audio track and 3 frames. JARVIS replies in text. |
| **Groups** | Silent in WhatsApp groups unless someone **@mentions** JARVIS, whether by phone number or by WhatsApp's anonymous LID. It then replies in the group, quoting the message and addressing the sender. Works for text and for photos or videos with a mention in the caption. |
| **Broadcast** | Paste numbers (03xx, +92, international) and a message. JARVIS checks each number is on WhatsApp and sends one by one with a random 4–9 s pause. Live progress, a stop button, and every sent message is logged in that customer's conversation. |
| **Reliability** | If the main model is rate-limited or down, JARVIS switches to `openai/gpt-oss-20b`. If all models fail, the customer gets a short "please retry" message and the error is shown on that message in the dashboard. The owner is **not** alerted for AI errors, and only once per open issue for real escalations. |
| **Tools (agent loop)** | `web_search` (live internet search through Groq's built-in browser search), `get_weather` (any city, via Open-Meteo, no key needed) and `escalate_to_owner`. Up to 4 tool rounds per message. |
| **Guardrails** | Business facts only from the training, no invented prices or promises, prompt-injection resistance, WhatsApp-safe formatting, and a fallback message if the AI is down. |
| **Escalation** | Orders, complaints and unknown questions are flagged as *Needs you*, and an alert is sent to the owner's WhatsApp number. |
| **Owner takeover** | If the owner replies from their phone or the dashboard, JARVIS pauses in that chat for N minutes. It can also be paused or resumed per customer. |
| **Test chat** | A playground that runs the same engine with the latest training, without sending anything on WhatsApp. |
| **Conversations** | Full history per customer, filters, manual replies, and marking chats resolved. |
| **Public API** | Each business gets its own API key (`POST /api/v1/chat`) to use JARVIS from a website widget, an app or an **n8n** workflow. |
| **Analytics** | Messages, AI replies, escalations, average reply time and token usage. |

## Architecture

```mermaid
flowchart LR
  C[Customer on WhatsApp] <--> WA[(WhatsApp)]
  WA <--> GW["Gateway · Node.js + Baileys<br/>one session per business"]
  GW -- "POST /api/internal/incoming<br/>(shared secret)" --> WEB
  WEB -- "reply + owner alert" --> GW
  O[Business owner] --> WEB["Web · Next.js 16<br/>dashboard + API + AI engine"]
  WEB --> DB[("PostgreSQL<br/>tenants · training · chunks · chats")]
  WEB --> LLM["Groq · GPT-OSS 120B"]
  EXT[Website / n8n] -- "POST /api/v1/chat (API key)" --> WEB
```

- **`apps/web`** — Next.js 16 (App Router, Server Actions), Tailwind CSS v4, Drizzle ORM, PostgreSQL, Groq SDK, JWT session auth. Holds the dashboard, the AI engine and all HTTP APIs. Deploys to **Vercel**.
- **`apps/gateway`** — Node.js + Fastify + Baileys 7. Keeps a WhatsApp socket per business (SQLite auth store per business), forwards messages to the web app and sends the replies. It needs a long-running server with a disk, so it deploys to **Railway** or **Render**, not Vercel.

### How a message is answered (`src/lib/ai/engine.ts`)

1. Store the customer message and upsert the contact (scoped by `business_id`).
2. Stay silent if the bot is off or the owner has taken over this chat.
3. Load the last 12 messages, the business's FAQs and products (top-ranked if the list is long), and the 4 best document chunks.
4. Build the system prompt from the owner's training plus the guardrails.
5. Run the agent loop. Groq (`openai/gpt-oss-120b`) may call `web_search`, `get_weather` or `escalate_to_owner`; the results go back to the model until it answers (4 rounds max). The answer is then converted from Markdown to WhatsApp formatting.
6. Store the reply with token usage and latency. If escalated, flag the chat and return an owner alert.

The LLM sits behind a small `LLMClient` interface, so Groq can be swapped for OpenAI, or for a fake in tests.

## Run it locally (macOS)

Requirements: Node.js 20.18+, Docker Desktop (for Postgres), `ffmpeg` for video messages (`brew install ffmpeg`) and a free [Groq API key](https://console.groq.com/keys).

```bash
git clone https://github.com/trio191/jarvis.git && cd jarvis
npm install
docker compose up -d                      # PostgreSQL on localhost:5432

cp apps/web/.env.example apps/web/.env            # add GROQ_API_KEY and AUTH_SECRET
cp apps/gateway/.env.example apps/gateway/.env    # same GATEWAY_SECRET as the web app
npm run db:migrate
```

Open **two terminals in VS Code** (Terminal → Split Terminal):

```bash
npm run dev:web        # terminal 1 → http://localhost:3000
npm run dev:gateway    # terminal 2 → http://localhost:4000
```

Then sign up → fill in **Business & rules** → add FAQs and products → try **Test chat** → **WhatsApp** → *Generate QR code* → scan it from your phone. Message the connected number from **another** phone to see JARVIS reply.

## Tests

```bash
createdb jarvis_test        # or: docker compose exec postgres createdb -U postgres jarvis_test
npm test
```

There are **111 automated tests**:

- **Web (63):** prompt builder, chunking, retrieval against real Postgres, the engine with a fake LLM (history, RAG, tool loop, web search, weather, escalation, takeover, AI failure, tenant isolation), model fallback against a fake Groq server, voice/image handling and broadcasts, API routes, API keys, auth and PDF extraction.
- **Gateway (48):** message handling (LIDs, group @mentions, echoes, owner takeover), the session lifecycle (QR, reconnect, logout, QR expiry, watchdog, error reporting), media download and real ffmpeg video splitting, and the broadcast queue, and the HTTP API.

CI runs all of them on every push (`.github/workflows/ci.yml`).

## Deploy

1. **Database** — create a free Postgres on [Neon](https://neon.tech). Run `DATABASE_URL=<neon-url> npm run db:migrate`.
2. **Web on Vercel** — import the repo and set *Root Directory* = `apps/web`. Add the env vars `DATABASE_URL`, `AUTH_SECRET`, `GROQ_API_KEY`, `GROQ_MODEL`, `GATEWAY_URL` (the Railway URL) and `GATEWAY_SECRET`.
3. **Gateway on Railway** — new service from the repo, *Root Directory* = `apps/gateway` (it uses the Dockerfile). Add a **Volume** mounted at `/data`. Set the env vars `GATEWAY_SECRET`, `WEB_URL` (the Vercel URL) and `AUTH_DIR=/data/auth_sessions`.

## Public API

```bash
curl -X POST https://<your-app>/api/v1/chat \
  -H "Authorization: Bearer jv_live_..." \
  -H "Content-Type: application/json" \
  -d '{"customerId":"web-42","name":"Ali","message":"Do you deliver to Lahore?"}'
# → {"reply":"Yes, delivery to Lahore takes 2 days…","escalated":false,"reason":null}
```

The key is created under **Dashboard → Settings & API**. Only a SHA-256 hash of the key is stored.

## Security notes

- Every dashboard query and server action filters by the business id taken from the session, never from the form.
- Passwords are hashed with bcrypt. Sessions are HS256 JWTs in an httpOnly cookie.
- Web ↔ gateway calls use a shared secret, compared in constant time.
- WhatsApp is connected through Baileys (WhatsApp Web's linked-devices protocol). This is unofficial, so use a test number and don't send bulk messages. The official WhatsApp Cloud API can be added as a second connector later.

---

Built by **Razi ur Rehman** · [Portfolio](https://razi-portfolio.vercel.app) · [GitHub](https://github.com/trio191)

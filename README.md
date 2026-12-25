# Baby Raising Simulator

An open-source, AI-powered text game with meta systems, ending, optional image generation, and optional payments. This React-based simulation game allows you to make decisions to raise a virtual baby, using AI models to generate scenarios, outcomes, and story progression. 

The game is currently accessible at https://www.babysim.fun/. Please feel free to play the game as it is. There are many other possible AI-powered text and image based games that could this code base as a starting point, and I hope to see as many such games as possible.

## Features

- **AI story generation**: Volcengine Seed 2.1 Lite for standard play and Seed 2.1 Pro for paid premium stories
- **Meta Systems**: Enhanced gameplay mechanics
- **Multiple Endings**: Diverse story outcomes
- **Optional Image Generation**: Visual representation of key moments
- **Payment Integration**: Support for premium features
- **Dynamic Story Generation**: AI-generated scenarios and outcomes based on your choices
- **Real-time Model Switching**: Compare different AI models' responses during gameplay
- **Token Usage Tracking**: Monitor API usage and costs

## Setup

1. **Clone the repository**
   ```bash
   git clone <repository-url>
   cd baby-raising-simulator
   ```

2. **Install dependencies**
   ```bash
   npm install
   ```

3. **Configure services**
   Copy `env.example` to a local environment file and fill in server-only Ark,
   Supabase, Stripe, and email credentials. Browser variables are limited to
   public Supabase/Stripe keys and nonsecret settings. Never put provider or
   Supabase service-role keys in `VITE_*` variables.

4. **Run locally**
   `npm run dev:vercel` runs the UI and API routes with the Vercel CLI.
   `npm run dev` runs the UI alone; its `/api` calls need a backend or the
   local verification harness below. Apply the billing migration to a separate
   test database before testing real purchases or portrait billing.

## API Provider Configuration

Standard play uses `doubao-seed-2-1-lite-260915` on the configured Ark
project. Text and images share `ARK_API_KEY` (or `VOLCENGINE_LLM_API_KEY`).
The server controls model IDs through `VOLCENGINE_CHAT_MODEL` and
`VOLCENGINE_IMAGE_MODEL`. Public clients cannot select arbitrary billable models.
Current functional comparison results and rollout requirements are below.

## Model Switching in development

The application supports switching between AI providers:
- In development mode, use the model switcher component in the UI
- Current provider is configurable in `src/config/api.ts`

## Development

### Tech Stack
- **Frontend**: React 19 + TypeScript + Vite
- **Styling**: Tailwind CSS
- **AI Integration**: OpenAI-compatible APIs
- **State Management**: Zustand and React hooks

### Project Structure
```
src/
├── components/          # React components
├── config/             # API configuration
├── services/           # AI service integration
├── types/              # TypeScript type definitions
├── utils/              # Utility functions
└── main.tsx           # Application entry point
```

For more details about model switching, see [MODEL_SWITCHING.md](./docs/MODEL_SWITCHING.md).

---

## Original Vite Template Information

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Babel](https://babeljs.io/) for Fast Refresh
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/) for Fast Refresh

## Changelog

See `CHANGELOG.md` for versioned release notes.

## Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

## License

This project is licensed under the Apache License 2.0 - see the [LICENSE](LICENSE) file for details.

## Acknowledgements

- OpenAI for GPT models
- Volcano Engine for Deepseek LLM and image generation
- Stripe for payment processing
- Supabase for database and authentication
- Vercel for deployment

## About Vibe Coding

This project was created using the "vibe coding" approach. Vibe coding is a development methodology that emphasizes intuition, creativity, and rapid iteration. It involves:

1. Quickly prototyping ideas
2. Embracing imperfection in early stages
3. Iterating based on feel and user feedback
4. Balancing structure with flexibility

By using vibe coding, we were able to rapidly develop this AI-powered game, incorporating various features and technologies in an organic, evolving manner.

## Expanding the ESLint configuration

[The rest of the ESLint configuration section remains unchanged]

## Model evaluation and billing changes (November 2026)

Standard play uses `doubao-seed-2-1-lite-260915`, with `doubao-seed-character-260628` as the
fallback for an unavailable or retired endpoint (order swapped in December 2026,
see `docs/rollout-2026-12-25.md`). Premium detailed stories use
`doubao-seed-2-1-pro-260915`; portraits use `doubao-seedream-5-0-flash-260915`.
All three paths use the server's Ark account. Set `VOLCENGINE_CHAT_MODEL`,
`VOLCENGINE_FALLBACK_MODEL`, `VOLCENGINE_PREMIUM_MODEL`, or
`VOLCENGINE_IMAGE_MODEL` to override the server choices. The old `gemini-pro`
provider key remains a compatibility alias for premium saved clients; a Google
key is no longer required for premium play.

The final matched comparison used 20 identical current prompt cases per model
across English, Chinese, Japanese and Spanish. Character produced 20 usable
responses after normalization (17 raw strict passes), at a median 4.9 seconds.
Lite passed all 20 raw checks at 6.3 seconds, DeepSeek Flash produced 19 usable
responses at 4.0 seconds, and Pro passed 20 raw checks at 13.6 seconds. These are
small functional samples, not conversion or profit estimates. Six complete live
model games reached age 18. See `docs/model-evaluation-2026-11-01.json` and
`docs/portrait-model-evaluation-2026-11-01.json` for methods and limitations.

```sh
npm test
npm run typecheck
npm run build
BABYSIM_EVAL_ALL=1 npm run eval:models -- doubao-seed-character-260628 doubao-seed-2-1-lite-260915 deepseek-v4-1-flash-261017 doubao-seed-2-1-pro-260915
# While a local dev server is running on port 5174 (mock payments, no real charge):
node scripts/verify-photo-packs.mjs
node scripts/verify-payment-return.mjs
node scripts/verify-portrait-recovery.mjs
node scripts/verify-paid-chat-recovery.mjs
node scripts/verify-ending-export.mjs
# Complete fixture games, with a temporary local UI/API server:
npx tsx scripts/verify-game-journey.ts
# Complete live-model games; uses the configured Ark project, fictional inputs only:
BABYSIM_LIVE_MODELS=1 npx tsx scripts/verify-game-journey.ts
# Premium uses an isolated local PostgreSQL wallet, never production funds:
BABYSIM_LIVE_MODELS=1 BABYSIM_TEST_PREMIUM=1 BABYSIM_TEST_LANGUAGES=en,es npx tsx scripts/verify-game-journey.ts
```

### Deployment order

1. Confirm the existing `credits`/`purchases` schema and take a database backup.
   `node scripts/check-billing-schema.mjs` is read-only. The local credentials
   returned HTTP 401 during this implementation, so live schema compatibility
   and production migration execution have not been verified.
2. Apply `scripts/migrations/20261101-generation-billing.sql` in Supabase before
   deploying the new API and frontend together. It adds private transactional
   billing functions and a request ledger; it also revokes browser-role access
   to wallet and purchase tables. Wallet IDs may be numeric or UUID; both
   variants are covered by local PostgreSQL tests. No migration was applied
   to a remote database as part of this change.
3. Set server-only `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` (or
   `SUPABASE_SERVICE_ROLE_KEY`), `ARK_API_KEY`/`VOLCENGINE_LLM_API_KEY`, Stripe
   secrets, and `RESEND_API_KEY`. Optionally set a dedicated random
   `WALLET_SIGNING_SECRET`; otherwise the service-role key signs recovery
   cookies. Keep `CREDITS_TABLE` and `PURCHASES_TABLE` in the same family
   (`credits`/`purchases` or their `_shadow` variants).
4. Ensure Stripe delivers both `checkout.session.completed` and
   `checkout.session.async_payment_succeeded`. Verify a test purchase, recovery
   by email, a portrait, and a failed generation in a separate test database.
   Premium responses are validated and settled before delivery; standard
   Volcengine play retains live streaming.

Photo prices and credit amounts are unchanged. Photo generation now reserves
0.15 credits on the server, settles once, and refunds provider/storage failures.
Premium requests reserve 0.05 credits each, including initialization. A UUID
`requestId` is required for paid requests; repeat the same ID and payload to
retrieve a completed result without another charge. The generic
`/consume-credit` route is retained only for legacy preview unlocks and accepts
exactly 0.15 credits; new portrait generation must not call it separately.

An anonymous ID is a private bearer credential: do not publish it. New IDs use
cryptographic randomness, production credit-debug endpoints are disabled, and
email recovery requires a signed cookie issued after a fresh code verification.
A database-wide `verified` flag or a typed email alone no longer grants access.
Production builds strip legacy browser-prefixed provider secrets and force
server API mode; use server-only keys in deployments.
The previous local production build contained legacy provider-key values.
If a build containing those values was deployed publicly, rotate those keys
as part of rollout. `node scripts/check-client-secrets.mjs` verifies the new
production bundle without printing credential values.

Wallet reads and new reservations refund abandoned jobs older than ten minutes.
This exceeds the two-minute function limit, preserves active jobs, and refunds
each job once. Historical floating-point dust is corrected without accepting a
meaningful shortfall. The purchase transaction also repairs a legacy checkout
whose credit row was written but its audit row was lost.

For wallets not opened again, inspect old reservations before refunding them
administratively:

```sql
select wallet_table, request_id, cost, created_at
from public.generation_jobs
where status = 'reserved' and created_at < now() - interval '15 minutes';

-- Run only after inspecting the old reservations above. This function is
-- idempotent; it never refunds an already completed/refunded job a second time.
select public.babysim_finish_generation(wallet_table, request_id, false, null)
from public.generation_jobs
where status = 'reserved' and created_at < now() - interval '15 minutes';
```


### Payment recovery and game reliability

`POST /api/checkout-status` retrieves the Stripe session, checks its owner and
canonical pack amount, and applies the same idempotent transaction as the webhook.
A return URL, elapsed timer, or frame message never grants credits. The browser
keeps a pending checkout reference so a lost callback can be checked again without
paying twice. Paid story and photo retries also preserve their request IDs across
reloads. Premium may correct one malformed model result inside the same
reservation; it never creates a second customer charge for that correction.
Public event routes cannot record trusted purchase completions.

Choices update stats only after their outcome is validated. Interrupted responses
return to the same question, and saves now include feedback, the next question,
and custom requirements. English starts at age one; all four languages use a
localized introduction. Starting over clears the prior child's images and cancels
outstanding client generation requests. Stream parsing rejects truncation and
provider errors while preserving split Unicode and final frames without newlines.

For operational checks and the proposed measurements after rollout, see
[rollout notes](docs/rollout-2026-11-01.md).

# Contributing

CloseRouter is in public alpha. Small, focused changes with tests are welcome.

## Development

Requirements:

- Node.js 22.9 or later
- pnpm

```bash
pnpm install
cp .env.example .env
pnpm dev
```

Before submitting a change:

```bash
pnpm check
pnpm build:server
```

Do not commit API keys, populated databases, `.env`, request content, or
provider response bodies. New accounting behavior must preserve the distinction
between reported, runtime-reported, estimated, and unavailable usage.

## Pull requests

- Explain the user-visible behavior and why it is needed.
- Add or update tests for routing, authentication, persistence, or accounting.
- Keep the standard downstream API OpenAI-compatible.
- Preserve local-only defaults and metadata-only logging.

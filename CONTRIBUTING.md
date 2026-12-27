# Contributing to Memory-Saathi

Thanks for your interest in Memory-Saathi, a cognitive-care platform for
patients, caregivers, doctors and admins.

## Getting started

```bash
npm install
npm run dev        # start the Vite frontend
npm run build      # production build — run this before opening a PR
npm run preview    # preview the production build
```

Backend setup and API details live in `backend/`; read
[`BACKEND_INTEGRATION_PLAN.md`](BACKEND_INTEGRATION_PLAN.md) before changing
API contracts between the frontend and the backend.

## Before you open a pull request

1. Keep changes small and focused — one fix or feature per PR.
2. Run `npm run build` and make sure it passes with no TypeScript errors.
3. If you touch `backend/`, run the backend tests described there and note
   the result in your PR description.
4. Describe what changed and why, and add a screenshot for UI changes.
5. Never commit real patient data, API keys or `.env` files — this project
   handles sensitive health-related information, so use dummy data in
   examples, tests and screenshots.

## Reporting issues

Open a GitHub issue with steps to reproduce, what you expected, and what
actually happened. For anything involving patient privacy or security,
please keep details minimal in the public issue.

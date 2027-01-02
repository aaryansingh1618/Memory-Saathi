# Memory-Saathi

A cognitive-care platform for people living with memory conditions, built for
patients, caregivers, doctors and admins in one place.

## What it does

- **Patient dashboard** — cognitive activities across recall, recognition,
  attention, orientation and language, a personal memory bank, daily routine
  and profile.
- **Caregiver dashboard** — patient metrics, performance reports and
  memory-bank contributions.
- **Doctor dashboard** — longitudinal trends, session history, clinical notes
  and data export.
- **Admin dashboard** — user management, activities, content and analytics.
- **AI companion** — Gemini-powered conversational companion with personalised
  cognitive question generation, spaced repetition and cognitive analysis.

## Tech stack

- Frontend: React 19, TypeScript, Vite, Tailwind CSS 4
- Backend: Node.js + TypeScript (`backend/`), Prisma ORM, Vitest tests
- AI: Google Gemini

## Run locally

```bash
npm install
npm run dev        # frontend (Vite)
npm run build      # production build
npm run preview    # preview the production build
npm run typecheck  # TypeScript check without emitting files
```

Backend setup and API details live in `backend/`; the integration plan is in
[`BACKEND_INTEGRATION_PLAN.md`](BACKEND_INTEGRATION_PLAN.md).

## Project structure

```text
src/       React frontend (screens, components, hooks, api client)
backend/   API server (routes, controllers, services, Prisma schema, tests)
public/    Static assets
```

## Author

Aaryan Singh — B.Tech CSE '28, Gautam Buddha University.

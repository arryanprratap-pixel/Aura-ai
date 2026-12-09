# Installation Guide

## Prerequisites
- Node.js 20+
- npm 10+

## Steps
1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` and set your `GEMINI_API_KEY` (and optional `SKETCHFAB_API_TOKEN` / Supabase variables).
3. Start the full-stack development server on port 3000:
   ```bash
   npm run dev
   ```
4. Run TypeScript checks and automated tests:
   ```bash
   npm run lint
   npm test
   ```

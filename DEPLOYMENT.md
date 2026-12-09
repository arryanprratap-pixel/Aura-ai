# Deployment Guide

## Production Build
1. Build the Vite frontend bundle:
   ```bash
   npm run build
   ```
2. Start the production Express server on port `3000`:
   ```bash
   NODE_ENV=production npm start
   ```

## Security Checklist
- Ensure `GEMINI_API_KEY` and `SKETCHFAB_API_TOKEN` are injected via platform secrets rather than committed to source control.
- When deploying with Supabase, execute `/supabase/schema.sql` to create the `projects` table and row-level security policies.

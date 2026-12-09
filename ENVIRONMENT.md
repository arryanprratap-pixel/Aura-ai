# Environment Variables

Configure these variables on the server only (never expose private credentials in frontend code):

- `GEMINI_API_KEY` (Required for AI generation & modification): Server-side key for `@google/genai` (`gemini-4-hydrogen`).
- `SKETCHFAB_API_TOKEN` (Optional): Official Sketchfab API bearer token for authorized GLB archive downloads. Public Sketchfab model search works without a token; binary downloads require this credential.
- `SKETCHFAB_CLIENT_ID` / `SKETCHFAB_CLIENT_SECRET` (Optional): OAuth credentials for Sketchfab user authorization flows.
- `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (Optional): Connects project storage to Supabase PostgreSQL using `/supabase/schema.sql`. When omitted, projects persist in `.gameforge-data/`.

# GameForge AI REST & SSE API Reference

- `GET /api/health` — Returns server status and configured backend capabilities (`geminiConfigured`, `sketchfabDownloadConfigured`, `storageMode`).
- `GET /api/templates` — Lists built-in playable 3D and 2D starter templates.
- `POST /api/games/plan` — Runs Prompt Understanding + Game Planner (`{ prompt, dimensionHint }`).
- `POST /api/games/generate` — Starts an asynchronous generation job and returns `{ jobId, job }`.
- `GET /api/jobs/:id` — Polls job progress and resulting `projectId`.
- `GET /api/jobs/:id/stream` — Server-Sent Events stream for real-time pipeline stages.
- `GET /api/games/:id` — Fetches a project by ID.
- `POST /api/games/:id/modify` — Applies conversational AI scene modifications and records a version snapshot.
- `POST /api/games/:id/test` — Executes static and scene diagnostics.
- `POST /api/games/:id/repair` — Runs AI Debugging Engine to diagnose and patch file errors.
- `GET /api/games/:id/export` — Streams a complete `.zip` archive containing modular TypeScript files, `project.json`, `index.html`, and `BUILD_REPORT.json`.
- `GET /api/assets/search?q=...` — Queries Blender uploads, Sketchfab Data API v3, and the procedural PBR library.
- `POST /api/assets/import` — Validates and imports `.glb`/`.gltf` uploads or authorized Sketchfab assets.
- `GET /api/projects` / `POST /api/projects` / `DELETE /api/projects/:id` — Project persistence CRUD.

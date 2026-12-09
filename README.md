# GameForge AI

AI-powered Text-to-Game creation platform supporting real-time 3D WebGL PBR worlds (Three.js) and 2D Canvas arcade games, automated Sketchfab & Blender GLB asset sourcing, Monaco multi-file code editing, conversational AI scene modification, and full ZIP source export.

## Core Capabilities
- **Multi-Stage AI Pipeline**: Prompt Understanding -> Structured Game Plan -> Asset Search & License Check -> 3D/2D World Generation -> Modular TypeScript Code Generation -> Runtime Diagnostics.
- **3D & 2D Engines**: Physically-based Three.js renderer (`RoomEnvironment` IBL, dynamic shadows, terrain elevation, road networks, flyovers, autonomous traffic, day-night cycle, rain weather, `GLTFLoader` + `DRACOLoader`) alongside a dedicated 2D HTML5 Canvas platformer/runner engine.
- **Mobile & Desktop Controls**: Responsive IDE with permanently accessible mobile prompt input, virtual thumbstick & touch buttons, plus full WASD/Arrows/Shift/Space/Mouse keyboard controls.
- **Export**: Download complete source bundles (`src/*`, `package.json`, `project.json`, `index.html`, `BUILD_REPORT.json`) as a `.zip` archive.

See `INSTALLATION.md`, `ENVIRONMENT.md`, `API.md`, and `DEPLOYMENT.md` for detailed guides.

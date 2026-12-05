# GroundBattle

Browser battleground game built with three.js + Vite.

- `npm install`
- `npm run dev` – local dev server
- `npm run build` – production build to `dist/`

Character model: `public/models/character.glb`, optimized from the `Character` release asset
`Meshy_AI_twin_character_model_.glb` (123 MB → ~6 MB: mesh simplified to ~280k triangles, full 4096px WebP textures, Draco geometry).

The asset ships without a skeleton, so `src/rig.js` auto-rigs it at load time (22 bones, region-aware skin weights,
skirt cloth weights) and `src/animator.js` drives idle breathing, walk/run cycles, head bobbing and skirt flutter.
An on-screen analog stick (`src/joystick.js`) drives movement on touch and desktop.

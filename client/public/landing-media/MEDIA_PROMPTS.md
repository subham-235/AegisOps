# AegisOps Visual Media Drop-In Folder

Place custom photos and AI-generated/screen-recorded videos inside `client/public/landing-media/` to automatically activate them across the Landing Page, Auth Onboarding (`Login` / `Register`), Incidents Command Center, Runbooks Studio, Chaos Lab, War Room, and Settings.

## Folder Structure

```text
client/public/landing-media/
  ├── hero-warroom.jpg             # Landing hero & Command Center visual (generated + replaceable)
  ├── rag-vector-lattice.jpg       # Hybrid RAG & Runbooks Studio visual (generated + replaceable)
  ├── distributed-cluster.jpg      # Infrastructure & Settings SDK visual (generated + replaceable)
  ├── chaos-fault-storm.jpg        # Chaos Lab & DLQ fault shield visual (generated + replaceable)
  ├── auth-tenant-vault.jpg        # Login & Sign-Up multi-tenant vault visual (generated + replaceable)
  ├── warroom-copilot-bridge.jpg   # War Room AI bridge visual (generated + replaceable)
  └── videos/
      ├── hero-telemetry.mp4       # Optional Landing hero loop
      ├── warroom-walkthrough.mp4  # Optional War Room / @aegis Copilot demo loop
      ├── auth-showcase.mp4        # Optional Login / Sign-Up ambient telemetry loop
      ├── dashboard-telemetry.mp4  # Optional Incidents Command Center stream loop
      ├── runbooks-rag.mp4         # Optional Runbooks Hybrid RAG visualization loop
      └── chaos-storm.mp4          # Optional Chaos Lab fault injection loop
```

> **How Auto-Detection Works:** Vite scans `client/public/landing-media/` and `videos/` at build/dev time (`client/vite.config.js`). Whenever you add any of the `.mp4` / `.webm` clips above or replace any `.jpg` / `.png` / `.webp` image and rebuild (`docker compose up -d --build --no-deps gateway`), the matching UI frame swaps automatically with zero code edits.

---

## Copy-Paste Photo Prompts (Midjourney / Imagen / Flux / DALL-E)

Keep every prompt strictly anchored to AegisOps's **Matte Obsidian Engineering Palette** (`#09090b` canvas, `#111113` surfaces, `#27272a` 1px borders, emerald `#10b981`, crimson `#f43f5e`, amber `#f59e0b`, muted indigo `#818cf8`):

### 1. Hero Incident Command (`hero-warroom.jpg`)
```text
Minimalist 2.5D architectural software visualization on a pure matte obsidian (#09090b) background with an ultra-faint technical micro-dot grid. A sharp charcoal telemetry console panel (#111113 with 1px #27272a hairline border, 8px rounded corners) transforming chaotic crimson (#f43f5e) log spikes on the left into a single calm emerald (#10b981) root-cause baseline and clean muted indigo (#818cf8) reasoning trace nodes on the right. Swiss editorial industrial aesthetic like Linear and Vercel. Zero legible text, zero purple/cyan neon glow, zero heavy glassmorphism, matte flat lighting. --ar 16:9
```

### 2. Hybrid RAG & pgvector Lattice (`rag-vector-lattice.jpg`)
```text
Isometric dark hardware architecture diagram on a pure matte obsidian (#09090b) background. Crisp dark slate coordinate blocks (#18181b) connected by ultra-thin #27272a vector geometry lines. Warm amber (#f59e0b) keyword shards and muted indigo (#818cf8) semantic embedding points converge cleanly into one bright emerald (#10b981) truth node at the center. Ultra-clean Linear/Datadog technical illustration style, zero garbled text, zero neon lens flares. --ar 16:9
```

### 3. Distributed Cluster Monolith (`distributed-cluster.jpg`)
```text
Minimalist isometric server cluster architecture on matte black obsidian (#09090b). Slim matte charcoal container blades (#111113) linked by multi-lane conduits and bus grooves carrying dense converging data streams—crisply glowing segmented dashes and packet trails in emerald (#10b981), muted indigo (#818cf8), warm amber (#f59e0b), and subtle crimson (#f43f5e)—flowing in from all four sides into the central cylindrical/cubic database lock monolith (#18181b with 1px #3f3f46 bevel hairlines). Flat matte materials, zero fake text, zero cyberpunk pink neon halos, ultra-sharp edges. --ar 16:9
```

### 4. Chaos Fault-Injection Dampener (`chaos-fault-storm.jpg`)
```text
Minimalist 2.5D architectural fault-injection diagram on deep matte obsidian (#09090b) with micro-dot technical grid. On the left, angular amber (#f59e0b) and crimson (#f43f5e) synthetic fault waves strike a sharp charcoal queue buffer wall (#111113 with 1px #27272a hairline border), dampening smoothly into a steady emerald (#10b981) baseline and muted indigo (#818cf8) recovery vectors on the right. Zero garbled text, zero neon glare, matte flat lighting. --ar 16:9
```

### 5. Multi-Tenant Auth & Vault (`auth-tenant-vault.jpg`)
```text
Minimalist isometric multi-tenant security architecture on matte obsidian (#09090b). Three isolated dark slate workspace vaults (#111113 and #18181b with razor-sharp 1px #27272a borders), guarded by geometric cipher plates, slim emerald (#10b981) auth token conduits, subtle amber (#f59e0b) API key bars, and muted indigo (#818cf8) role shields. Zero text, zero purple/pink cyberpunk neon. --ar 16:9
```

### 6. War Room AI Copilot Bridge (`warroom-copilot-bridge.jpg`)
```text
Minimalist 2.5D interactive SRE War Room console sculpture on matte obsidian (#09090b). Left charcoal module (#111113, 1px #27272a border) displaying a sharp emerald (#10b981) recovery waveform; right module featuring linked muted-indigo (#818cf8) reasoning trace blocks converging toward a crisp amber/emerald approval lock gate. Zero fake text, zero neon glow. --ar 16:9
```

---

## Copy-Paste AI Video Prompts (Veo / Sora / Runway Gen-3 / Kling)

Export silent, seamless looping `.mp4` files (`1920x1080`, 4–8 seconds, `<8 MB`) into `client/public/landing-media/videos/`:

### `videos/hero-telemetry.mp4`
```text
Smooth slow macro camera pan across a matte obsidian (#09090b) engineering telemetry console in 2.5D space. High-frequency crimson (#f43f5e) error pulse bars on dark charcoal surfaces smoothly compress and converge along hairline queue tracks into a single steady emerald (#10b981) heartbeat line and muted indigo (#818cf8) reasoning graph. Minimalist Linear aesthetic, matte lighting, zero neon glow, seamless loop.
```

### `videos/auth-showcase.mp4`
```text
Calm isometric architectural motion over three dark matte obsidian security vaults (#09090b background, #111113 panels, 1px #27272a borders). Thin emerald (#10b981) cryptographic token pulses travel sequentially through isolated channels while subtle muted-indigo (#818cf8) shield facets rotate gently into lock position. Ultra-clean Linear/Vercel hardware aesthetic, zero text, seamless loop.
```

### `videos/dashboard-telemetry.mp4`
```text
Clean horizontal macro camera glide across a dark matte obsidian metrics grid (#09090b, #111113 surfaces). Chaotic muted crimson (#f43f5e) raw event spikes enter from the left edge and compress cleanly inside crisp hairline lanes into a calm steady emerald (#10b981) incident trace on the right. Crisp 60fps micro-motion, zero neon flare, seamless loop.
```

### `videos/runbooks-rag.mp4`
```text
Slow orbital drift above an isometric dark charcoal vector coordinate cube lattice on matte obsidian (#09090b). Tiny amber (#f59e0b) keyword motes and indigo (#818cf8) embedding vectors illuminate intersecting hairline trajectories toward one glowing emerald (#10b981) center cube without bloom. Pure Swiss technical visualization, seamless loop.
```

### `videos/chaos-storm.mp4`
```text
Crisp architectural simulation on matte obsidian (#09090b): amber (#f59e0b) and rose (#f43f5e) synthetic load waves strike a dark steel charcoal queue barrier (#18181b), dispersing cleanly into steady emerald (#10b981) throughput bars on the downstream side. Restraint, matte finishes, zero cartoonish explosions, seamless loop.
```

### `videos/warroom-walkthrough.mp4`
```text
Clean screen-recorded style macro orbital motion showcasing a dark obsidian developer dashboard (#09090b canvas, #111113 cards, 1px #27272a borders). Crisp emerald telemetry waveform scrolling horizontally while minimalist dark drawer panels and muted-indigo (#818cf8) node connections highlight in sequence. Ultra-sharp architectural UI aesthetic, seamless loop.
```

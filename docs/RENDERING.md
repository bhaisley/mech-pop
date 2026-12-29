# Studio Light · MECH★POP 0.7.0

Choose **Graphics** in the hangar or pause menu. Drag a mech to watch a strip light roll across the armor, then play the Practice Duel to see reflections, contact, a broken mount and a new loadout in motion. The game saves quality and motion blur on this browser. System reduced motion takes priority, including when you change it during play.

| Setting | What it draws | Desktop pixel budget | Touch pixel budget |
| --- | --- | ---: | ---: |
| Auto | Starts on High or Balanced with touch, then adjusts to sustained frame pressure | Adaptive | Adaptive |
| High | HDR, temporal AA, contact shading, 2048 shadow map, 52% planar reflections and two bloom scales | 3.90 M | 2.30 M |
| Balanced | HDR, shorter temporal and occlusion filters, 1024 shadows, 34% reflections and one bloom scale | 2.07 M | 1.45 M |
| Light | Direct shading, image-based lighting, material maps, contact shading and tone mapping. 512 shadows when depth textures are available | 1.05 M | 0.78 M |

The panel reports the active tier and actual render size. Simulation, hit boxes, controls, networking, camera follow rules, HUD resolution and scoring are independent of quality. A small canvas may fit the same pixel dimensions in multiple tiers. High and Balanced use a half-float scene buffer on WebGL 2. The browser still displays an ordinary sRGB image. Light runs on older WebGL contexts and when the floating-point targets are unavailable.

## The frame

1. [The scene renderer](game/renderer.js) sets the arena light rig, projects the backdrop, updates hit and projectile lights, then updates the hierarchy once. A separate shadow view measures blocker depth and widens the filter with separation. Articulated heels add contact shading under each planted foot. A reflected orthographic view captures moving objects from below. Parallel decks share it, rejecting samples on the wrong side of each floor and widening the reflection with distance and roughness.
2. [The surface shaders](game/lighting.js) evaluate GGX direct light, correlated Smith visibility, Fresnel, prefiltered environment reflections, diffuse irradiance and a clear coat. Object-space triplanar normal and roughness maps stay registered to rigid parts. The four-byte coating on a stolen weapon travels with it. Glass, rubber, painted armor, foliage, polished decks and alloy respond differently to the same lights. Light trails, optics, sparks and impact seals contribute scene-linear emission. Upper platforms retain their world coordinates for lighting and collisions, with a separate visibility depth so they cannot hide a fighter passing through.
3. [The film passes](game/film.js) capture scene radiance and the motion of each surface into two attachments in one draw. Current and previous transforms include articulated pieces, detached parts, moving decks and instanced petals. Eight jitter positions, foreground velocity, depth checks and a luminance/chroma history clamp suppress crawling edges. Screen-space occlusion darkens tight crevices. Camera cuts, resizing, quality changes, visibility changes, restored contexts and new geometry invalidate old samples.
4. An optional velocity shutter integrates six depth-weighted taps over up to 3.6 ms and limits travel to six pixels. It cannot smear the interface. Soft-knee bloom follows the resolve. Neither effect feeds temporal history. Mild detail sharpening, a vignette, a fitted ACES response, sRGB encoding and one-code-value dithering finish the frame. The DOM draws menus, input prompts and names afterwards.

The lighting approximates a changing physical scene within a real-time budget. Environment probes are static. Local planar reflections include moving actors, equipment and projectiles on polished horizontal surfaces. They omit recursive reflections and use one nearest depth layer. Atmospheric scattering uses a distant art plate, light masks and depth fog. This is a raster renderer. It does not trace paths or require an HDR monitor.

The existing [Three.js r160 distribution](https://github.com/mrdoob/three.js/releases/tag/r160) and its MIT notice stay bundled. The game loads classic scripts and supports WebGL 1 in Light mode. A module migration is independent of this visual update. No CDN or runtime conversion is required. Only the current and most recent sky and lighting textures are cached. A settled pause or still reduced-motion preview stops drawing until the view changes.

## Lighting sources

The seven original 1K Radiance panoramas are [Poly Haven CC0 assets](https://polyhaven.com/license). The bake rotates and grades them, adds strip reflectors and uses the game's existing illustrations along the arena horizons. Only the filtered maps ship with the game.

| Source | Lighting environments |
| --- | --- |
| [Studio Small 08](https://polyhaven.com/a/studio_small_08) | Hangar |
| [Kloofendal 48d Partly Cloudy Puresky](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky) | Skyport |
| [Shanghai Bund](https://polyhaven.com/a/shanghai_bund) | Neon Alley |
| [Kloppenheim 06 Puresky](https://polyhaven.com/a/kloppenheim_06_puresky) | Junk Fields |
| [Qwantani Dawn Puresky](https://polyhaven.com/a/qwantani_dawn_puresky) | Blossom Core and Aurora Relay |
| [Empty Warehouse 01](https://polyhaven.com/a/empty_warehouse_01) | Reactor Ring and Tideglass Station |
| [Industrial Workshop Foundry](https://polyhaven.com/a/industrial_workshop_foundry) | Cinder Foundry |

## Rebuild the lighting

For an exact rebuild use the filenames and checksums in [render_inputs.sha256](../tools/render_inputs.sha256). Place the seven original 1K HDR files in the same directory. The reference bake used Python 3.12, NumPy 2.3.5 and Pillow 13.0.0. Run these commands from the repository root with your own input directory.

```sh
python3 tools/bake_render_maps.py /path/to/hdri
python3 tools/bake_render_maps.py /path/to/hdri --probe tideglass_station
python3 tools/bake_render_maps.py --check
```

The first command generates the full set. The second regenerates just one environment. The third verifies seam padding, dimensions, lighting range and packed surface data without the source files.

The [baker](../tools/bake_render_maps.py) integrates six GGX roughness levels, from a sharp reflection to a cosine-weighted diffuse level. The levels share a seam-padded 514 × 504 lossless WebP. Each RGB channel stores 16 stops of log radiance, decoded into linear light at sampling time. Three 256 × 256 tiles pack normal slopes in red and green and perceptual roughness in blue. A fourth stores air density, refracted ray density and heat distortion. All four are generated from a fixed seed.

# Release validation

The **native 0.2.0 preview, build 16**, shipped with eight fighters, sixteen interchangeable equipment parts and five arenas. Its release tag preserves that native build’s source. The complete private development record also retains failed investigations and raw device diagnostics.

## Overdrive browser release 0.8.0

Checked on Linux with Godot 4.7.2 and headless Chromium using software rendering.

- All Godot suites pass: systems (89 checks), expansion (1,774), Overdrive (45), Cannon Duel (51), network state (83), arenas (112), touch controls (20), front end (19), controller menus (68), room errors (5), music, compilation and a three-round bot match.
- `tests/test_browser_gauntlet.cjs` plays the Gauntlet in the browser. It covers a cleared bout, the upgrade choice, a stolen arm carried into the next bout, a timeout and retry, a lost run, the Titan finish, saved records, Overdrive from the keyboard and the touch button, the Pop Rush results and the control list. Result screens rewrite the final simulation frame, so they check the interface and not a full eight-bout playthrough.
- `tests/test_browser_friend.cjs` connects two isolated browser contexts over WebRTC and fights until Overdrive fires on both. It relays signaling locally and does not contact PeerServer Cloud.
- `tests/test_browser_render.cjs` still passes with and without floating-point targets.
- `tests/measure_balance.gd` sends an Arcade bot with no upgrades through each bout. In ten tries it cleared bouts one to eight 10, 8, 5, 9, 6, 9, 6 and 3 times. Bouts averaged 47 to 112 seconds.

Not checked for this release: a physical controller’s rumble and triggers, a physical phone or tablet, frame timing on a real GPU, a hosted four-seat private room, and new native Mac or iPad packages.

Serve the game, then run the browser tests with its URL.

```sh
node tests/test_browser_gauntlet.cjs http://127.0.0.1:8740/
node tests/test_browser_friend.cjs http://127.0.0.1:8740/
```

## Studio Light browser release 0.7.0

[Compare matched frames in the browser](https://bhaisley.github.io/mech-pop/studio-light/) or see the [rendering guide](RENDERING.md) for quality settings and lighting sources.

### Play checks

- Launched all eight arenas and selected all twelve mechs. In the one-handed WASD Practice Duel, Nova broke off Terra’s cannon, stole it, missed a shot deliberately, waited for the ready cue, turned and won with the stolen cannon. Replay reset the objective. The rematch, four-player match, shield counter, disc return, extra jumps, delayed strike, fullscreen and independent music and effects levels also passed.
- Rendered all 2,028 combinations of chassis, arms and shells twice, including empty mounts. Both passes covered the 1,728 fully equipped combinations and all 24 part donors. Three.js reported 162 geometries, 21 textures and nine programs after each pass.
- Two Chrome profiles played a Friend Duel. A third player could not claim an occupied seat. Peer input and host disconnect handling worked. The WebAssembly runtime, simulation pack and data catalog are unchanged from 0.6.1.
- Cycled all quality tiers, reloaded saved preferences, toggled system reduced motion during play, restored lost WebGL contexts in both scenes and checked the no-float and WebGL 1 fallbacks. A macOS WKWebView rendered the hangar, all quality tiers, a Neon Alley fight, pause and resume. The bundled Three.js classic build emits its existing deprecation notice. WebGL 1 emits a legacy context notice.
- Rebuilt all thirteen lighting textures from the seven recorded inputs and the procedural material recipes. Every output matched byte for byte. Individual render checks isolated the contribution of the environment, material maps, contact shading, shadows, reflections, atmosphere, bloom, occlusion and temporal resolve.
- With jitter active on a fixed Skyport frame, temporal history reduced the mean frame-to-frame channel difference from 2.187 to 0.178 on an 8-bit scale over eight samples. On moving frames, shutter blur affected 26 of 28 samples. It had zero effect on a camera cut, with blur disabled or with system reduced motion enabled.

### Frame timing

Headless Chrome 159.0.8154.113 on macOS 27.3 used Metal through ANGLE on an Apple M5 Max. A recorded four-bot Skyport match supplied the same simulation frames to both renderers. Each run warmed up for 100 frames, then replayed 600 frames starting at frame 140 with one update per browser animation frame. The 0.6.1 and High rows each pool three runs. Water, Blossom and Foundry used separate arena replays. Stress added a shielded breaker hit and a Core Pop for each fighter every 22 frames on the presentation side.

| Run | Draw buffer | Frames | Frame interval p95 (ms) | Over 20 ms | CPU p95 (ms) | GPU p95 (ms) | Draw calls p95 | Triangles p95 | Peak textures | Peak effects |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 0.6.1 | 1440 × 817 | 1800 | 16.7 | 0 | 1.7 | 2.324 | 163 | 151344 | 0 | 37 |
| High | 1440 × 817 | 1800 | 16.8 | 1 | 2.6 | 4.511 | 295 | 301655 | 22 | 37 |
| Balanced | 1440 × 817 | 600 | 16.7 | 0 | 2.4 | 2.563 | 293 | 301653 | 20 | 37 |
| Light | 1360 × 772 | 600 | 16.7 | 1 | 2.4 | 2.045 | 227 | 229064 | 12 | 37 |
| Stress | 1440 × 817 | 600 | 16.7 | 0 | 2.9 | 5.024 | 447 | 345869 | 22 | 96 |
| High at 2× | 2742 × 1422 | 600 | 16.7 | 0 | 2.2 | 5.89 | 295 | 301655 | 22 | 37 |
| Touch layout | 1224 × 497 | 600 | 16.7 | 0 | 2.2 | 4.642 | 293 | 301609 | 20 | 37 |
| Tideglass | 1440 × 820 | 420 | 16.7 | 0 | 2.6 | 4.234 | 310 | 260479 | 23 | 33 |
| Blossom | 1440 × 817 | 420 | 16.8 | 0 | 2.5 | 4.6 | 293 | 285307 | 23 | 25 |
| Foundry | 1440 × 817 | 420 | 16.7 | 0 | 2.7 | 3.171 | 305 | 286825 | 23 | 24 |

CPU measures frame preparation and submission. GPU time comes from WebGL timer queries every third frame with disjoint samples excluded. CPU and GPU can overlap. The frame interval includes browser scheduling and display pacing. The 2× run used a 1920 × 1080 CSS viewport subject to the High pixel budget.

These measurements describe one Mac. Touch and gamepad inputs were simulated, including portrait and landscape layouts down to 320 CSS pixels wide. Test a physical phone or tablet, controller and lower-power integrated GPU before increasing the automatic quality budgets.

To repeat the browser smoke test, use Node.js with Playwright and Chromium available to the test process. Serve the game, then run `node tests/test_browser_render.cjs http://127.0.0.1:8740/` with the actual game URL. The test samples the hangar and a Neon Alley fight, cycles graphics settings, verifies reduced motion and saved options, pauses and resumes, then repeats with floating-point targets unavailable. The full pass needs WebGL 2 with floating-point color targets. `MECH_POP_BROWSER` can point to an installed Chrome executable. Playwright is only needed for this test.

## Browser controls patch 0.6.1

- Chrome opened the hangar in fullscreen, carried it into a match, and switched back from the arena and pause menu. A browser-initiated exit synchronized the two buttons.
- Measurements on the music and effects outputs confirmed independent volume, silence at 0%, and restoration after master mute. The mixer previewed the arena track while the local fight stayed paused. Reloading restored both levels and the master mute setting.
- Keyboard, simulated controller and touch input adjusted both dials. Portrait and landscape touch checks covered direct taps, fine dragging and fullscreen. Browser capability checks covered an unavailable or denied fullscreen request, the older mute preference and music playback without Web Audio.

## New Challengers browser release 0.6.0

The expansion suite exercised all 1,728 combinations of twelve chassis, twelve weapon arms and twelve shells. It checked both passes of the Gale Disc, the fixed position and timing of the Echo Bell, frontal and rear shield hits, stolen shield counters, salvage range, exclusive pickup claims, Coda’s descent and Rook’s grounded knockback. Eight Godot suites passed 2,216 checks.

A four-player Chrome match on Skyport loaded all 1,728 Three.js loadouts, played both of Kite’s midair hops and Coda’s echo, and confirmed Rook’s counter hit against Rivet. All twelve roster buttons fit the desktop, portrait phone and landscape phone layouts. Touch input selected Coda and fired the delayed strike. Nova still won the Skyport cannon rematch with one-handed WASD.

Two browser profiles chose Rook and Kite for a Friend Duel. The guest switched to Coda between rounds. Both clients agreed on the result of the first-to-two set and started the next set at 0–0. A separate four-seat room completed a round and rematch with two browsers and two bots. Controller and touch input were simulated on one Mac. Physical hardware, play across separate Internet connections and human balance testing remain open.

## Cannon Scramble browser release 0.5.0

- In Chrome on Skyport, Nova slammed the cannon close and won with one-handed WASD. With standard Gamepad API input, Terra recovered his original cannon after a forward break, then Nova broke it off again, stole it and landed the winning shot in the same round. With touch input in a phone viewport, Nova uppercut the cannon, jumped to meet it, claimed it in midair and won.
- A four-seat local match exercised Terra’s planted rear heel and compressing knees on a cannon discharge, Momo’s changing leg tuck as hover fuel ran down, and Kuren’s heel jets during a confirmed hit into a dodge. A real ring-out shed the chassis pieces. Separate renderer checks covered the eight strides, wrist retainers, exposed reactors and repeated catch poses.
- Two Chrome profiles shared a Friend Duel invite, switched chassis between rounds, finished a first-to-two set and started a fresh set at 0–0. The four-seat gateway completed a round and rematch with two browsers and two bots. Original practice, the nearest/aimed pickup trials and desktop, portrait and landscape hangars also passed.
- Godot passed 47 duel, 83 network-state, 89 combat-system, 112 arena and 535 expansion checks, including the 512 possible loadouts. These cover both facings, an interrupted in-flight claim and replication of the original part, hover fuel and cancel state.
- Controller and touch inputs were simulated in Chrome on one Mac. Hands-on device testing and Friend Duels between separate internet connections remain open.

## Friend Duels browser release 0.4.0

- Two isolated Chrome profiles on one Mac followed a shared invite through the public signaling service. They readied distinct mechs, played two full 90-second rounds, changed chassis at 1–0 and finished 2–0. Both clients reported matching final simulations. Starting a new set reset both scores to zero.
- An extra invitee received the full-or-expired message while the original pair kept playing. Leaving the duel took the other player to the disconnect screen. The four-seat gateway also passed a separate two-browser round and rematch through its prefilled invite.
- Chrome covered the hangar at desktop, portrait and landscape sizes, copying an invite, and recovery from an incomplete link. One-handed WASD, a simulated controller and touch events each selected the outlined cannon from two loose parts, equipped it and landed a shot.
- Godot passed 19 Cannon Duel checks, 72 network-state checks, 89 combat-system checks and 112 arena checks. They include drawn rounds, a single set point per won round, and two-seat snapshots.
- The browser duel still needs a hands-on test across two Internet connections and on a physical controller. A relay-only WebRTC check on the test connection returned no relay candidate. Players on networks that require a relay may be unable to connect directly.

### Five-player pickup comparison

Give five new players the same task in **Controls → How to play**. Ask them to take Terra’s cannon and hit him with it. Have three try nearest pickup first and two try aimed pickup first, then switch. Include one-handed WASD and a physical controller. For each attempt, record the device and any coaching. The result screen gives the time of the first cannon hit and the number of other parts taken. After a normal round, ask who scored the last point and why.

Use those observations to decide whether aimed pickup belongs in regular matches. Look for fewer unintended pickups and at least four of five players completing the task unaided. The five-player sessions are open.

## Cannon Duel browser release 0.3.0

- Chrome completed the practice duel using the one-handed layout, rebound keys, simulated Gamepad API input and touch events in a phone-sized viewport. Each run broke Terra’s cannon, displayed the named pickup, stole it, missed a shot, waited for the ready cue, then landed the shot. Replay and return to four-player Pop Rush also passed.
- A four-player browser round showed a one-point loss on an uncredited fall and a shared damage tie. Replaying a credited ring-out, an exposed-core KO and a nonzero damage tiebreak checked the corresponding score messages and results.
- Two browser clients played a private-room match over loopback. Both received the same scores, damage totals and winner, then launched a rematch.
- Godot passed 11 duel checks, 62 network-state checks, 89 combat-system checks and 112 arena checks. Eight three-minute bot matches completed across the eight arenas.
- The first-time playtest is open. Give five new players the hangar without coaching. Ask each to take Terra’s cannon and hit him with it, then explain who scored the last point after a Pop Rush round. Record the device, where each player hesitated and whether they did both unaided. The target is four of five, with one-handed WASD and a physical controller represented.

## Native build 16 checks

| Check | Result |
| --- | --- |
| Controller setup and input selection | 68 generated-event checks pass |
| Touch, keyboard and controller routing | 20 generated-input checks pass |
| Front-end lifecycle | 19 checks pass |
| Combat, equipment and input systems | 89 checks pass |
| Network state | 56 checks pass |
| Native four-client Internet-room service | Four matching clients; version, capacity, expiry and clean disconnect checks pass |
| macOS packaging | Executable/PCK hashes, archive integrity and extracted deep/strict signature verification pass |
| iPad build | Development-signed, installed and successfully launched |
| Physical Mac selector test | User confirms P1 fights as a bot while Controller 1 operates P2 |
| Physical iPad selector test | User confirms switching among Touch, Bot and Xbox controller inputs |

## Three.js browser edition

Chrome played a full three-minute match and a rematch through the hangar. The full round recorded eight armor breaks, 23 equipment attachments and 26 Core Pops. Each of the five arenas launched with its moving platform, and all eight models appeared in the selector. The equipment check covered all 648 combinations of eight chassis, nine arm states and nine shell states, including empty sockets.

Phone-sized Chrome viewports covered portrait and landscape layouts, touch movement and action buttons. Simulated Gamepad API input covered movement, attacks, pause and resume. Physical mobile browser and controller testing remains open.

Two browser clients created and joined a private room through the build 16 native authority on loopback. They selected a mech and arena, readied, finished a shortened round with matching final state digests and launched a rematch.

## Earlier native and hardware coverage

- Build 10 completed full Mac–iPad LAN matches and rematches in both host directions with matching final state and scores.
- A capture-free 1,900-second iPad content rotation covered all eight fighters and five arenas. It reported no script or equipment-ownership errors, with a minimum one-second ordinary-fight rate of 59.20 fps.
- The user confirmed Xbox menu/join, movement, combat actions, salvage and pause/resume on iPad build 13, then subsequent controller setup improvements.
- Build 14 completed two native three-minute Internet rounds/rematch across separate connections. Final acknowledgements matched; p95 RTT was 317 ms on Mac and 284 ms on iPad. This used generated input and a temporary endpoint, which was stopped afterward.

These results identify their tested builds. Automated input and recorded images are not claims of hands-on controls, and recording a video is not a performance measurement.

## Open checks and limits

- Broader physical touch combat, multiple controllers on one device, and background/reconnection behavior.
- Detailed Mac controller action coverage and an earlier macOS controller-opening diagnostic. A sampled controller wait while the Mac was later found locked does not establish a persistent post-unlock freeze.
- Human listening to each new music loop and repeated loop transitions. The user has reported clear music and combat sound during iPad gameplay.
- Human-rated Internet responsiveness/recovery and a persistent hosted service.
- An earlier native LAN client hang remains unexplained despite later passing rotations and real Mac–iPad rounds.
- Linux and Windows exports have not been hardware-validated. The provided Mac download is ad-hoc signed and not notarized; iPad signing is device/team-specific.

Please report the game build, device/controller, arena and steps that reproduce an issue. Avoid including account credentials, signing profiles, private network addresses or device identifiers in a public report.

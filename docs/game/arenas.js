// Floating stages. Each collision platform gets one baked, vertex-painted mesh.
// Its origin is the centre of the walkable surface, with Y up and the camera at +Z.
(() => {
  'use strict';
  const TAU = Math.PI * 2;
  const presets = {
    skyport: ['#e7f4f5', '#213b59', '#3bccd5', '#ffcd55'],
    neon_alley: ['#606188', '#242640', '#55e7f0', '#ff72bf'],
    junk_fields: ['#ddac62', '#3c5261', '#72e2c9', '#f38440'],
    blossom_core: ['#fff0ed', '#536e84', '#73e1c5', '#ed95c9'],
    reactor_ring: ['#d5e4eb', '#27344f', '#52e7ff', '#ff9848']
  };
  function palette(id, data) {
    const p = presets[id] || presets.skyport;
    const values = [data.deck, data.dark, data.accent, data.trim];
    const [deck, dark, accent, trim] = p.map((v, i) => new THREE.Color(values[i] || v));
    const mix = (a, b, ratio) => a.clone().lerp(b, ratio);
    const ink = mix(dark, new THREE.Color('#070e1a'), 0.67);
    const colours = {
      deck,
      dark,
      accent,
      trim,
      ink,
      metal: mix(dark, deck, 0.26),
      pale: mix(deck, new THREE.Color('#fbfbff'), 0.42),
      seam: mix(dark, deck, 0.10),
      worn: mix(deck, dark, 0.30),
      bulb: mix(accent, new THREE.Color('#f4fffa'), 0.45)
    };
    colours.deck.roughnessOffset = -.235;
    colours.worn.roughnessOffset = -.15;
    colours.dark.roughnessOffset = .10;
    colours.ink.roughnessOffset = .17;
    colours.ink.metalness = .10;
    colours.dark.metalness = .27;
    colours.metal.metalness = .72;
    colours.bulb.metalness = .04;
    colours.accent.metalness = .16;
    colours.deck.receivesReflection = colours.worn.receivesReflection = true;
    colours.bulb.emission = .92;
    colours.accent.emission = .56;
    if (id === 'neon_alley' || id === 'reactor_ring')
      colours.trim.emission = .32;
    return colours;
  }

  // Keep small surface markings in the deck batch. The same material reads
  // face normals, base colour, finish and emission for the entire platform.
  class Builder {
    constructor() {
      this.vertices = [];
      this.colours = [];
      this.normals = [];
      this.finishes = [];
      this.lamps = [];
    }
    tri(a, b, c, colour, unlit = false) {
      const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const nx = ab[1] * ac[2] - ab[2] * ac[1];
      const ny = ab[2] * ac[0] - ab[0] * ac[2];
      const nz = ab[0] * ac[1] - ab[1] * ac[0];
      const size = Math.hypot(nx, ny, nz);
      if (size < 1e-9)
        return;
      this.vertices.push(...a, ...b, ...c);
      for (let i = 0; i < 3; i++) {
        this.colours.push(colour.r, colour.g, colour.b);
        this.normals.push(nx/size, ny/size, nz/size);
        this.finishes.push(colour.roughnessOffset || 0, colour.metalness ?? .44, colour.receivesReflection ? 1 : 0);
        this.lamps.push(unlit ? .86 : colour.emission || 0);
      }
    }
    quad(a, b, c, d, colour, unlit) {
      this.tri(a, b, c, colour, unlit);
      this.tri(a, c, d, colour, unlit);
    }
    face(points, colour) {
      for (let i = 1; i < points.length - 1; i++)
        this.tri(points[0], points[i], points[i + 1], colour);
    }
    rings(upper, lower, colour) {
      for (let i = 0; i < upper.length; i++) {
        const n = (i + 1) % upper.length;
        this.quad(upper[i], lower[i], lower[n], upper[n], colour);
      }
    }
    // Corners are clipped in plan and edges bevel back to a smaller underside.
    slab(x, z, top, bottom, w, d, cut, colour, taper = 0.055, bevel = 0.045) {
      const corner = Math.min(cut, w * 0.23, d * 0.40);
      const ring = (y, inset) => {
        const a = w / 2 - inset, b = d / 2 - inset, k = Math.max(0.004, corner - inset * 0.35);
        return [
          [-a + k, b], [a - k, b], [a, b - k], [a, -b + k], [a - k, -b], [-a + k, -b], [-a, -b + k], [-a, b - k]
        ].map(([u, v]) => [x + u, y, z + v]);
      };
      const bevelSize = Math.min(bevel, (top - bottom) * 0.30, w * 0.09, d * 0.09);
      const foot = Math.min(taper, w * 0.15, d * 0.19);
      const r0 = ring(top, bevelSize), r1 = ring(top - bevelSize, 0);
      const r2 = ring(bottom + bevelSize, foot), r3 = ring(bottom, foot + bevelSize);
      this.face(r0, colour);
      this.rings(r0, r1, colour);
      this.rings(r1, r2, colour);
      this.rings(r2, r3, colour);
      this.face(r3.reverse(), colour);
    }
    // Rotationally symmetric machinery: the profile is ordered top to bottom.
    lathe(x, z, bands, segments = 12) {
      const rings = bands.map(([y, rx, rz]) => Array.from({length: segments}, (_, i) => {
        const a = Math.PI * 0.5 - i * TAU / segments;
        return [x + Math.cos(a) * rx, y, z + Math.sin(a) * rz];
      }));
      this.face(rings[0], bands[0][3]);
      for (let i = 1; i < rings.length; i++)
        this.rings(rings[i - 1], rings[i], bands[i][3]);
      this.face(rings.at(-1).slice().reverse(), bands.at(-1)[3]);
    }
    // A plate or a cutout's liner across the front of the machine.
    fascia(x, y, z, w, h, c, colour, tilt = 0) {
      const a = w / 2, b = h / 2, v = Math.min(c, a * 0.55, b);
      const points =
          [[-a + v, -b], [a - v, -b], [a, -b + v], [a, b - v], [a - v, b], [-a + v, b], [-a, b - v], [-a, -b + v]];
      this.face(points.map(([u, t]) => [x + u + t * tilt, y + t, z]), colour);
    }
    surface(x, z, w, d, colour, skew = 0) {
      const a = w / 2, b = d / 2, y = 0.002;
      this.quad(
          [x - a + skew, y, z + b], [x + a + skew, y, z + b], [x + a - skew, y, z - b], [x - a - skew, y, z - b],
          colour);
    }
    bar(a, b, radius, colour, sides = 6) {
      const axis = new THREE.Vector3().fromArray(b).sub(new THREE.Vector3().fromArray(a)).normalize();
      const u = new THREE.Vector3(Math.abs(axis.y) > 0.92 ? 1 : 0, Math.abs(axis.y) > 0.92 ? 0 : 1, 0)
                    .cross(axis)
                    .normalize();
      const v = new THREE.Vector3().crossVectors(axis, u);
      const circle = origin => Array.from({length: sides}, (_, i) => {
        const q = TAU * i / sides;
        return u.clone()
            .multiplyScalar(radius * Math.cos(q))
            .addScaledVector(v, radius * Math.sin(q))
            .add(new THREE.Vector3().fromArray(origin))
            .toArray();
      });
      const start = circle(a), end = circle(b);
      this.rings(end, start, colour);
      this.face(end, colour);
      this.face(start.reverse(), colour);
    }
    mesh(material) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.vertices, 3));
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colours, 3));
      geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
      geometry.setAttribute('finish', new THREE.Float32BufferAttribute(this.finishes, 3));
      geometry.setAttribute('emission', new THREE.Float32BufferAttribute(this.lamps, 1));
      geometry.computeBoundingSphere();
      return MechLighting.physical(new THREE.Mesh(geometry, material), false);
    }
  }

  function deckSkin(b, id, w, d, h, main, lift, c) {
    const bays = Math.max(2, Math.round(w / (main ? 2.85 : 2.15)));
    const bay = (w - 0.13) / bays;
    const side = d / 2;
    // A rim around the mechanical core and a run of individually tooled top plates.
    b.slab(0, 0, -0.034, -h, w, d, 0.20, c.seam, 0, 0.045);
    b.slab(0, -0.025, -h + 0.035, -h - 0.10, w - 0.24, d - 0.20, 0.21, c.dark, 0.035);
    for (let i = 0; i < bays; i++) {
      const x = -w / 2 + 0.065 + bay * (i + 0.5);
      const colour = i % 3 === 1 ? c.worn : c.deck;
      b.slab(x, 0, 0, -0.11, bay - 0.024, d - 0.05, 0.115, colour, 0.015, 0.021);
      // Centre seams and access marks are flush with the surface.
      b.surface(x, -side * 0.53, bay - 0.19, 0.018, c.metal);
      if (id !== 'blossom_core') {
        b.surface(x + bay * 0.26, side * 0.52, 0.36, 0.032, c.metal);
        for (let j = 0; j < 3; j++)
          b.surface(x - bay * 0.31 + j * 0.13, side * 0.59, 0.067, main ? 0.22 : 0.12, c.trim, 0.045);
      }
      const casingY = -h * 0.55, faceZ = side + 0.003;
      b.fascia(x, casingY, faceZ, bay - 0.16, h * 0.70, 0.09, c.ink);
      b.fascia(x, casingY, faceZ + 0.003, bay - 0.21, h * 0.59, 0.055, c.metal);
      if (id === 'junk_fields') {
        for (const s of [-1, 1]) {
          b.bar(
              [x, casingY - h * 0.20, faceZ + 0.017], [x + s * bay * 0.40, casingY + h * 0.21, faceZ + 0.017],
              0.045, c.trim, 4);
        }
      } else if (id === 'blossom_core') {
        const a = bay * 0.39, t = h * 0.20, z = faceZ + 0.01;
        b.face([[x - a, casingY, z], [x, casingY - t, z], [x + a, casingY, z], [x, casingY + t, z]], c.trim);
        b.face(
            [
              [x - a * 0.68, casingY, z + 0.004], [x, casingY - t * 0.70, z + 0.004],
              [x + a * 0.68, casingY, z + 0.004], [x, casingY + t * 0.70, z + 0.004]
            ],
            c.pale);
      } else {
        // Stepped lamp with a bezel at the side, leaving quiet dark metal above.
        b.fascia(x - bay * 0.19, casingY, faceZ + 0.005, bay * 0.42, h * 0.32, 0.035, c.ink);
        b.fascia(
            x - bay * 0.19, casingY, faceZ + 0.008, bay * 0.34, h * 0.14, 0.018,
            i % 2 && id === 'neon_alley' ? c.trim : c.accent);
        for (let j = 0; j < 4; j++)
          b.fascia(x + bay * (0.09 + j * 0.072), casingY, faceZ + 0.007, 0.043, h * 0.35, 0.007, c.ink, 0.45);
      }
    }
    for (const sign of [-1, 1]) {
      b.surface(sign * (w / 2 - 0.27), 0, 0.115, d * 0.70, lift ? c.accent : c.trim);
      b.surface(sign * (w / 2 - 0.42), 0, 0.037, d * 0.62, c.worn);
    }
    return bays;
  }

  function thrustPod(b, x, z, y, scale, c) {
    const ring = (offset, rx, rz, colour) => [y + offset * scale, rx * scale, rz * scale, colour];
    b.lathe(
        x, z,
        [
          ring(0, 0.34, 0.26, c.dark), ring(-0.12, 0.61, 0.44, c.metal), ring(-0.32, 0.58, 0.43, c.dark),
          ring(-0.39, 0.51, 0.39, c.ink), ring(-0.52, 0.52, 0.38, c.accent), ring(-0.57, 0.40, 0.31, c.ink)
        ],
        10);
  }

  function skyKeel(b, w, d, h, main, lift, c) {
    const n = main ? 5 : 2;
    b.slab(0, -0.10, -h - 0.02, -h - 0.34, w * (main ? 0.88 : 0.80), d * 0.80, 0.32, c.metal, 0.13, 0.075);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1) - 0.5) * w * 0.69;
      b.slab(x, -0.04, -h - 0.15, -h - 0.44, main ? 1.65 : 0.80, d * 0.82, 0.18, c.deck, 0.10);
      thrustPod(b, x, 0, -h - 0.37, main ? 1.45 : 0.77, c);
    }
    // Aerodynamic fins rise from the undercarriage and leave the play lane clear.
    for (const s of [-1, 1]) {
      const x = s * w * 0.42, y = -h - 0.13, z = d * 0.24;
      b.tri(
          [x, y, z], [x - s * (main ? 1.4 : 0.55), y - (main ? 0.83 : 0.43), z],
          [x - s * (main ? 2.1 : 0.90), y - 0.19, z], c.worn);
      b.tri(
          [x, y, z + 0.008], [x - s * (main ? 1.4 : 0.55), y - (main ? 0.83 : 0.43), z + 0.008],
          [x - s * (main ? 1.3 : 0.46), y - 0.25, z + 0.008], c.trim);
    }
  }

  function neonKeel(b, w, d, h, main, lift, c) {
    b.slab(0, -0.02, -h, -h - (main ? 0.94 : 0.40), w - 0.35, d * 0.78, 0.10, c.dark, 0.08);
    const n = Math.max(2, Math.floor(w / 2.4));
    for (let i = 0; i < n; i++) {
      const cell = (w - 0.75) / n, x = (i - (n - 1) / 2) * cell, y = -h - (main ? 0.45 : 0.17), z = d * 0.395;
      b.fascia(x, y, z, cell - 0.12, main ? 0.49 : 0.22, 0.05, c.ink);
      if (i % 3 === 1) {
        const edge = cell * 0.30;
        for (let j = 0; j < 6; j++)
          b.fascia(x - edge + j * edge * 0.40, y, z + 0.005, 0.09, 0.12 + (j % 3) * 0.05, 0.025, c.trim, 0.50);
      } else {
        b.fascia(x, y, z + 0.005, cell * 0.78, 0.060, 0.02, c.accent);
        b.fascia(x + cell * 0.17, y - 0.09, z + 0.006, cell * 0.25, 0.035, 0.015, c.trim);
      }
    }
    if (lift)
      b.slab(0, -0.10, -h - 0.38, -h - 0.55, w * 0.63, d * 0.62, 0.14, c.trim, 0.07);
  }

  function scrapKeel(b, w, d, h, main, lift, c) {
    const n = Math.max(2, Math.ceil(w / 2.65)), l = w * 0.82;
    const y = -h - 0.06, low = y - (main ? 0.84 : 0.46), z = d * 0.34;
    for (const front of [-z, z]) {
      b.bar([-l / 2, low, front], [l / 2, low, front], main ? 0.085 : 0.064, c.metal, 4);
      for (let i = 0; i < n; i++) {
        const x = -l / 2 + i * l / n;
        b.bar([x, low, front], [x + l / n * 0.46, y, front], 0.067, c.trim, 4);
        b.bar([x + l / n * 0.46, y, front], [x + l / n, low, front], 0.067, c.worn, 4);
      }
    }
    for (let i = 0; i <= n; i++) {
      const x = -l / 2 + i * l / n;
      b.slab(x, 0, y - 0.04, low - 0.065, 0.15, d * 0.74, 0.04, c.dark, 0.018, 0.02);
    }
    if (lift)
      b.lathe(
          0, 0, [[low, 0.35, 0.3, c.ink], [low - 0.11, 0.68, 0.45, c.trim], [low - 0.22, 0.55, 0.39, c.dark]], 12);
  }

  function gardenKeel(b, w, d, h, main, lift, c) {
    // Ceramic canopies curl out over a recessed copper/mint levitation collar.
    b.slab(0, 0, -h + 0.018, -h - 0.12, w - 0.29, d * 0.89, 0.25, c.trim, 0.09);
    b.slab(0, 0, -h - 0.10, -h - 0.32, w * 0.84, d * 0.68, 0.31, c.dark, 0.15);
    const n = main ? 7 : 3, inner = w - 0.55, step = inner / n;
    for (let i = 0; i < n; i++) {
      const x = (i - (n - 1) / 2) * step, z = d * 0.40;
      const rim = -h - 0.05, drop = main ? 0.72 : 0.43;
      // Faceted, overlapping petal fairings with a spine and a pointed underside.
      const l = [x - step * 0.50, rim, z], r = [x + step * 0.50, rim, z];
      const m = [x, rim - drop * 0.29, z + 0.07], tip = [x - step * 0.08, rim - drop, z - 0.20];
      b.tri(l, m, tip, c.pale);
      b.tri(m, r, tip, c.deck);
      b.tri(l, r, m, c.worn);
      b.tri(
          [x - 0.04, rim - 0.14, z + 0.070], [x + 0.06, rim - 0.13, z + 0.074],
          [tip[0], tip[1] + 0.07, tip[2] + 0.04], c.trim);
    }
    if (lift)
      b.lathe(
          0, 0,
          [
            [-h - 0.19, 0.72, 0.5, c.worn], [-h - 0.43, 0.44, 0.40, c.dark], [-h - 0.54, 0.40, 0.34, c.accent],
            [-h - 0.60, 0.28, 0.23, c.pale]
          ],
          10);
  }

  function reactorKeel(b, w, d, h, main, lift, c) {
    b.slab(0, -0.06, -h + 0.02, -h - 0.34, w - 0.34, d * 0.87, 0.25, c.metal, 0.11);
    const n = main ? 4 : 2, z = d * 0.24, l = w * 0.73;
    b.bar([-l / 2, -h - 0.43, z], [l / 2, -h - 0.43, z], main ? 0.17 : 0.105, c.accent, 8);
    const panelWidth = Math.min(w / n * 0.73, main ? 2.8 : 1.20);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1) - 0.5) * l;
      b.slab(x, 0, -h - 0.15, -h - (main ? 0.85 : 0.50), panelWidth, d * 0.75, 0.23, c.worn, 0.20);
      b.slab(
          x, 0, -h - (main ? 0.78 : 0.46), -h - (main ? 0.96 : 0.56), panelWidth * 0.74, d * 0.55, 0.16, c.trim,
          0.055);
    }
    if (lift) {
      b.lathe(
          0, 0,
          [
            [-h - 0.30, 0.80, 0.53, c.metal], [-h - 0.44, 0.69, 0.50, c.ink], [-h - 0.50, 0.70, 0.51, c.accent],
            [-h - 0.64, 0.43, 0.34, c.dark]
          ],
          16);
    }
  }

  function pressureHull(b, w, d, h, main, ferry, c) {
    // Watertight pontoons with a glazed inspection strip and pressure bands.
    const n = main ? 6 : 2, span = w*.91/n;
    for (let i = 0; i < n; i++) {
      const x = (i-(n-1)/2)*span, depth = main ? .82 : .51, front = d*.39;
      b.slab(x, 0, -h+.045, -h-depth, span*.97, d*.84, .3, c.metal, .15, .10);
      b.fascia(x, -h-depth*.44, front+.012, span*.73, depth*.45, .14, c.ink);
      for (let j = -1; j <= 1; j++)
        b.fascia(x+j*span*.22, -h-depth*.43, front+.025, span*.17, depth*.27, .07, c.accent);
      for (const side of [-1, 1])
        b.slab(x+side*span*.40, 0, -h+.06, -h-depth*.88, .10, d*.9, .035, c.trim);
    }
    if (ferry)
      for (const x of [-w*.32,w*.32])
        b.lathe(x, 0, [[-h-.36,.32,.22,c.dark],[-h-.60,.41,.26,c.metal],[-h-.69,.36,.23,c.bulb]],12);
  }

  function castingBed(b, w, d, h, main, lift, c) {
    const n = main ? 7 : 2, span = w*.94/n, drop = main ? .95 : .55;
    b.slab(0, 0, -h+.01,-h-drop*.29,w*.96,d*.82,.15,c.dark,.04);
    b.slab(0, 0, -h-drop*.77,-h-drop,w*.88,d*.66,.15,c.metal,.05);
    for (let i = 0; i < n; i++) {
      const x = (i-(n-1)/2)*span;
      for (const side of [-1,1])
        b.bar([x+side*span*.41,-h,d*.28],[x,-h-drop*.81,d*.28],.070,c.worn,5);
      b.fascia(x, -h-drop*.46,d*.27,span*.43,drop*.33,.045,c.accent);
      for (let k = -1; k <= 1; k++)
        b.fascia(x+k*span*.13, -h-drop*.46,d*.28,span*.043,drop*.34,.013,c.ink,.24);
    }
    if (lift)
      b.lathe(0,0,[[-h-.20,.71,.48,c.worn],[-h-.50,.62,.42,c.trim],[-h-.67,.45,.35,c.ink]],12);
  }

  function relayKeel(b, w, d, h, main, lift, c) {
    const n = main ? 8 : 2, span = w*.90/n;
    b.slab(0, 0, -h+.03,-h-.25,w*.93,d*.85,.22,c.pale,.11);
    for (let i=0; i<n; i++) {
      const x=(i-(n-1)/2)*span, depth=main ? .78+.23*(i%3) : .49;
      b.slab(x,0,-h-.17,-h-.40,span*.81,d*.69,.16,c.dark,.07);
      b.tri([x-span*.35,-h-.30,d*.30],[x+span*.33,-h-.30,d*.30],
          [x+span*.11,-h-depth,d*.21],c.accent);
      b.tri([x+span*.33,-h-.30,d*.30],[x+span*.28,-h-.31,-d*.21],
          [x+span*.11,-h-depth,d*.21],c.worn);
      b.fascia(x,-h-.27,d*.35,span*.55,.068,.025,c.trim);
    }
    if (lift)
      for (const x of [-w*.31,w*.31])
        b.bar([x,-h,-.40],[x,-h-.38,-.96],.095,c.metal,8);
  }

  const keels = {
    skyport: skyKeel,
    neon_alley: neonKeel,
    junk_fields: scrapKeel,
    blossom_core: gardenKeel,
    tideglass_station: pressureHull,
    cinder_foundry: castingBed,
    aurora_relay: relayKeel,
    reactor_ring: reactorKeel
  };

  // Like the high-altitude gardens in the poster, a few planted pockets have
  // grown around the machinery. Roots and stalks sit along the rear edge.
  function organic(colour) {
    return Object.assign(new THREE.Color(colour),{metalness:0,roughnessOffset:.18});
  }
  function planter(b, x, z, size, blossom, seed, c) {
    const soil = organic(blossom ? '#728d7c' : '#667f53');
    const leafShade = organic(blossom ? '#77a790' : '#749e68');
    const leafLight = organic(blossom ? '#a0c9a9' : '#bfd593');
    const petal = organic(c.trim);
    b.slab(x, z, 0.036, -0.015, size, 0.23, 0.08, soil, 0.01, 0.014);
    for (let i = 0; i < 13; i++) {
      const a = i * 2.399 + seed, u = x + Math.sin(a * 1.83) * size * 0.43;
      const v = z + Math.cos(a) * 0.10, h = 0.11 + 0.13 * (0.5 + 0.5 * Math.sin(i * 4.05 + seed));
      const dx = Math.cos(a) * h * 0.7, dz = Math.sin(a) * h * 0.53;
      const top = [u + dx, h + 0.04, v + dz], middle = [u + dx * 0.23, h * 0.57, v + dz * 0.2];
      b.tri([u, 0.034, v], [middle[0] - 0.06, middle[1], middle[2]], top, leafShade);
      b.tri([u, 0.034, v], top, [middle[0] + 0.061, middle[1], middle[2] + 0.012], leafLight);
      if (blossom && i % 3 === 0) {
        const [tx, ty, tz] = top, r = 0.063;
        b.face(
            [
              [tx - r, ty, tz], [tx - r * 0.34, ty - r * 0.72, tz + 0.03], [tx + r * 0.8, ty - r * 0.19, tz],
              [tx + r * 0.68, ty + r * 0.50, tz + 0.012], [tx - r * 0.14, ty + r, tz]
            ],
            petal);
      }
    }
  }

  function details(b, id, w, d, h, main, index, c) {
    if (id === 'skyport' || id === 'blossom_core') {
      const count = main ? 4 : 1;
      for (let i = 0; i < count; i++) {
        const t = main ? [0.10, 0.36, 0.66, 0.89][i] : (index % 2 ? 0.24 : 0.77);
        planter(b, (t - 0.5) * w, -d * 0.41, Math.min(w * 0.16, 1.85), id === 'blossom_core', index * 1.47 + i, c);
      }
    }
    if (id === 'neon_alley' || id === 'junk_fields') {
      const wire = c.ink.clone().lerp(c.trim, 0.13), z = d * 0.35;
      const count = main ? 3 : 1;
      for (let i = 0; i < count; i++) {
        const centre = (i - (count - 1) / 2) * (w / count) * 0.88 + w * (index % 2 ? 0.05 : -0.04);
        const half = Math.min(main ? 2.1 : 0.96, w * 0.22),
              y = -h - (id === 'neon_alley' ? (main ? 0.89 : 0.36) : 0.36);
        let p = [centre - half, y, z];
        for (let j = 1; j <= 5; j++) {
          const f = j / 5, q = [
            centre - half + half * 2 * f, y - Math.sin(Math.PI * f) * (main ? 0.47 : 0.26),
            z - 0.14 * Math.sin(Math.PI * f)
          ];
          b.bar(p, q, main ? 0.029 : 0.022, wire, 5);
          p = q;
        }
      }
    }
  }

  function makeDeck(id, rect, index, moving, c, material) {
    const b = new Builder(), w = rect[2] / 100, main = index === 0;
    const d = main ? 2.90 : 1.34, h = main ? 0.58 : 0.33;
    deckSkin(b, id, w, d, h, main, moving, c);
    (keels[id] || skyKeel)(b, w, d, h, main, moving, c);
    details(b, id, w, d, h, main, index, c);
    const mesh = b.mesh(material);
    mesh.name = 'collision-deck-' + index;
    return mesh;
  }

  function traffic(root, material, c) {
    // A distant commuter skiff. Atmospheric colour and small scale keep it distinct
    // from an actionable stage object. It crosses behind the upper platforms.
    const b = new Builder();
    const hull = c.deck.clone().lerp(new THREE.Color('#93c1cf'), 0.49);
    const glass = c.dark.clone().lerp(new THREE.Color('#9bbec9'), 0.45);
    b.slab(0, 0, 0.14, -0.13, 2.60, 0.72, 0.32, hull, 0.09);
    b.slab(0.22, -0.04, 0.29, 0.11, 1.38, 0.50, 0.17, glass, 0.04);
    b.tri([-0.66, 0.0, 0], [-1.08, 0.085, 0.90], [0.22, -0.02, 0.24], hull);
    b.tri([-1.02, 0.02, -0.08], [-1.15, 0.51, -0.13], [-0.63, 0.12, -0.12], hull);
    b.fascia(-1.05, -0.03, 0.34, 0.29, 0.09, 0.035, c.accent);
    const skiff = b.mesh(material);
    skiff.name = 'commuter-skiff';
    skiff.scale.setScalar(0.83);
    root.add(skiff);
    return time => {
      skiff.position.set(((time * 0.84 + 9) % 45) - 22.5, 7.8 + Math.sin(time * 0.48) * 0.14, -13);
      skiff.rotation.z = Math.sin(time * 0.19) * 0.035;
    };
  }

  function petals(root, material, c) {
    const b = new Builder();
    const pink = organic(c.trim).lerp(c.pale, 0.28);
    b.tri([-0.07, 0, 0], [0.03, 0.08, 0.022], [0.115, 0.015, 0], pink);
    b.tri([-0.07, 0, 0], [0.115, 0.015, 0], [0.016, -0.052, 0.01], organic(c.pale));
    const shape = b.mesh(material);
    const batch = new THREE.InstancedMesh(shape.geometry, material, 23);
    batch.name = 'blossom-drift';
    batch.frustumCulled = false;
    batch.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const previous = new THREE.InstancedBufferAttribute(new Float32Array(batch.count*16), 16);
    previous.setUsage(THREE.DynamicDrawUsage);
    batch.geometry.setAttribute('previousInstance', previous);
    root.add(batch);
    const pose = new THREE.Object3D();
    return time => {
      previous.array.set(batch.instanceMatrix.array);
      previous.needsUpdate = true;
      for (let i = 0; i < batch.count; i++) {
        const beat = time * (0.64 + (i % 5) * 0.07) + i * 4.73;
        pose.position.set(
            ((i * 7.7 + time * (0.45 + i % 3 * 0.08)) % 33) - 16.5,
            9.8 - ((i * 2.91 + time * 0.33) % 11.1) + Math.sin(beat) * 0.19, -2.2 - (i % 6) * 0.72);
        pose.rotation.set(Math.cos(beat) * 0.9, beat * 0.35, Math.sin(beat * 0.73) * 1.4);
        pose.scale.setScalar(0.46 + (i % 4) * 0.13);
        pose.updateMatrix();
        batch.setMatrixAt(i, pose.matrix);
      }
      batch.instanceMatrix.needsUpdate = true;
    };
  }

  function suspendedLoad(root, material, c) {
    // Salvage-yard magnetic crane, outside the fighting lane.
    const b = new Builder();
    const steel = c.metal.clone().lerp(new THREE.Color('#a2a6a1'), 0.44);
    const orange = c.trim.clone().lerp(new THREE.Color('#b8a680'), 0.42);
    b.bar([0, 0, 0], [0, -2.80, 0], 0.034, steel, 5);
    b.lathe(
        0, 0,
        [
          [-2.64, 0.22, 0.19, steel], [-2.77, 0.23, 0.20, steel], [-2.88, 0.39, 0.27, orange],
          [-3.00, 0.49, 0.34, steel]
        ],
        10);
    b.slab(0, 0, -3.00, -3.47, 1.08, 0.83, 0.12, c.worn, 0.04);
    b.slab(-0.04, 0, -3.45, -3.57, 1.24, 0.68, 0.04, steel, 0.045);
    const load = b.mesh(material);
    load.name = 'salvage-magnet';
    load.position.set(-13.6, 11.2, -12.5);
    root.add(load);
    return time => {
      load.rotation.z = Math.sin(time * 0.47) * 0.075;
      load.position.y = 11.2 + Math.sin(time * 0.20) * 0.31;
    };
  }

  function roadSignal(root, material, c) {
    // Sign-cab traffic moves horizontally on a route deep in the city.
    const b = new Builder(), tint = c.deck.clone().lerp(c.dark, 0.21);
    b.slab(0, 0, 0.21, -0.17, 1.16, 0.53, 0.2, tint, 0.045);
    b.fascia(0, 0.06, 0.27, 0.68, 0.11, 0.035, c.trim);
    b.slab(0.34, 0, 0.29, 0.16, 0.32, 0.28, 0.06, c.accent);
    const shape = b.mesh(material);
    shape.name = 'night-cab';
    root.add(shape);
    return time => {
      shape.position.set(18 - ((time * 1.24 + 5) % 37), 8.5 + 0.09 * Math.sin(time * 1.1), -16);
    };
  }

  function ringLights(root, material, c) {
    // The three maintenance beacons orbit the reactor deep behind the decks.
    const b = new Builder(), paint = c.metal.clone().lerp(new THREE.Color('#6f9ca8'), 0.60);
    const r = 7.10;
    for (let i = 0; i < 3; i++) {
      const a = i * TAU / 3;
      const path = (angle, rad) => [Math.cos(angle) * rad, Math.sin(angle) * rad, 0];
      for (let j = 0; j < 4; j++) {
        const start = a + 0.034 * j;
        b.quad(
            path(start, r - 0.055), path(start, r + 0.055), path(start + 0.026, r + 0.055),
            path(start + 0.026, r - 0.055), j === 0 ? c.accent : paint, true);
      }
    }
    const beacons = b.mesh(material);
    beacons.name = 'reactor-beacons';
    root.add(beacons);
    beacons.position.set(0, 3.75, -14.5);
    return time => {
      beacons.rotation.z = time * 0.062;
    };
  }

  function surveySub(root, material, c) {
    const b = new Builder();
    b.slab(0,0,.28,-.28,2.85,.71,.28,c.trim,.13,.11);
    b.slab(.12,0,.43,.18,1.3,.57,.18,c.pale,.09);
    for (let j=-1; j<=1; j++)
      b.fascia(j*.43,.05,.33,.28,.19,.07,c.dark);
    b.bar([-1.32,0,0],[-1.57,0,0],.12,c.metal);
    b.tri([-1.50,.02,.03],[-1.52,.51,0],[-1.30,.06,.02],c.accent);
    b.tri([-1.50,-.02,.03],[-1.42,-.46,0],[-1.27,-.02,.02],c.accent);
    const sub=b.mesh(material);
    sub.name='survey-submersible';
    root.add(sub);
    return t => {
      sub.position.set(((t*.61+12)%43)-21.5,6.8+.38*Math.sin(t*.31),-11);
      sub.rotation.z=.046*Math.cos(t*.31);
    };
  }
  function furnacePiston(root, material, c) {
    const b = new Builder();
    b.lathe(0,0,[[1,.31,.28,c.pale],[.91,.31,.28,c.trim],[.89,.27,.24,c.dark],
      [.34,.27,.24,c.metal],[.33,.41,.32,c.ink],[0,.41,.32,c.worn]],12);
    const rod=b.mesh(material);
    rod.name='casting-piston';
    rod.position.set(0,.02,-.44);
    root.add(rod);
    const vents=[];
    for (let i=0;i<3;i++) {
      const sparks=new Builder();
      for (let j=0;j<6;j++) {
        const x=(j%3-1)*.48+.15*Math.sin(i+j), y=j*.49;
        sparks.tri([x,y,0],[x+.035,y+.19,0],[x+.08,y+.06,0],j%2 ? c.trim : c.accent,true);
      }
      const vent=sparks.mesh(material);
      root.add(vent);
      vents.push(vent);
    }
    return (t,rects) => {
      rod.scale.y=Math.max(.12,-rects[5][1]/100-.84);
      vents.forEach((vent,i) => vent.position.set(-7+i*7+.27*Math.sin(t*.6+i),((t*.75+i*.81)%3.3)-1.8,-5-i*.4));
    };
  }
  function relayCable(root, material, c) {
    const b=new Builder(), z=-1.02;
    for (const dz of [0,-.12])
      b.bar([-4.07,1.98,z+dz],[4.07,4.69,z+dz],.034,c.ink,6);
    for(const side of [-1,1]) {
      const x=side*4.07, y=side<0 ? 1.98 : 4.69;
      b.bar([x,y-.57,z],[x,y+.05,z],.07,c.worn);
      b.lathe(x,z,[[y+.14,.095,.09,c.trim],[y,.095,.09,c.pale]],8);
    }
    const cable=b.mesh(material);
    cable.name='diagonal-haul-cable';
    root.add(cable);
    const carriage=new Builder();
    carriage.slab(0,0,.07,-.12,.68,.30,.05,c.trim);
    const wheel=carriage.mesh(material);
    wheel.name='relay-carriage';
    root.add(wheel);
    return (t,rects) => {
      const r=rects[5];
      wheel.position.set((r[0]+r[2]/2)/100,-r[1]/100-.28,z);
    };
  }

  const scenery = {
    skyport: traffic,
    neon_alley: roadSignal,
    junk_fields: suspendedLoad,
    blossom_core: petals,
    tideglass_station: surveySub,
    cinder_foundry: furnacePiston,
    aurora_relay: relayCable,
    reactor_ring: ringLights
  };

  // Backlit rain, bubbles, sparks and snow. One draw, with the entire
  // particle volume behind the fight. The shader animates a static seed buffer.
  const drift = {
    neon_alley:        [180,0xb0d4ff,-7.3,.215,.22,1],
    tideglass_station: [92,0xa8faff,.72,.108,.29,2],
    cinder_foundry:    [118,0xffb350,1.10,.055,.69,3],
    aurora_relay:      [155,0xd1f8ff,-.56,.067,.51,0]
  };
  function atmosphere(root,id) {
    if (!drift[id]) return null;
    const [count,colour,speed,diameter,opacity,kind] = drift[id];
    const geometry = new THREE.BufferGeometry(), points = [];
    for (let i=0; i<count; i++)
      points.push((i*.75487766)%1, (i*.56984029)%1, (i*.324718)%1);
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(points,3));
    const material = MechLighting.effect({
      name:'Airborne light', transparent:true,depthWrite:false,
      uniforms:{tint:{value:new THREE.Color(colour)},drift:{value:new THREE.Vector4(speed,diameter,opacity,kind)}},
      vertexShader:`
        uniform float clockTime,pixelSize;
        uniform vec2 jitter;
        uniform vec4 drift;
        varying float strength;
        void main(){
          float t = clockTime*(.6+.8*position.z);
          float y = fract(position.y+drift.x*t/18.);
          bool rain = drift.w==1.;
          float x = (position.x-.5)*36. + (rain ? .23*(y-.5)*18. : .59*sin(t*.86+position.y*120.));
          vec3 p = vec3(x,y*18.-6.,-4.-position.z*10.);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p,1.);
          gl_Position.xy -= jitter*2.*gl_Position.w;
          float size = drift.y*(1.1-position.z*.65)/pixelSize;
          gl_PointSize = clamp(size,1.5,32.);
          strength = drift.z*smoothstep(0.,.11,min(y,1.-y))*min(1.,size/1.5);
        }`,
      fragmentShader:`
        uniform vec3 tint;
        uniform vec4 drift;
        varying float strength;
        void main() {
          vec2 p = 2.*gl_PointCoord-1.;
          float r = length(p);
          float mask = 1.-smoothstep(.08,1.,r);
          if (drift.w==1.) mask = max(0.,1.-abs(p.x+.23*p.y)*8.)*(1.-abs(p.y));
          if (drift.w==2.) mask = (1.-smoothstep(.0,.26,abs(r-.67)))*(.6-.43*p.y);
          if (mask<.01) discard;
          emitEffect(tint*(drift.w==3. ? 2.4 : 1.),strength*mask);
        }`
    });
    const motes = new THREE.Points(geometry,material);
    motes.name = 'Backlit particles';
    motes.frustumCulled = false;
    motes.renderOrder = -1;
    root.add(motes);
    return motes;
  }

  // The preview plinth is one static batch. Turned rings, milled slots,
  // calibration marks and edge lamps share the deck's world-space lighting.
  function turntable() {
    const b = new Builder();
    function finish(value, roughnessOffset, emission = 0) {
      return Object.assign(new THREE.Color(value),{roughnessOffset,emission});
    }
    const base = finish(0x17273a,.21), groove = finish(0x0a1424,.31), rim = finish(0x7693a8,-.08);
    const top = finish(0x2c4961,-.05), alloy = finish(0x38536b,.02), white = finish(0xbcd8e2,.03);
    top.receivesReflection = alloy.receivesReflection = true;
    const light = finish(0x43e7fc,0,.92), warm = finish(0xffb832,0,.8);
    b.lathe(0,0, [
      [-.012,.815,.815,top],[-.019,.832,.832,rim],[-.024,.833,.833,groove],
      [-.022,.858,.858,groove],[-.014,.866,.866,alloy],[-.014,.928,.928,alloy],
      [-.022,.936,.936,rim],[-.027,.945,.945,groove],[-.028,.978,.978,rim],
      [-.043,.996,.996,rim],[-.067,.996,.996,base],[-.075,.985,.985,rim],
      [-.081,.964,.964,groove],[-.117,.964,.964,groove],[-.12,.978,.978,alloy],
      [-.14,.978,.978,base],[-.159,.945,.945,alloy],[-.166,.928,.928,groove]
    ],96);
    const polar = (a,y,r) => [Math.sin(a)*r,y,Math.cos(a)*r];
    for (let i=0;i<96;i++) {
      const a = i*TAU/96, end = a+TAU/96, major = i%8===0;
      const mark = major ? warm : i%2===0 ? white : rim;
      const d = major ? .016 : .0045;
      const inner = major ? .697 : i%2===0 ? .754 : .778;
      b.quad(polar(a-d,-.010,.796),polar(a+d,-.010,.796),
          polar(a+d,-.010,inner),polar(a-d,-.010,inner),mark);
      if (i%8!==0) {
        b.quad(polar(a,-.012,.913),polar(end,-.012,.913),polar(end,-.012,.881),polar(a,-.012,.881),light);
        b.quad(polar(a,-.088,.967),polar(a,-.11,.967),polar(end,-.11,.967),polar(end,-.088,.967),
            i%8===4 ? white : light);
      }
      if (major) {
        const center = a + Math.PI/96;
        b.quad(polar(center-.065,-.06,1.),polar(center-.07,-.133,.99),
            polar(center+.07,-.133,.99),polar(center+.065,-.06,1.),base);
        b.quad(polar(center-.019,-.074,1.001),polar(center-.019,-.115,1.),
            polar(center+.019,-.115,1.),polar(center+.019,-.074,1.001),warm);
      }
    }
    const part = b.mesh(MechLighting.solid('stand'));
    part.name = 'Hangar turntable';
    return part;
  }

  function create(scene, stageId, stageData) {
    const material = MechLighting.solid('arena'), lift = MechLighting.solid('lift');
    const root = new THREE.Group();
    root.name = 'Arena / ' + stageId;
    const colour = palette(stageId, stageData);
    const rects = stageData.platforms;
    const decks =
        rects.map((rect, i) => makeDeck(stageId, rect, i, i === stageData.moving_index, colour, i ? lift : material));
    root.add(...decks);
    const animate = (scenery[stageId] || traffic)(root, material, colour);
    const air = atmosphere(root,stageId);
    scene.add(root);
    function update(time, platforms = rects) {
      for (let i = 0; i < decks.length; i++) {
        const rect = platforms[i];
        decks[i].position.set((rect[0] + rect[2] / 2) / 100, -rect[1] / 100, 0);
      }
      animate(time, platforms);
      if (air) air.visible = !MechLighting.uniforms.directOutput.value;
    }
    update(0);
    return {
      update,
      dispose() {
        root.removeFromParent();
        root.traverse(obj => {
          if (obj.geometry)
            obj.geometry.dispose();
          if (obj.isInstancedMesh)
            obj.dispose();
        });
        material.dispose();
        lift.dispose();
        air?.material.dispose();
      }
    };
  }

  window.MechArenas = {create, turntable};
})();

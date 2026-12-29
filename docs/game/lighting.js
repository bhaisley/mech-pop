/* Linear light shared by the hangar, every arena, and all interchangeable parts.
   Scene units are metres. The environment atlas is baked by tools/bake_render_maps.py. */
(() => {
  'use strict';
  const T = THREE;
  const uniform = value => ({value});
  const v3 = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
  const uniforms = {
    probe: uniform(null), enamelMap: uniform(null), alloyMap: uniform(null), deckMap: uniform(null),
    keyDirection: uniform(v3()), keyRadiance: uniform(new T.Color()), airColour: uniform(new T.Color()),
    edgeRadiance: uniform(new T.Color()), haze: uniform(0), exposure: uniform(1),
    atmosphereMap: uniform(null), water: uniform(false), heat: uniform(false),
    shadowMapDepth: uniform(null), shadowVP: uniform(new T.Matrix4()), shadowParams: uniform(v3()),
    reflectedScene: uniform(null), reflectionVP: uniform(new T.Matrix4()), reflectionParams: uniform(v3()),
    flashes: uniform(Array.from({length: 4}, () => new T.Vector4())),
    flashColour: uniform(Array.from({length: 4}, () => new T.Color())),
    feet: uniform(Array.from({length: 8}, () => new T.Vector4(0, -80, 0, 0))),
    jitter: uniform(new T.Vector2()), pixelSize: uniform(.003), isMirror: uniform(false),
    hangar: uniform(true), directOutput: uniform(true), clockTime: uniform(0)
  };

  // The view owns the actual GL context. Geometry is also constructible without it.
  let hdr = false, renderCamera = null, frame = 0, cut = true;
  const past = new WeakMap(), previousVP = new T.Matrix4(), worldToClip = new T.Matrix4();
  const shadowLayer = 1, reflectionLayer = 2;
  function physical(mesh, reflect = true) {
    mesh.layers.enable(shadowLayer);
    if (reflect)
      mesh.layers.enable(reflectionLayer);
    return mesh;
  }
  function begin(camera, discontinuity) {
    renderCamera = camera;
    frame++;
    cut = discontinuity;
    previousVP.copy(worldToClip);
    worldToClip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  }
  // Per-mesh history is important for independently articulated fists, loose gear
  // and moving platforms. Rendering the reflection never advances that history.
  function motionFor(renderer, scene, camera, geometry, mesh) {
    if (camera !== renderCamera || !hdr)
      return;
    let history = past.get(mesh);
    if (!history) {
      history = {world: new T.Matrix4(), frame: -2, facing: 0};
      past.set(mesh, history);
    }
    const world = mesh.matrixWorld, facing = Math.sign(world.determinant());
    const valid = !cut && history.frame === frame - 1 && history.facing === facing;
    const u = this.uniforms;
    u.previousValid.value = valid;
    if (valid)
      u.previousClip.value.multiplyMatrices(previousVP, history.world);
    else
      u.previousClip.value.multiplyMatrices(worldToClip, world);
    history.frame = frame;
    history.facing = facing;
    history.world.copy(world);
    this.uniformsNeedUpdate = true;
  }

  // ACES fitted RRT/ODT in linear sRGB, including the input/output transforms.
  // Use the same response on the direct compatibility path and in the final pass.
  const display = `
    vec3 film(vec3 c) {
      const mat3 toACES = mat3(.59719,.07600,.02840, .35458,.90834,.13383, .04823,.01566,.83777);
      const mat3 fromACES = mat3(1.60475,-.10208,-.00327, -.53108,1.10813,-.07276, -.07367,-.00605,1.07602);
      vec3 x = toACES * max(c, vec3(0.0));
      vec3 a = x * (x + .0245786) - .000090537;
      vec3 b = x * (.983729 * x + .432951) + .238081;
      vec3 colour = fromACES * (a/b);
      float y = dot(colour,vec3(.2126,.7152,.0722));
      return clamp(mix(vec3(y),colour,1.14), 0.0, 1.0);
    }
    vec3 encodeSRGB(vec3 c) {
      return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0/2.4)) - .055, step(.0031308, c));
    }`;

  const motionVertex = `
    #ifdef MOTION_BUFFER
      uniform mat4 previousClip;
      uniform bool previousValid;
      uniform vec2 jitter;
      varying vec3 transport;
      #ifdef USE_INSTANCING
        attribute mat4 previousInstance;
      #endif
    #endif
    void projectSurface(vec3 local) {
      vec4 p = vec4(local, 1.0);
      #ifdef USE_INSTANCING
        vec4 worldLocal = instanceMatrix * p;
      #else
        vec4 worldLocal = p;
      #endif
      gl_Position = projectionMatrix * modelViewMatrix * worldLocal;
      #ifdef MOTION_BUFFER
        #ifdef USE_INSTANCING
          p = previousInstance * p;
        #endif
        vec4 last = previousClip * p;
        vec2 velocity = .5 * (gl_Position.xy/gl_Position.w - last.xy/last.w) - jitter;
        bool valid = previousValid && max(abs(velocity.x), abs(velocity.y)) < .19;
        transport = valid ? vec3(velocity, .5+.5*last.z/last.w) : vec3(0.,0.,-1.);
      #endif
    }`;
  const output = `
    uniform bool directOutput, isMirror;
    uniform float exposure;
    #ifdef MOTION_BUFFER
      layout(location = 1) out highp vec4 motionDepth;
    #endif
    ${display}
    void emitPixel(vec3 light, float coverage, vec3 reprojection, float shutter) {
      if (directOutput) {
        gl_FragColor = vec4(encodeSRGB(film(light * exposure)), coverage);
      } else {
        gl_FragColor = vec4(light, isMirror ? gl_FragCoord.z : coverage);
      }
      #ifdef MOTION_BUFFER
        motionDepth = vec4(reprojection, shutter);
      #endif
    }`;

  const vertex = `
    ${motionVertex}
    varying vec3 point, localPoint, nLocal, nWorld, base;
    varying vec4 surface;
    #ifdef HULL
      varying vec4 profile;
    #endif
    #ifdef BATCH_PAINT
      attribute float emission;
      #ifdef HULL
        attribute vec4 coating;
      #else
        attribute vec3 finish;
      #endif
    #else
      uniform vec3 pigment;
      uniform float lamp;
    #endif
    uniform float layerBias;
    void main() {
      localPoint = position;
      vec4 p = vec4(position,1.);
      vec3 n = normal;
      #ifdef USE_INSTANCING
        p = instanceMatrix * p;
        n = mat3(instanceMatrix) * n;
      #endif
      point = (modelMatrix * p).xyz;
      nLocal = normal;
      nWorld = (vec4(normalMatrix * n, 0.) * viewMatrix).xyz;
      #ifdef BATCH_PAINT
        base = color;
        #ifdef HULL
          profile = coating;
          surface = vec4(0.,emission,0.,0.);
        #else
          surface = vec4(finish.x,emission,finish.yz);
        #endif
      #else
        base = pigment;
        profile = vec4(.42,.29,.43,.72);
        surface = vec4(0.,lamp,0.,0.);
      #endif
      projectSurface(position);
      // Give pass-through platforms their own depth range behind the actors.
      // Positions used for lighting, floor reflections and shadows are unchanged.
      gl_Position.z += layerBias*gl_Position.w;
      #ifdef MOTION_BUFFER
        if (transport.z>=0.) transport.z += layerBias*.5;
      #endif
    }`;

  const brdf = `
    const float PI = 3.14159265;
    uniform sampler2D probe, enamelMap, alloyMap, deckMap, atmosphereMap;
    uniform mat4 modelMatrix;
    uniform vec3 keyRadiance, keyDirection, edgeRadiance, airColour;
    uniform float haze, impact, clockTime;
    uniform bool water;
    uniform vec4 flashes[4], feet[8];
    uniform vec3 flashColour[4];
    varying vec3 point, localPoint, nLocal, nWorld, base;
    varying vec4 surface;
    #ifdef HULL
      varying vec4 profile;
    #endif
    #ifdef MOTION_BUFFER
      varying vec3 transport;
    #endif

    // GGX-prefiltered lat-long images. Each level has a replicated column
    // on either side of the azimuth seam. All channels hold 16 stops of light.
    vec2 latLong(vec3 d) {
      return vec2(.5 + atan(d.z,d.x + 1.e-7) / (2.0*PI), acos(clamp(d.y,-1.,1.)) / PI);
    }
    vec3 radiance(vec2 uv, float level) {
      float w = 512.0 * exp2(-level);
      vec2 at = vec2(1.0 + w*uv.x, 512.0 - w + clamp(w*.5*uv.y,.5,w*.5-.5));
      vec3 code = texture2D(probe, at/vec2(514.,504.)).rgb;
      return max(exp2(code*16.-11.) - 1./2048., vec3(0.));
    }
    vec3 environment(vec3 direction, float rough) {
      vec2 uv = latLong(direction);
      float level = rough < .16 ? rough/.16 : rough < .30 ? 1.+(rough-.16)/.14 :
        rough < .46 ? 2.+(rough-.30)/.16 : rough < .68 ? 3.+(rough-.46)/.22 : 4.+(rough-.68)/.32;
      return mix(radiance(uv,floor(level)), radiance(uv,min(5.,floor(level)+1.)), fract(level));
    }

    // Integrate the visibility and Fresnel terms of the environment BRDF.
    vec3 envBRDF(vec3 f0, float rough, float nv) {
      vec4 r = rough*vec4(-1.,-.0275,-.572,.022) + vec4(1.,.0425,1.04,-.04);
      float a004 = min(r.x*r.x, exp2(-9.28*nv))*r.x+r.y;
      vec2 ab = vec2(-1.04,1.04)*a004 + r.zw;
      return clamp(f0*ab.x + ab.y, 0., 1.);
    }
    float pow5(float x) { float y = x*x; return y*y*x; }
    vec3 directGGX(vec3 n, vec3 v, vec3 l, vec3 albedo, vec3 f0, float rough) {
      float nl = max(dot(n,l),0.);
      if (nl <= 0.) return vec3(0.);
      vec3 h = normalize(v+l);
      float nh = max(dot(n,h),0.), nv = max(dot(n,v),.001);
      float a = max(.025, rough*rough), a2 = a*a;
      float den = nh*nh*(a2-1.) + 1.;
      float D = a2 / (PI*den*den);
      float gv = nl*sqrt(nv*nv*(1.-a2)+a2);
      float gl = nv*sqrt(nl*nl*(1.-a2)+a2);
      vec3 F = f0 + (1.-f0)*pow5(1.-max(dot(v,h),0.));
      return nl * (albedo*(1.-F)/PI + D*F*.5/max(gv+gl,.0001));
    }

    // Object-space triplanar mapping keeps the stamped and extruded parts
    // registered as they detach, tumble, and lock onto a different chassis.
    vec4 finishMap(sampler2D tile, vec3 p, vec3 n) {
      vec3 weight = n*n; weight *= weight;
      weight /= max(.0001, weight.x+weight.y+weight.z);
      vec3 x = texture2D(tile,p.zy).rgb, y = texture2D(tile,p.xz).rgb, z = texture2D(tile,p.xy).rgb;
      vec3 gradient = weight.x * vec3(0.,x.g-.5,x.r-.5)
                    + weight.y * vec3(y.r-.5,0.,y.g-.5)
                    + weight.z * vec3(z.r-.5,z.g-.5,0.);
      return vec4(gradient*2., dot(vec3(x.b,y.b,z.b), weight));
    }`;

  const visibility = `
    uniform mat4 shadowVP, reflectionVP;
    uniform sampler2D shadowMapDepth, reflectedScene;
    uniform vec3 shadowParams, reflectionParams;
    float shadowAt(vec3 pos, vec3 normal, float nl) {
      if (shadowParams.x <= 0. || nl < .001) return 1.;
      vec3 world = pos + normal * shadowParams.y * (1.1 - .74*nl);
      vec3 q = (shadowVP * vec4(world,1.)).xyz*.5+.5;
      if (max(abs(q.x-.5),abs(q.y-.5)) > .498 || q.z < 0. || q.z > 1.) return 1.;
      float z = q.z - shadowParams.z;
      float blocked = 0., depth = 0.;
      vec2 texel = vec2(shadowParams.x);
      // A small blocker search tightens contact and opens the penumbra with height.
      vec2 dir = vec2(.73,.68);
      const mat2 turn = mat2(-.7374, .6755, -.6755, -.7374);
      for (int i=0; i<4; i++) {
        float d = texture2D(shadowMapDepth,q.xy+dir*texel*1.25).r;
        if (d < z) { blocked += 1.; depth += z-d; }
        dir = turn*dir;
      }
      float radius = clamp(1.15 + depth * 120./max(1.,blocked),1.15,4.);
      float amount = 0.;
      for (int i=0; i<12; i++) {
        vec2 off = dir * (radius*sqrt((float(i)+.5)/12.));
        amount += step(z, texture2D(shadowMapDepth, q.xy+texel*off).r);
        dir = turn*dir;
      }
      return amount/12.;
    }

    // One orthographic view from below serves every parallel deck, even when it
    // moves. Check reflected depth against the receiving plane before filtering.
    vec3 reflectDeck(vec3 probeLight, vec3 n, float rough) {
      if (reflectionParams.x <= 0. || n.y < .86) return probeLight;
      vec3 q = (reflectionVP * vec4(point,1.)).xyz*.5+.5;
      vec2 centre = q.xy + n.xz * (.006 + .012*rough);
      if (any(greaterThan(abs(centre-.5),vec2(.499)))) return probeLight;
      vec4 origin = texture2D(reflectedScene,centre);
      float reach = origin.a>.001 ? clamp((origin.a-q.z)*139.9,.0,2.) : 1.;
      vec2 scale = reflectionParams.xy * (.36 + rough*rough*(5.+reach*14.));
      vec3 sum = vec3(0.);
      float count = 0.;
      vec2 dir = vec2(.88,.476);
      for(int i=0; i<7; i++){
        vec2 offset = dir * sqrt(float(i)/6.) * scale;
        vec4 hit = texture2D(reflectedScene, centre + offset);
        float distance = hit.a-q.z;
        float valid = step(.001,hit.a) * step(-.00015,distance);
        sum += hit.rgb * valid;
        count += valid;
        dir = mat2(-.7374,.6755,-.6755,-.7374)*dir;
      }
      float strength = (1.-smoothstep(.3,.7,rough)) * smoothstep(.86,.98,n.y);
      return mix(probeLight, (sum + probeLight*(7.-count))/7., strength);
    }
    float contact() {
      float occlusion = 0.;
      for (int i=0; i<8; i++) {
        vec3 delta = point - feet[i].xyz;
        float h = max(0.,-delta.y);
        vec2 d = delta.xz / (vec2(.20,.28) + vec2(.46*h));
        // Tight sole contact and wider skylight occlusion from the leg.
        float shade = .69*exp2(-dot(d,d)*1.25 - 5.*h) + .31*exp2(-dot(d,d)*.28 - 2.7*h);
        occlusion = max(occlusion, shade*feet[i].w*step(delta.y,.045));
      }
      return 1.-.89*occlusion;
    }`;

  const fragment = `
    ${output}
    ${brdf}
    ${visibility}
    void main() {
      vec3 n = normalize(nWorld);
      if (!gl_FrontFacing) n = -n;
      vec3 v = vec3(viewMatrix[0][2],viewMatrix[1][2],viewMatrix[2][2]);
      float finish = surface.x, glow = surface.y;
      float rough, metal, coat, detail;
      vec4 texel;
      #ifdef HULL
        bool enamel = profile.w>.5;
        texel = enamel ? finishMap(enamelMap,localPoint*1.6,nLocal) : finishMap(alloyMap,localPoint*1.8,nLocal);
        detail = abs(profile.w*2.-1.);
        rough = profile.y + (texel.w-(enamel ? .31 : .39))*min(1.,detail*2.1);
        metal = profile.x;
        coat = profile.z;
      #else
        texel = finishMap(deckMap,localPoint*.50,nLocal);
        rough = texel.w + finish;
        metal = surface.z;
        detail = metal<.01 ? .27 : .53;
        coat = .08;
        #ifdef STAND
          rough = .29 + finish + (texel.w-.5)*.58;
          metal = .62;
          detail = .25;
          coat = .31;
        #endif
      #endif
      // Broaden subpixel highlights on highly curved or receding parts.
      float variance = 0.;
      #ifdef MOTION_BUFFER
        vec3 dx = dFdx(n), dy = dFdy(n);
        variance = min(.056,.13*max(dot(dx,dx),dot(dy,dy)));
      #endif
      vec3 axisScale = vec3(length(modelMatrix[0].xyz),length(modelMatrix[1].xyz),length(modelMatrix[2].xyz));
      vec3 bump = mat3(modelMatrix) * (texel.xyz/max(axisScale,vec3(.00001)));
      n = normalize(n + (bump - n*dot(bump,n))*detail);
      float nv = clamp(dot(n,v),.001,1.), nl = max(0.,dot(n,keyDirection));
      rough = sqrt(clamp(rough*rough+variance,.024,.7744));
      vec3 f0 = mix(vec3(.04),base,metal), albedo = base * (1.-metal);
      vec3 reflected = reflect(-v,n);
      vec3 sky = environment(reflected,rough);
      float occlusion = 1.;
      #ifndef HULL
        if (surface.w>.5 && n.y > .86) {
          sky = reflectDeck(sky,n,rough);
          occlusion = contact();
        }
      #endif
      float key = shadowAt(point,n,nl);
      #ifndef HULL
        if (surface.w>.5 && n.y>.86) occlusion *= .86+.14*key;
      #endif
      vec3 DFG = envBRDF(f0,rough,nv);
      vec3 ambient = radiance(latLong(n),5.)*.83;
      #ifdef HULL
        // A broad neutral fill preserves team livery under coloured practicals.
        ambient += vec3(.108,.115,.128)*(.40+.60*nv);
      #endif
      vec3 rgb = (albedo * (1.-DFG) * ambient + sky * DFG) * occlusion;
      if (water) {
        // Project the refracted sunlight down the same rays as the shadow map.
        // Both the deck and a moving fighter cross the same bands of light.
        vec2 pool = .125*(point.xz - point.y*keyDirection.xz/keyDirection.y);
        float a = texture2D(atmosphereMap,pool+clockTime*vec2(.024,.016)).g;
        float b = texture2D(atmosphereMap,pool.yx*.87-clockTime*vec2(.017,.022)).g;
        key *= .69+.71*(a+b);
      }
      rgb += directGGX(n,v,keyDirection,albedo,f0,rough) * keyRadiance * key;
      #ifndef HULL
        // Thin petals and leaves transmit some light from behind the surface.
        if (metal<.01) rgb += albedo*keyRadiance*max(0.,-dot(n,keyDirection))*.18;
      #endif
      vec3 edge = normalize(vec3(-keyDirection.x,.38,-.65));
      rgb += directGGX(n,v,edge,albedo,f0,max(.29,rough)) * edgeRadiance;
      if (coat>.001) {
        float fresnel = coat * (.04 + .96*pow5(1.-nv));
        float coatRough = sqrt(.028+variance);
        vec3 spec = environment(reflected,coatRough);
        rgb = mix(rgb,spec,fresnel);
        rgb += coat * key * directGGX(n,v,keyDirection,vec3(0.),vec3(.04),max(.19,coatRough)) * keyRadiance;
      }
      for (int i=0; i<4; i++) {
        if (flashes[i].w <= 0.) continue;
        vec3 d = flashes[i].xyz-point;
        float dist2 = max(dot(d,d),.02);
        float falloff = max(0.,1.-dist2*.065);
        if (falloff>0.) rgb += flashColour[i] * (flashes[i].w*falloff*falloff/(.20+dist2)) *
            directGGX(n,v,d*inversesqrt(dist2),albedo,f0,max(.33,rough));
      }
      // Keep coloured optics distinct from their white lamp cores under ACES.
      #ifdef HULL
        vec3 light = base * mix(1.28,3.4,smoothstep(.77,1.,min(base.r,min(base.g,base.b))));
      #else
        vec3 light = base * 2.75;
      #endif
      rgb = mix(rgb,light + .12*rgb,glow);
      // A short hot rim keeps the pilot's original colour visible at contact.
      rgb += impact*(vec3(1.85,1.24,.7)*(.32+1.2*(1.-nv)) + .45*base);
      float fog = 1.-exp(-haze*max(0.,-point.z-.25));
      rgb = mix(rgb,airColour,fog);
      vec3 motion = vec3(0.);
      #ifdef MOTION_BUFFER
        motion = transport;
      #endif
      emitPixel(rgb,1.,motion,1.);
    }`;

  function shader(options, moving = false) {
    const material = new T.ShaderMaterial(options);
    material.onBeforeCompile = program => {
      if (hdr) program.defines = {...program.defines, MOTION_BUFFER:1};
    };
    if (moving) {
      material.uniforms.previousClip = uniform(new T.Matrix4());
      material.uniforms.previousValid = uniform(false);
      material.onBeforeRender = motionFor;
    }
    return material;
  }
  function solid(kind, colour = 0xffffff, lamp = 0) {
    const batched = kind !== 'prop';
    const defines = {};
    if (batched) defines.BATCH_PAINT = 1;
    if (kind === 'hull' || kind === 'prop') defines.HULL = 1;
    if (kind === 'stand') defines.STAND = 1;
    return shader({
      name: 'Finish / ' + kind, defines, vertexColors: batched,
      side: defines.HULL ? T.FrontSide : T.DoubleSide,
      uniforms: {...uniforms, pigment: uniform(new T.Color(colour)), lamp: uniform(lamp),
        layerBias: uniform(kind === 'lift' ? .036 : 0), impact: uniform(0)},
      vertexShader: vertex, fragmentShader: fragment
    }, true);
  }
  function outline() {
    return shader({
      name: 'Silhouette', side: T.BackSide,
      uniforms: {...uniforms},
      vertexShader: `${motionVertex}
        attribute vec3 inkNormal;
        uniform float pixelSize;
        void main() {
          projectSurface(position + inkNormal*clamp(pixelSize*1.25,.006,.015));
        }`,
      fragmentShader: `${output}
        #ifdef MOTION_BUFFER
          varying vec3 transport;
        #endif
        void main() {
          vec3 motion=vec3(0.);
          #ifdef MOTION_BUFFER
            motion=transport;
          #endif
          emitPixel(vec3(.037,.061,.106),1.,motion,1.);
        }`
    }, true);
  }
  function emissive(colour, intensity = 1.65, side = T.DoubleSide) {
    return shader({
      name: 'Emitter', side,
      uniforms: {...uniforms, tint: uniform(new T.Color(colour).multiplyScalar(intensity))},
      vertexShader: `${motionVertex}
        void main(){ projectSurface(position); }`,
      fragmentShader: `${output}
        uniform vec3 tint;
        #ifdef MOTION_BUFFER
          varying vec3 transport;
        #endif
        void main(){
          vec3 motion=vec3(0.);
          #ifdef MOTION_BUFFER
            motion=transport;
          #endif
          emitPixel(tint,1.,motion,.32);
        }`
    }, true);
  }
  // Alpha-blended slashes and impacts are authored light sources, with their
  // own timing. Mark covered pixels reactive so no trail survives its last tick.
  function effect(options) {
    return shader({...options, forceSinglePass: true,
      uniforms: {...uniforms,...options.uniforms},
      fragmentShader: output + `
        void emitEffect(vec3 light, float alpha) {
          emitPixel(light*1.85,alpha,vec3(0.,0.,-2.),alpha);
        }` + options.fragmentShader
    });
  }
  window.MechLighting = {solid, physical, outline, emissive, effect, shader, uniforms, begin, display, output,
    shadowLayer, reflectionLayer, setHDR(value) { hdr = value; }};
})();

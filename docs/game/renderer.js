/* One forward HDR pipeline for preview and play. All quality choices are local
   to presentation. Physics, the shared match clock and input run independently. */
(() => {
  'use strict';
  const T = THREE, lighting = MechLighting, u = lighting.uniforms;
  const {clamp} = T.MathUtils;
  // Direction toward the key, radiance, edge light, air colour, density, exposure,
  // and the direction and strength of scattering behind the platforms.
  const rigs = {
    hangar:            [[-.56,.94,.74],0xffefe2,3.1,0x84d6ff,3.8,0x93c4df,.056,1.29, .16,.06],
    skyport:           [[-.72,.93,.47],0xffebce,3.6,0xb5edff,2.6,0xaddefa,.065,1.24, .06,.10],
    neon_alley:        [[ .56,.91,.46],0xffb0dd,3.4,0x49edff,4.9,0x936ed6,.095,1.46, .87,.035],
    junk_fields:       [[-.73,.79,.55],0xffd2a1,3.55,0xa2ddf8,2.8,0xffc277,.078,1.3, .27,.09],
    blossom_core:      [[ .53,.90,.57],0xffe7f6,3.2,0x9cfff4,2.7,0xffceb7,.086,1.27, .81,.075],
    reactor_ring:      [[-.58,.92,.63],0xc9eaff,3.1,0x5bdeff,4.1,0x6999be,.097,1.46, .48,.034],
    tideglass_station: [[ .48,.96,.33],0xaffbf4,3.5,0x47d5ff,4.8,0x1dbfc8,.136,1.43, .67,.15],
    cinder_foundry:    [[-.84,.71,.60],0xffce98,4.1,0x95d6ff,4.6,0xf87a3b,.108,1.38, .12,.055],
    aurora_relay:      [[ .61,.88,.50],0xcedbff,3.2,0x76ffdc,4.5,0x6ba9ed,.080,1.41, .64,.044]
  };
  const modes = ['auto','high','balanced','light'];
  const backdrop = `
    ${lighting.output}
    varying vec2 screenUV;
    uniform sampler2D plate, atmosphereMap;
    uniform vec3 airColour, keyRadiance;
    uniform vec2 fit, pan, priorPan, rays;
    uniform float clockTime, haze;
    uniform bool hangar, water, heat;
    void main() {
      vec2 uv = (screenUV-.5)*fit + .5 + pan;
      float fall = (1.-screenUV.y);
      vec2 airUV = uv*vec2(1.85,1.23) + vec2(.011,-.009)*clockTime;
      vec3 air = texture2D(atmosphereMap,airUV).rgb;
      // Convection is confined to the foundry skyline behind the play surface.
      if (heat) {
        vec2 noise = texture2D(atmosphereMap,uv*vec2(3.,4.1)-vec2(0.,clockTime*.19)).br;
        uv += (noise-.5)*vec2(.0038,.0022)*smoothstep(.17,.90,fall);
      }
      // A slight focus falloff separates the hand-painted skyline from the play lane.
      vec3 paint = texture2D(plate, uv, hangar ? 2.0 : .98).rgb;
      vec3 c = max(vec3(.0),(paint-.035)/.965);
      vec3 light = (.32*c + .37*c*c) / max(vec3(.22),1.22-c);
      float mist = clamp(.009 + haze*(.13+.52*fall),0.,.14);
      light = mix(light,airColour,mist*(.7+.62*air.r));
      float angle = (screenUV.x - rays.x)/(.74 + fall);
      float t = clockTime*.12;
      float shafts = .54 + .18*sin(angle*62.+t) + .17*sin(angle*113.-t) + .11*cos(angle*221.+t);
      float height = smoothstep(.06,1.08,screenUV.y);
      float beam = texture2D(atmosphereMap,vec2(.72,1.87)*angle + vec2(t*.072,0.)).r;
      light += .61*rays.y * height * shafts * (.5+beam) * exp(-abs(angle)*1.5) * keyRadiance;
      if (water) light += airColour * (.14*air.g + .11*air.b*height);
      if (hangar) {
        vec3 blue = vec3(.055,.112,.204);
        float bay = 1.-smoothstep(.06,.64,length((screenUV-vec2(.72,.60))*vec2(1.,.81)));
        float reveal = smoothstep(.06,.91,screenUV.x+.16*screenUV.y);
        light = mix(blue,light*vec3(.57,.73,.85), .012+.54*reveal);
        light += vec3(.026,.084,.110)*bay;
        light = mix(vec3(.053,.083,.146),light,.05+.95*smoothstep(0.,.66,screenUV.y));
      }
      emitPixel(light/exposure,1.,vec3((priorPan-pan)/fit,1.),0.);
    }`;

  function solidPixel(red, green, blue) {
    const texture = new T.DataTexture(new Uint8Array([red,green,blue,255]),1,1);
    texture.needsUpdate = true;
    return texture;
  }
  const fallbackMap = solidPixel(128,128,110);
  const fallbackSky = solidPixel(157,160,165);
  const fallbackPlate = solidPixel(70,133,188);
  function create(renderer, scene, camera, reducedMotion) {
    const gl = renderer.getContext(), webgl2 = renderer.capabilities.isWebGL2;
    const hdr = webgl2 && gl.getParameter(gl.MAX_DRAW_BUFFERS) >= 2 &&
        Boolean(renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float'));
    const canShadow = webgl2 || renderer.extensions.has('WEBGL_depth_texture');
    lighting.setHDR(hdr);
    const touch = matchMedia('(pointer:coarse)').matches;
    let quality = 'auto', blur = true;
    try {
      const saved = localStorage.getItem('mechpop.graphics');
      if (modes.includes(saved)) quality = saved;
      blur = localStorage.getItem('mechpop.motionBlur') !== '0';
    } catch {
    }
    const levels = ['light','balanced','high'];
    let automatic = touch ? 1 : 2, level = -1, film = null, mirror = null, shadow = null;
    let width = 0, height = 0, pixelWidth = 0, pixelHeight = 0, invalid = true;
    let currentStage = '', currentProbe = '', lastTime = 0, stageTime = 0;
    let busy = 0, headroom = 0, settling = 1.5, slowFrames = 0, staticFrames = 0;
    let prepare = true;
    let recovery = 9;
    const mirrorCamera = new T.OrthographicCamera(), shadowCamera = new T.OrthographicCamera();
    const shadowMaterial = new T.MeshDepthMaterial({side:T.DoubleSide, colorWrite:false});
    shadowCamera.layers.set(lighting.shadowLayer);
    mirrorCamera.layers.set(lighting.reflectionLayer);
    const aim = new T.Vector3(), sunPosition = new T.Vector3(), spot = new T.Vector3();
    const lights = Array.from({length:4},()=>({life:0,energy:0,duration:0,position:new T.Vector3(),colour:new T.Color()}));
    function invalidate() {
      invalid = true;
      staticFrames = 0;
    }
    // The browser keeps the last composited canvas. Let temporal sampling
    // settle for two cycles, then stop submitting identical paused frames.
    function idle(still) {
      if (!still) staticFrames = 0;
      if (!still || invalid || ++staticFrames <= (film ? 16 : 1)) return false;
      lastTime = 0;
      return true;
    }
    const sky = lighting.shader({
      name: 'Atmosphere', depthTest: false, depthWrite: false,
      uniforms: {...u, plate:{value:fallbackPlate}, fit:{value:new T.Vector2(1,1)},
        pan:{value:new T.Vector2()}, priorPan:{value:new T.Vector2()}, rays:{value:new T.Vector2()}},
      vertexShader: `varying vec2 screenUV;
        void main() {screenUV=uv;gl_Position=vec4(position.xy,1.,1.);}`,
      fragmentShader: backdrop
    });
    const horizon = new T.Mesh(new T.PlaneGeometry(2,2), sky);
    horizon.frustumCulled = false;
    horizon.renderOrder = -10000;
    scene.add(horizon);

    const loader = new T.TextureLoader();
    // Retain just the selected image and one recently used alternative. Evicted
    // requests may finish after another selection, but cannot replace it.
    const pictures = new Map(), probes = new Map();
    function fetchMap(pool, id, isProbe) {
      const url = 'game/assets/' + (isProbe ? 'lighting/' : 'stages/') + id + '.webp';
      let texture = pool.get(id);
      if (texture) {
        pool.delete(id);
        pool.set(id,texture);
        if (texture.image) use(texture);
        return;
      }
      function use(image) {
        if (pool.get(id) !== image || id !== (isProbe ? currentProbe : currentStage)) return;
        (isProbe ? u.probe : sky.uniforms.plate).value = image;
        invalidate();
      }
      texture = loader.load(url,use,undefined,() => {
        if (pool.get(id) === texture) pool.delete(id);
        texture.dispose();
      });
      texture.name = id;
      if (isProbe || !webgl2) {
        texture.flipY = !isProbe;
        texture.generateMipmaps = false;
        texture.minFilter = T.LinearFilter;
      }
      pool.set(id,texture);
      if (pool.size>2) {
        const [stale, image] = pool.entries().next().value;
        image.dispose();
        pool.delete(stale);
      }
    }
    for (const finish of ['enamel','alloy','deck','atmosphere']) {
      const slot = u[finish+'Map'];
      slot.value = fallbackMap;
      const tile = loader.load('game/assets/lighting/'+finish+'.webp',image=>{
        slot.value = image;
        invalidate();
      },undefined,()=>tile.dispose());
      tile.name = finish;
      tile.wrapS = tile.wrapT = T.RepeatWrapping;
      tile.flipY = false;
      tile.anisotropy = Math.min(4,renderer.capabilities.getMaxAnisotropy());
    }
    function setScene(id, preview) {
      const probe = preview ? 'hangar' : id;
      if (currentStage===id && currentProbe===probe) return;
      currentStage = id;
      currentProbe = probe;
      const [direction,light,power,edge,strength,air,density,exposure,x,scatter] = rigs[probe];
      u.keyDirection.value.fromArray(direction).normalize();
      u.keyRadiance.value.set(light).multiplyScalar(power);
      u.edgeRadiance.value.set(edge).multiplyScalar(strength);
      u.airColour.value.set(air);
      u.haze.value = density;
      u.exposure.value = exposure;
      u.hangar.value = preview;
      u.heat.value = probe==='cinder_foundry';
      u.water.value = probe==='tideglass_station';
      sky.uniforms.rays.value.set(x,scatter);
      u.probe.value = fallbackSky;
      sky.uniforms.plate.value = fallbackPlate;
      fetchMap(probes,probe,true);
      fetchMap(pictures,id,false);
      invalidate();
    }
    function reset() {
      invalidate();
      prepare = true;
      lastTime = 0;
      settling = 1.5;
      headroom = busy = slowFrames = 0;
      for (const lamp of lights) lamp.life = 0;
    }
    function pulse(x,y,colour,energy,duration) {
      if (reducedMotion) return;
      let chosen = lights[0];
      for (const light of lights)
        if (light.life < chosen.life) chosen = light;
      chosen.life = chosen.duration = duration;
      chosen.position.set(x,y,.63);
      chosen.colour.set(colour);
      chosen.energy = energy;
    }
    function placeLights(units,shots,dt) {
      let index = 0;
      for (const actor of units) {
        if (!actor.root.visible) continue;
        for (const heel of actor.heels) {
          spot.set(0,0,.14).applyMatrix4(heel.matrixWorld);
          u.feet.value[index++].set(spot.x,spot.y,spot.z,1);
        }
      }
      while (index < 8) u.feet.value[index++].w = 0;
      index = 0;
      for (const light of lights) {
        light.life = Math.max(0,light.life-dt);
        if (light.life <= 0) continue;
        const power = light.energy * (light.life/light.duration)**2;
        u.flashes.value[index].copy(light.position).setW(power);
        u.flashColour.value[index++].copy(light.colour);
      }
      if (shots) {
        for (const shot of shots.values()) {
          if (index === 4) break;
          const colour = shot.userData.radiance;
          if (!colour) continue;
          const p = shot.position;
          u.flashes.value[index].set(p.x,p.y,p.z,.85);
          u.flashColour.value[index++].copy(colour);
        }
      }
      while (index<4) u.flashes.value[index++].w = 0;
    }

    function resize(w,h) {
      if (!w || !h) return;
      const selected = quality === 'auto' ? automatic : levels.indexOf(quality);
      const next = hdr ? selected : 0;
      const cap = (touch ? [780000,1450000,2300000] : [1050000,2073600,3900000])[next];
      const ratio = Math.min(devicePixelRatio || 1, [1,1.45,1.9][next], Math.sqrt(cap/(w*h)),
          renderer.capabilities.maxTextureSize / Math.max(w,h));
      const rw = Math.max(1, Math.round(w*ratio)), rh = Math.max(1, Math.round(h*ratio));
      if (w===width && h===height && level===next && rw===pixelWidth && rh===pixelHeight) return;
      width = w;
      height = h;
      level = next;
      pixelWidth = rw;
      pixelHeight = rh;
      renderer.setSize(rw,rh,false);
      if (level>0) {
        film ??= MechFilm.create(renderer);
        film.resize(rw,rh,level===2);
        mirror ??= new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType});
        const fraction = level===2 ? .52 : .34;
        mirror.setSize(Math.max(1,Math.round(rw*fraction)),Math.max(1,Math.round(rh*fraction)));
      } else {
        film?.dispose();
        mirror?.dispose();
        film = mirror = null;
      }
      u.directOutput.value = !film;
      prepare = true;
      if (canShadow) {
        const side = Math.min(renderer.capabilities.maxTextureSize, [512,1024,2048][level]);
        if (!shadow) {
          shadow = new T.WebGLRenderTarget(side,side,{minFilter:T.NearestFilter,magFilter:T.NearestFilter});
          shadow.depthTexture = new T.DepthTexture(side,side,T.UnsignedIntType);
        }
        shadow.setSize(side,side);
      }
      const aspect = w/h;
      sky.uniforms.fit.value.set(Math.min(1,aspect*9/16)*.955,Math.min(1,16/9/aspect)*.955);
      invalidate();
      document.dispatchEvent(new Event('graphicschange'));
    }
    // Adapt only after sustained pressure, with asymmetric thresholds so brief
    // hits and stage uploads cannot oscillate the render scale or reset history.
    function budget(dt) {
      if (quality !== 'auto' || !hdr || dt <= 0) return;
      slowFrames = dt>.065 ? slowFrames+1 : 0;
      dt = Math.min(.10,dt);
      if (settling > 0 && slowFrames<5) { settling -= dt; return; }
      busy = clamp(busy + (dt>.022 ? dt : -dt*.5),0,1.6);
      headroom = dt<.0195 ? headroom+dt : Math.max(0,headroom-.16);
      if ((busy > 1.4 || slowFrames>=5) && automatic>0) {
        automatic = slowFrames>=5 ? 0 : automatic-1;
        recovery = Math.min(90,recovery*1.5);
      } else if (headroom > recovery && automatic < (touch ? 1 : 2)) {
        automatic++;
      } else return;
      busy = headroom = slowFrames = 0;
      settling = 3;
      resize(width,height);
    }
    function updateShadow(center, isPreview) {
      if (!shadow) return;
      const extent = isPreview ? 1.93 : 15.7;
      const light = shadowCamera;
      light.left = light.bottom = -extent;
      light.right = light.top = extent;
      light.near = .1;
      light.far = isPreview ? 9 : 64;
      light.updateProjectionMatrix();
      sunPosition.set(isPreview ? center.x : 0,isPreview ? 1.22 : 3.1,0);
      light.position.copy(sunPosition).addScaledVector(u.keyDirection.value,isPreview ? 4.5 : 31);
      light.lookAt(sunPosition);
      light.updateMatrixWorld();
      u.shadowVP.value.multiplyMatrices(light.projectionMatrix,light.matrixWorldInverse);
      const scale = 2*extent/shadow.width;
      u.shadowParams.value.set(1/shadow.width,scale*1.25,scale*.37/(light.far-light.near));
      scene.overrideMaterial = shadowMaterial;
      renderer.setRenderTarget(shadow);
      renderer.render(scene,light);
      scene.overrideMaterial = null;
      u.shadowMapDepth.value = shadow.depthTexture;
    }
    function updateMirror(center) {
      u.reflectedScene.value = null;
      u.reflectionParams.value.set(0,0,0);
      if (!mirror) return;
      const lens = mirrorCamera;
      lens.left = camera.left;
      lens.right = camera.right;
      lens.bottom = camera.bottom;
      lens.top = camera.top;
      lens.near = camera.near;
      lens.far = camera.far;
      lens.updateProjectionMatrix();
      lens.position.copy(camera.position);
      lens.position.y = 2*center.y-camera.position.y;
      lens.lookAt(center);
      lens.updateMatrixWorld();
      u.reflectionVP.value.multiplyMatrices(lens.projectionMatrix,lens.matrixWorldInverse);
      u.isMirror.value = true;
      renderer.setRenderTarget(mirror);
      renderer.render(scene,lens);
      u.isMirror.value = false;
      u.reflectedScene.value = mirror.texture;
      u.reflectionParams.value.set(1/mirror.width,1/mirror.height,1);
    }
    function draw(time,dt,center,units,shots,paused) {
      if (gl.isContextLost()) return;
      const elapsed = (time-lastTime)/1000;
      if (lastTime && elapsed>.15) invalidate();
      lastTime = time;
      if (!paused) budget(elapsed);
      const freeze = reducedMotion || paused;
      if (!freeze) stageTime += dt;
      u.clockTime.value = stageTime;
      u.pixelSize.value = (camera.top-camera.bottom)/pixelHeight;
      const preview = u.hangar.value;
      // Queue hidden effects, pickups and projectiles in the same colour space
      // as the live pass, before a first hit has to pay for shader compilation.
      if (prepare && !preview && units.length) {
        renderer.setRenderTarget(mirror);
        renderer.compile(scene,camera);
        prepare = false;
      }
      const skyUniforms = sky.uniforms;
      skyUniforms.priorPan.value.copy(skyUniforms.pan.value);
      if (preview || reducedMotion) skyUniforms.pan.value.set(0,0);
      else skyUniforms.pan.value.set(clamp(center.x*.002,-.022,.022),clamp((center.y-3.)*.003,-.021,.021));
      // Update the animated hierarchy once, then reuse its world transforms
      // across the shadow, planar reflection, and main views.
      scene.updateMatrixWorld();
      scene.matrixWorldAutoUpdate = false;
      placeLights(units,shots,paused ? 0 : dt);
      lighting.begin(camera,invalid);
      updateShadow(preview ? units[0].root.position : center,preview);
      updateMirror(center);
      if (film) {
        film.capture(scene,camera,invalid);
        film.resolve(dt,blur && !paused,reducedMotion);
      } else {
        renderer.setRenderTarget(null);
        renderer.render(scene,camera);
      }
      scene.matrixWorldAutoUpdate = true;
      invalid = false;
    }
    function setReducedMotion(value) {
      reducedMotion = value;
      reset();
      document.dispatchEvent(new Event('graphicschange'));
    }
    function configure(mode, motionBlur) {
      if (modes.includes(mode)) quality = mode;
      blur = motionBlur;
      try {
        localStorage.setItem('mechpop.graphics',quality);
        localStorage.setItem('mechpop.motionBlur',blur ? '1' : '0');
      } catch {
      }
      resize(width,height);
      reset();
    }
    function stats() {
      return {quality, tier:levels[level], hdr, blur, reducedMotion, width:pixelWidth, height:pixelHeight,
        scene:currentStage, probe:u.probe.value?.name, shadows:shadow?.width || 0, mirror:mirror?.width || 0,
        temporal:Boolean(film)};
    }
    // Release Three's disposal listeners while they still belong to the old
    // context. Keep the CPU descriptors, texture images and simulation intact.
    // Three uploads those descriptors again on the first restored frame.
    function releaseGPU() {
      const resources = new Set([shadow,mirror,shadowMaterial,...probes.values(),...pictures.values(),
        fallbackMap,fallbackSky,fallbackPlate,u.enamelMap.value,u.alloyMap.value,u.deckMap.value,u.atmosphereMap.value]);
      scene.traverse(node=>{
        if (!node.isMesh && !node.isPoints) return;
        resources.add(node.geometry);
        resources.add(node.material);
        if (node.isInstancedMesh) resources.add(node);
      });
      film?.dispose();
      for (const resource of resources) resource?.dispose();
      reset();
    }
    renderer.domElement.addEventListener('webglcontextlost',releaseGPU);
    renderer.domElement.addEventListener('webglcontextrestored',reset);
    document.addEventListener('visibilitychange',reset);
    return {setScene,resize,draw,idle,invalidate,pulse,reset,configure,stats,setReducedMotion};
  }
  window.MechRenderer = {create};
})();

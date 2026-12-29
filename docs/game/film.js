/* WebGL 2 film passes. The live HUD and controls remain in display space.
   Only the reconstructed radiance is retained. Shutter and bloom are never fed back. */
(() => {
  'use strict';
  const T = THREE;
  const fullVertex = `
    varying vec2 at;
    void main() {
      at = position.xy*.5+.5;
      gl_Position = vec4(position.xy,0.,1.);
    }`;
  const common = `
    varying vec2 at;
    uniform vec2 texel;
    uniform sampler2D source, motion, depth;
    uniform float pixelWorld;
    float luma(vec3 x) { return dot(x,vec3(.2126,.7152,.0722)); }`;

  const reconstruct = common + `
    uniform bool validHistory, highQuality;
    uniform sampler2D previous;
    uniform vec2 rotation, jitter;

    // Express occlusion in world units, independent of zoom. Opposing sample
    // pairs cancel the slope of a flat receiving plane, including the deck.
    float horizon(vec2 offset, float z, float reach) {
      float a = (z - texture2D(depth, at + offset).r) * 139.9;
      float b = (z - texture2D(depth, at - offset).r) * 139.9;
      vec2 h = vec2(a,b);
      vec2 falloff = 1.-smoothstep(vec2(.062),vec2(.32),abs(h));
      vec2 slope = h * inversesqrt(h*h + reach*reach);
      return max(0.,dot(slope,falloff)-.14);
    }
    float occlusion(float z) {
      if (z > .995) return 1.;
      float radius = clamp(.062/pixelWorld,1.5,13.);
      float reach = radius * pixelWorld;
      vec2 a = vec2(rotation.x,rotation.y), b = vec2(-a.y,a.x);
      vec2 stepUV = radius*texel;
      float cavity = horizon(a*stepUV,z,reach) + horizon(b*stepUV,z,reach);
      if (highQuality) {
        cavity += horizon((a+b)*stepUV*.27,z,reach*.38) + horizon((a-b)*stepUV*.27,z,reach*.38);
        cavity *= .5;
      }
      return max(.62,1.-.18*cavity);
    }
    // Bound history in a compressed luminance/chroma space so a departing
    // bright optic, a hand swap or a newly revealed background cannot streak.
    vec3 compress(vec3 c) {
      vec3 ycc = vec3(dot(c,vec3(.25,.5,.25)),.5*(c.r-c.b),dot(c,vec3(-.25,.5,-.25)));
      return ycc/(1.+ycc.x);
    }
    vec3 expand(vec3 v) {
      return max(vec3(0.),vec3(v.x+v.y-v.z, v.x+v.z, v.x-v.y-v.z)/max(.001,1.-v.x));
    }
    // At a silhouette the centre sample may alternate between sky and armour.
    // Reproject the edge with its foreground motion, including camera movement.
    void nearer(vec2 offset, inout float nearest, inout vec4 flow) {
      vec2 uv = at + offset*texel;
      float depthHere = texture2D(depth,uv).r;
      if (depthHere < nearest-.001) {
        vec4 candidate = texture2D(motion,uv);
        if (candidate.z>=0.) { nearest = depthHere; flow = candidate; }
      }
    }
    void main() {
      float z = texture2D(depth,at).r;
      vec4 flow = texture2D(motion,at);
      float nearest = z;
      if (flow.z>=0.) {
        nearer(vec2(-1, 0),nearest,flow); nearer(vec2(1,0),nearest,flow);
        nearer(vec2( 0,-1),nearest,flow); nearer(vec2(0,1),nearest,flow);
      }
      vec2 past = at - flow.xy;
      float ao = occlusion(z);
      vec3 colour = texture2D(source,at).rgb*ao;
      float trust = float(validHistory && flow.z >= 0. && all(lessThan(abs(past-.5),vec2(.5))));
      vec4 history = texture2D(previous,past);
      float error = abs(history.a-flow.z);
      float speed = length(flow.xy/texel);
      float change = smoothstep(.0006,.0032,error);
      // Reject newly uncovered pixels in motion. At rest depth disagreement
      // alone is not a cut: subpixel coverage is what the jitter integrates.
      trust *= 1.-change*smoothstep(.34,3.8,speed)*.92;
      if (speed>.35 || trust<.45) {
        float spatial = max(1.-trust,smoothstep(.35,4.,speed)*.91);
        colour = mix(colour,texture2D(source,at+jitter).rgb*ao,spatial);
      }
      if (trust > .001) {
        vec3 center = compress(colour);
        vec3 low = center, high = center, sum = center, moments = center*center;
        for(int i=0; i<8; i++) {
          if (!highQuality && i>=4) break;
          vec2 d = i==0 ? vec2(-1,0) : i==1 ? vec2(1,0) : i==2 ? vec2(0,-1) : i==3 ? vec2(0,1) :
            i==4 ? vec2(-1,-1) : i==5 ? vec2(1,1) : i==6 ? vec2(-1,1) : vec2(1,-1);
          vec3 sampleValue = compress(texture2D(source,at+d*texel).rgb);
          low = min(low,sampleValue); high = max(high,sampleValue);
          sum += sampleValue;
          moments += sampleValue*sampleValue;
        }
        float invCount = highQuality ? 1./9. : 1./5.;
        vec3 mean = sum*invCount;
        vec3 sigma = sqrt(max(vec3(0.),moments*invCount-mean*mean));
        vec3 boxMin = min(center,max(low,mean-1.65*sigma))-.002;
        vec3 boxMax = max(center,min(high,mean+1.65*sigma))+.002;
        vec3 last = clamp(compress(history.rgb),boxMin,boxMax);
        float feedback = mix(.88,.62,smoothstep(.45,4.5,speed));
        feedback *= 1.-.48*smoothstep(.18,.49,abs(last.x-center.x))*smoothstep(.65,4.5,speed);
        colour = expand(mix(center,last,feedback*trust));
      }
      gl_FragColor = vec4(colour,z);
    }`;
  const threshold = common + `
    uniform float exposure;
    vec3 bright(vec2 uv) {
      vec3 light = min(texture2D(source,uv).rgb,vec3(12.));
      float value = max(light.r,max(light.g,light.b))*exposure;
      float knee = clamp(value-.76,0.,.96);
      return light * (max(value-1.24,knee*knee/.96*.25)/max(.0001,value));
    }
    void main(){
      vec2 s=texel;
      vec3 result = bright(at+s) + bright(at-s) + bright(at+vec2(s.x,-s.y)) + bright(at+vec2(-s.x,s.y));
      gl_FragColor=vec4(.25*result,1.);
    }`;
  const spread = common + `
    uniform vec2 radius;
    void main(){
      vec3 light = texture2D(source,at).rgb*.227027;
      vec2 a = radius*1.384615, b = radius*3.230769;
      light += (texture2D(source,at-a).rgb+texture2D(source,at+a).rgb)*.316216;
      light += (texture2D(source,at-b).rgb+texture2D(source,at+b).rgb)*.070270;
      gl_FragColor=vec4(light,1.);
    }`;

  const finish = common + MechLighting.display + `
    uniform sampler2D nearGlow, wideGlow;
    uniform float exposure, shutter, bloom, sharpening;
    uniform bool highQuality;
    vec3 movingExposure(vec4 current, vec4 flow, vec2 velocity) {
      float speed = length(velocity);
      if (speed < .7 || flow.z<0. || flow.w<.2) return current.rgb;
      // Motion is in real pixels over the shutter interval. Limit the extent
      // to keep a fast fist, hop or loose component legible at battle zoom.
      vec2 stepUV = velocity * min(1., min(6.,.052/pixelWorld)/speed)*texel;
      vec3 colour = current.rgb;
      float total = 1.;
      for (int i=0; i<6; i++) {
        float offset = (float(i)-2.5)/5.;
        vec2 q = at + stepUV*offset;
        vec4 sampleValue = texture2D(source,q);
        float w = 1.-smoothstep(.0008,.004,abs(sampleValue.a-current.a));
        w *= 1.-.65*abs(offset);
        colour += sampleValue.rgb*w;
        total += w;
      }
      return mix(current.rgb,colour/total,smoothstep(.7,1.8,speed));
    }
    void main() {
      vec4 center = texture2D(source,at);
      vec4 flow = texture2D(motion,at);
      vec2 velocity = flow.xy*flow.w*shutter/texel;
      vec3 colour = movingExposure(center,flow,velocity);
      if (sharpening>0. && dot(velocity,velocity)<1. && center.a<.997) {
        vec3 average = .25*(texture2D(source,at+vec2(texel.x,0.)).rgb + texture2D(source,at-vec2(texel.x,0.)).rgb +
          texture2D(source,at+vec2(0.,texel.y)).rgb + texture2D(source,at-vec2(0.,texel.y)).rgb);
        colour += sharpening*clamp(colour-average,-.31*colour,.31*colour);
      }
      vec3 glow = texture2D(nearGlow,at).rgb;
      if (highQuality) glow += .62*texture2D(wideGlow,at).rgb;
      colour += glow*bloom;
      vec2 vignette = at-.5;
      colour *= 1.-.085*smoothstep(.10,.48,dot(vignette,vignette));
      vec3 encoded = encodeSRGB(film(colour*exposure));
      float dither = fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
      gl_FragColor=vec4(encoded + (dither-.5)/255.,1.);
    }`;

  // A centred Halton sequence jitters only the 3D projection, never the DOM.
  const samples = [[0,-1/6],[-.25,1/6],[.25,-7/18],[-.375,-1/18],[.125,5/18],
    [-.125,-5/18],[.375,1/18],[-.4375,7/18]];
  function create(renderer) {
    const material = MechLighting.uniforms;
    const uniforms = {
      source: {value: null}, motion: {value: null}, depth: {value: null}, previous: {value: null},
      nearGlow: {value: null}, wideGlow: {value: null}, radius: {value: new T.Vector2()},
      texel: {value: new T.Vector2()}, rotation: {value: new T.Vector2()}, jitter: {value: new T.Vector2()},
      pixelWorld: material.pixelSize, exposure: material.exposure, shutter: {value: 0},
      validHistory: {value: false}, highQuality: {value: true}, sharpening: {value: .22}, bloom: {value: .085}
    };
    function pass(name, fragmentShader) {
      return new T.ShaderMaterial({name, uniforms, vertexShader: fullVertex, fragmentShader,
        depthWrite: false, depthTest: false, blending: T.NoBlending});
    }
    const temporal = pass('Temporal resolve', reconstruct), extract = pass('Bloom threshold', threshold);
    const filter = pass('Bloom diffusion', spread), present = pass('Shutter and tone curve', finish);
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position',new T.Float32BufferAttribute([-1,-1,0, 3,-1,0, -1,3,0],3));
    const triangle = new T.Mesh(geometry, temporal);
    triangle.frustumCulled = false;
    const camera = new T.Camera();
    const buffers = new T.WebGLMultipleRenderTargets(1,1,2,{type:T.HalfFloatType});
    const [radiance,velocity] = buffers.texture;
    radiance.name = 'Scene radiance';
    velocity.name = 'Velocity + previous depth';
    velocity.minFilter = velocity.magFilter = T.NearestFilter;
    buffers.depthTexture = new T.DepthTexture(1,1,T.UnsignedIntType);
    const target = () => new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType,depthBuffer:false});
    const history = [target(),target()], glow = [target(),target(),target(),target()];
    uniforms.motion.value = velocity;
    uniforms.depth.value = buffers.depthTexture;
    let sample = 0, read = 0;
    function resize(width, height, highQuality) {
      uniforms.highQuality.value = highQuality;
      buffers.setSize(width,height);
      uniforms.texel.value.set(1/width,1/height);
      for (const rt of history)
        rt.setSize(width,height);
      for (const [i,rt] of glow.entries()) {
        const divisor = i < 2 ? 4 : 8;
        if (i < 2 || highQuality)
          rt.setSize(Math.max(1,Math.ceil(width/divisor)), Math.max(1,Math.ceil(height/divisor)));
        else rt.setSize(1,1);
      }
      sample = 0;
    }
    function draw(shader, input, destination) {
      triangle.material = shader;
      uniforms.source.value = input;
      renderer.setRenderTarget(destination);
      renderer.render(triangle,camera);
    }
    function blur(input, temp, result) {
      uniforms.radius.value.set(1/temp.width,0);
      draw(filter,input.texture,temp);
      uniforms.radius.value.set(0,1/result.height);
      draw(filter,temp.texture,result);
    }
    function capture(scene, lens, cut) {
      if (cut) sample = 0;
      const shift = samples[sample % samples.length], jitter = material.jitter.value;
      jitter.set((shift[0]+.0546875)/buffers.width,shift[1]/buffers.height);
      uniforms.jitter.value.copy(jitter);
      const projection = lens.projectionMatrix.elements;
      const x = projection[12], y = projection[13];
      projection[12] += jitter.x*2;
      projection[13] += jitter.y*2;
      renderer.setRenderTarget(buffers);
      renderer.render(scene,lens);
      projection[12] = x;
      projection[13] = y;
      jitter.set(0,0);
    }
    function resolve(delta, motionBlur, reduced) {
      uniforms.validHistory.value = sample > 0;
      uniforms.previous.value = history[read].texture;
      const angle = (sample%8)*.19634954;
      uniforms.rotation.value.set(Math.cos(angle),Math.sin(angle));
      uniforms.shutter.value = motionBlur && !reduced && sample > 0 ? Math.min(.4,.0036/Math.max(.001,delta)) : 0;
      uniforms.bloom.value = reduced ? .042 : .085;
      read = 1-read;
      draw(temporal,radiance,history[read]);
      draw(extract,history[read].texture,glow[0]);
      blur(glow[0],glow[1],glow[0]);
      uniforms.nearGlow.value = glow[0].texture;
      if (uniforms.highQuality.value) {
        blur(glow[0],glow[2],glow[3]);
        uniforms.wideGlow.value = glow[3].texture;
      } else {
        uniforms.wideGlow.value = null;
      }
      draw(present,history[read].texture,null);
      sample++;
    }
    function dispose() {
      for (const target of [buffers,...history,...glow])
        target.dispose();
      for (const shader of [temporal,extract,filter,present])
        shader.dispose();
      geometry.dispose();
    }
    return {resize,capture,resolve,dispose};
  }
  window.MechFilm = {create};
})();

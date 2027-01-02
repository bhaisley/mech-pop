(() => {
  'use strict';
  const levels = {music: 45, effects: 72};
  let context = null, effectsBus = null, musicBus = null, musicTone = null;
  let wanted = 'hangar', current = '', unlocked = false, paused = false, muted = false;
  try {
    muted = localStorage.getItem('mechpop.muted') === '1';
    for (const channel of Object.keys(levels)) {
      const saved = localStorage.getItem('mechpop.volume.' + channel);
      if (saved !== null && /^(100|[1-9]?\d)$/.test(saved))
        levels[channel] = Number(saved);
    }
  } catch {
  }
  const music = new Audio();
  music.loop = true;
  music.preload = 'none';
  music.volume = levels.music / 100;
  music.muted = muted || !levels.music;
  const buffers = new Map(), playing = new Map(), last = new Map();
  function syncMusic() {
    if (!unlocked || paused || document.hidden || muted || !levels.music) {
      music.pause();
      return;
    }
    if (current !== wanted) {
      current = wanted;
      music.src = 'game/assets/music/' + wanted + '.mp3';
      music.playbackRate = rate;
    }
    if (music.paused)
      music.play().catch(() => {});
  }
  function playMusic(track) {
    wanted = track;
    paused = false;
    tempo(1);
    syncMusic();
  }
  function applyLevels() {
    const musicLevel = muted ? 0 : levels.music / 100;
    const effectsLevel = muted ? 0 : levels.effects / 100;
    music.muted = musicLevel === 0;
    if (musicBus)
      musicBus.gain.setTargetAtTime(musicLevel, context.currentTime, .012);
    else
      music.volume = musicLevel;
    if (effectsBus)
      effectsBus.gain.value = effectsLevel;
    syncMusic();
  }
  function setVolume(channel, percent) {
    if (!Object.hasOwn(levels, channel) || !Number.isFinite(percent))
      return;
    const next = Math.max(0, Math.min(100, Math.round(percent)));
    if (next === levels[channel])
      return;
    levels[channel] = next;
    applyLevels();
    try {
      localStorage.setItem('mechpop.volume.' + channel, String(next));
    } catch {
    }
  }
  function unlock() {
    if (!context) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (AudioContext) {
        try {
          context = new AudioContext();
        } catch {
          // Streaming music can still use the element's volume control.
        }
      }
      if (context) {
        effectsBus = context.createGain();
        effectsBus.gain.value = muted ? 0 : levels.effects / 100;
        const limiter = context.createDynamicsCompressor();
        limiter.threshold.value = -8;
        limiter.ratio.value = 6;
        limiter.attack.value = .003;
        limiter.release.value = .10;
        effectsBus.connect(limiter);
        limiter.connect(context.destination);
        // A dedicated gain also works on devices where media volume follows the hardware buttons.
        try {
          const source = context.createMediaElementSource(music);
          musicBus = context.createGain();
          source.connect(musicBus);
          musicTone = context.createBiquadFilter();
          musicTone.type = 'lowpass';
          musicTone.frequency.value = 20000;
          musicBus.connect(musicTone);
          musicTone.connect(context.destination);
          musicBus.gain.value = muted ? 0 : levels.music / 100;
          music.volume = 1;
        } catch {
          musicBus = null;
          music.volume = levels.music / 100;
        }
      }
    }
    if (context && context.state !== 'running')
      context.resume().catch(() => {});
    unlocked = true;
    syncMusic();
  }
  let rate = 1, noise = null;
  const roles = ['light', 'heavy', 'hit', 'guard', 'boost', 'ko'];
  let generation = 0;
  function buffer(name) {
    if (!buffers.has(name)) {
      const result = fetch('game/assets/sfx/' + name + '.mp3')
          .then(r => {
            if (!r.ok)
              throw Error(r.status);
            return r.arrayBuffer();
          })
          .then(bytes => context.decodeAudioData(bytes))
          .catch(() => {
            buffers.delete(name);
            return null;
          });
      buffers.set(name, result);
    }
    return buffers.get(name);
  }
  function clearEffects() {
    generation++;
    last.clear();
    for (const node of playing.keys())
      node.stop();
    playing.clear();
  }
  function prepare(characters) {
    clearEffects();
    if (!context || muted || !levels.effects)
      return;
    for (const id of new Set(characters))
      for (const role of roles)
        buffer('chassis/' + id + '_' + role);
  }
  function sound(name, volume = 1, pan = 0, priority = 2, pitch = 1) {
    if (!name || muted || !levels.effects || context?.state !== 'running')
      return;
    const t = performance.now(), round = generation;
    if (t - (last.get(name) ?? -1000) < (priority >= 3 ? 30 : 55))
      return;
    last.set(name, t);
    buffer(name).then(b => {
      if (!b || round !== generation || muted || !levels.effects || context.state !== 'running' || performance.now() - t > 400)
        return;
      if (playing.size >= 14) {
        const quiet = [...playing].find(([, level]) => level < priority);
        if (!quiet)
          return;
        playing.delete(quiet[0]);
        quiet[0].stop();
      }
      const node = context.createBufferSource(), gain = context.createGain();
      const panner = context.createStereoPanner?.();
      node.buffer = b;
      node.playbackRate.value = pitch;
      gain.gain.value = volume;
      node.connect(gain);
      if (panner) {
        panner.pan.value = Math.min(.72, Math.max(-.72, pan));
        gain.connect(panner);
        panner.connect(effectsBus);
      } else {
        gain.connect(effectsBus);
      }
      playing.set(node, priority);
      node.onended = () => {
        playing.delete(node);
        node.disconnect();
        gain.disconnect();
        panner?.disconnect();
      };
      node.start();
    });
  }
  // Raise the track slightly for a closing stretch. Pitch follows, like a faster record.
  function tempo(value) {
    rate = value;
    music.preservesPitch = false;
    music.playbackRate = value;
  }
  // Muffle the music for a moment so a big hit has the room to itself.
  function dip(seconds) {
    if (!musicTone) return;
    const t = context.currentTime, f = musicTone.frequency;
    f.cancelScheduledValues(t);
    f.setValueAtTime(420, t);
    f.exponentialRampToValueAtTime(20000, t + seconds);
  }
  function tone(type, from, to, start, length, level) {
    const t = context.currentTime + start, osc = context.createOscillator(), gain = context.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, t);
    osc.frequency.exponentialRampToValueAtTime(to, t + length);
    gain.gain.setValueAtTime(.0001, t);
    gain.gain.exponentialRampToValueAtTime(level, t + Math.min(.03, length * .2));
    gain.gain.exponentialRampToValueAtTime(.0001, t + length);
    osc.connect(gain);
    gain.connect(effectsBus);
    osc.start(t);
    osc.stop(t + length + .02);
    osc.onended = () => { osc.disconnect(); gain.disconnect(); };
  }
  function rush(length, from, to, level) {
    if (!noise) {
      noise = context.createBuffer(1, context.sampleRate, context.sampleRate);
      const data = noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    const t = context.currentTime, source = context.createBufferSource(), filter = context.createBiquadFilter(), gain = context.createGain();
    source.buffer = noise;
    filter.type = 'bandpass';
    filter.Q.value = .8;
    filter.frequency.setValueAtTime(from, t);
    filter.frequency.exponentialRampToValueAtTime(to, t + length);
    gain.gain.setValueAtTime(level, t);
    gain.gain.exponentialRampToValueAtTime(.0001, t + length);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(effectsBus);
    source.start(t);
    source.stop(t + length);
    source.onended = () => { source.disconnect(); filter.disconnect(); gain.disconnect(); };
  }
  function synth(name, step = 0) {
    if (muted || !levels.effects || context?.state !== 'running') return;
    if (name === 'overdrive') {
      tone('sine', 150, 34, 0, .62, .8);
      tone('sawtooth', 110, 880, .03, .34, .17);
      tone('square', 220, 1320, .09, .30, .07);
      rush(.55, 2600, 240, .42);
    } else if (name === 'ready') {
      tone('triangle', 660, 662, 0, .15, .22);
      tone('triangle', 990, 994, .11, .30, .22);
    } else if (name === 'combo') {
      const pitch = 420 * Math.pow(2, Math.min(step, 12) / 12);
      tone('triangle', pitch, pitch * 1.5, 0, .09, .13);
    } else if (name === 'upgrade') {
      [392, 523, 659, 1046].forEach((pitch, i) => tone('triangle', pitch, pitch * 1.003, i * .065, .28, .2));
    }
  }
  function toggle() {
    muted = !muted;
    applyLevels();
    if (!muted)
      unlock();
    try {
      localStorage.setItem('mechpop.muted', muted ? '1' : '0');
    } catch {
    }
    return muted;
  }
  window.MechAudio = {
    unlock,
    sound,
    synth,
    tempo,
    dip,
    prepare,
    clearEffects,
    music: playMusic,
    volume: channel => levels[channel],
    setVolume,
    toggle,
    get muted() {
      return muted;
    },
    pause() {
      paused = true;
      music.pause();
    },
    resume() {
      paused = false;
      syncMusic();
    }
  };
})();

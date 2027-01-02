/* A solo run through eight bouts. The simulation owns each fight. This file
   carries the survivor's gear, lives and upgrades from one bout to the next. */
(() => {
  'use strict';
  const {bouts, perks} = MechCatalog.gauntlet, {mechs, parts} = MechCatalog;
  const ids = Object.keys(mechs), runKey = 'mechpop.gauntlet.run.v1', recordKey = 'mechpop.gauntlet.records.v1';
  const START_LIVES = 3;
  const icons = {
    servo: '»', breaker: '✦', hotcore: '✸', plating: '⬡', dynamo: 'ϟ', longburn: '∞',
    cycler: '↻', jets: '⇈', coupler: '⛭', scrapheart: '♥', spare: '＋'
  };

  function load(key) {
    try {
      return JSON.parse(localStorage.getItem(key));
    } catch {
      return null;
    }
  }
  function store(key, value) {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // The run still works for this session without storage.
    }
  }
  const count = n => Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  function readRecords() {
    const saved = load(recordKey) || {}, clears = {};
    for (const id of ids)
      if (count(saved.clears?.[id])) clears[id] = count(saved.clears[id]);
    return {best: count(saved.best), bout: Math.min(bouts.length, count(saved.bout)), clears};
  }
  function readRun() {
    const saved = load(runKey);
    if (!saved || !mechs[saved.mech] || !bouts[saved.bout] || !count(saved.lives)) return null;
    const owned = {};
    for (const id of Object.keys(perks))
      if (count(saved.perks?.[id])) owned[id] = Math.min(perks[id].max, count(saved.perks[id]));
    const gear = item => Array.isArray(item) && parts[item[0]] ? [item[0], Number(item[1]) || 1] : null;
    return {
      mech: saved.mech, bout: saved.bout, lives: Math.min(9, count(saved.lives)), perks: owned,
      weapon: gear(saved.weapon), shell: gear(saved.shell), charge: Math.min(100, count(saved.charge)),
      score: count(saved.score), steals: count(saved.steals), pops: count(saved.pops)
    };
  }
  function shuffled(list) {
    const copy = list.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  // ui: {show, body, node, action, play, leave, sound, say}
  function create(ui) {
    const {node, action, body} = ui;
    let run = null, records = readRecords(), saved = readRun();

    function ladder(current) {
      const list = node('ol', undefined, 'bout-ladder');
      bouts.forEach((bout, i) => {
        const item = node('li', String(i + 1));
        item.title = bout.name;
        item.className = i < current ? 'cleared' : i === current ? 'current' : '';
        if (bout.titan) item.classList.add('titan');
        item.setAttribute('aria-label', 'Bout ' + (i + 1) + ', ' + bout.name +
            (i < current ? ', cleared' : i === current ? ', next' : ''));
        list.append(item);
      });
      return list;
    }
    function gearName(item, fallback) {
      return parts[item?.[0]]?.name || parts[fallback].name;
    }
    function kit() {
      const m = mechs[run.mech], list = node('dl', undefined, 'run-kit');
      const owned = Object.entries(run.perks).map(([id, n]) => perks[id].name + (n > 1 ? ' ×' + n : ''));
      for (const [label, value] of [
        ['Lives', String(run.lives)], ['Arm', gearName(run.weapon, m.weapon)], ['Shell', gearName(run.shell, m.shell)],
        ['Score', run.score.toLocaleString()], ['Upgrades', owned.join(', ') || 'None yet']
      ]) {
        const row = node('div');
        row.append(node('dt', label), node('dd', value));
        list.append(row);
      }
      return list;
    }
    function rivals() {
      const bout = bouts[run.bout];
      if (bout.titan) return [run.mech === 'terra' ? 'rook' : 'terra'];
      return shuffled(ids.filter(id => id !== run.mech)).slice(0, bout.rivals);
    }
    function fight() {
      ui.play({
        mode: 'gauntlet', characters: [run.mech, ...rivals()], bout: run.bout, lives: run.lives,
        perks: run.perks, weapon: run.weapon, shell: run.shell, overdrive: run.charge,
        seed: Math.floor(Math.random() * 1e6)
      });
    }
    function open(mech) {
      saved = readRun();
      ui.show('gauntlet', 'The Gauntlet');
      body.append(
          node('p', 'Eight bouts, three lives, one mech. Steal a part and it comes with you to the next fight. Pick an upgrade after each win. The Titan is waiting in bout eight.'),
          ladder(-1));
      if (records.best)
        body.append(node('p', 'Best run · ' + records.best.toLocaleString() + ' points · ' +
            (records.bout >= bouts.length ? 'Titan defeated' : 'reached bout ' + Math.max(1, records.bout + 1)), 'set-tally'));
      const begin = action('Start with ' + mechs[mech].name, () => {
        run = {mech, bout: 0, lives: START_LIVES, perks: {}, weapon: null, shell: null, charge: 0, score: 0, steals: 0, pops: 0};
        store(runKey, null);
        fight();
      }, !saved);
      if (saved) {
        const resume = action('Continue ' + mechs[saved.mech].name + ' · Bout ' + (saved.bout + 1), () => {
          run = saved;
          fight();
        }, true);
        body.append(resume, begin);
        resume.focus();
      } else {
        body.append(begin);
        begin.focus();
      }
    }
    // Repair half of a part's condition between bouts. An empty mount gets its native part at half.
    function patched(item, native) {
      const id = item[0] || native, part = parts[id];
      return [id, Math.min(part.max, (item[0] ? item[1] : 0) + part.max * .5)];
    }
    function record(cleared) {
      records.best = Math.max(records.best, run.score);
      records.bout = Math.max(records.bout, cleared ? bouts.length : run.bout);
      if (cleared) records.clears[run.mech] = (records.clears[run.mech] || 0) + 1;
      store(recordKey, records);
      store(runKey, null);
      saved = null;
    }
    function tally(rows) {
      const list = node('dl', undefined, 'bout-tally');
      for (const [label, value] of rows) {
        const row = node('div');
        row.append(node('dt', label), node('dd', '+' + value.toLocaleString()));
        list.append(row);
      }
      return list;
    }
    function choose() {
      const open = Object.keys(perks).filter(id => (run.perks[id] || 0) < perks[id].max);
      const group = node('div', undefined, 'perk-choices');
      group.setAttribute('role', 'group');
      group.setAttribute('aria-label', 'Choose an upgrade');
      for (const id of shuffled(open).slice(0, 3)) {
        const card = action('', () => {
          run.perks[id] = (run.perks[id] || 0) + 1;
          if (id === 'spare') run.lives++;
          ui.sound.synth('upgrade');
          store(runKey, run);
          fight();
        });
        card.className = 'perk';
        const mark = node('i', icons[id] || '★'), owned = run.perks[id] || 0;
        mark.setAttribute('aria-hidden', 'true');
        card.append(mark, node('b', perks[id].name), node('span', perks[id].text),
            node('small', owned ? 'Level ' + (owned + 1) + ' of ' + perks[id].max : 'New'));
        group.append(card);
      }
      return group;
    }
    function over(title, message, cleared) {
      const before = records.best;
      record(cleared);
      ui.show('results', title);
      const hero = node('div', undefined, 'victor');
      const art = node('img');
      art.src = 'game/assets/pilots/' + run.mech + '.webp';
      art.alt = '';
      const words = node('div');
      words.append(node('small', run.score > before ? 'New best run' : 'Final score'), node('b', run.score.toLocaleString()),
          node('span', message));
      hero.append(art, words);
      hero.style.setProperty('--slot', mechs[run.mech].energy);
      const again = action('New run', () => open(run.mech), true);
      body.append(hero, ladder(cleared ? bouts.length : run.bout), kit(), again, action('Return to hangar', ui.leave));
      again.focus();
      run = null;
    }
    function finished(frame) {
      const me = frame.fighters[0], bout = bouts[run.bout];
      run.steals += me.steals;
      run.pops += me.pops;
      if (frame.outcome === 'out') {
        over('Run over', 'Scrapped in bout ' + (run.bout + 1) + ', ' + bout.name + '.', false);
        return;
      }
      if (frame.outcome === 'time') {
        run.lives = frame.stocks[0] - 1;
        if (run.lives <= 0) {
          over('Run over', 'The clock took your last life in bout ' + (run.bout + 1) + '.', false);
          return;
        }
        ui.show('results', 'Out of time');
        const retry = action('Retry bout ' + (run.bout + 1), fight, true);
        body.append(node('p', 'The bout costs you a life. ' + run.lives + (run.lives === 1 ? ' life' : ' lives') + ' left.'),
            kit(), retry, action('End run', () => over('Run over', 'Stopped at bout ' + (run.bout + 1) + '.', false)));
        store(runKey, run);
        retry.focus();
        return;
      }
      const untouched = frame.stocks[0] >= run.lives;
      const rows = [['Bout ' + (run.bout + 1) + ' cleared', 500 * (run.bout + 1)], ['Time left', Math.floor(frame.remaining) * 10]];
      if (me.steals) rows.push(['Parts stolen × ' + me.steals, me.steals * 150]);
      if (me.breaks) rows.push(['Parts broken × ' + me.breaks, me.breaks * 50]);
      if (untouched) rows.push(['No lives lost', 500]);
      run.lives = frame.stocks[0];
      run.charge = Math.round(me.charge);
      if (bout.titan) rows.push(['Lives banked × ' + run.lives, run.lives * 1000]);
      for (const [, value] of rows) run.score += value;
      if (bout.titan) {
        over('Titan down!', mechs[run.mech].name + ' cleared all eight bouts.', true);
        return;
      }
      run.weapon = patched(me.weapon, mechs[run.mech].weapon);
      run.shell = patched(me.shell, mechs[run.mech].shell);
      run.bout++;
      records.bout = Math.max(records.bout, run.bout);
      store(recordKey, records);
      store(runKey, run);
      const next = bouts[run.bout];
      ui.show('results', 'Bout cleared');
      const choices = choose();
      body.append(ladder(run.bout), tally(rows), kit(),
          node('h3', 'Pick an upgrade for bout ' + (run.bout + 1) + ' · ' + next.name), choices,
          action('Save and return to hangar', ui.leave));
      choices.firstElementChild.focus();
    }
    return {
      open, finished,
      get active() { return Boolean(run); },
      get bout() { return run ? run.bout : -1; },
      title: () => 'Bout ' + (run.bout + 1) + ' · ' + bouts[run.bout].name,
      isTitan: () => Boolean(run && bouts[run.bout].titan),
      stop() { run = null; },
      clears: id => records.clears[id] || 0,
      summary() {
        saved = readRun();
        if (saved) return 'Bout ' + (saved.bout + 1) + ' saved';
        return records.best ? 'Best ' + records.best.toLocaleString() : 'Solo run';
      }
    };
  }
  window.MechGauntlet = {create};
})();

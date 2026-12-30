/* QuietSwitch story page: story player and jamaat-time demo. No tracking, no network calls. */
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const T = JSON.parse($('t').textContent);
  const story = $('story'), hero = $('hero'), cap = $('cap');

  /* ---- Story: every moment is one row, so any position can be drawn on its own. ---- */
  // [start ms, scene, beat, loudness of the wave]
  const B = [[0, 'masjid', 'calm', 3], [2400, 'masjid', 'ring', 24], [6400, 'class', 'ring', 24], [10200, 'forget', 'a', 0], [12800, 'forget', 'b', 0],
    [17400, 'board', 'set', 8], [21400, 'masjid', 'hush', 0], [25000, 'masjid', 'back', 9]];
  const END = 28000, HUSH = [21400, 25000];
  let at = 0, last = 0, playing = false, beat = -1, muted = false, raf = 0;

  const amp = (ms) => {
    let i = B.length - 1;
    while (ms < B[i][0]) i--;
    const prev = i ? B[i - 1][3] : B[0][3], k = Math.min(1, (ms - B[i][0]) / 350);
    return prev + (B[i][3] - prev) * k;
  };
  const wave = (from, to) => {
    let d = '';
    for (let x = from; x <= to; x += 2) d += (d ? 'L' : 'M') + x + ' ' + (30 + amp(x / 1000 * END) * Math.sin(x * 0.3)).toFixed(1);
    return d;
  };
  $('w0').setAttribute('d', wave(0, 1000));

  const flag = (el, name, on) => (on ? el.setAttribute(name, '') : el.removeAttribute(name));

  function draw() {
    const done = at >= END;
    let i = B.length - 1;
    while (at < B[i][0]) i--;
    const now = done ? B.length : i;
    if (now !== beat) {
      beat = now;
      const [, scene, name] = done ? [0, 'end', 'end'] : B[i];
      story.dataset.on = scene;
      story.dataset.beat = name;
      flag(story, 'data-ring', name === 'ring');
      flag(hero, 'data-hush', name === 'hush');
      cap.textContent = T.caps[now];
      $('card').hidden = !done;
      ringUntil = 0;
    }
    const x = Math.round(at / END * 1000);
    $('w1').setAttribute('d', wave(0, x));
    $('w2').setAttribute('d', at > HUSH[0] ? `M${HUSH[0] / END * 1000} 30H${Math.min(at, HUSH[1]) / END * 1000}` : '');
    $('knob').style.left = x / 10 + '%';
    if (document.activeElement !== $('seek') || playing) $('seek').value = x;
  }

  /* ---- Ring tone, made in the browser; it only starts after the visitor presses play. ---- */
  let ac = null, out = null, ringUntil = 0;
  function sound() {
    if (!ac) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      ac = new AC();
      out = ac.createGain();
      out.gain.value = muted ? 0 : 0.16;
      out.connect(ac.destination);
    }
    if (ac.state === 'suspended') ac.resume();
  }
  function ring() {
    if (!ac || !playing || B[beat]?.[2] !== 'ring' || at < ringUntil) return;
    ringUntil = at + 1300;
    [659, 784, 988, 784, 659, 784, 988].forEach((f, n) => {
      const o = ac.createOscillator(), g = ac.createGain(), s = ac.currentTime + n * 0.13;
      o.type = 'triangle';
      o.frequency.value = f;
      g.gain.setValueAtTime(0, s);
      g.gain.linearRampToValueAtTime(1, s + 0.012);
      g.gain.exponentialRampToValueAtTime(0.001, s + 0.17);
      o.connect(g).connect(out);
      o.start(s);
      o.stop(s + 0.18);
    });
  }

  function state(s) {
    story.dataset.state = s;
    $('pp').setAttribute('aria-label', s === 'playing' ? T.pause : s === 'done' ? T.replay : T.resume);
  }
  function tick(now) {
    if (!playing) return;
    // The first frame can be stamped just before the click, so never step backwards.
    at = Math.min(END, at + Math.min(100, Math.max(0, now - last)));
    last = now;
    draw();
    ring();
    if (at >= END) { playing = false; state('done'); return; }
    raf = requestAnimationFrame(tick);
  }
  function go() {
    if (at >= END) at = 0;
    sound();
    playing = true;
    last = performance.now();
    state('playing');
    draw();
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(tick);
  }
  function stop() {
    playing = false;
    if (ac) ac.suspend();
    state(at >= END ? 'done' : 'paused');
  }
  $('start').addEventListener('click', () => {
    $('start').hidden = true;
    $('bar').hidden = false;
    at = 0;
    go();
    $('pp').focus({ preventScroll: true });
    const r = story.getBoundingClientRect();
    if (r.bottom > innerHeight || r.top < 0) story.scrollIntoView({ block: 'center' });
  });
  $('pp').addEventListener('click', () => (playing ? stop() : go()));
  $('snd').addEventListener('click', () => {
    muted = !muted;
    if (out) out.gain.value = muted ? 0 : 0.16;
    $('snd').classList.toggle('muted', muted);
    $('snd').setAttribute('aria-label', muted ? T.unmute : T.mute);
  });
  $('seek').addEventListener('input', () => {
    at = $('seek').value / 1000 * END;
    draw();
    if (!playing) state(at >= END ? 'done' : 'paused');
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden && playing) stop(); });

  /* ---- Try it: one prayer, with the same choices as the app. ---- */
  const day = [360, 810, 975, 1040, 1170]; // 6:00, 1:30, 4:15, 5:20, 7:30
  let p = 1, pre = 5, post = 20;
  const clock = (m, half) => {
    m = (m + 1440) % 1440;
    const h = Math.floor(m / 60), s = (h % 12 || 12) + ':' + String(m % 60).padStart(2, '0');
    return half ? s + ' ' + (h < 12 ? T.am : T.pm) : s;
  };
  const buttons = (box, items, pick) => {
    items.forEach(([label, value]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.dataset.v = value;
      b.addEventListener('click', () => { pick(value); show(); });
      box.append(b);
    });
  };
  const mark = (box, v) => { for (const b of box.children) b.setAttribute('aria-pressed', String(+b.dataset.v === v)); };
  buttons($('tabs'), T.names.map((n, i) => [n, i]), (v) => { p = v; });
  buttons($('pre'), [0, 5, 10, 15].map((n) => [n ? T.before.replace('{n}', n) : T.atj, n]), (v) => { pre = v; });
  buttons($('post'), [15, 20, 30, 45].map((n) => [T.after.replace('{n}', n), n]), (v) => { post = v; });
  $('less').addEventListener('click', () => { day[p] -= 5; show(); });
  $('moreb').addEventListener('click', () => { day[p] += 5; show(); });

  function show() {
    mark($('tabs'), p); mark($('pre'), pre); mark($('post'), post);
    const j = day[p], a = j - pre, b = j + post;
    $('jt').textContent = clock(j, true);
    // Isolate the times so they stay left to right inside Urdu text.
    const lr = (s) => '\u2066' + s + '\u2069';
    $('res').textContent = T.result.replace('{a}', lr(clock(a))).replace('{b}', lr(clock(b, true)));
    // The plot runs from 35 minutes before jamaat to 70 minutes after it.
    const x = (m) => (m - j + 35) / 105 * 900, xa = x(a), xb = x(b);
    const wav = (s, e) => {
      let d = '';
      for (let i = s; i <= e; i += 3) {
        const edge = Math.min(1, (s ? i - s : e - i) / 60);
        d += (d ? 'L' : 'M') + i.toFixed(0) + ' ' + (110 + 78 * edge * Math.sin((s ? i - s : e - i) * 0.075)).toFixed(1);
      }
      return d;
    };
    $('p0').setAttribute('d', wav(0, xa));
    $('p1').setAttribute('d', `M${xa} 110H${xb}`);
    $('p2').setAttribute('d', wav(xb, 900));
    $('ta').textContent = clock(a);
    $('tb').textContent = clock(b);
    $('tj').lastChild.textContent = clock(j);
    $('ta').style.left = xa / 9 + '%';
    $('tj').style.left = x(j) / 9 + '%';
    $('tb').style.left = xb / 9 + '%';
    $('keys').style.gridTemplateColumns = `${xa / 9}fr ${(xb - xa) / 9}fr ${(900 - xb) / 9}fr`;
  }
  show();
})();

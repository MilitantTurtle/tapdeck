/* The special-day screens shown by days.html. The top part is shared (canvas, buttons, sound, fireworks); each scene is a
   function in SCENES further down. Plain ES5 for iOS 12, and light enough for an iPad Air 1: whatever doesn't move is
   drawn once onto its own canvas, and text on the page changes at most once a minute. */
(function () {
  'use strict';

  function $(id) { return document.getElementById(id); }
  function rand(a, b) { return a + Math.random() * (b - a); }
  function irand(a, b) { return Math.floor(rand(a, b)); }
  function pick(list) { return list[irand(0, list.length)]; }
  function two(n) { return (n < 10 ? '0' : '') + n; }
  function setIfNew(obj, key, val) { if (obj[key] !== val) obj[key] = val; } // needless writes make an old iPad hitch
  function param(src, name) {
    var m = new RegExp('[?&#]' + name + '=([^&]*)').exec(src);
    try { return m ? decodeURIComponent(m[1].replace(/\+/g, ' ')) : ''; } catch (e) { return ''; }
  }
  // Fixed "random" numbers, so a scene looks the same after turning the tablet
  function seeded(s) { return function () { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; }; }

  var FONT = '"TapDeck Birthday", "Snell Roundhand", "Segoe Script", "Dancing Script", "Brush Script MT", cursive';
  var canvas = $('scene'), day = param(location.search, 'day') || 'newyear', name = param(location.hash, 'name').slice(0, 60);
  var ctx = canvas.getContext('2d', { alpha: day === 'fools' });
  var isEmbed = param(location.search, 'embed') === '1' && window.parent !== window;
  var ua = navigator.userAgent || '';
  var lite = (/iPad|iPhone|iPod/.test(ua) && !/Version\/(1[4-9]|[2-9][0-9])/.test(ua)) ||
    !!(navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4);

  var W = 0, H = 0, S = 0, DPR = 1, bg = document.createElement('canvas'), fg = document.createElement('canvas'), fgY = 0;
  // "See midnight" moves the clock, for this page only; &at=2026-12-31T23:58:00 does too, for testing
  var skew = param(location.search, 'at') ? new Date(param(location.search, 'at')).getTime() - Date.now() : 0;
  function now() { return new Date(Date.now() + skew); }

  // ---------------------------------------------------------------- drawing helpers
  function layer(w, h) { // a canvas in page pixels, sharp on any screen
    var c = document.createElement('canvas'), g;
    c.width = Math.max(1, Math.ceil(w * DPR)); c.height = Math.max(1, Math.ceil(h * DPR));
    g = c.getContext('2d');
    g.scale(DPR, DPR);
    c.g = g; c.w = w; c.h = h;
    return c;
  }
  function glow(size, stops) {
    var c = document.createElement('canvas'), g, r;
    c.width = c.height = size;
    g = c.getContext('2d');
    r = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    stops.forEach(function (s) { r.addColorStop(s[0], s[1]); });
    g.fillStyle = r;
    g.fillRect(0, 0, size, size);
    return c;
  }
  function rgba(hex, a) {
    return 'rgba(' + parseInt(hex.slice(1, 3), 16) + ',' + parseInt(hex.slice(3, 5), 16) + ',' + parseInt(hex.slice(5, 7), 16) + ',' + a + ')';
  }
  function softDot(hex, size) { return glow(size || 64, [[0, rgba(hex, 0.9)], [0.3, rgba(hex, 0.35)], [1, rgba(hex, 0)]]); }
  function vgrad(g, y0, y1, stops) {
    var gr = g.createLinearGradient(0, y0, 0, y1);
    stops.forEach(function (c, i) { if (typeof c === 'string') gr.addColorStop(i / (stops.length - 1), c); else gr.addColorStop(c[0], c[1]); });
    return gr;
  }
  function disc(g, x, y, r, col) { if (col) g.fillStyle = col; g.beginPath(); g.arc(x, y, Math.max(0, r), 0, 7); g.fill(); }
  function oval(g, x, y, rx, ry, col, rot) { if (col) g.fillStyle = col; g.beginPath(); g.ellipse(x, y, Math.max(0, rx), Math.max(0, ry), rot || 0, 0, 7); g.fill(); }
  function poly(g, pts, col) {
    if (col) g.fillStyle = col;
    g.beginPath();
    for (var i = 0; i < pts.length; i += 2) { if (i) g.lineTo(pts[i], pts[i + 1]); else g.moveTo(pts[0], pts[1]); }
    g.closePath(); g.fill();
  }
  function line(g, pts, col, w) {
    g.strokeStyle = col; g.lineWidth = w;
    g.beginPath();
    for (var i = 0; i < pts.length; i += 2) { if (i) g.lineTo(pts[i], pts[i + 1]); else g.moveTo(pts[0], pts[1]); }
    g.stroke();
  }
  function hills(g, y, amp, seed, col) { // a rolling line across the screen, filled to the bottom
    g.fillStyle = col;
    g.beginPath(); g.moveTo(0, H);
    for (var x = 0; x <= W + 12; x += 12) g.lineTo(x, hillY(x, y, amp, seed));
    g.lineTo(W, H); g.fill();
  }
  function hillY(x, y, amp, seed) { var u = x / W; return y + Math.sin(u * 5 + seed) * amp + Math.sin(u * 11 + seed * 2.3) * amp * 0.35; }
  function stars(g, n, bottom, seed) {
    var r = seeded(seed || 77), i;
    for (i = 0; i < n; i++) {
      g.globalAlpha = 0.25 + r() * 0.65;
      disc(g, r() * W, r() * bottom, 0.5 + r() * 0.9, '#ffffff');
    }
    g.globalAlpha = 1;
  }
  function moon(g, x, y, r, col, sun) {
    var gr = g.createRadialGradient(x, y, r * 0.8, x, y, r * 3.2);
    gr.addColorStop(0, rgba(col, 0.4)); gr.addColorStop(1, rgba(col, 0));
    disc(g, x, y, r * 3.2, gr);
    disc(g, x, y, r, col);
    if (sun) return;
    g.globalAlpha = 0.09;
    [[-0.35, -0.25, 0.24], [0.3, 0.1, 0.3], [-0.15, 0.45, 0.18], [0.35, -0.5, 0.13], [-0.6, 0.2, 0.12]].forEach(function (c) { disc(g, x + c[0] * r, y + c[1] * r, c[2] * r, '#40304a'); });
    g.globalAlpha = 1;
  }
  function heartPath(g, x, y, s) { // s = half its width
    g.beginPath(); g.moveTo(x, y + s * 0.95);
    g.bezierCurveTo(x - s * 1.5, y - s * 0.1, x - s * 0.8, y - s * 1.15, x, y - s * 0.4);
    g.bezierCurveTo(x + s * 0.8, y - s * 1.15, x + s * 1.5, y - s * 0.1, x, y + s * 0.95);
  }
  // A sprite drawn turned and scaled; the caller resets the transform with plain()
  function spriteAt(c, x, y, rot, sx, sy) {
    var cs = Math.cos(rot) * DPR, sn = Math.sin(rot) * DPR;
    ctx.setTransform(cs * sx, sn * sx, -sn * sy, cs * sy, x * DPR, y * DPR);
    ctx.drawImage(c, -c.w / 2, -c.h / 2, c.w, c.h);
  }
  function plain() { ctx.setTransform(DPR, 0, 0, DPR, 0, 0); }
  function glowAt(c, x, y, r) { ctx.drawImage(c, x - r, y - r, r * 2, r * 2); }

  // ---------------------------------------------------------------- pieces that fly about (confetti, petals, coins...)
  var bits = [];
  function bit(o) { if (bits.length < (lite ? 130 : 260)) { o.age = 0; o.r = o.r || rand(0, 6); o.vr = o.vr === undefined ? rand(-4, 4) : o.vr; bits.push(o); } }
  // sprite, count, speed, gravity, seconds
  function burst(sprites, x, y, n, speed, grav, life) {
    if (lite) n = Math.ceil(n * 0.6);
    for (var i = 0; i < n; i++) {
      var a = rand(0, 6.28), v = rand(0.25, 1) * speed;
      bit({ c: pick(sprites), x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - speed * 0.5, g: grav, life: rand(0.7, 1) * life, s: rand(0.7, 1.15) });
    }
  }
  function drawBits(dt) {
    for (var i = bits.length - 1; i >= 0; i--) {
      var p = bits[i], drag = 1 - 1.3 * dt;
      p.age += dt;
      if (p.age > p.life || p.y > H + 40) { bits.splice(i, 1); continue; }
      p.vx *= drag; p.vy = p.vy * drag + p.g * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.r += p.vr * dt;
      ctx.globalAlpha = Math.min(1, (p.life - p.age) * 2.5);
      spriteAt(p.c, p.x, p.y, p.r, p.s, p.flat ? p.s : p.s * (0.35 + 0.65 * Math.abs(Math.sin(p.age * 5 + p.life * 9))));
    }
    plain();
    ctx.globalAlpha = 1;
  }
  function chips(cols) { return cols.map(function (c) { var l = layer(9, 6); l.g.fillStyle = c; l.g.fillRect(0, 0, 9, 6); return l; }); }

  // ---------------------------------------------------------------- fireworks: one stroke per burst and colour, so many sparks stay cheap
  var FCOL = ['#ff5d73', '#ffc94d', '#6fe3ff', '#b98cff', '#7dff9a', '#ff9d4d', '#ff8ad4', '#fff4d6'];
  var shells = [], booms = [], flashes = {};
  function launch(x, y, big) {
    if (shells.length + booms.length > (lite ? 6 : 11)) return;
    x = x === undefined ? rand(0.1, 0.9) * W : x;
    y = y === undefined ? rand(0.14, 0.42) * H : y;
    var y0 = scene.ground || H * 0.9;
    if (y > y0 - 20) y = y0 - 20;
    shells.push({ x: x + rand(-0.05, 0.05) * W, y: y0, x0: 0, y0: y0, tx: x, ty: y, u: 0, dur: rand(0.75, 1.05), big: big || rand(0.75, 1.15), col: pick(FCOL) });
    shells[shells.length - 1].x0 = shells[shells.length - 1].x;
  }
  function explode(x, y, size, col) {
    var kind = pick(['ball', 'ball', 'ring', 'willow', 'double']), n = lite ? 46 : 84, i, a, v, b, R = S * 0.36 * size;
    b = { x: x, y: y, col: kind === 'willow' ? '#ffd27a' : col, col2: kind === 'double' ? pick(FCOL) : null, age: 0, p: [], R: R,
      life: kind === 'willow' ? 2.9 : rand(1.5, 2), drag: 2.1, g: kind === 'willow' ? S * 0.13 : S * 0.1, tail: kind === 'willow' ? 0.5 : kind === 'ring' ? 0.14 : 0.3, twinkle: Math.random() < 0.4 };
    for (i = 0; i < n; i++) {
      a = i / n * 6.283 + rand(-0.05, 0.05);
      v = kind === 'ring' ? 1 : Math.sqrt(rand(0.12, 1));
      if (kind === 'double') v = i % 2 ? 0.48 : rand(0.92, 1);
      v *= R * b.drag;
      b.p.push(0, 0, Math.cos(a) * v, Math.sin(a) * v * (kind === 'ring' ? 0.55 : 1)); // x, y, vx, vy
    }
    booms.push(b);
    if (!flashes[col]) flashes[col] = glow(64, [[0, rgba(col, 0.55)], [0.25, rgba(col, 0.2)], [1, rgba(col, 0)]]);
    b.flash = flashes[col];
    if (soundOn && scene.bangs) bang(size);
  }
  function drawFireworks(dt) {
    var i, j, k, s, b, p, u, d, fade, step;
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (i = shells.length - 1; i >= 0; i--) {
      s = shells[i];
      s.u += dt / s.dur;
      if (s.u >= 1) { shells.splice(i, 1); explode(s.tx, s.ty, s.big, s.col); continue; }
      u = 1 - (1 - s.u) * (1 - s.u);
      d = Math.max(0, s.u - 0.09); d = 1 - (1 - d) * (1 - d);
      line(ctx, [s.x0 + (s.tx - s.x0) * d, s.y0 + (s.ty - s.y0) * d, s.x0 + (s.tx - s.x0) * u, s.y0 + (s.ty - s.y0) * u], 'rgba(255,220,160,.75)', 2);
    }
    for (i = booms.length - 1; i >= 0; i--) {
      b = booms[i]; p = b.p;
      b.age += dt;
      if (b.age > b.life) { booms.splice(i, 1); continue; }
      if (b.age < 0.5) { ctx.globalAlpha = 1 - b.age / 0.5; glowAt(b.flash, b.x, b.y, b.R * 1.7); }
      d = Math.max(0, 1 - b.drag * dt);
      for (j = 0; j < p.length; j += 4) { p[j + 2] *= d; p[j + 3] = p[j + 3] * d + b.g * dt; p[j] += p[j + 2] * dt; p[j + 1] += p[j + 3] * dt; }
      fade = Math.min(1, (b.life - b.age) / (b.life * 0.55));
      step = b.col2 ? 8 : 4;
      for (k = 0; k < step; k += 4) {
        ctx.strokeStyle = k ? b.col2 : b.col;
        for (s = 0; s < 2; s++) { // a faint tail towards the middle, then the bright spark
          ctx.globalAlpha = fade * (s ? (b.twinkle && b.age > b.life * 0.45 ? rand(0.35, 1) : 1) : 0.32);
          ctx.lineWidth = s ? 1.2 + 1.7 * fade : 1.3;
          u = 1 - (s ? 0.035 : b.tail);
          ctx.beginPath();
          for (j = k; j < p.length; j += step) { ctx.moveTo(b.x + p[j] * u, b.y + p[j + 1] * u); ctx.lineTo(b.x + p[j] + 0.5, b.y + p[j + 1]); }
          ctx.stroke();
        }
      }
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  // ---------------------------------------------------------------- sound, only ever after a tap
  // Tunes are traditional or long out of copyright: [note, beats, bass, second voice]; note 0 is a rest.
  // The same soft voice as the carols and the birthday tune, and the fireplace's crackle for fires.
  var actx = null, out = null, white = null, playing = null, soundOn = false;
  function audio() {
    var AC = window.AudioContext || window.webkitAudioContext, i, d;
    if (!AC) return false;
    if (!actx) {
      actx = new AC();
      out = actx.createGain();
      out.gain.value = 0.85;
      var dly = actx.createDelay(1), fb = actx.createGain(), wet = actx.createGain(), damp = actx.createBiquadFilter();
      dly.delayTime.value = 0.22; fb.gain.value = 0.28; wet.gain.value = 0.32;
      damp.type = 'lowpass'; damp.frequency.value = 1450;
      out.connect(actx.destination); out.connect(dly); dly.connect(damp); damp.connect(wet); wet.connect(actx.destination);
      damp.connect(fb); fb.connect(dly);
      white = actx.createBuffer(1, actx.sampleRate * 2, actx.sampleRate);
      d = white.getChannelData(0);
      for (i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    wakeAudio();
    return true;
  }
  // iOS pauses sound on a lock, call or Siri, and only a tap may start it again
  function wakeAudio() { if (actx && actx.state !== 'running' && actx.resume) { try { actx.resume(); } catch (e) { /* later */ } } }
  function note(bus, when, midi, dur, vel, bass) {
    midi += scene.tune.up || 0;
    if (scene.tune.bells && !bass) return bell(bus, when, midi, dur, vel);
    var f = 440 * Math.pow(2, (midi - 69) / 12), amp = bass ? vel * 0.8 : vel * 0.75 * Math.min(1, Math.pow(440 / f, 0.8)); // gentler from the middle notes up
    var att = 0.07, dec = bass ? Math.max(1.6, dur * 1.4) : Math.max(scene.short || 1.1, dur * 1.6);
    var flt = actx.createBiquadFilter();
    flt.type = 'lowpass'; flt.frequency.value = bass ? 700 : 1500; flt.Q.value = 0.5;
    flt.connect(bus);
    (bass ? [[1, 1]] : [[0.9992, 0.5], [1.0008, 0.5], [0.5, 0.3]]).forEach(function (h) {
      var o = actx.createOscillator(), g = actx.createGain();
      o.type = 'sine';
      o.frequency.value = f * h[0];
      g.gain.setValueAtTime(0, when);
      g.gain.linearRampToValueAtTime(amp * h[1], when + att);
      g.gain.setTargetAtTime(0, when + att, dec / 4);
      o.connect(g); g.connect(flt);
      o.start(when); o.stop(when + att + dec * 1.5);
    });
  }
  function bell(bus, when, midi, dur, vel) { // soft bells, tuned by ear: all quiet, round and slow to start, the middle notes the softest
    var f = 440 * Math.pow(2, (midi - 69) / 12), top = f > 740, high = top ? 440 / f : 0.53, len = Math.max(1.5, dur * 1.9);
    var amp = vel * 0.9 * Math.pow(Math.min(1, 440 / f), 1.2) * (top ? 0.8 : 0.56), att = 0.016 + 0.05 * (1 - high);
    [[1, 1, 1], [2, 0.16 * high * high, 0.6], [4, 0.06 * high * high * high, 0.22]].forEach(function (h) {
      var o = actx.createOscillator(), g = actx.createGain();
      o.type = 'sine';
      o.frequency.value = f * h[0];
      g.gain.setValueAtTime(0, when);
      g.gain.linearRampToValueAtTime(amp * h[1], when + att);
      g.gain.setTargetAtTime(0, when + att, len * h[2] / 4);
      o.connect(g); g.connect(bus);
      o.start(when); o.stop(when + len * h[2] * 1.5 + 0.05);
    });
  }
  function snap(when, freq, q, peak, decay) { // one crackle, as in the Christmas fireplace
    var src = actx.createBufferSource(), flt = actx.createBiquadFilter(), g = actx.createGain();
    src.buffer = white;
    flt.type = 'bandpass'; flt.frequency.value = freq; flt.Q.value = q;
    g.gain.setValueAtTime(0.0001, when);
    g.gain.linearRampToValueAtTime(peak, when + 0.0018);
    g.gain.exponentialRampToValueAtTime(0.0001, when + decay);
    src.connect(flt); flt.connect(g); g.connect(out);
    src.start(when, rand(0, 1.7), decay + 0.02);
  }
  function bang(size) { // a soft, far-off thump and a little fizz
    if (!actx || actx.state !== 'running') return;
    var t = actx.currentTime + 0.12, o = actx.createOscillator(), g = actx.createGain(), i;
    o.type = 'sine';
    o.frequency.setValueAtTime(95, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.3);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.11 * size, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    o.connect(g); g.connect(out); o.start(t); o.stop(t + 0.55);
    for (i = 0; i < 7; i++) snap(t + 0.25 + i * rand(0.05, 0.12), rand(1600, 3000), 2.6, rand(0.005, 0.018), 0.02);
  }
  function crackle() {
    var t = actx.currentTime + 0.01, roll = Math.random(), amp, i;
    if (roll < 0.34) {
      amp = rand(0.04, 0.095);
      snap(t, rand(1950, 4100), rand(2.2, 4), amp, rand(0.014, 0.032));
      for (i = irand(0, 4); i > 0; i--) snap(t + rand(0.02, 0.095) * i, rand(2400, 4800), 3.2, amp * rand(0.28, 0.65), rand(0.01, 0.022));
    } else if (roll < 0.46) snap(t, rand(760, 1480), 2.5, rand(0.035, 0.075), rand(0.026, 0.045));
    else if (roll < 0.5) snap(t, rand(195, 340), 2.8, rand(0.055, 0.1), rand(0.055, 0.09));
  }
  function stopSound() {
    if (!playing) return;
    clearInterval(playing.timer);
    if (playing.bus) { try { playing.bus.gain.setTargetAtTime(0, actx.currentTime, 0.06); } catch (e) { /* closing */ } }
    playing = null; soundOn = false;
    hud();
  }
  function startSound() {
    if (!audio()) { $('btn-sound').textContent = 'No sound here'; return; }
    var me = playing = { i: 0, next: 0, round: 0, bus: null }, T = scene.tune;
    soundOn = true;
    if (!T) {
      me.timer = setInterval(function () { if (actx.state === 'running' && scene.crackle) crackle(); }, 135);
      hud();
      return;
    }
    me.bus = actx.createGain();
    me.bus.connect(out);
    me.timer = setInterval(function () {
      if (actx.state !== 'running') return;
      if (!me.next || me.next < actx.currentTime - 0.5) me.next = actx.currentTime + 0.15; // starting, or back after a pause
      while (me.next < actx.currentTime + 0.45) {
        if (me.i >= T.notes.length) { // twice through, then quiet
          if (++me.round >= 2) { clearInterval(me.timer); setTimeout(function () { if (playing === me) stopSound(); }, 3500); return; }
          me.i = 0; me.next += T.gap === undefined ? 1 : T.gap;
        }
        var n = T.notes[me.i++], d = n[1] * T.beat * (me.round ? T.faster || 1 : 1);
        if (n[0]) note(me.bus, me.next, n[0], d, 0.085, false);
        if (n[2]) note(me.bus, me.next, n[2], d * 2, 0.05, true);
        if (n[3]) note(me.bus, me.next, n[3], d, 0.045, false);
        me.next += d;
      }
    }, 120);
    hud();
  }

  // ---------------------------------------------------------------- the words at the top
  function titles(a, b) {
    var changed = $('t1').textContent !== a || $('t2').textContent !== (b || '');
    if (!changed) return;
    $('t1').textContent = a;
    $('t2').textContent = b || '';
    $('t2').style.display = b ? '' : 'none';
    fitTitles();
  }
  function fitTitles() {
    [['t1', scene.size1 || 0.115], ['t2', scene.size2 || 0.07]].forEach(function (x) {
      var el = $(x[0]), px = Math.min(H * x[1], W * x[1] * 1.15, 96), w;
      if (!el.textContent) return;
      el.style.display = 'inline-block';
      el.style.fontSize = Math.round(px) + 'px';
      w = el.offsetWidth;
      el.style.display = '';
      if (w > W * 0.92) el.style.fontSize = Math.floor(px * W * 0.92 / w) + 'px';
    });
  }
  var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function clock() {
    var d = now(), m = d.getMinutes();
    if (scene.minute) scene.minute(d);
    setIfNew($('when'), 'textContent', DAYS[d.getDay()] + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()] + '  ·  ' + two(d.getHours()) + ':' + two(m));
    // the words drift a few pixels a minute so they don't mark the screen
    setIfNew($('title').style, 'marginLeft', Math.round(Math.sin(m * 0.5) * 5) + 'px');
    setIfNew($('title').style, 'marginTop', Math.round(Math.cos(m * 0.35) * 3) + 'px');
  }

  var SCENES = {};

  // ================================================================ New Year's Eve
  SCENES.newyear = function () {
    var me = { bangs: true, page: '#070b1f', col1: '#fff3d6', col2: '#ffd479' }, digits = {}, smokes = [], puff = glow(48, [[0, 'rgba(200,205,235,.22)'], [1, 'rgba(200,205,235,0)']]), nextFw = 1, demo = false, midnight = 0;
    var bulbs = [], groups = [], pup = null, wag = 0, petted = 0, flakes = [], face = {}, cheer = 0, spark = softDot('#ffe2a0', 64), BULB = ['#ff5a5a', '#ffd05a', '#5ee08a', '#5ab8ff', '#ff8ad4'], lamps = BULB.map(function (c) { return softDot(c, 32); }), warm = softDot('#ffcf7a', 128);
    // Auld Lang Syne, on soft bells a fifth above how it's written here
    me.tune = { beat: 0.62, up: 7, bells: true, notes: [[60, 1], [65, 1.5, 41], [65, .5], [65, 1], [69, 1], [67, 1.5, 48], [65, .5], [67, 1], [69, 1], [65, 1.5, 41], [65, .5], [69, 1], [72, 1], [74, 3, 46], [74, 1],
      [72, 1.5, 41], [69, .5], [69, 1], [65, 1], [67, 1.5, 48], [65, .5], [67, 1], [69, 1], [65, 1.5, 46], [62, .5], [62, 1, 48], [60, 1], [65, 3, 41], [74, 1],
      [72, 1.5, 41], [69, .5], [69, 1], [65, 1], [67, 1.5, 48], [65, .5], [67, 1], [74, 1], [72, 1.5, 41], [69, .5], [69, 1], [72, 1], [74, 3, 46], [74, 1],
      [72, 1.5, 41], [69, .5], [69, 1], [65, 1], [67, 1.5, 48], [65, .5], [67, 1], [69, 1], [65, 1.5, 46], [62, .5], [62, 1, 48], [60, 1], [65, 3, 41]] };
    // eve = counting down, party = New Year's Day, away = any other day (shown from Settings)
    function state(d) { return d.getMonth() === 11 && d.getDate() === 31 ? 'eve' : d.getMonth() === 0 && d.getDate() === 1 ? 'party' : 'away'; }
    function words(d) {
      var st = state(d), n;
      if (st === 'eve') titles('New Year\'s Eve');
      else if (st === 'party') titles('Happy New Year', String(d.getFullYear()));
      else {
        n = Math.round((new Date(d.getFullYear(), 11, 31) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5);
        titles('New Year\'s Eve', n === 1 ? 'Tomorrow' : 'In ' + n + ' days');
      }
    }
    me.minute = words;
    me.action = function () { return demo ? 'Stop' : 'See midnight'; };
    me.act = function () {
      demo = !demo;
      skew = 0;
      if (demo) skew = new Date(new Date().getFullYear(), 11, 31, 23, 59, 49).getTime() - Date.now();
      midnight = 0;
      clock();
    };
    function cottage(g, x, y, w, lit, rnd) { // y = its foot; snow on the roof, warm windows
      var h = w * 0.5, i, wx;
      g.fillStyle = '#2a2442'; g.fillRect(x - w / 2, y - h, w, h);
      g.fillStyle = '#231d38'; g.fillRect(x + w * 0.2, y - h * 1.95, w * 0.12, h * 0.8);
      g.fillStyle = '#e6ecff'; g.fillRect(x + w * 0.185, y - h * 2.0, w * 0.15, h * 0.1);
      poly(g, [x - w * 0.62, y - h * 0.94, x - w * 0.36, y - h * 1.75, x + w * 0.36, y - h * 1.75, x + w * 0.62, y - h * 0.94], '#c9d4f5');
      poly(g, [x - w * 0.62, y - h * 0.94, x - w * 0.57, y - h * 1.1, x + w * 0.57, y - h * 1.1, x + w * 0.62, y - h * 0.94], '#93a2d2');
      for (i = 0; i < 3; i++) {
        wx = x + (i - 1) * w * 0.31;
        if (i === 1) { g.fillStyle = '#5a2f3a'; g.fillRect(wx - w * 0.06, y - h * 0.62, w * 0.12, h * 0.62); continue; }
        g.fillStyle = lit && rnd() < 0.85 ? '#ffcf7a' : '#4a4468'; g.fillRect(wx - w * 0.075, y - h * 0.68, w * 0.15, h * 0.36);
        g.fillStyle = '#2a2442'; g.fillRect(wx - 0.7, y - h * 0.68, 1.4, h * 0.36); g.fillRect(wx - w * 0.075, y - h * 0.51, w * 0.15, 1.4);
      }
      smokes.push({ x: x + w * 0.26, y: y - h * 2.05, s: w });
      string(x - w * 0.6, y - h * 0.93, x + w * 0.6, y - h * 0.93, h * 0.07);
    }
    function string(x0, y0, x1, y1, sag) { // Christmas lights; they twinkle in draw()
      var n = Math.max(3, Math.round(Math.sqrt((x1 - x0) * (x1 - x0) + (y1 - y0) * (y1 - y0)) / (S * (lite ? 0.036 : 0.026)))), i, u, g = fg.g;
      g.strokeStyle = '#171b38'; g.lineWidth = 1.2;
      g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo((x0 + x1) / 2, (y0 + y1) / 2 + sag * 2, x1, y1); g.stroke();
      for (i = 0; i <= n; i++) { u = i / n; bulb(x0 + (x1 - x0) * u, y0 + (y1 - y0) * u + sag * 4 * u * (1 - u) + 1.5); }
    }
    function bulb(x, y) { var c = bulbs.length % BULB.length; bulbs.push({ x: x, y: y, c: c, p: bulbs.length * 2.4 }); disc(fg.g, x, y, Math.max(1.4, S * 0.0032), BULB[c]); }
    function hall(g, x, y, u) { // the village hall with its clock; u = its height
      var i, a, r = u * 0.125, cy = y - u * 0.6;
      g.fillStyle = '#3b2f52'; g.fillRect(x - u * 0.36, y - u * 0.3, u * 0.72, u * 0.3);
      poly(g, [x - u * 0.42, y - u * 0.29, x - u * 0.3, y - u * 0.46, x + u * 0.3, y - u * 0.46, x + u * 0.42, y - u * 0.29], '#d5defa');
      poly(g, [x - u * 0.42, y - u * 0.29, x - u * 0.4, y - u * 0.32, x + u * 0.4, y - u * 0.32, x + u * 0.42, y - u * 0.29], '#93a2d2');
      g.fillStyle = '#4a3a60'; g.fillRect(x - u * 0.16, y - u * 0.78, u * 0.32, u * 0.78);
      poly(g, [x - u * 0.21, y - u * 0.77, x, y - u, x + u * 0.21, y - u * 0.77], '#e6ecff');
      poly(g, [x - u * 0.21, y - u * 0.77, x - u * 0.183, y - u * 0.8, x + u * 0.183, y - u * 0.8, x + u * 0.21, y - u * 0.77], '#93a2d2');
      for (i = -1; i < 2; i += 2) [0.22, 0.31].forEach(function (k) {
        g.fillStyle = '#ffcf7a'; g.fillRect(x + i * u * k - u * 0.026, y - u * 0.22, u * 0.052, u * 0.12);
        g.fillStyle = '#3b2f52'; g.fillRect(x + i * u * k - 0.7, y - u * 0.22, 1.4, u * 0.12);
      });
      g.fillStyle = '#ffcf7a'; g.beginPath(); g.arc(x, y - u * 0.2, u * 0.075, Math.PI, 0); g.fill();
      g.fillStyle = '#7a3540'; g.fillRect(x - u * 0.075, y - u * 0.2, u * 0.15, u * 0.2);
      g.fillStyle = '#4a2430'; g.fillRect(x - 0.8, y - u * 0.2, 1.6, u * 0.2);
      g.globalAlpha = 0.55; glowAtOn(g, warm, x, cy, r * 2.6); g.globalAlpha = 1;
      disc(g, x, cy, r * 1.13, '#241b36'); disc(g, x, cy, r, '#fff0c9');
      for (i = 0; i < 12; i++) { a = i * Math.PI / 6; line(g, [x + Math.sin(a) * r * (i % 3 ? 0.84 : 0.74), cy - Math.cos(a) * r * (i % 3 ? 0.84 : 0.74), x + Math.sin(a) * r * 0.93, cy - Math.cos(a) * r * 0.93], '#3a2a44', i % 3 ? 1.2 : 2.4); }
      face = { x: x, y: cy, r: r };
      string(x - u * 0.41, y - u * 0.285, x - u * 0.16, y - u * 0.285, u * 0.012); string(x + u * 0.16, y - u * 0.285, x + u * 0.41, y - u * 0.285, u * 0.012);
      string(x - u * 0.205, y - u * 0.765, x, y - u * 0.985, 0); string(x, y - u * 0.985, x + u * 0.205, y - u * 0.765, 0);
    }
    function glowAtOn(g, c, x, y, r) { g.drawImage(c, x - r, y - r, r * 2, r * 2); }
    function xmasTree(g, x, y, h) {
      var i, k, w, top, b;
      g.globalAlpha = 0.5; glowAtOn(g, warm, x, y - h * 0.45, h * 0.7); g.globalAlpha = 1;
      g.fillStyle = '#3a2430'; g.fillRect(x - h * 0.03, y - h * 0.12, h * 0.06, h * 0.12);
      for (i = 3; i >= 0; i--) { top = y - h * (0.97 - i * 0.2); w = h * (0.13 + i * 0.07); b = top + h * 0.28; poly(g, [x - w, b, x, top, x + w, b], i % 2 ? '#1d5242' : '#23604c'); }
      for (i = 0; i < 4; i++) { w = h * (0.1 + i * 0.066); b = y - h * (0.74 - i * 0.2); for (k = 0; k <= i + 2; k++) { top = k / (i + 2); bulb(x - w + 2 * w * top, b + Math.sin(top * Math.PI) * h * 0.035); } }
      glowAtOn(g, warm, x, y - h * 0.98, h * 0.13);
      g.fillStyle = '#ffe9a8'; g.beginPath();
      for (i = 0; i < 10; i++) { k = h * (i % 2 ? 0.022 : 0.055); g.lineTo(x + Math.sin(i * Math.PI / 5) * k, y - h * 0.98 - Math.cos(i * Math.PI / 5) * k); }
      g.fill();
    }
    // The villagers, in huddles. Each is drawn twice, looking at a neighbour and looking up at the clock or the fireworks;
    // the arms are drawn in draw(), as they go up at midnight. Heights are in parts of h, from the feet.
    var PET = 4, COATS = ['#3a4c78', '#7d3848', '#3b6152', '#a08058', '#6d7389', '#5f4a70', '#3f6878'], KNIT = ['#d8ccb6', '#a8514c', '#c29b50', '#93a7c2', '#8ea98b', '#b8848c']; // winter colours, one accent each
    var SKIN = ['#f5cfae', '#dba677', '#96623f', '#f8dcc4'], HAIR = ['#4a3128', '#7d4630', '#a98a52', '#2c2429'];
    function darker(hex, k) { return 'rgb(' + [1, 3, 5].map(function (i) { return Math.round(parseInt(hex.slice(i, i + 2), 16) * k); }).join(',') + ')'; }
    function villager(o, h, look) {
      var l = layer(h * 0.6, h * 1.2), g = l.g, c = h * 0.3, f = h * 1.17, small = o.kind === 'c' || o.kind === 't', R = h * (small ? 0.1 : 0.082), hy = f - h * (small ? 0.85 : 0.875), s;
      if (!o.up) for (s = -1; s < 2; s += 2) { g.fillStyle = '#2b2a42'; g.fillRect(c + s * h * 0.048 - h * 0.03, f - h * 0.34, h * 0.06, h * 0.32); oval(g, c + s * h * 0.052, f - h * 0.018, h * 0.042, h * 0.02, '#2a2230'); }
      g.fillStyle = o.coat;
      g.beginPath(); g.moveTo(c - h * 0.035, f - h * 0.785); g.quadraticCurveTo(c - h * 0.112, f - h * 0.77, c - h * 0.115, f - h * 0.66);
      g.lineTo(c - h * 0.13, f - h * 0.3); g.quadraticCurveTo(c, f - h * 0.275, c + h * 0.13, f - h * 0.3);
      g.lineTo(c + h * 0.115, f - h * 0.66); g.quadraticCurveTo(c + h * 0.112, f - h * 0.77, c + h * 0.035, f - h * 0.785); g.fill();
      if (o.long && look) oval(g, c - look * R * 0.35, hy + R * 0.75, R * 0.85, R * 1.25, o.hair);
      oval(g, c, hy, R * 0.94, R * 1.08, o.hair);
      if (look) { // turned to a neighbour, smiling
        oval(g, c + look * R * 0.3, hy + R * 0.12, R * 0.68, R * 0.92, o.skin);
        poly(g, [c + look * R * 0.88, hy - R * 0.08, c + look * R * 1.12, hy + R * 0.24, c + look * R * 0.86, hy + R * 0.3], o.skin);
        g.strokeStyle = darker(o.skin, 0.5); g.lineCap = 'round'; g.lineWidth = Math.max(0.8, R * 0.09);
        g.beginPath(); g.arc(c + look * R * 0.58, hy + R * 0.1, R * 0.13, Math.PI * 1.1, Math.PI * 1.9); g.stroke();
        g.beginPath(); g.arc(c + look * R * 0.62, hy + R * 0.42, R * 0.2, look > 0 ? 0.5 : 1.2, look > 0 ? 1.94 : 2.64); g.stroke();
      }
      g.lineCap = 'round';
      line(g, [c - h * 0.045, f - h * 0.768, c + h * 0.045, f - h * 0.768], o.knit, h * 0.045); // scarf
      if (!look) {
        if (o.long) oval(g, c, hy + R * 0.8, R * 0.85, R * 1.3, o.hair);
        for (s = -1; s < 2; s++) line(g, [c + s * R * 0.32, hy, c + s * R * 0.42, hy + R * (o.long ? 1.6 : 0.75)], darker(o.hair, 0.82), Math.max(0.7, R * 0.08)); // strands, so it doesn't look like a face
      }
      if (o.hat === 'none') { g.fillStyle = o.hair; g.beginPath(); g.arc(c, hy - R * 0.2, R * 0.98, Math.PI, 0); g.quadraticCurveTo(c, hy - R * 0.6, c - R * 0.98, hy - R * 0.2); g.fill(); }
      else {
        g.fillStyle = o.knit; g.beginPath(); g.ellipse(c, hy - R * 0.22, R * 1.02, R * 1.05, 0, Math.PI, 0); g.fill();
        if (small) disc(g, c, hy - R * 1.32, R * 0.24, o.knit);
        line(g, [c - R * 0.88, hy - R * 0.27, c + R * 0.88, hy - R * 0.27], darker(o.knit, 0.84), R * 0.32);
      }
      // the light of the square from above, the night from below
      g.globalCompositeOperation = 'source-atop';
      g.fillStyle = vgrad(g, f - h, f, ['rgba(255,196,120,.2)', 'rgba(60,50,110,.05)', 'rgba(16,20,62,.5)']); g.fillRect(0, 0, l.w, l.h);
      return l;
    }
    // who: A adult, G grandparent, c child, t child on the shoulders of the one before; then what an outer hand holds: * sparkler, u mug
    function huddle(x, y, h, who, rnd) {
      var list = [], px = 0, i, k, o, q, s, last = null, total;
      who.split(' ').forEach(function (w, n) {
        k = groups.length * 3 + n;
        o = { kind: w[0], hold: w[1] || '', h: h * (w[0] === 'A' ? 0.95 + rnd() * 0.12 : w[0] === 'G' ? 0.9 : w[0] === 't' ? 0.56 : 0.6 + rnd() * 0.06), coat: COATS[(k * 3) % 7], knit: KNIT[(k * 5 + 1) % 6],
          skin: SKIN[(groups.length * 3 + (n > 1 ? 0 : n)) % 4], hair: w[0] === 'G' ? '#a9abb8' : HAIR[(k * 3) % 4], long: k % 3 === 1, hat: k % 3 === 2 ? 'none' : 'knit', p: rnd() * 5, up: w[0] === 't' };
        if (o.up) { o.on = last; o.x = last.x; last.carry = true; } else { if (last) px += (last.h + o.h) * 0.122; o.x = px; last = o; }
        list.push(o);
      });
      total = px;
      q = list.filter(function (p) { return !p.up; });
      list.forEach(function (p) { p.x += x - total / 2; p.y = p.up ? p.on.h * 0.86 - p.h * 0.3 : 0; });
      q.forEach(function (p, n) { p.side = {}; p.side[-1] = q[n - 1]; p.side[1] = q[n + 1]; });
      list.forEach(function (p, n) {
        var look = p.up || p.carry ? 0 : n === 0 ? 1 : p === q[q.length - 1] ? -1 : 0;
        p.turned = villager(p, p.h, look); p.back = look ? villager(p, p.h, 0) : p.turned;
        p.sleeve = darker(p.coat, 0.9); p.mitt = darker(p.knit, 0.85); p.arms = {};
        for (s = -1; s < 2; s += 2) { // elbow x,y and hand x,y at rest, then with hands up
          o = p.side && p.side[s];
          if (p.carry) k = [s * 0.16, 0.62, s * 0.09, 0.73];
          else if (o && Math.abs(o.h - p.h) < p.h * 0.25) k = [s * 0.15, 0.665 + (n % 2) * 0.04, s * 0.29, 0.66 + (n % 2) * 0.04]; // round each other's shoulders
          else if (o) k = [s * 0.13, (p.h > o.h ? 0.55 : 0.6), (o.x - p.x) / 2 / p.h + s * 0.015, Math.min(p.h, o.h) * 0.6 / p.h]; // hand in hand
          else if (p.hold === '*') k = [s * 0.17, 0.6, s * 0.23, 0.76];
          else if (p.hold === 'u') k = [s * 0.165, 0.57, s * 0.15, 0.68];
          else k = p.up ? [s * 0.15, 0.7, s * 0.18, 0.85] : [s * 0.15, 0.58, s * 0.125, 0.44];
          p.arms[s] = { r: k, u: p.carry ? k : [s * (o ? 0.14 : 0.175), 0.87, s * (o ? 0.14 : 0.215), 1.1], hold: o ? '' : p.hold };
        }
      });
      groups.push({ list: list, y: y });
    }
    function arms(p, t, y, j) {
      var s, a, k, w, hx, hy, h = p.h, i;
      for (s = -1; s < 2; s += 2) {
        a = p.arms[s];
        w = p.carry ? 0 : Math.sin(t * 4.2 + p.p * 9 + s) * 0.04 * j;
        k = function (n) { return a.r[n] + (a.u[n] - a.r[n]) * j; };
        hx = p.x + (k(2) + w) * h; hy = y - k(3) * h;
        ctx.strokeStyle = p.sleeve; ctx.lineWidth = h * 0.064;
        ctx.beginPath(); ctx.moveTo(p.x + s * h * 0.085, y - h * 0.725); ctx.lineTo(p.x + k(0) * h, y - k(1) * h); ctx.lineTo(hx, hy); ctx.stroke();
        if (a.hold === '*') {
          line(ctx, [hx, hy, hx + s * h * 0.05, hy - h * 0.2], '#d8d2c0', 1.5);
          glowAt(spark, hx + s * h * 0.05, hy - h * 0.2, h * 0.3);
          ctx.strokeStyle = '#fff2c4'; ctx.lineWidth = 1.2; ctx.beginPath();
          for (i = 0; i < 9; i++) { w = Math.random() * 6.28; var d = h * rand(0.04, 0.12); ctx.moveTo(hx + s * h * 0.05, hy - h * 0.2); ctx.lineTo(hx + s * h * 0.05 + Math.cos(w) * d, hy - h * 0.2 + Math.sin(w) * d); }
          ctx.stroke();
        } else if (a.hold === 'u') { ctx.fillStyle = '#d9d2c6'; ctx.fillRect(hx - h * 0.026, hy - h * 0.075, h * 0.052, h * 0.065); glowAt(puff, hx, hy - h * (0.16 + 0.03 * Math.sin(t * 2 + p.p)), h * 0.09); }
        disc(ctx, hx, hy, h * 0.034, p.mitt);
      }
    }
    function drawPeople(t, up, turn, hop) {
      ctx.lineCap = ctx.lineJoin = 'round';
      groups.forEach(function (q) {
        if (pup && pup.before === q) drawDog(t);
        q.list.forEach(function (p) {
          p.j = Math.min(1, Math.max(0, up * 1.6 - (p.p % 1) * 0.6)); // not all at the same moment
          var m = Math.max(p.j, hop * 0.7), img = turn ? p.back : p.turned;
          p.at = p.up ? p.on.at - p.y : q.y - Math.abs(Math.sin(t * 5 + p.p * 6)) * p.h * 0.05 * m;
          p.sway = Math.sin(t * 1.3 + q.y + q.list[0].p) * 0.02 * (1 - m); // the whole huddle sways gently together
          if (p.up) return;
          ctx.save(); ctx.translate(p.x, p.at); ctx.rotate(p.sway); ctx.drawImage(img, -img.w / 2, -p.h * 1.17, img.w, img.h); ctx.restore();
        });
        q.list.forEach(function (p) { if (!p.up) arms(p, t, p.at, p.j); });
        q.list.forEach(function (p) {
          if (!p.up) return;
          for (var s = -1; s < 2; s += 2) line(ctx, [p.x + s * p.h * 0.08, p.at - p.h * 0.33, p.x + s * p.h * 0.13, p.at - p.h * 0.04], '#2b2a42', p.h * 0.075);
          ctx.drawImage(p.back, p.x - p.back.w / 2, p.at - p.h * 1.17, p.back.w, p.back.h);
          arms(p, t, p.at, p.j);
        });
      });
      if (pup && !pup.before) drawDog(t);
    }
    function drawDog(t) { // the tail goes faster for the fireworks, and faster still when he's petted
      var z = pup.h, a = Math.sin(wag) * (petted > 0 ? 0.62 : 0.5) - 0.9, x = pup.x, y = pup.y - (petted > 0 ? Math.abs(Math.sin(t * 9)) * z * 0.05 : 0), i, u;
      line(ctx, [x - z * 0.2, y - z * 0.1, x - z * 0.2 - Math.cos(a) * z * 0.36, y - z * 0.1 + Math.sin(a) * z * 0.36], '#9a6e47', z * 0.1);
      ctx.drawImage(pup.c, x - pup.c.w / 2, y - pup.c.h, pup.c.w, pup.c.h);
      for (i = 0; i < 3 && petted > 0; i++) { // a few small hearts
        u = (PET - petted) * 0.7 - i * 0.45;
        if (u < 0 || u > 1) continue;
        ctx.globalAlpha = Math.sin(u * Math.PI) * 0.9; ctx.fillStyle = '#e58a96';
        heartPath(ctx, x + z * (0.1 + 0.16 * Math.sin(u * 5 + i * 2)), y - z * (1.12 + u * 0.75), z * 0.085); ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
    // Beside the buttons at the bottom, clear of people; on a narrow screen, just above the buttons
    function placeDog() {
      if (!pup) return;
      var pill = document.querySelector('.hud-bar').getBoundingClientRect(), half = pup.h * 0.62, all = [], x, step = 4;
      groups.forEach(function (q) { q.list.forEach(function (p) { if (!p.up) all.push({ x: p.x, y: q.y, r: p.h * 0.17 }); }); });
      function clear(px, py) { return all.every(function (p) { return Math.abs(p.x - px) > p.r + half || p.y < py - pup.h * 1.3; }); }
      pup.before = null; pup.y = H * 0.975;
      for (x = Math.max(pill.right + 14, W * 0.5) + half; x < W - half - 4; x += step) if (clear(x, pup.y)) { pup.x = x + Math.min(half * 0.4, 12); if (!clear(pup.x, pup.y) || pup.x > W - half) pup.x = x; return; }
      pup.y = Math.min(H * 0.95, pill.top - 10); pup.before = groups.filter(function (q) { return q.y > pup.y; })[0] || null;
      for (x = 0; x < W * 0.45; x += step) { if (clear(W * 0.53 + x, pup.y)) { pup.x = W * 0.53 + x; return; } if (clear(W * 0.53 - x, pup.y)) { pup.x = W * 0.53 - x; return; } }
      pup.x = W * 0.53;
    }
    function dog(z) {
      var l = layer(z, z * 1.1), g = l.g, c = z * 0.45, f = z * 1.08;
      oval(g, c, f - z * 0.28, z * 0.24, z * 0.29, '#a87a50'); oval(g, c + z * 0.1, f - z * 0.22, z * 0.12, z * 0.2, '#d8c6ae');
      oval(g, c + z * 0.14, f - z * 0.03, z * 0.13, z * 0.045, '#d8c6ae'); oval(g, c - z * 0.1, f - z * 0.03, z * 0.13, z * 0.045, '#a87a50');
      line(g, [c - z * 0.1, f - z * 0.53, c + z * 0.18, f - z * 0.5], '#a8514c', z * 0.09);
      disc(g, c + z * 0.06, f - z * 0.72, z * 0.2, '#a87a50'); oval(g, c + z * 0.24, f - z * 0.67, z * 0.13, z * 0.085, '#d8c6ae'); disc(g, c + z * 0.36, f - z * 0.7, z * 0.04, '#33262c');
      disc(g, c + z * 0.15, f - z * 0.77, z * 0.028, '#33262c'); oval(g, c - z * 0.08, f - z * 0.7, z * 0.075, z * 0.16, '#7d5637', 0.2);
      return l;
    }
    function snowman(g, x, y, h) {
      oval(g, x, y, h * 0.34, h * 0.06, 'rgba(50,60,110,.3)');
      disc(g, x, y - h * 0.24, h * 0.26, '#f4f7ff'); disc(g, x, y - h * 0.62, h * 0.18, '#ffffff');
      line(g, [x - h * 0.14, y - h * 0.47, x + h * 0.14, y - h * 0.47], '#e0443e', h * 0.07); line(g, [x + h * 0.09, y - h * 0.46, x + h * 0.13, y - h * 0.28], '#e0443e', h * 0.06);
      g.fillStyle = '#3a3350'; g.fillRect(x - h * 0.19, y - h * 0.79, h * 0.38, h * 0.045); g.fillRect(x - h * 0.12, y - h * 0.98, h * 0.24, h * 0.2);
      g.fillStyle = '#e0443e'; g.fillRect(x - h * 0.12, y - h * 0.84, h * 0.24, h * 0.05);
      disc(g, x - h * 0.06, y - h * 0.67, h * 0.02, '#33262c'); disc(g, x + h * 0.06, y - h * 0.67, h * 0.02); disc(g, x, y - h * 0.3, h * 0.02); disc(g, x, y - h * 0.19, h * 0.02);
      poly(g, [x, y - h * 0.65, x + h * 0.14, y - h * 0.6, x, y - h * 0.59], '#ff9a3d');
      g.strokeStyle = '#33262c'; g.lineWidth = h * 0.014; g.beginPath(); g.arc(x, y - h * 0.61, h * 0.085, 0.5, 2.64); g.stroke();
    }
    function pine(g, x, y, h, snow) {
      for (var i = 0; i < 3; i++) {
        var top = y - h * (1 - i * 0.24), w = h * (0.15 + i * 0.075), b = top + h * 0.42;
        poly(g, [x - w, b, x, top, x + w, b], '#1a2444');
        poly(g, [x - w * 0.5, top + h * 0.21, x, top, x + w * 0.5, top + h * 0.21, x + w * 0.15, top + h * 0.17, x - w * 0.12, top + h * 0.23], snow);
      }
      g.fillStyle = '#141b34'; g.fillRect(x - h * 0.02, y - h * 0.11, h * 0.04, h * 0.11);
    }
    me.build = function (g) {
      var f = fg.g, base = H * 0.86, rnd = seeded(4242), i, x, u, w, a, ph, foot = H * 0.835;
      me.ground = H * 0.74;
      g.fillStyle = vgrad(g, 0, base, ['#070b1f', '#121a45', '#3a2a5e']);
      g.fillRect(0, 0, W, H);
      stars(g, 110, H * 0.6);
      // snowy hills round a village square
      hills(f, H * 0.66, H * 0.045, 0.8, '#39457a'); hills(f, H * 0.72, H * 0.035, 3.6, '#5a68a3');
      for (i = 0; i < 30; i++) { x = rnd() * W; pine(f, x, hillY(x, H * 0.72, H * 0.035, 3.6) + 4, S * (0.045 + rnd() * 0.035), '#a9b6e4'); }
      hills(f, H * 0.785, H * 0.018, 1.9, '#8c9bd0');
      smokes = []; bulbs = []; groups = [];
      w = Math.min(S * 0.13, W * 0.17);
      (W < 600 ? [0.12, 0.88] : [0.08, 0.2, 0.32, 0.68, 0.8, 0.92]).forEach(function (u, k) { cottage(f, W * u, H * (0.815 + (k % 3) * 0.012), w * (0.8 + (k * 7 % 4) * 0.1), true, rnd); });
      for (i = 0; i < 12; i++) { x = (i < 6 ? rnd() * 0.05 : 0.95 + rnd() * 0.06) * W; pine(f, x, H * (0.84 + rnd() * 0.02), S * (0.12 + rnd() * 0.09), '#d5defa'); }
      u = Math.min(H * 0.35, W * 0.5);
      string(0, H * 0.67, W / 2 - u * 0.16, foot - u * 0.44, H * 0.035); string(W / 2 + u * 0.16, foot - u * 0.44, W, H * 0.67, H * 0.035);
      f.fillStyle = vgrad(f, H * 0.82, H, ['#aebbe8', '#7482bd']); f.beginPath(); f.moveTo(0, H * 0.84); f.quadraticCurveTo(W * 0.5, H * 0.82, W, H * 0.84); f.lineTo(W, H); f.lineTo(0, H); f.fill();
      hall(f, W / 2, foot, u);
      f.save(); f.beginPath(); f.rect(0, foot, W, H); f.clip(); f.translate(W / 2, foot); f.scale(1, 0.28); f.globalAlpha = 0.6; glowAtOn(f, warm, 0, 0, u * 1.3); f.restore(); // light on the snow
      xmasTree(f, W / 2 + u * (W < 600 ? 0.56 : 0.66), H * 0.865, u * 0.68);
      // the crowd
      ph = Math.min(H * 0.2, W * 0.26);
      a = W < 600 || W < H * 0.8;
      snowman(f, W * (a ? 0.1 : 0.215), H * 0.885, ph * 0.62);
      (a ? [[0.35, 0.885, 0.6, 'A c'], [0.28, 0.972, 1, 'A t Au c*'], [0.77, 0.965, 1, 'Au G c*']]
        : [[0.4, 0.882, 0.6, 'A A c'], [0.6, 0.887, 0.6, 'G G'], [0.1, 0.965, 1, 'c* A Au'], [0.325, 0.98, 1, 'A t c Au'], [0.55, 0.968, 1, 'Au G c*'], [0.755, 0.982, 1, 'A A Au'], [0.93, 0.965, 1, 'c* A']]).forEach(function (q) {
        x = W * q[0]; w = H * q[1];
        f.save(); f.translate(x, w); f.scale(1, 0.2); f.globalAlpha = 0.5; glowAtOn(f, warm, 0, 0, ph * q[2] * 1.1); f.restore(); // warm light where they stand
        huddle(x, w, ph * q[2], q[3], rnd);
        groups[groups.length - 1].list.forEach(function (p) { if (!p.up) oval(f, p.x, w, p.h * 0.16, p.h * 0.024, 'rgba(50,60,110,.3)'); });
      });
      w = Math.max(ph * 0.34, 26);
      pup = { c: dog(w), h: w, x: 0, y: 0, before: null };
      placeDog(); setTimeout(placeDog, 60); // again once the buttons have their words
      flakes = [];
      for (i = 0; i < (lite ? 35 : 70); i++) flakes.push({ x: rnd() * W, y: rnd() * H, v: H * (0.03 + rnd() * 0.05), r: 0.8 + rnd() * 1.5 });
      // the countdown's figures, drawn once each
      digits = {};
      ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', ':'].forEach(function (c) {
        var h = Math.min(S * 0.42, 330), l = layer(h * (c === ':' ? 0.32 : 0.62), h * 1.1);
        l.g.font = '700 ' + Math.round(h * 0.95) + 'px ' + FONT;
        l.g.textAlign = 'center'; l.g.textBaseline = 'middle';
        l.g.shadowColor = 'rgba(0,0,0,.6)'; l.g.shadowBlur = 10 * DPR;
        l.g.fillStyle = vgrad(l.g, h * 0.15, h * 0.95, ['#fff8e2', '#ffd479']);
        l.g.fillText(c, l.w / 2, l.h * 0.52);
        digits[c] = l;
      });
    };
    function figures(text, y, h, alpha) {
      var i, total = 0, k = h / digits['0'].h, x;
      for (i = 0; i < text.length; i++) total += digits[text[i]].w * k * 0.86;
      if (total > W * 0.9) { k *= W * 0.9 / total; total = W * 0.9; }
      x = W / 2 - total / 2;
      ctx.globalAlpha = alpha;
      for (i = 0; i < text.length; i++) { var l = digits[text[i]], w = l.w * k; ctx.drawImage(l, x - w * 0.07, y - l.h * k / 2, w, l.h * k); x += w * 0.86; }
      ctx.globalAlpha = 1;
    }
    me.draw = function (t, dt) {
      var d = now(), st = state(d), left, sec, a, m, since;
      if (st === 'party' && !midnight) {
        midnight = d.getTime();
        if (d.getHours() === 0 && d.getMinutes() < 2) { clock(); for (a = 0; a < 5; a++) launch(W * (0.14 + a * 0.18), H * rand(0.2, 0.36), 1.15); nextFw = 0.6; }
      }
      since = new Date(d.getFullYear(), 0, 1).getTime();
      since = (d.getTime() - since) / 1000;
      if (st === 'party' && (nextFw -= dt) <= 0) { launch(); nextFw = since < 900 ? rand(0.3, lite ? 1 : 0.7) : rand(1.6, 3.2); } // before midnight, only a tap sets one off
      drawFireworks(dt);
      ctx.drawImage(fg, 0, fgY, fg.w, fg.h);
      for (a = 0; a < smokes.length; a++) for (m = 0; m < 3; m++) { // chimney smoke
        sec = (t * 0.16 + m / 3 + a * 0.29) % 1;
        ctx.globalAlpha = Math.sin(sec * Math.PI);
        glowAt(puff, smokes[a].x + Math.sin(sec * 4 + a) * 5 + sec * 9, smokes[a].y - sec * smokes[a].s * 0.8, smokes[a].s * (0.09 + sec * 0.16));
      }
      for (a = 0; a < bulbs.length; a++) { // the Christmas lights
        m = Math.sin(t * 1.7 + bulbs[a].p);
        if (m < -0.6) continue;
        ctx.globalAlpha = 0.45 + 0.4 * m;
        glowAt(lamps[bulbs[a].c], bulbs[a].x, bulbs[a].y, S * 0.0145);
      }
      ctx.globalAlpha = 1;
      ctx.lineCap = 'round';
      m = d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
      a = m / 720 * 6.28319; line(ctx, [face.x, face.y, face.x + Math.sin(a) * face.r * 0.5, face.y - Math.cos(a) * face.r * 0.5], '#3a2a44', face.r * 0.12);
      a = m / 60 * 6.28319; line(ctx, [face.x, face.y, face.x + Math.sin(a) * face.r * 0.78, face.y - Math.cos(a) * face.r * 0.78], '#3a2a44', face.r * 0.08);
      disc(ctx, face.x, face.y, face.r * 0.09, '#3a2a44');
      left = (new Date(d.getFullYear() + 1, 0, 1).getTime() - d.getTime()) / 1000;
      cheer += ((st === 'party' || booms.length ? 1 : 0) - cheer) * Math.min(1, dt * 3.5); // hands up for the fireworks
      a = st === 'eve' && left <= 10;
      petted = Math.max(0, petted - dt);
      wag += dt * (petted > 0 ? 26 : cheer > 0.3 ? 15 : 7);
      drawPeople(t, cheer, a || cheer > 0.25, a ? 1 : 0);
      ctx.fillStyle = 'rgba(255,255,255,.75)'; ctx.beginPath(); // snow, until the fireworks take over
      for (a = 0; a < flakes.length; a++) {
        m = flakes[a]; m.y += m.v * dt; m.x += Math.sin(t * 0.8 + a) * 7 * dt;
        if (m.y > H + 4) { if (st === 'party') continue; m.y = -4; }
        ctx.moveTo(m.x + m.r, m.y); ctx.arc(m.x, m.y, m.r, 0, 6.3);
      }
      ctx.fill();
      if (st === 'eve') {
        sec = Math.ceil(left);
        if (sec <= 10) { a = 1 - (sec - left); figures(String(sec), H * 0.345, S * (0.26 + 0.09 * a), Math.min(1, a * 1.6 + 0.15)); }
        else figures(Math.floor(sec / 3600) + ':' + two(Math.floor(sec / 60) % 60) + ':' + two(sec % 60), H * 0.34, Math.min(S * 0.24, H * 0.24), 1);
      }
      if (demo && st === 'party' && d.getTime() - midnight > 60000) { me.act(); hud(); }
    };
    me.tap = function (x, y) {
      var near = pup ? Math.max(pup.h * 0.75, 34) : 0;
      if (pup && Math.abs(x - pup.x) < near && Math.abs(y - (pup.y - pup.h * 0.5)) < near) { petted = PET; return; }
      launch(x, y);
    };
    return me;
  };

  // ================================================================ Pancake Day
  SCENES.pancake = function () {
    var me = { page: '#2b4a52', col1: '#fff6e0', col2: '#ffd98a', crackle: true, action: 'Flip it', fgTop: 0 };
    var pan = {}, plate = {}, faces = {}, steam = [], puff = glow(48, [[0, 'rgba(255,255,255,.3)'], [1, 'rgba(255,255,255,0)']]);
    var cake = { mode: 'pour', u: 0, up: 'batter', turns: 0, rot: 1 }, stack = 0, flips = 0, idle = 0, sugar = chips(['#ffffff', '#fff4d0']);
    me.minute = function () { titles('Pancake Day', flips ? flips + (flips === 1 ? ' flip' : ' flips') : 'Tap the pan to flip'); };
    function face(col, spots, edge) {
      var r = pan.r * 0.8, l = layer(r * 2.04, r * 2.04), g = l.g, rnd = seeded(spots * 31 + 7), i, a, d;
      g.translate(l.w / 2, l.h / 2);
      disc(g, 0, 0, r, edge); disc(g, 0, 0, r * 0.93, col);
      for (i = 0; i < spots; i++) { a = rnd() * 6.283; d = Math.sqrt(rnd()) * r * 0.8; g.globalAlpha = 0.18 + rnd() * 0.25; oval(g, Math.cos(a) * d, Math.sin(a) * d, r * (0.05 + rnd() * 0.17), r * (0.04 + rnd() * 0.11), '#a8611f', rnd() * 3); }
      g.globalAlpha = 1;
      return l;
    }
    me.build = function (g) {
      var top = H * 0.7, ts = Math.max(44, S * 0.11), x, y, r, f = fg.g, i;
      g.fillStyle = vgrad(g, 0, top, ['#25434b', '#3b6a70']); g.fillRect(0, 0, W, H);
      for (y = 0; y * ts < top; y++) for (x = -1; x * ts < W; x++) { g.fillStyle = 'rgba(255,255,255,' + (0.025 + ((x * 7 + y * 13) % 5 + 5) % 5 * 0.008) + ')'; g.fillRect(x * ts + (y % 2) * ts / 2 + 2, y * ts + 2, ts - 4, ts - 4); }
      g.fillStyle = vgrad(g, top, H, ['#8a5a36', '#4d2f1d']); g.fillRect(0, top, W, H);
      g.fillStyle = '#b27a4b'; g.fillRect(0, top, W, 5);
      for (i = 1; i < 6; i++) { g.fillStyle = 'rgba(0,0,0,.08)'; g.fillRect(0, top + (H - top) * i / 6, W, 2); }
      r = Math.min(S * 0.27, W * 0.26);
      pan = { x: W * 0.4, y: H * 0.77, r: r };
      plate = { x: Math.min(W * 0.82, W - r * 0.72), y: H * 0.8, r: r * 0.66 };
      // hob, pan and handle
      oval(g, pan.x, pan.y + r * 0.2, r * 1.2, r * 0.38, 'rgba(0,0,0,.35)');
      oval(g, pan.x, pan.y + r * 0.13, r * 0.95, r * 0.31, '#e0682a'); oval(g, pan.x, pan.y + r * 0.12, r * 0.88, r * 0.28, '#3a2320');
      g.lineCap = 'round';
      line(g, [pan.x - r * 0.9, pan.y + r * 0.08, pan.x - r * 1.75, pan.y + r * 0.3], '#17181c', r * 0.13);
      line(g, [pan.x - r * 1.2, pan.y + r * 0.14, pan.x - r * 1.72, pan.y + r * 0.275], '#3b3d45', r * 0.04);
      oval(g, pan.x, pan.y + r * 0.1, r * 0.95, r * 0.32, '#1c1d22');
      oval(g, pan.x, pan.y, r, r * 0.33, '#4a4d57'); oval(g, pan.x, pan.y + r * 0.01, r * 0.94, r * 0.3, '#22242a');
      // plate
      oval(g, plate.x, plate.y + plate.r * 0.12, plate.r * 1.05, plate.r * 0.33, 'rgba(0,0,0,.3)');
      oval(g, plate.x, plate.y + plate.r * 0.05, plate.r, plate.r * 0.32, '#a9bfd0'); oval(g, plate.x, plate.y, plate.r, plate.r * 0.31, '#f4f8fb'); oval(g, plate.x, plate.y + 1, plate.r * 0.74, plate.r * 0.21, '#dde8ef');
      // a lemon, a sugar bowl and a jug of batter on the shelf
      y = top * 0.985; x = W * 0.62;
      if (W > 600) {
        oval(g, x, y - S * 0.03, S * 0.045, S * 0.034, '#f6d33c', -0.2); disc(g, x + S * 0.045, y - S * 0.04, S * 0.01, '#e3bd22');
        x = W * 0.07; g.fillStyle = '#dfe9ee'; g.fillRect(x, y - S * 0.15, S * 0.11, S * 0.155); poly(g, [x, y - S * 0.15, x - S * 0.025, y - S * 0.16, x, y - S * 0.12], '#dfe9ee');
        g.strokeStyle = '#dfe9ee'; g.lineWidth = S * 0.014; g.beginPath(); g.arc(x + S * 0.115, y - S * 0.075, S * 0.036, -1.5, 1.5); g.stroke();
        g.fillStyle = '#7fb2bd'; g.fillRect(x, y - S * 0.1, S * 0.11, S * 0.014);
      }
      faces = { batter: face('#f6e2b0', 9, '#ecd094'), gold: face('#e6ae58', 34, '#f0c67c') };
      f.clearRect(0, 0, W, H);
    };
    // one pancake seen from above at an angle; tilt 1 = facing us
    function disk(x, y, r, sy, up, thick) {
      var k = r / (pan.r * 0.8), img = faces[up];
      ctx.save();
      ctx.translate(x, y);
      ctx.save(); ctx.translate(0, thick); ctx.scale(1, Math.max(0.02, Math.abs(sy))); disc(ctx, 0, 0, r, '#b87a35'); ctx.restore();
      ctx.scale(k, k * Math.max(0.02, Math.abs(sy)));
      ctx.drawImage(img, -img.w / 2, -img.h / 2, img.w, img.h);
      ctx.restore();
    }
    function top(n) { return plate.y - n * plate.r * 0.1; }
    me.act = function () {
      if (cake.mode !== 'cook') return;
      cake.mode = 'fly'; cake.u = 0; idle = 0;
      cake.rot = pick([1, 1, 3]); cake.dest = cake.turns ? 'plate' : 'pan';
      flips++;
      setTimeout(me.minute, 900);
    };
    me.tap = function (x, y) {
      if (Math.abs(x - plate.x) < plate.r && Math.abs(y - plate.y) < plate.r * 0.8 && stack) burst(sugar, plate.x, top(stack) - 10, 24, S * 0.25, S * 0.5, 1.6);
      else me.act();
    };
    me.draw = function (t, dt) {
      var i, a, u, sy, x, y, r = pan.r * 0.8, p, s;
      idle += dt;
      if (cake.mode === 'cook' && idle > 14) me.act();
      for (i = 0; i < stack; i++) disk(plate.x + Math.sin(i * 2.7) * plate.r * 0.03, top(i), plate.r * 0.8, 0.29, 'gold', plate.r * 0.075);
      if (stack > 2) { x = plate.x; y = top(stack - 1); oval(ctx, x - plate.r * 0.2, y, plate.r * 0.17, plate.r * 0.06, '#f8e27a'); oval(ctx, x - plate.r * 0.2, y, plate.r * 0.13, plate.r * 0.043, '#fdf3b4'); poly(ctx, [x + plate.r * 0.1, y - plate.r * 0.05, x + plate.r * 0.3, y - plate.r * 0.02, x + plate.r * 0.27, y + plate.r * 0.06, x + plate.r * 0.07, y + plate.r * 0.03], '#fff0a8'); }
      if (cake.mode === 'pour') {
        cake.u += dt / 1.3;
        u = Math.min(1, cake.u); a = 1 - (1 - u) * (1 - u);
        if (u < 0.75) line(ctx, [pan.x, pan.y - H * 0.3 + H * 0.28 * Math.max(0, u * 4 - 2), pan.x, pan.y - H * 0.02], '#f6e2b0', 7);
        if (a > 0.05) disk(pan.x, pan.y - 2, r * a, 0.29, 'batter', 2);
        if (u >= 1) { cake.mode = 'cook'; cake.up = 'batter'; cake.turns = 0; idle = 0; }
      } else if (cake.mode === 'cook') {
        disk(pan.x + Math.sin(t * 9) * 0.7, pan.y - 3, r, 0.29, cake.up, pan.r * 0.045);
      } else {
        cake.u += dt / (cake.rot === 1 ? 1 : 1.35);
        u = Math.min(1, cake.u);
        a = u * Math.PI * cake.rot;
        sy = 0.29 * Math.cos(a) + 0.95 * Math.sin(a);
        s = cake.dest === 'plate' ? 1 + (plate.r / pan.r - 1) * u : 1;
        x = pan.x + (cake.dest === 'plate' ? (plate.x - pan.x) * u : 0);
        y = pan.y + (cake.dest === 'plate' ? (top(stack) - pan.y) * u : 0) - Math.sin(u * Math.PI) * H * (cake.rot === 1 ? 0.27 : 0.36);
        disk(x, y, r * s, sy, (Math.floor(a / Math.PI + 0.095) % 2 ? 'gold' : cake.up), pan.r * 0.045 * Math.cos(a));
        if (u >= 1) {
          if (cake.dest === 'pan') { cake.mode = 'cook'; cake.up = 'gold'; cake.turns = 1; idle = 0; }
          else {
            if (++stack > 7) { stack = 1; burst(sugar, plate.x, plate.y - 20, 50, S * 0.5, S * 0.5, 2); }
            cake.mode = 'pour'; cake.u = -0.25;
          }
        }
      }
      if (Math.random() < dt * 2.2 && steam.length < 9) steam.push({ x: pan.x + rand(-0.5, 0.5) * r, age: 0, ph: rand(0, 6) });
      for (i = steam.length - 1; i >= 0; i--) {
        p = steam[i]; p.age += dt;
        if (p.age > 3) { steam.splice(i, 1); continue; }
        ctx.globalAlpha = Math.sin(p.age / 3 * Math.PI);
        glowAt(puff, p.x + Math.sin(p.age * 2 + p.ph) * 8, pan.y - 10 - p.age * H * 0.09, 18 + p.age * 16);
      }
      ctx.globalAlpha = 1;
    };
    return me;
  };

  // ================================================================ Valentine's Day
  SCENES.valentine = function () {
    var me = { page: '#3a1238', col1: '#ffe9ef', col2: '#ffb3c8', action: 'Send some love', fgTop: 0 };
    var hearts = [], sprites = [], bitsH = [], birds = [], perch = {}, next = 0;
    // Pachelbel's Canon: the bass and the first line, then the second line above it
    me.tune = { beat: 0.62, gap: 0.3, notes: [[78, 2, 50], [76, 2, 45], [74, 2, 47], [73, 2, 42], [71, 2, 43], [69, 2, 38], [71, 2, 43], [73, 2, 45],
      [74, 2, 50, 78], [73, 2, 45, 76], [71, 2, 47, 74], [69, 2, 42, 73], [67, 2, 43, 71], [66, 2, 38, 69], [67, 2, 43, 71], [64, 2, 45, 73], [62, 4, 50, 74]] };
    me.minute = function () { titles('Happy Valentine\'s Day'); };
    function heart(col, s) {
      var l = layer(s * 2.6, s * 2.4), g = l.g;
      g.translate(l.w / 2, l.h / 2);
      heartPath(g, 0, 0, s); g.fillStyle = vgrad(g, -s, s, [rgba(col, 1), rgba(col, 0.75)]); g.fill();
      g.globalAlpha = 0.45; oval(g, -s * 0.48, -s * 0.38, s * 0.24, s * 0.13, '#ffffff', -0.7);
      return l;
    }
    function bird(body, wing, dir) {
      var s = S * 0.075, l = layer(s * 3.4, s * 2.8), g = l.g;
      g.translate(l.w / 2, l.h * 0.55); g.scale(dir, 1);
      poly(g, [-s * 0.6, s * 0.1, -s * 1.5, s * 0.75, -s * 1.25, s * 0.95, -s * 0.3, s * 0.6], wing);
      oval(g, 0, s * 0.15, s * 0.88, s * 0.72, body, 0.25);
      disc(g, s * 0.5, -s * 0.5, s * 0.52, body);
      oval(g, s * 0.22, s * 0.36, s * 0.5, s * 0.4, 'rgba(255,240,235,.55)', 0.3);
      oval(g, -s * 0.22, s * 0.12, s * 0.55, s * 0.33, wing, 0.5);
      poly(g, [s * 0.97, -s * 0.6, s * 1.24, -s * 0.44, s * 0.95, -s * 0.33], '#ffc46b');
      disc(g, s * 0.67, -s * 0.58, s * 0.085, '#2a1322'); disc(g, s * 0.7, -s * 0.61, s * 0.03, '#ffffff');
      g.globalAlpha = 0.5; disc(g, s * 0.55, -s * 0.33, s * 0.12, '#ff7f9f'); g.globalAlpha = 1;
      return l;
    }
    function newHeart(h, any) { h.c = pick(sprites); h.x = rand(0, W); h.y = any ? rand(0, H) : H + 40; h.v = rand(14, 38); h.ph = rand(0, 6); h.s = rand(0.45, 1); return h; }
    me.build = function (g) {
      var i, mr = S * 0.2, mx = W * 0.5, my = H * 0.52, y, rnd = seeded(99), x;
      g.fillStyle = vgrad(g, 0, H, ['#2a0f33', '#6a1f4f', '#c24d6d', '#f08a7d']); g.fillRect(0, 0, W, H);
      stars(g, 60, H * 0.4);
      moon(g, mx, my, mr, '#ffe6d0');
      hills(g, H * 0.86, H * 0.03, 1, '#5b1c46'); hills(g, H * 0.92, H * 0.025, 4, '#3a1238');
      perch = { x: mx, y: my + mr * 0.72 };
      g.lineCap = 'round'; g.strokeStyle = '#2a0f26';
      g.lineWidth = S * 0.026; g.beginPath(); g.moveTo(-10, H * 0.72); g.bezierCurveTo(W * 0.2, H * 0.66, W * 0.3, perch.y + 4, W * 0.72, perch.y); g.stroke();
      g.lineWidth = S * 0.012; g.beginPath(); g.moveTo(W * 0.6, perch.y); g.quadraticCurveTo(W * 0.75, perch.y - S * 0.02, W * 0.82, perch.y - S * 0.09); g.stroke();
      g.beginPath(); g.moveTo(W * 0.22, H * 0.685); g.quadraticCurveTo(W * 0.27, H * 0.62, W * 0.26, H * 0.57); g.stroke();
      for (i = 0; i < 26; i++) { x = rnd(); y = H * 0.71 + (perch.y - H * 0.71) * Math.min(1, x * 1.7); if (Math.abs(x * W * 0.8 - mx) > S * 0.2) { g.save(); g.translate(x * W * 0.8, y - S * 0.012 - rnd() * S * 0.03); g.rotate(rnd() - 0.5); heartPath(g, 0, 0, S * (0.008 + rnd() * 0.008)); g.fillStyle = pick(['#ff8fab', '#ff5d85', '#ffc2d1']); g.fill(); g.restore(); } }
      sprites = ['#ff5d85', '#ff8fab', '#e63868', '#ffc2d1'].map(function (c) { return heart(c, Math.max(14, S * 0.032)); });
      bitsH = ['#ff5d85', '#ffc2d1', '#ff8fab'].map(function (c) { return heart(c, Math.max(6, S * 0.012)); });
      birds = [bird('#5fa8d8', '#3b7fb3', 1), bird('#f27a92', '#c94f70', -1)];
      hearts = [];
      for (i = 0; i < (lite ? 14 : 26); i++) hearts.push(newHeart({}, true));
    };
    me.act = function () { // a heart made of hearts
      for (var i = 0; i < 40; i++) {
        var a = i / 40 * 6.283, k = S * 0.62, sx = 16 * Math.pow(Math.sin(a), 3) / 17, sy = -(13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)) / 17;
        bit({ c: pick(bitsH), x: perch.x, y: perch.y - S * 0.22, vx: sx * k, vy: sy * k, g: S * 0.03, life: 2.6, s: 1.3, r: 0.001, vr: 0, flat: true });
      }
      next = 0.35;
    };
    me.tap = function (x, y) { burst(bitsH, x, y, 22, S * 0.45, S * 0.35, 1.8); if (Math.abs(x - perch.x) < S * 0.2 && Math.abs(y - perch.y) < S * 0.2) next = 0.5; };
    me.draw = function (t, dt) {
      var i, h, s = S * 0.075, hop = 0, near;
      for (i = 0; i < hearts.length; i++) {
        h = hearts[i]; h.y -= h.v * dt;
        if (h.y < -40) newHeart(h);
        ctx.globalAlpha = 0.35 + h.s * 0.5;
        spriteAt(h.c, h.x + Math.sin(t * 0.7 + h.ph) * 16, h.y, Math.sin(t * 0.9 + h.ph) * 0.2, h.s, h.s);
      }
      plain(); ctx.globalAlpha = 1;
      if (next > 0) { next -= dt; hop = Math.abs(Math.sin(next * 9)) * s * 0.35; }
      near = Math.max(0, Math.sin(t * 0.45)) * s * 0.16; // now and then they lean together
      spriteAt(birds[0], perch.x - s * 1.12 + near, perch.y - s * 0.82 - hop, Math.sin(t * 1.3) * 0.03 + near / s * 0.4, 1, 1);
      spriteAt(birds[1], perch.x + s * 1.12 - near, perch.y - s * 0.82 - hop * 0.8, Math.sin(t * 1.1 + 1) * 0.03 - near / s * 0.4, 1, 1);
      plain();
    };
    return me;
  };

  // ================================================================ St Patrick's Day
  SCENES.patrick = function () {
    var me = { page: '#0e3b2e', col1: '#f3ffe6', col2: '#ffe08a', short: 0.5, fgTop: 0 };
    var leaves = [], sprites = [], gold = [], bushes = [], bushCv, potCv, found = false, tries = 0, up = 0, spurt = 0;
    // The Irish Washerwoman
    me.tune = { beat: 0.19, gap: 1, notes: [[74, 1], [72, 1], [71, 1, 43], [67, 1], [67, 1], [62, 1, 50], [67, 1], [67, 1], [71, 1, 43], [67, 1], [71, 1], [74, 1, 50], [72, 1], [71, 1],
      [72, 1, 45], [69, 1], [69, 1], [64, 1, 52], [69, 1], [69, 1], [72, 1, 45], [69, 1], [72, 1], [76, 1, 50], [74, 1], [72, 1],
      [71, 1, 43], [67, 1], [67, 1], [62, 1, 50], [67, 1], [67, 1], [71, 1, 43], [67, 1], [71, 1], [74, 1, 47], [72, 1], [71, 1],
      [72, 1, 48], [71, 1], [72, 1], [69, 1, 50], [74, 1], [72, 1], [71, 1, 43], [67, 1], [67, 1], [67, 2, 43]] };
    me.minute = function () { titles('Happy St Patrick\'s Day', found ? 'You found the gold!' : tries ? 'Not there, try another' : 'Which bush hides the gold?'); };
    me.action = function () { return found ? 'Hide it again' : ''; };
    function hide() { found = false; tries = 0; up = 0; me.pot = irand(0, bushes.length); bushes.forEach(function (b) { b.shake = 0; b.seen = false; }); }
    me.act = function () { hide(); me.minute(); };
    function shamrock(s, col, dark) {
      var l = layer(s * 2.5, s * 2.5), g = l.g, i;
      g.translate(l.w / 2, l.h * 0.46);
      g.strokeStyle = dark; g.lineWidth = s * 0.13; g.lineCap = 'round'; g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(s * 0.05, s * 0.7, s * 0.35, s * 1.15); g.stroke();
      for (i = 0; i < 3; i++) { g.save(); g.rotate(i * 2.094); heartPath(g, 0, -s * 0.52, s * 0.42); g.fillStyle = col; g.fill(); line(g, [0, -s * 0.1, 0, -s * 0.6], dark, s * 0.04); g.restore(); }
      return l;
    }
    me.build = function (g) {
      var i, r, cols = ['#ff5a5a', '#ff9d3d', '#ffe14d', '#5fd86a', '#4db5ff', '#5a6bff', '#b06bff'], n = W < 600 ? 4 : 5, bw = Math.min(W / n * 0.78, S * 0.24), rnd = seeded(5), x, y, b, k, old = me.pot;
      g.fillStyle = vgrad(g, 0, H * 0.75, ['#1d5f78', '#4b9fa8', '#a9d9c0']); g.fillRect(0, 0, W, H);
      g.globalAlpha = 0.5; r = Math.min(W * 0.56, H * 0.72);
      cols.forEach(function (c, i2) { g.strokeStyle = c; g.lineWidth = r * 0.031; g.beginPath(); g.arc(W * 0.5, H * 0.86, r - i2 * r * 0.03, Math.PI, 0); g.stroke(); });
      g.globalAlpha = 0.6;
      [[0.13, 0.33, 1], [0.86, 0.38, 0.8]].forEach(function (c) { [[0, 0, 1], [-1, 0.25, 0.7], [1, 0.25, 0.75]].forEach(function (d) { oval(g, W * c[0] + d[0] * S * 0.06 * c[2], H * c[1] + d[1] * S * 0.05, S * 0.075 * d[2] * c[2], S * 0.04 * d[2] * c[2], '#ffffff'); }); });
      g.globalAlpha = 1;
      hills(g, H * 0.66, H * 0.04, 0.6, '#3f9a5a'); hills(g, H * 0.74, H * 0.035, 2.8, '#2b7f49'); hills(g, H * 0.83, H * 0.02, 5, '#1c6239');
      for (i = 0; i < 60; i++) { x = rnd() * W; y = H * (0.86 + rnd() * 0.13); g.globalAlpha = 0.5; line(g, [x, y, x + 3, y - 9], '#2f8a50', 2); line(g, [x + 5, y, x + 3, y - 7], '#2f8a50', 2); }
      g.globalAlpha = 1;
      b = bushCv = layer(bw * 1.2, bw * 0.95); k = b.g;
      oval(k, b.w / 2, b.h * 0.76, b.w * 0.42, b.h * 0.16, '#1a6b36');
      [[0.5, 0.42, 0.29], [0.24, 0.6, 0.23], [0.76, 0.6, 0.23], [0.5, 0.62, 0.27], [0.36, 0.38, 0.2], [0.65, 0.4, 0.2]].forEach(function (c, j) { disc(k, c[0] * b.w, c[1] * b.h, c[2] * b.w * 0.8, ['#1f7a3e', '#1a6b36', '#1a6b36', '#238746', '#2a934e', '#2a934e'][j]); });
      k.globalAlpha = 0.5; for (i = 0; i < 40; i++) disc(k, b.w * (0.15 + rnd() * 0.7), b.h * (0.25 + rnd() * 0.5), b.w * 0.013, '#5cc77a'); k.globalAlpha = 1;
      potCv = layer(bw * 0.8, bw * 0.8); k = potCv.g; r = bw * 0.28; x = potCv.w / 2; y = potCv.h * 0.58;
      for (i = 0; i < 16; i++) { oval(k, x + (rnd() - 0.5) * r * 1.6, y - r * 0.62 - rnd() * r * 0.42 * (1 - Math.abs(i / 8 - 1) * 0.3), r * 0.23, r * 0.17, i % 3 ? '#ffd23f' : '#ffe98a'); }
      oval(k, x, y, r * 1.12, r * 0.95, '#22242c'); oval(k, x, y - r * 0.62, r * 1.02, r * 0.2, '#383b47'); oval(k, x - r * 0.5, y - r * 0.1, r * 0.16, r * 0.36, 'rgba(255,255,255,.14)', 0.3);
      poly(k, [x - r * 0.7, y + r * 0.7, x - r * 0.45, y + r * 0.8, x - r * 0.65, y + r * 1.1], '#22242c'); poly(k, [x + r * 0.7, y + r * 0.7, x + r * 0.45, y + r * 0.8, x + r * 0.65, y + r * 1.1], '#22242c');
      sprites = [shamrock(Math.max(9, S * 0.021), '#3ccf6a', '#1c8b43'), shamrock(Math.max(11, S * 0.026), '#25a853', '#136b33'), shamrock(Math.max(8, S * 0.018), '#7de08f', '#2c9a50')];
      gold = ['#ffd23f', '#ffe98a', '#f0b429'].map(function (c) { var s = Math.max(6, S * 0.012), l = layer(s * 2.2, s * 2.2); disc(l.g, l.w / 2, l.h / 2, s, c); disc(l.g, l.w / 2, l.h / 2, s * 0.7, 'rgba(160,100,0,.25)'); return l; });
      bushes = [];
      for (i = 0; i < n; i++) bushes.push({ x: W * (i + 0.5) / n, y: H * (0.79 + (i % 2) * 0.06) - (W < 600 ? H * 0.03 : 0), shake: 0, seen: false });
      me.bw = bw;
      if (old === undefined || old >= n) hide(); else if (found) { bushes[old].seen = true; }
      leaves = [];
      for (i = 0; i < (lite ? 15 : 30); i++) leaves.push({ c: pick(sprites), x: rand(0, W), y: rand(-H * 0.1, H), v: rand(24, 55), ph: rand(0, 6), vr: rand(-1, 1) });
    };
    me.tap = function (x, y) {
      var i, b;
      for (i = 0; i < bushes.length; i++) {
        b = bushes[i];
        if (Math.abs(x - b.x) < me.bw * 0.55 && Math.abs(y - b.y) < me.bw * 0.55) {
          b.shake = 0.6;
          if (found) { if (i === me.pot) spurt = 0.8; return; }
          if (i === me.pot) { found = true; spurt = 2.2; hud(); }
          else { tries++; burst(sprites, b.x, b.y - me.bw * 0.2, 12, S * 0.4, S * 0.5, 1.5); }
          me.minute();
          return;
        }
      }
      burst(sprites, x, y, 10, S * 0.35, S * 0.4, 1.6);
    };
    me.draw = function (t, dt) {
      var i, l, b, p = bushes[me.pot];
      for (i = 0; i < leaves.length; i++) {
        l = leaves[i]; l.y += l.v * dt;
        if (l.y > H + 30) { l.y = -30; l.x = rand(0, W); }
        spriteAt(l.c, l.x + Math.sin(t * 0.8 + l.ph) * 22, l.y, t * l.vr + l.ph, 1, 0.55 + 0.45 * Math.abs(Math.sin(t * 1.2 + l.ph)));
      }
      plain();
      if (found) {
        up = Math.min(1, up + dt * 2.2);
        b = 1 - Math.pow(1 - up, 3);
        ctx.drawImage(potCv, p.x - potCv.w / 2, p.y - potCv.h * (0.3 + 0.78 * b), potCv.w, potCv.h);
      }
      for (i = 0; i < bushes.length; i++) {
        b = bushes[i]; b.shake = Math.max(0, b.shake - dt);
        spriteAt(bushCv, b.x, b.y, Math.sin(t * 34) * b.shake * 0.13 + Math.sin(t * 0.9 + i) * 0.012, 1, 1);
      }
      plain();
      if (spurt > 0) {
        spurt -= dt;
        if (Math.random() < dt * (lite ? 22 : 40)) bit({ c: pick(gold), x: p.x + rand(-0.15, 0.15) * me.bw, y: p.y - me.bw * 0.62, vx: rand(-0.35, 0.35) * S, vy: -rand(0.5, 0.95) * S, g: S * 1.1, life: 2.2, s: rand(0.8, 1.2) });
      }
    };
    return me;
  };

  // ================================================================ Mother's Day
  SCENES.mother = function () {
    var me = { page: '#2c3f4f', col1: '#fff4ea', col2: '#ffd0c2', action: 'New bunch', fgTop: 0.4 };
    var kinds = [], petals = [], bunch = [], flies = [], vase = {}, grow = 0;
    // Brahms' Lullaby
    me.tune = { beat: 0.66, notes: [[64, .5], [64, .5], [67, 1.5, 48], [64, .5], [64, 1], [67, 2, 48], [64, .5], [67, .5], [72, 1, 48], [71, 1.5], [69, .5], [69, 1, 53], [67, 1], [62, .5], [64, .5],
      [65, 1, 43], [62, 1], [62, .5], [64, .5], [65, 2, 43], [62, .5], [65, .5], [71, .5, 43], [69, .5], [67, 1], [71, 1], [72, 2, 48], [60, .5], [60, .5],
      [72, 2, 53], [69, .5], [65, .5], [67, 2, 48], [64, .5], [60, .5], [65, 1, 43], [67, 1], [69, 1], [67, 2, 48], [60, .5], [60, .5],
      [72, 2, 53], [69, .5], [65, .5], [67, 2, 48], [64, .5], [60, .5], [65, 1, 43], [64, 1], [62, 1], [60, 3, 48]] };
    me.minute = function () { titles('Happy Mother\'s Day', name); };
    function flower(kind, col, col2, r) {
      var l = layer(r * 2.3, r * 2.3), g = l.g, i, n;
      g.translate(l.w / 2, l.h / 2);
      if (kind === 'daisy' || kind === 'cosmos') {
        n = kind === 'daisy' ? 13 : 8;
        for (i = 0; i < n; i++) { g.save(); g.rotate(i / n * 6.283); oval(g, 0, -r * 0.62, r * (kind === 'daisy' ? 0.17 : 0.33), r * 0.42, i % 2 ? col : col2); g.restore(); }
        disc(g, 0, 0, r * 0.28, '#f7b733'); disc(g, -r * 0.05, -r * 0.06, r * 0.17, '#ffd76a');
      } else if (kind === 'rose') {
        for (i = 0; i < 6; i++) disc(g, Math.cos(i * 1.047) * r * 0.42, Math.sin(i * 1.047) * r * 0.42, r * 0.52, i % 2 ? col : col2);
        for (i = 0; i < 5; i++) { disc(g, Math.cos(i * 2.2) * r * 0.1, Math.sin(i * 2.2) * r * 0.1, r * (0.56 - i * 0.1), i % 2 ? col : col2); }
        g.strokeStyle = 'rgba(90,10,40,.25)'; g.lineWidth = r * 0.05; g.beginPath(); g.arc(0, 0, r * 0.3, 0.4, 4); g.stroke(); g.beginPath(); g.arc(0, 0, r * 0.14, 2, 6); g.stroke();
      } else { // tulip
        oval(g, -r * 0.36, r * 0.05, r * 0.36, r * 0.75, col2, 0.2); oval(g, r * 0.36, r * 0.05, r * 0.36, r * 0.75, col2, -0.2); oval(g, 0, r * 0.1, r * 0.42, r * 0.82, col);
        oval(g, -r * 0.12, -r * 0.12, r * 0.08, r * 0.4, 'rgba(255,255,255,.3)');
      }
      l.bloom = r;
      return l;
    }
    function arrange() {
      var n = 13, i, u, row, r = vase.reach;
      bunch = [];
      for (i = 0; i < n; i++) {
        row = i < 7 ? 1 : 0.62; u = i < 7 ? (i - 3) / 3 : (i - 9.5) / 3;
        bunch.push({ c: kinds[irand(0, kinds.length)], x: vase.x + u * r * (row === 1 ? 0.95 : 0.75) + rand(-0.05, 0.05) * r, y: vase.y - vase.rise * (row * (1.12 - 0.42 * u * u) + rand(-0.05, 0.05)), ph: rand(0, 6), d: i * 0.09 + rand(0, 0.2), jig: 0, s: rand(0.88, 1.1) });
      }
      bunch.sort(function (a, b) { return a.y - b.y; });
      grow = 0;
    }
    me.build = function (g) {
      var vw = S * 0.12, vh = S * 0.21, x = W / 2, y = H * 0.9, i, f = fg.g, R;
      g.fillStyle = vgrad(g, 0, H, ['#26384a', '#4f6f7a', '#c79a8c']); g.fillRect(0, 0, W, H);
      for (i = 0; i < 26; i++) { g.globalAlpha = rand(0.04, 0.11); disc(g, rand(0, W), rand(0, H), rand(12, 48), pick(['#ffd9c9', '#ffe9b8', '#d9f0e4'])); }
      g.globalAlpha = 1;
      g.fillStyle = vgrad(g, H * 0.87, H, ['#8d5f50', '#5c3a35']); g.fillRect(0, H * 0.87, W, H); g.fillStyle = 'rgba(255,230,210,.25)'; g.fillRect(0, H * 0.87, W, 2);
      vase = { x: x, y: y - vh, reach: Math.min(S * 0.42, W * 0.42), rise: Math.min(S * 0.4, H * 0.285) };
      R = S * 0.06;
      oval(f, x, y, vw * 1.15, vw * 0.2, 'rgba(0,0,0,.3)');
      f.fillStyle = f.createLinearGradient(x - vw, 0, x + vw, 0); f.fillStyle.addColorStop(0, '#9cc7cf'); f.fillStyle.addColorStop(0.35, '#eaf7f7'); f.fillStyle.addColorStop(1, '#6fa3b0');
      f.beginPath(); f.moveTo(x - vw * 0.62, y - vh); f.bezierCurveTo(x - vw * 0.4, y - vh * 0.7, x - vw * 1.25, y - vh * 0.5, x - vw * 0.6, y); f.quadraticCurveTo(x, y + vw * 0.16, x + vw * 0.6, y);
      f.bezierCurveTo(x + vw * 1.25, y - vh * 0.5, x + vw * 0.4, y - vh * 0.7, x + vw * 0.62, y - vh); f.closePath(); f.fill();
      f.fillStyle = '#e4798b'; f.fillRect(x - vw * 0.62, y - vh * 0.8, vw * 1.24, vh * 0.055); // ribbon
      f.save(); f.translate(x, y - vh * 0.77); [-1, 1].forEach(function (d) { oval(f, d * vw * 0.24, -vw * 0.04, vw * 0.24, vw * 0.12, '#f08fa0', d * -0.35); poly(f, [0, 0, d * vw * 0.3, vw * 0.5, d * vw * 0.13, vw * 0.52], '#e4798b'); }); disc(f, 0, 0, vw * 0.09, '#d45f75'); f.restore();
      kinds = [flower('daisy', '#ffffff', '#f1ecff', R), flower('cosmos', '#ff9fc0', '#ff86af', R * 1.05), flower('rose', '#f0597a', '#d83c62', R * 0.92), flower('tulip', '#ffb84d', '#f29a2e', R), flower('cosmos', '#c9a5ff', '#b58bf5', R), flower('rose', '#ffd3b0', '#ffbd92', R * 0.92), flower('tulip', '#ff7f8f', '#e85f73', R)];
      petals = ['#ff9fc0', '#ffffff', '#ffd3b0', '#c9a5ff'].map(function (c) { var l = layer(12, 8); oval(l.g, 6, 4, 5.5, 3.2, c); return l; });
      flies = ['#ffd479', '#ff9fc0', '#9fdcff'].map(function (c, k) { return { col: c, ph: k * 2.1 }; });
      arrange();
    };
    me.act = arrange;
    me.tap = function (x, y) {
      burst(petals, x, y, 16, S * 0.35, S * 0.25, 2.2);
      bunch.forEach(function (b) { if (Math.abs(b.x - x) < S * 0.1 && Math.abs(b.y - y) < S * 0.1) b.jig = 1; });
    };
    me.draw = function (t, dt) {
      var i, b, u, x, y, s;
      grow += dt;
      ctx.lineCap = 'round';
      for (i = 0; i < bunch.length; i++) {
        b = bunch[i];
        u = Math.max(0, Math.min(1, (grow - b.d) / 1.3)); u = 1 - (1 - u) * (1 - u);
        b.cx = x = vase.x + (b.x - vase.x) * u + Math.sin(t * 0.8 + b.ph) * 4 * u; b.cy = y = vase.y + (b.y - vase.y) * u; b.u = u;
        ctx.strokeStyle = i % 2 ? '#4f8f5b' : '#3d7a4c'; ctx.lineWidth = S * 0.0065;
        ctx.beginPath(); ctx.moveTo(vase.x + (b.x - vase.x) * 0.08, vase.y + S * 0.02); ctx.quadraticCurveTo(vase.x + (b.x - vase.x) * 0.25, (vase.y + y) / 2 - S * 0.02, x, y); ctx.stroke();
        if (u > 0.6) oval(ctx, vase.x + (x - vase.x) * 0.52, vase.y + (y - vase.y) * 0.6, S * 0.034, S * 0.012, '#5aa267', b.x < vase.x ? 0.7 : -0.7);
      }
      for (i = 0; i < bunch.length; i++) {
        b = bunch[i]; b.jig = Math.max(0, b.jig - dt);
        s = b.s * Math.max(0.05, Math.min(1, b.u * 1.5 - 0.5));
        spriteAt(b.c, b.cx, b.cy, (b.x - vase.x) / vase.reach * 0.35 + Math.sin(t * 0.9 + b.ph) * 0.05 + Math.sin(t * 22) * b.jig * 0.2, s, s);
      }
      plain();
      ctx.drawImage(fg, 0, fgY, fg.w, fg.h);
      for (i = 0; i < flies.length; i++) { // butterflies
        b = flies[i]; u = Math.abs(Math.sin(t * 7 + b.ph)); s = S * 0.02;
        x = W * (0.5 + 0.38 * Math.sin(t * 0.17 + b.ph)) + Math.sin(t * 1.3 + b.ph) * 20; y = H * (0.48 + 0.16 * Math.sin(t * 0.29 + b.ph * 2)) + Math.sin(t * 2.1) * 8;
        oval(ctx, x - s * 0.5 * u, y - s * 0.3, s * 0.65 * u + 1, s * 0.75, b.col, -0.3); oval(ctx, x + s * 0.5 * u, y - s * 0.3, s * 0.65 * u + 1, s * 0.75, b.col, 0.3);
        oval(ctx, x - s * 0.4 * u, y + s * 0.5, s * 0.42 * u + 1, s * 0.5, b.col, 0.4); oval(ctx, x + s * 0.4 * u, y + s * 0.5, s * 0.42 * u + 1, s * 0.5, b.col, -0.4);
        oval(ctx, x, y, s * 0.12, s * 0.7, '#3a2a30');
      }
    };
    return me;
  };

  // ================================================================ Father's Day
  SCENES.father = function () {
    var me = { page: '#2b1f3f', col1: '#fff1dc', col2: '#ffcf8a', action: 'Cast the line', fgTop: 0 };
    var water = 0, boat, fishCv, fish = [], rings = [], glints = [], cast = 0, bird = 0, sunX = 0;
    // For He's a Jolly Good Fellow
    me.tune = { beat: 0.24, gap: 1, notes: [[60, 1], [64, 2, 48], [64, 1], [64, 1], [62, 1], [64, 1], [65, 3, 48], [64, 2], [64, 1], [62, 2, 43], [62, 1], [62, 1], [60, 1], [62, 1], [64, 3, 48], [60, 2], [62, 1],
      [64, 2, 48], [64, 1], [64, 1], [62, 1], [64, 1], [65, 3, 53], [69, 2], [69, 1], [67, 1, 43], [67, 1], [67, 1], [65, 2, 43], [62, 1], [60, 5, 48]] };
    me.minute = function () { titles('Happy Father\'s Day', name); };
    me.build = function (g) {
      var i, x, y, k, s = Math.min(S * 0.36, W * 0.5), rnd = seeded(31);
      water = H * 0.62; sunX = W * 0.66;
      g.fillStyle = vgrad(g, 0, water, ['#2b1f4a', '#7a3a63', '#e0705a', '#ffc27a']); g.fillRect(0, 0, W, water);
      moon(g, sunX, water - S * 0.075, S * 0.085, '#fff0c4', true);
      g.globalAlpha = 0.35; for (i = 0; i < 7; i++) oval(g, rnd() * W, H * (0.2 + rnd() * 0.28), S * (0.12 + rnd() * 0.2), S * 0.012, '#ffb58a'); g.globalAlpha = 1;
      g.save(); g.beginPath(); g.rect(0, 0, W, water); g.clip(); hills(g, water - H * 0.06, H * 0.04, 2, '#6b3558'); hills(g, water - H * 0.025, H * 0.03, 4.4, '#45264a');
      for (i = 0; i < 26; i++) { x = i < 15 ? rnd() * W * 0.26 : W * (0.85 + rnd() * 0.18); y = S * (0.05 + rnd() * 0.075); poly(g, [x - y * 0.24, water, x, water - y * 1.7, x + y * 0.24, water], '#2f1c38'); }
      g.restore();
      g.fillStyle = vgrad(g, water, H, ['#e88d68', '#8f4a63', '#2f2045']); g.fillRect(0, water, W, H);
      for (i = 0; i < 46; i++) { y = Math.pow(rnd(), 1.6); g.fillStyle = 'rgba(255,236,190,' + (0.5 * (1 - y)) + ')'; x = S * (0.02 + y * 0.05 + rnd() * 0.05); g.fillRect(sunX - x / 2 + (rnd() - 0.5) * S * (0.05 + y * 0.12), water + 2 + y * (H - water), x, 2.2); }
      // two people fishing from a boat
      boat = layer(s * 1.7, s * 1.15); k = boat.g; k.translate(boat.w * 0.42, boat.h * 0.82); k.lineCap = 'round';
      var ink = '#1d1228';
      k.fillStyle = ink; k.beginPath(); k.moveTo(-s * 0.55, -s * 0.12); k.quadraticCurveTo(-s * 0.45, s * 0.1, -s * 0.28, s * 0.1); k.lineTo(s * 0.32, s * 0.1); k.quadraticCurveTo(s * 0.5, s * 0.08, s * 0.62, -s * 0.15); k.quadraticCurveTo(0, -s * 0.02, -s * 0.55, -s * 0.12); k.fill();
      line(k, [-s * 0.5, -s * 0.08, s * 0.56, -s * 0.09], 'rgba(255,180,120,.35)', 2);
      // the grown-up, with a hat
      k.fillStyle = ink; k.beginPath(); k.moveTo(-s * 0.3, -s * 0.05); k.quadraticCurveTo(-s * 0.33, -s * 0.42, -s * 0.17, -s * 0.44); k.quadraticCurveTo(-s * 0.03, -s * 0.42, -s * 0.05, -s * 0.05); k.fill();
      disc(k, -s * 0.165, -s * 0.53, s * 0.075); oval(k, -s * 0.16, -s * 0.575, s * 0.135, s * 0.022); k.fillRect(-s * 0.225, -s * 0.655, s * 0.13, s * 0.08);
      line(k, [-s * 0.13, -s * 0.36, s * 0.0, -s * 0.24, s * 0.1, -s * 0.3], ink, s * 0.05);
      // the child, with a cap
      k.beginPath(); k.moveTo(s * 0.17, -s * 0.05); k.quadraticCurveTo(s * 0.15, -s * 0.28, s * 0.26, -s * 0.29); k.quadraticCurveTo(s * 0.37, -s * 0.28, s * 0.35, -s * 0.05); k.fill();
      disc(k, s * 0.265, -s * 0.355, s * 0.06); oval(k, s * 0.31, -s * 0.385, s * 0.075, s * 0.016); disc(k, s * 0.262, -s * 0.375, s * 0.058);
      line(k, [s * 0.08, -s * 0.28, s * 0.86, -s * 0.72], ink, s * 0.013);
      boat.tip = { x: s * 0.86, y: -s * 0.72 }; boat.s = s;
      me.bx = W < 600 ? W * 0.36 : W * 0.33; me.by = water + (H - water) * 0.38;
      fishCv = layer(s * 0.3, s * 0.16); k = fishCv.g; k.translate(fishCv.w * 0.55, fishCv.h / 2);
      oval(k, 0, 0, s * 0.1, s * 0.045, '#33506b'); oval(k, 0, s * 0.014, s * 0.085, s * 0.026, '#b9d3dd'); poly(k, [-s * 0.08, 0, -s * 0.155, -s * 0.06, -s * 0.13, 0, -s * 0.155, s * 0.06], '#33506b'); disc(k, s * 0.062, -s * 0.01, s * 0.008, '#ffffff');
      glints = [];
      for (i = 0; i < (lite ? 16 : 30); i++) { y = Math.pow(rnd(), 1.5); glints.push({ x: rnd() * W, y: water + 6 + y * (H - water), w: S * (0.015 + y * 0.05), ph: rnd() * 6 }); }
    };
    function ring(x, y) { if (rings.length < 10) rings.push({ x: x, y: y, age: 0 }); }
    function jump(x, y) { ring(x, y); fish.push({ x: x, y: y, u: 0, dir: Math.random() < 0.5 ? -1 : 1, h: S * rand(0.13, 0.22) }); }
    me.act = function () { if (cast <= 0) cast = 3.4; };
    me.tap = function (x, y) { if (y > water + 8) { if (fish.length < 4) jump(x, y); } else if (y < water) bird = bird > 0 ? bird : 9; else ring(x, y); };
    me.draw = function (t, dt) {
      var i, f, p, x, y, tx, ty, a, bob = Math.sin(t * 0.9) * 3, tilt = Math.sin(t * 0.7) * 0.018, fx, fy, pull = 0;
      ctx.fillStyle = 'rgba(255,225,185,.35)';
      for (i = 0; i < glints.length; i++) { p = glints[i]; a = Math.sin(t * 1.1 + p.ph); if (a > 0) ctx.fillRect(p.x - p.w * a / 2, p.y, p.w * a, 1.6); }
      ctx.lineWidth = 1.5;
      for (i = rings.length - 1; i >= 0; i--) {
        p = rings[i]; p.age += dt;
        if (p.age > 2.4) { rings.splice(i, 1); continue; }
        ctx.strokeStyle = 'rgba(255,232,205,' + 0.6 * (1 - p.age / 2.4) + ')';
        ctx.beginPath(); ctx.ellipse(p.x, p.y, 6 + p.age * S * 0.05, 2 + p.age * S * 0.013, 0, 0, 7); ctx.stroke();
      }
      // the line: cast, wait, a bite, and up comes a fish
      tx = me.bx + boat.tip.x; ty = me.by + bob + boat.tip.y;
      fx = tx + S * 0.09; fy = me.by + S * 0.05;
      if (cast > 0) {
        i = cast; cast -= dt;
        if (i > 1.1 && cast <= 1.1) ring(fx, fy);
        if (cast < 1.1) pull = Math.sin((1.1 - Math.max(0, cast)) / 1.1 * Math.PI);
        else if (cast < 1.7) fy += Math.sin(t * 25) * 4;
        else if (cast > 2.8) { a = (cast - 2.8) / 0.6; fy -= Math.sin(a * Math.PI) * S * 0.25; }
        if (i > 2.8 && cast <= 2.8) ring(fx, fy);
      }
      ctx.save();
      ctx.translate(me.bx, me.by + bob); ctx.rotate(tilt);
      ctx.drawImage(boat, -boat.w * 0.42, -boat.h * 0.82, boat.w, boat.h);
      ctx.restore();
      ctx.strokeStyle = 'rgba(255,240,220,.6)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(tx, ty); ctx.quadraticCurveTo(tx + S * 0.05, (ty + fy) / 2, fx, fy - pull * S * 0.2); ctx.stroke();
      if (pull > 0) { spriteAt(fishCv, fx, fy - pull * S * 0.2 + S * 0.03, -1.5 + Math.sin(t * 18) * 0.25, 1.2, 1.2); plain(); }
      else disc(ctx, fx, fy, S * 0.007, '#ff5a4a');
      if (Math.random() < dt * 0.12 && !fish.length) jump(rand(0.1, 0.95) * W, rand(water + S * 0.06, H * 0.9));
      for (i = fish.length - 1; i >= 0; i--) {
        f = fish[i]; f.u += dt / 0.95;
        if (f.u >= 1) { ring(f.x + f.dir * S * 0.16, f.y); fish.splice(i, 1); continue; }
        a = Math.atan2(-Math.cos(f.u * Math.PI) * 1.6, f.dir);
        x = f.x + f.dir * f.u * S * 0.16; y = f.y - Math.sin(f.u * Math.PI) * f.h;
        spriteAt(fishCv, x, y, a, 1, f.dir); plain();
      }
      if (bird > 0) { // a few birds cross the sky
        bird -= dt;
        for (i = 0; i < 5; i++) { x = W * (1.15 - (9 - bird) / 7) + Math.abs(i - 2) * S * 0.05; y = H * 0.3 + (i - 2) * S * 0.035; a = Math.sin(t * 6 + i) * S * 0.012; line(ctx, [x - S * 0.022, y - a, x, y, x + S * 0.022, y - a], '#1d1228', 2); }
      }
    };
    return me;
  };

  // ================================================================ April Fools' Day: the screen "breaks" over the deck until someone taps it
  SCENES.fools = function () {
    var me = { page: '', col1: '#fff3d0', col2: '#ffd166', fgTop: 0 }, stage = 0, clockT = 0, hit = {}, crack2, conf = [], paper = chips(['#ff5d73', '#ffd166', '#5bd1ff', '#8df0a0', '#c39bff']), glitch = 0, shake = 0;
    if (!isEmbed) document.body.style.background = 'linear-gradient(160deg, #dfe3e8, #9aa3ad 55%, #5d6670)';
    $('title').style.visibility = 'hidden';
    me.quiet = function () { return stage < 2; };
    me.seeThrough = function () { return stage < 2; };
    me.action = function () { return stage === 2 ? 'Break it again' : ''; };
    me.minute = function () { titles('April Fool!', 'Your screen is fine'); };
    function shatter(g, x, y, reach, arms, seed) {
      var rnd = seeded(seed), i, j, a, r, px, py, nx, ny, rings = [];
      g.lineCap = 'round';
      for (i = 0; i < arms; i++) {
        a = i / arms * 6.283 + (rnd() - 0.5) * 0.35; px = x; py = y; r = 0; rings[i] = [];
        var len = reach * (0.45 + rnd() * 0.75);
        for (j = 0; r < len; j++) {
          r += reach * (0.05 + rnd() * 0.09); a += (rnd() - 0.5) * 0.28;
          nx = x + Math.cos(a) * r; ny = y + Math.sin(a) * r;
          line(g, [px + 1.2, py + 1.2, nx + 1.2, ny + 1.2], 'rgba(0,0,0,.5)', Math.max(0.8, 2.6 - r / reach * 2));
          line(g, [px, py, nx, ny], 'rgba(255,255,255,.85)', Math.max(0.5, 1.7 - r / reach * 1.3));
          rings[i].push([nx, ny]); px = nx; py = ny;
          if (rnd() < 0.22) line(g, [nx, ny, nx + Math.cos(a + 0.7) * reach * 0.12, ny + Math.sin(a + 0.7) * reach * 0.12], 'rgba(255,255,255,.55)', 0.8);
        }
      }
      for (j = 0; j < 4; j++) for (i = 0; i < arms; i++) { // the web between the arms
        var p = rings[i][j], q = rings[(i + 1) % arms][j];
        if (p && q && rnd() < 0.72) { g.fillStyle = 'rgba(255,255,255,' + rnd() * 0.12 + ')'; g.beginPath(); g.moveTo(x, y); g.lineTo(p[0], p[1]); g.lineTo(q[0], q[1]); g.fill(); line(g, [p[0], p[1], q[0], q[1]], 'rgba(255,255,255,.6)', 0.9); }
      }
      disc(g, x, y, reach * 0.022, 'rgba(255,255,255,.9)');
    }
    me.build = function (g) {
      hit = { x: W * 0.64, y: H * 0.4 };
      fg.g.clearRect(0, 0, W, H);
      shatter(fg.g, hit.x, hit.y, S * 0.62, 15, 11);
      crack2 = layer(W, H);
      shatter(crack2.g, W * 0.25, H * 0.68, S * 0.7, 17, 23); shatter(crack2.g, W * 0.85, H * 0.82, S * 0.4, 12, 5);
      g.fillStyle = g.createRadialGradient(W / 2, H * 0.6, 0, W / 2, H * 0.6, Math.max(W, H) * 0.8);
      g.fillStyle.addColorStop(0, '#6a2c8f'); g.fillStyle.addColorStop(0.6, '#3a1c66'); g.fillStyle.addColorStop(1, '#1b0f38');
      g.fillRect(0, 0, W, H);
      // a jester's hat
      var x = W / 2, y = H * 0.7, s = Math.min(S * 0.3, W * 0.36), c = ['#ff5d73', '#ffd166', '#5bd1ff'];
      [[-1, 0], [1, 2], [0, 1]].forEach(function (h) {
        var d = h[0]; g.fillStyle = c[h[1]]; g.beginPath();
        if (d) { g.moveTo(x - d * s * 0.05, y); g.quadraticCurveTo(x + d * s * 0.35, y - s * 1.15, x + d * s * 1.05, y - s * 0.25); g.quadraticCurveTo(x + d * s * 0.7, y - s * 0.4, x + d * s * 0.62, y); }
        else { g.moveTo(x - s * 0.42, y); g.quadraticCurveTo(x - s * 0.22, y - s * 0.75, x + s * 0.06, y - s * 1.05); g.quadraticCurveTo(x + s * 0.24, y - s * 0.7, x + s * 0.42, y); }
        g.fill();
        disc(g, d ? x + d * s * 1.05 : x + s * 0.06, d ? y - s * 0.22 : y - s * 1.07, s * 0.09, '#ffe9a8');
      });
      for (var i = 0; i < 7; i++) poly(g, [x - s * 0.7 + i * s * 0.2, y - 1, x - s * 0.5 + i * s * 0.2, y - 1, x - s * 0.6 + i * s * 0.2, y + s * 0.24], i % 2 ? '#ffd166' : '#ff5d73');
      g.fillStyle = '#fff3d0'; g.fillRect(x - s * 0.7, y - s * 0.07, s * 1.4, s * 0.1);
      conf = [];
      for (i = 0; i < (lite ? 30 : 60); i++) conf.push({ c: pick(paper), x: rand(0, W), y: rand(-H, 0), v: rand(40, 90), ph: rand(0, 6) });
    };
    me.act = function () { stage = 0; clockT = 0; $('title').style.visibility = 'hidden'; hudEl.className = 'hidden'; };
    me.tap = function (x, y) {
      if (stage === 0) { if (clockT < 1.2) clockT = 1.2; stage = 1; clockT = 0; shake = 0.4; }
      else if (stage === 2) burst(paper, x, y, 26, S * 0.6, S * 0.5, 2);
    };
    me.draw = function (t, dt) {
      var i, p;
      clockT += dt; shake = Math.max(0, shake - dt);
      if (stage < 2) {
        if (stage === 0 && clockT < 1.2) return;
        if (stage === 0 && clockT < 1.32) { ctx.fillStyle = 'rgba(255,255,255,.5)'; ctx.fillRect(0, 0, W, H); }
        ctx.fillStyle = 'rgba(8,6,14,.88)'; // the dead patch
        ctx.beginPath(); ctx.moveTo(hit.x - S * 0.1, hit.y); ctx.bezierCurveTo(hit.x - S * 0.09, hit.y - S * 0.12, hit.x + S * 0.07, hit.y - S * 0.11, hit.x + S * 0.09, hit.y - S * 0.01); ctx.bezierCurveTo(hit.x + S * 0.12, hit.y + S * 0.1, hit.x - S * 0.06, hit.y + S * 0.13, hit.x - S * 0.1, hit.y); ctx.fill();
        ctx.fillStyle = 'rgba(80,255,150,.75)'; ctx.fillRect(hit.x + S * 0.05, 0, 1.5, H);
        ctx.fillStyle = 'rgba(255,60,190,.6)'; ctx.fillRect(hit.x - S * 0.07, 0, 2.5, H); ctx.fillRect(hit.x - S * 0.055, 0, 1, H);
        glitch -= dt;
        if (glitch < -rand(2, 5)) glitch = 0.35;
        if (glitch > 0 || stage === 1) for (i = 0; i < 7; i++) { ctx.fillStyle = pick(['rgba(0,255,220,.35)', 'rgba(255,0,140,.35)', 'rgba(255,255,255,.3)', 'rgba(0,0,0,.6)']); ctx.fillRect(rand(-0.2, 0.7) * W, rand(0, H), rand(0.2, 0.9) * W, rand(2, 22)); }
        ctx.drawImage(fg, Math.sin(t * 90) * shake * 12, fgY, fg.w, fg.h);
        if (stage === 1) {
          ctx.drawImage(crack2, Math.sin(t * 80) * shake * 14, 0, W, H);
          if (clockT > 1.1) { ctx.fillStyle = 'rgba(0,0,0,' + Math.min(1, (clockT - 1.1) * 3) + ')'; ctx.fillRect(0, 0, W, H); }
          if (clockT > 1.75) { stage = 2; clockT = 0; $('title').style.visibility = ''; hud(); showHud(8000); burst(paper, W / 2, H * 0.6, 90, S * 0.95, S * 0.6, 2.8); }
        }
        return;
      }
      for (i = 0; i < conf.length; i++) {
        p = conf[i]; p.y += p.v * dt;
        if (p.y > H + 10) { p.y = -10; p.x = rand(0, W); }
        spriteAt(p.c, p.x + Math.sin(t + p.ph) * 15, p.y, t * 1.5 + p.ph, 1, Math.abs(Math.sin(t * 2.4 + p.ph)) * 0.8 + 0.2);
      }
      plain();
    };
    return me;
  };

  // ================================================================ Easter
  SCENES.easter = function () {
    var me = { page: '#3f7f6a', col1: '#fffbe8', col2: '#fff0a0', action: 'New eggs', fgTop: 0.6 };
    var eggs = [], chick, shell, bunny, hop = { x: -1, wait: 3 }, bitsE, leap = 0, done = false, fly = [];
    // Ode to Joy
    var A = [[64, 1, 48], [64, 1], [65, 1], [67, 1], [67, 1, 43], [65, 1], [64, 1], [62, 1], [60, 1, 48], [60, 1], [62, 1], [64, 1]], endA = [[64, 1.5, 43], [62, .5], [62, 2]], endB = [[62, 1.5, 43], [60, .5], [60, 2, 48]];
    me.tune = { beat: 0.5, notes: A.concat(endA, A, endB, [[62, 1, 43], [62, 1], [64, 1], [60, 1], [62, 1, 43], [64, .5], [65, .5], [64, 1], [60, 1], [62, 1, 43], [64, .5], [65, .5], [64, 1], [62, 1], [60, 1, 45], [62, 1], [55, 2, 43]], A, endB) };
    me.minute = function () {
      var n = eggs.filter(function (e) { return e.st === 2; }).length;
      titles('Happy Easter', n === eggs.length ? 'They\'re all here!' : n ? n + ' of ' + eggs.length + ' hatched' : 'Tap the eggs');
    };
    function eggPath(g, r) { g.beginPath(); g.moveTo(0, -r * 1.3); g.bezierCurveTo(r * 0.75, -r * 1.3, r, -r * 0.2, r, r * 0.2); g.bezierCurveTo(r, r * 1.25, -r, r * 1.25, -r, r * 0.2); g.bezierCurveTo(-r, -r * 0.2, -r * 0.75, -r * 1.3, 0, -r * 1.3); }
    function egg(r, base, c1, c2, kind) {
      var l = layer(r * 2.2, r * 2.7), g = l.g, i, gr, x;
      g.translate(l.w / 2, l.h / 2 + r * 0.08);
      g.save(); eggPath(g, r); g.clip();
      g.fillStyle = base; g.fillRect(-r * 1.1, -r * 1.4, r * 2.2, r * 2.8);
      if (kind === 0) { g.strokeStyle = c1; g.lineWidth = r * 0.16; for (i = -1; i < 2; i++) { g.beginPath(); for (x = -6; x <= 6; x++) g.lineTo(x * r * 0.2, i * r * 0.62 + (x % 2 ? r * 0.12 : -r * 0.12)); g.stroke(); } }
      else if (kind === 1) { for (i = 0; i < 14; i++) disc(g, ((i % 5) - 2 + (Math.floor(i / 5) % 2) * 0.5) * r * 0.48, (Math.floor(i / 5) - 1) * r * 0.62, r * 0.14, i % 2 ? c1 : c2); }
      else { g.fillStyle = c1; g.fillRect(-r * 1.1, -r * 0.45, r * 2.2, r * 0.26); g.fillStyle = c2; g.fillRect(-r * 1.1, -r * 0.1, r * 2.2, r * 0.36); g.fillStyle = c1; g.fillRect(-r * 1.1, r * 0.36, r * 2.2, r * 0.2); }
      gr = g.createRadialGradient(-r * 0.35, -r * 0.6, r * 0.1, 0, 0, r * 1.5); gr.addColorStop(0, 'rgba(255,255,255,.55)'); gr.addColorStop(0.4, 'rgba(255,255,255,0)'); gr.addColorStop(1, 'rgba(60,20,60,.35)');
      g.fillStyle = gr; g.fillRect(-r * 1.1, -r * 1.4, r * 2.2, r * 2.8);
      g.restore();
      return l;
    }
    var LOOKS = [['#ffb3c7', '#ffffff', '#ff7fa3', 0], ['#a8dcff', '#ffffff', '#ffe27a', 1], ['#fff0a8', '#ff9f80', '#8fd6b0', 2], ['#c9b3ff', '#fff3b0', '#ffffff', 0], ['#a9ecc0', '#ff8fb0', '#ffffff', 1], ['#ffc59a', '#ffffff', '#7fc7ff', 2]];
    function lay() {
      var n = W < 600 ? 5 : 6, r = Math.min(S * 0.068, W / n * 0.3), i;
      eggs = [];
      for (i = 0; i < n; i++) { var k = LOOKS[i]; eggs.push({ c: egg(r, k[0], k[1], k[2], k[3]), x: W * (i + 0.5) / n + rand(-0.02, 0.02) * W, y: H * (0.775 + (i % 2) * 0.075), st: 0, wob: 0, pop: 0, ph: rand(0, 6), r: r }); }
      done = false;
    }
    me.build = function (g) {
      var i, x, y, k, r, rnd = seeded(17), s;
      g.fillStyle = vgrad(g, 0, H * 0.7, ['#4a93b8', '#8fc9cf', '#f7e3b8']); g.fillRect(0, 0, W, H);
      moon(g, W * 0.84, H * 0.3, S * 0.05, '#fff3bf', true);
      g.globalAlpha = 0.65; [[0.12, 0.38, 1], [0.62, 0.42, 0.8]].forEach(function (c) { [[0, 0, 1], [-1, 0.25, 0.7], [1, 0.25, 0.75]].forEach(function (d) { oval(g, W * c[0] + d[0] * S * 0.07 * c[2], H * c[1] + d[1] * S * 0.05, S * 0.085 * d[2] * c[2], S * 0.042 * d[2] * c[2], '#ffffff'); }); }); g.globalAlpha = 1;
      hills(g, H * 0.6, H * 0.04, 1.4, '#7dbb74'); hills(g, H * 0.67, H * 0.03, 4, '#5fa862'); hills(g, H * 0.74, H * 0.015, 2.4, '#4a9455');
      for (i = 0; i < 90; i++) { x = rnd() * W; y = H * (0.77 + rnd() * 0.23); line(g, [x, y, x + rnd() * 6 - 3, y - S * 0.018], '#3c8248', 2); }
      for (i = 0; i < 24; i++) { // daffodils
        x = rnd() * W; y = H * (0.69 + rnd() * 0.07); s = S * 0.013;
        line(g, [x, y, x, y - s * 3.4], '#3f8a4a', 2);
        for (k = 0; k < 6; k++) disc(g, x + Math.cos(k * 1.047) * s * 0.75, y - s * 3.6 + Math.sin(k * 1.047) * s * 0.75, s * 0.5, '#ffe45c');
        disc(g, x, y - s * 3.6, s * 0.52, '#ff9d2e');
      }
      r = Math.min(S * 0.068, W / (W < 600 ? 5 : 6) * 0.3);
      chick = layer(r * 2.6, r * 2.8); k = chick.g; k.translate(chick.w / 2, chick.h * 0.55);
      line(k, [-r * 0.3, r * 0.8, -r * 0.3, r * 1.12], '#f08a24', r * 0.1); line(k, [r * 0.3, r * 0.8, r * 0.3, r * 1.12], '#f08a24', r * 0.1);
      disc(k, 0, r * 0.15, r * 0.82, '#ffd93b'); disc(k, 0, -r * 0.55, r * 0.58, '#ffe25e');
      oval(k, -r * 0.72, r * 0.15, r * 0.24, r * 0.42, '#f7c81f', 0.4); oval(k, r * 0.72, r * 0.15, r * 0.24, r * 0.42, '#f7c81f', -0.4);
      disc(k, -r * 0.22, -r * 0.62, r * 0.085, '#2a2018'); disc(k, r * 0.22, -r * 0.62, r * 0.085, '#2a2018'); poly(k, [-r * 0.14, -r * 0.48, r * 0.14, -r * 0.48, 0, -r * 0.28], '#f08a24');
      line(k, [0, -r * 1.1, -r * 0.1, -r * 1.3], '#ffd93b', r * 0.07); line(k, [0, -r * 1.1, r * 0.12, -r * 1.28], '#ffd93b', r * 0.07);
      s = S * 0.075; bunny = layer(s * 3.6, s * 3.6); k = bunny.g; k.translate(bunny.w * 0.46, bunny.h * 0.62);
      disc(k, -s * 1.05, s * 0.2, s * 0.32, '#ffffff');
      oval(k, -s * 0.2, s * 0.25, s * 0.95, s * 0.68, '#c9a184'); oval(k, -s * 0.62, s * 0.4, s * 0.5, s * 0.5, '#bd9374');
      oval(k, s * 0.55, -s * 1.15, s * 0.17, s * 0.62, '#bd9374', -0.25); oval(k, s * 0.82, -s * 1.12, s * 0.18, s * 0.64, '#c9a184', 0.08); oval(k, s * 0.82, -s * 1.08, s * 0.09, s * 0.45, '#f2b8b0', 0.08);
      disc(k, s * 0.72, -s * 0.35, s * 0.5, '#d2ac90'); oval(k, s * 0.95, -s * 0.18, s * 0.26, s * 0.2, '#f1dfd0');
      disc(k, s * 0.86, -s * 0.46, s * 0.075, '#2a1a14'); disc(k, s * 0.885, -s * 0.485, s * 0.025, '#ffffff'); disc(k, s * 1.19, -s * 0.24, s * 0.06, '#e07f86');
      oval(k, -s * 0.5, s * 0.88, s * 0.45, s * 0.14, '#d2ac90'); oval(k, s * 0.5, s * 0.86, s * 0.28, s * 0.12, '#d2ac90');
      bitsE = ['#ffb3c7', '#a8dcff', '#fff0a8', '#c9b3ff'].map(function (c) { var l = layer(12, 10); poly(l.g, [1, 8, 5, 1, 11, 4, 9, 9], c); return l; });
      if (hop.x < 0) hop.x = -S * 0.2; hop.y = H * 0.7;
      if (eggs.length) { var old = eggs.map(function (e) { return e.st; }); lay(); eggs.forEach(function (e, j) { e.st = old[j] || 0; e.pop = e.st === 2 ? 1 : 0; }); } else lay();
    };
    me.act = function () { lay(); me.minute(); };
    me.tap = function (x, y) {
      var i, e;
      for (i = eggs.length - 1; i >= 0; i--) {
        e = eggs[i];
        if (Math.abs(x - e.x) < e.r * 1.5 && Math.abs(y - e.y) < e.r * 1.9) {
          e.wob = 0.7;
          if (e.st < 2 && ++e.st === 2) { burst(bitsE, e.x, e.y, 18, S * 0.42, S * 0.7, 1.4); me.minute(); }
          return;
        }
      }
      if (Math.abs(x - hop.x) < S * 0.15 && Math.abs(y - hop.y) < S * 0.18) leap = 1;
      else burst(bitsE, x, y, 8, S * 0.3, S * 0.4, 1.3);
    };
    me.draw = function (t, dt) {
      var i, e, u, h, s = S * 0.075;
      // the rabbit crosses behind the eggs, stopping now and then
      if (hop.wait > 0) { hop.wait -= dt; h = 0; hop.u = 0; }
      else {
        hop.u += dt / 0.5;
        hop.x += S * 0.13 * dt / 0.5;
        h = Math.sin(Math.min(1, hop.u) * Math.PI) * s * 0.75;
        if (hop.u >= 1) { hop.u = 0; h = 0; if (Math.random() < 0.28) hop.wait = rand(1, 3.5); }
        if (hop.x > W + S * 0.2) { hop.x = -S * 0.2; hop.wait = rand(4, 9); }
      }
      if (leap > 0) { leap -= dt * 1.4; h += Math.sin(Math.max(0, leap) * Math.PI) * S * 0.22; }
      ctx.globalAlpha = 0.18; oval(ctx, hop.x - s * 0.1, hop.y + s * 0.95, s * 1.1, s * 0.18, '#12351f'); ctx.globalAlpha = 1;
      spriteAt(bunny, hop.x, hop.y - h, hop.wait > 0 ? 0 : Math.cos(hop.u * Math.PI) * -0.16, 1, 1);
      plain();
      for (i = 0; i < eggs.length; i++) {
        e = eggs[i]; e.wob = Math.max(0, e.wob - dt);
        ctx.globalAlpha = 0.2; oval(ctx, e.x, e.y + e.r * 1.05, e.r * 1.05, e.r * 0.26, '#12351f'); ctx.globalAlpha = 1;
        if (e.st === 2) {
          e.pop = Math.min(1, e.pop + dt * 3.2);
          u = Math.sin(t * 2.6 + e.ph); h = Math.max(0, Math.sin(t * 1.7 + e.ph)) * e.r * 0.25 * (e.pop === 1 ? 1 : 0) + e.wob * e.r;
          spriteAt(chick, e.x, e.y - h - e.r * 0.1, u * 0.07, e.pop, e.pop); plain();
        } else {
          spriteAt(e.c, e.x, e.y, Math.sin(t * 26) * e.wob * 0.25 + Math.max(0, Math.sin(t * 0.8 + e.ph) - 0.9) * Math.sin(t * 24) * 0.8, 1, 1); plain();
          if (e.st === 1) line(ctx, [e.x - e.r * 0.85, e.y - e.r * 0.1, e.x - e.r * 0.5, e.y - e.r * 0.4, e.x - e.r * 0.2, e.y, e.x + e.r * 0.15, e.y - e.r * 0.38, e.x + e.r * 0.45, e.y - e.r * 0.02, e.x + e.r * 0.85, e.y - e.r * 0.3], '#5a3f4a', 2);
        }
      }
    };
    return me;
  };

  // ================================================================ Star Wars Day (4 May): just stars and a jump, nothing from the films
  SCENES.may4 = function () {
    var me = { page: '#02030a', col1: '#fff6d8', col2: '#ffe08a', fgTop: 0 }, st = [], jump = 0, planet = null, near = 0, ship = 0;
    me.minute = function () { titles('May the Fourth', 'be with you'); };
    me.action = 'Jump to light speed';
    function star(s, far) { s.x = rand(-1, 1); s.y = rand(-1, 1); s.z = far ? 1 : rand(0.05, 1); s.pz = s.z; return s; }
    function makePlanet() {
      var r = S * rand(0.17, 0.27), l = layer(r * 4.4, r * 2.6), g = l.g, i, y, c = pick([['#e8a35c', '#b8643a', '#f6d09a'], ['#5aa7d8', '#2f6fa8', '#d8f0ff'], ['#9a7bd0', '#5f4696', '#d9c4ff'], ['#6fbf8e', '#3a7f62', '#d5f5dc'], ['#d86a6a', '#8f3548', '#ffc6b0']]), ringed = Math.random() < 0.55, gr;
      g.translate(l.w / 2, l.h / 2);
      function half(front) {
        g.save(); g.rotate(-0.28); g.beginPath(); if (front) g.rect(-r * 3, 0, r * 6, r * 3); else g.rect(-r * 3, -r * 3, r * 6, r * 3); g.clip();
        [[1.95, 0.09], [1.72, 0.13], [1.48, 0.06]].forEach(function (q) { g.strokeStyle = rgba(c[2], 0.55); g.lineWidth = r * q[1]; g.beginPath(); g.ellipse(0, 0, r * q[0], r * q[0] * 0.26, 0, 0, 7); g.stroke(); });
        g.restore();
      }
      if (ringed) half(false);
      g.save(); g.beginPath(); g.arc(0, 0, r, 0, 7); g.clip();
      g.fillStyle = c[0]; g.fillRect(-r, -r, r * 2, r * 2);
      g.rotate(-0.28);
      for (i = 0; i < 9; i++) { y = rand(-1, 1) * r; g.globalAlpha = rand(0.15, 0.5); oval(g, rand(-0.4, 0.4) * r, y, r * rand(0.6, 1.5), r * rand(0.03, 0.12), i % 2 ? c[1] : c[2]); }
      g.globalAlpha = 1; g.rotate(0.28);
      gr = g.createRadialGradient(-r * 0.5, -r * 0.5, r * 0.2, -r * 0.2, -r * 0.2, r * 1.35); gr.addColorStop(0, 'rgba(255,255,255,.25)'); gr.addColorStop(0.45, 'rgba(0,0,10,.1)'); gr.addColorStop(1, 'rgba(0,0,12,.88)');
      g.fillStyle = gr; g.fillRect(-r, -r, r * 2, r * 2);
      g.restore();
      if (ringed) half(true);
      planet = { c: l, x: W * (Math.random() < 0.5 ? rand(0.2, 0.32) : rand(0.68, 0.8)), y: H * rand(0.52, 0.68) };
      near = 0;
    }
    me.build = function (g) {
      var i, x, y, r, gr;
      g.fillStyle = '#02030a'; g.fillRect(0, 0, W, H);
      [['#2a3f9a', 0.25, 0.35], ['#6a2a7a', 0.75, 0.6], ['#1c5a72', 0.55, 0.9]].forEach(function (c) { x = W * c[1]; y = H * c[2]; r = Math.max(W, H) * 0.45; gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, rgba(c[0], 0.3)); gr.addColorStop(1, rgba(c[0], 0)); g.fillStyle = gr; g.fillRect(0, 0, W, H); });
      stars(g, 160, H, 12);
      st = [];
      for (i = 0; i < (lite ? 150 : 300); i++) st.push(star({}, false));
      makePlanet(); near = 1;
    };
    me.act = function () { if (jump <= 0) jump = 5; };
    me.tap = me.act;
    me.draw = function (t, dt) {
      var i, s, k, n, cx = W / 2, cy = H * 0.52, f = Math.max(W, H) * 0.6, v = 0.045, p = 0, x, y, x2, y2, q, w;
      if (jump > 0) {
        p = 5 - jump; jump -= dt; // 0-1 s getting ready, 1-4 s light speed, then we arrive somewhere else
        if (p < 1) v = 0.045 + p * p * p * 0.7; else if (p < 4) v = 1.5; else v = Math.max(0.045, 1.5 * Math.pow(1 - (p - 4), 3));
        if (p < 4 && 5 - jump >= 4) { makePlanet(); }
      }
      if (planet && !(p > 1 && p < 4)) {
        near = Math.min(1, near + dt * (near < 1 ? 1.3 : 0));
        q = 1 - Math.pow(1 - near, 3); w = p > 0 && p <= 1 ? 1 + p * p * p * 3 : 1;
        x = planet.x + (planet.x - cx) * (w - 1) * 1.2; y = planet.y + (planet.y - cy) * (w - 1) * 1.2;
        spriteAt(planet.c, x, y + Math.sin(t * 0.2) * 5, 0, Math.max(0.01, q * w), Math.max(0.01, q * w)); plain();
      }
      for (i = 0; i < st.length; i++) { s = st[i]; s.pz = s.z; s.z -= v * dt; if (s.z < 0.03) star(s, true); }
      ctx.lineCap = 'round';
      for (k = 0; k < 3; k++) { // three groups by distance, one stroke each
        ctx.strokeStyle = v > 0.4 ? ['#5f8dff', '#a9c8ff', '#ffffff'][k] : ['#8c93b8', '#cdd3ee', '#ffffff'][k];
        ctx.lineWidth = [1, 1.6, 2.4][k] * (v > 0.4 ? 1.25 : 1);
        ctx.beginPath();
        for (i = 0; i < st.length; i++) {
          s = st[i]; n = s.z > 0.6 ? 0 : s.z > 0.3 ? 1 : 2;
          if (n !== k) continue;
          x = cx + s.x / s.z * f * 0.5; y = cy + s.y / s.z * f * 0.5;
          if (x < -W || x > W * 2 || y < -H || y > H * 2) continue;
          q = Math.min(1.2, s.z + v * (v > 0.4 ? 0.16 : 0.02));
          x2 = cx + s.x / q * f * 0.5; y2 = cy + s.y / q * f * 0.5;
          ctx.moveTo(x2, y2); ctx.lineTo(x + 0.5, y);
        }
        ctx.stroke();
      }
      if (p > 0.85 && p < 1.25 || p > 3.8 && p < 4.4) { q = p < 2 ? 1 - Math.abs(p - 1.05) / 0.2 : 1 - Math.abs(p - 4.05) / 0.35; ctx.fillStyle = 'rgba(205,225,255,' + Math.max(0, q) * 0.75 + ')'; ctx.fillRect(0, 0, W, H); }
    };
    return me;
  };

  // ================================================================ Halloween
  SCENES.halloween = function () {
    var me = { page: '#120a22', col1: '#ffe3c2', col2: '#ff9d3d', short: 0.45, action: 'Boo!', fgTop: 0.3 };
    var bats = [], batCv = [], pumpkins = [], pumpOn, pumpOff, ghostCv, fogCv, halo, windows = [], boo = 0, ghost = { x: 0, y: 0 }, wave = 0;
    // In the Hall of the Mountain King (Grieg): the second time round is quicker
    me.tune = { beat: 0.27, gap: 0.6, faster: 0.72, notes: [[59, 1, 47], [61, 1], [62, 1, 42], [64, 1], [66, 1, 47], [62, 1], [66, 2, 42], [65, 1, 47], [61, 1], [65, 2, 42], [64, 1, 47], [60, 1], [64, 2, 42],
      [59, 1, 47], [61, 1], [62, 1, 42], [64, 1], [66, 1, 47], [62, 1], [66, 1, 42], [71, 1], [69, 1, 50], [66, 1], [62, 1, 45], [66, 1], [69, 4, 50]] };
    me.minute = function () { titles('Happy Halloween'); };
    function pumpkin(on) {
      var r = Math.min(S * 0.105, W * 0.12), l = layer(r * 2.6, r * 2.3), g = l.g, i, face = on ? '#ffe27a' : '#2a1208';
      g.translate(l.w / 2, l.h * 0.56);
      g.strokeStyle = '#4f7a34'; g.lineWidth = r * 0.17; g.lineCap = 'round'; g.beginPath(); g.moveTo(0, -r * 0.7); g.quadraticCurveTo(r * 0.02, -r * 1, r * 0.2, -r * 1.05); g.stroke();
      [[-0.72, 0.42], [0.72, 0.42], [-0.4, 0.5], [0.4, 0.5], [0, 0.5]].forEach(function (c, k) { oval(g, c[0] * r, 0, c[1] * r, r * (0.78 + (k > 1 ? 0.05 : 0)), on ? ['#d9601a', '#d9601a', '#ee7a22', '#ee7a22', '#ff8f2e'][k] : ['#8a3d14', '#8a3d14', '#9c4a1a', '#9c4a1a', '#ad5520'][k]); });
      if (on) { g.fillStyle = g.createRadialGradient(0, r * 0.1, 0, 0, r * 0.1, r); g.fillStyle.addColorStop(0, 'rgba(255,220,90,.55)'); g.fillStyle.addColorStop(1, 'rgba(255,160,40,0)'); g.beginPath(); g.arc(0, r * 0.1, r, 0, 7); g.fill(); }
      poly(g, [-r * 0.55, -r * 0.08, -r * 0.36, -r * 0.42, -r * 0.15, -r * 0.08], face); poly(g, [r * 0.55, -r * 0.08, r * 0.36, -r * 0.42, r * 0.15, -r * 0.08], face); poly(g, [-r * 0.08, r * 0.1, 0, -r * 0.06, r * 0.08, r * 0.1], face);
      poly(g, [-r * 0.66, r * 0.16, -r * 0.4, r * 0.28, -r * 0.3, r * 0.2, -r * 0.18, r * 0.32, 0, r * 0.32, r * 0.1, r * 0.22, r * 0.22, r * 0.32, r * 0.42, r * 0.27, r * 0.66, r * 0.16, r * 0.42, r * 0.54, r * 0.2, r * 0.6, r * 0.12, r * 0.5, -r * 0.02, r * 0.62, -r * 0.3, r * 0.58, -r * 0.48, r * 0.46], face);
      l.r = r;
      return l;
    }
    function bat(k) {
      var s = S * 0.05, l = layer(s * 2.6, s * 1.8), g = l.g, up = [-0.62, -0.2, 0.35, -0.2][k] * s;
      g.translate(l.w / 2, l.h / 2); g.fillStyle = '#0c0616';
      [-1, 1].forEach(function (d) { g.beginPath(); g.moveTo(0, -s * 0.1); g.quadraticCurveTo(d * s * 0.5, up - s * 0.3, d * s * 1.2, up); g.quadraticCurveTo(d * s * 0.95, up * 0.4 + s * 0.05, d * s * 0.8, up * 0.5 + s * 0.28); g.quadraticCurveTo(d * s * 0.6, up * 0.3 + s * 0.08, d * s * 0.42, s * 0.28); g.quadraticCurveTo(d * s * 0.25, s * 0.12, 0, s * 0.3); g.fill(); });
      oval(g, 0, 0, s * 0.15, s * 0.3); disc(g, 0, -s * 0.26, s * 0.14); poly(g, [-s * 0.13, -s * 0.3, -s * 0.1, -s * 0.52, -s * 0.01, -s * 0.36]); poly(g, [s * 0.13, -s * 0.3, s * 0.1, -s * 0.52, s * 0.01, -s * 0.36]);
      return l;
    }
    function flock(n, x, y) {
      for (var i = 0; i < n && bats.length < (lite ? 12 : 20); i++) { var a = rand(0, 6.28), v = rand(0.12, 0.3) * S; bats.push({ x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v * 0.5 - S * 0.06, ph: rand(0, 9), s: rand(0.5, 1), once: true }); }
    }
    me.build = function (g) {
      var i, f = fg.g, x, y, s, mx = W * 0.7, my = H * 0.4, old = pumpkins, n, hx, hy;
      g.fillStyle = vgrad(g, 0, H, ['#0d0820', '#2b1545', '#6a2c50', '#c4582f']); g.fillRect(0, 0, W, H);
      stars(g, 80, H * 0.5); moon(g, mx, my, S * 0.17, '#ffe9b8');
      g.globalAlpha = 0.35; oval(g, mx - S * 0.1, my + S * 0.07, S * 0.24, S * 0.014, '#2b1545'); oval(g, mx + S * 0.12, my - S * 0.03, S * 0.2, S * 0.011, '#2b1545'); g.globalAlpha = 1;
      hills(f, H * 0.76, H * 0.03, 1.2, '#1f0f30');
      // the house on its hill
      s = Math.min(S * 0.3, W * 0.36); hx = W * 0.27; hy = H * 0.76;
      f.fillStyle = '#170a26'; f.beginPath(); f.moveTo(hx - s * 1.5, H); f.quadraticCurveTo(hx - s * 0.7, hy - s * 0.12, hx, hy - s * 0.1); f.quadraticCurveTo(hx + s * 0.8, hy - s * 0.1, hx + s * 1.9, H); f.fill();
      hy -= s * 0.05;
      f.fillRect(hx - s * 0.45, hy - s * 0.62, s * 0.9, s * 0.65); poly(f, [hx - s * 0.55, hy - s * 0.6, hx - s * 0.05, hy - s * 1.0, hx + s * 0.55, hy - s * 0.6]);
      f.fillRect(hx + s * 0.18, hy - s * 1.12, s * 0.3, s * 1.1); poly(f, [hx + s * 0.1, hy - s * 1.1, hx + s * 0.35, hy - s * 1.62, hx + s * 0.56, hy - s * 1.1]);
      f.fillRect(hx - s * 0.62, hy - s * 0.42, s * 0.2, s * 0.45); poly(f, [hx - s * 0.68, hy - s * 0.4, hx - s * 0.52, hy - s * 0.72, hx - s * 0.36, hy - s * 0.4]); f.fillRect(hx - s * 0.32, hy - s * 1.02, s * 0.09, s * 0.3);
      line(f, [hx + s * 0.345, hy - s * 1.6, hx + s * 0.345, hy - s * 1.76, hx + s * 0.42, hy - s * 1.72], '#170a26', 2);
      windows = [[-0.3, -0.48, 0.13, 0.2], [-0.04, -0.48, 0.13, 0.2], [0.27, -0.94, 0.12, 0.19], [0.27, -0.55, 0.12, 0.19], [-0.565, -0.3, 0.09, 0.14], [-0.13, -0.78, 0.13, 0.12]].map(function (w) { return { x: hx + w[0] * s, y: hy + w[1] * s, w: w[2] * s, h: w[3] * s, ph: rand(0, 9) }; });
      f.fillStyle = '#090312'; f.fillRect(hx - s * 0.1, hy - s * 0.21, s * 0.15, s * 0.24);
      // a bare tree
      f.strokeStyle = '#120820'; f.lineCap = 'round';
      (function branch(x0, y0, a, len, w, d) {
        var x1 = x0 + Math.cos(a) * len, y1 = y0 + Math.sin(a) * len;
        f.lineWidth = w; f.beginPath(); f.moveTo(x0, y0); f.quadraticCurveTo((x0 + x1) / 2 + Math.sin(a) * len * 0.14, (y0 + y1) / 2, x1, y1); f.stroke();
        if (d) { branch(x1, y1, a - 0.5 + d * 0.03, len * 0.7, w * 0.62, d - 1); branch(x1, y1, a + 0.42, len * 0.64, w * 0.58, d - 1); if (d === 3) branch(x1, y1, a - 0.05, len * 0.6, w * 0.5, 1); }
      })(W * 0.93, H * 0.88, -1.72, S * 0.17, S * 0.034, 4);
      hills(f, H * 0.86, H * 0.015, 3, '#120820');
      [[0.56, 0.86, 1], [0.67, 0.875, 0.8], [0.8, 0.865, 1.05]].forEach(function (q, k) {
        x = W * q[0]; y = H * q[1]; s = S * 0.06 * q[2];
        f.save(); f.translate(x, y); f.rotate([-0.08, 0.06, 0.1][k]); f.fillStyle = '#3b2c52'; f.beginPath(); f.moveTo(-s * 0.6, s * 0.5); f.lineTo(-s * 0.6, -s * 0.7); f.arc(0, -s * 0.7, s * 0.6, Math.PI, 0); f.lineTo(s * 0.6, s * 0.5); f.fill();
        f.fillStyle = '#5a4676'; if (k === 1) { f.fillRect(-s * 0.06, -s * 1, s * 0.12, s * 0.7); f.fillRect(-s * 0.25, -s * 0.82, s * 0.5, s * 0.12); } else { f.font = '700 ' + Math.round(s * 0.5) + 'px Georgia, serif'; f.textAlign = 'center'; f.fillText('RIP', 0, -s * 0.45); }
        f.restore();
      });
      f.fillStyle = vgrad(f, H * 0.88, H, ['rgba(18,8,32,0)', '#120820']); f.fillRect(0, H * 0.88, W, H * 0.12);
      batCv = [bat(0), bat(1), bat(2), bat(3)]; pumpOn = pumpkin(true); pumpOff = pumpkin(false);
      halo = glow(128, [[0, 'rgba(255,170,60,.5)'], [0.4, 'rgba(255,130,30,.16)'], [1, 'rgba(255,120,20,0)']]);
      fogCv = glow(128, [[0, 'rgba(200,180,230,.2)'], [1, 'rgba(200,180,230,0)']]);
      n = W < 600 ? [0.2, 0.5, 0.8] : [0.1, 0.31, 0.72, 0.9];
      pumpkins = n.map(function (u, k) { return { x: W * u, y: H * (k % 2 ? 0.85 : 0.89) - (H > W ? H * 0.03 : 0), on: old[k] ? old[k].on : true, ph: k * 1.7, hop: 0, s: k % 2 ? 0.85 : 1.05 }; });
      s = S * 0.085; ghostCv = layer(s * 2.6, s * 3.2); f = ghostCv.g; f.translate(ghostCv.w / 2, ghostCv.h * 0.42);
      f.fillStyle = vgrad(f, -s, s * 1.7, ['#ffffff', 'rgba(225,225,255,.9)', 'rgba(200,205,255,.35)']);
      f.beginPath(); f.moveTo(-s * 0.85, s * 1.5); f.bezierCurveTo(-s * 1, s * 0.2, -s * 0.95, -s * 1.05, 0, -s * 1.05); f.bezierCurveTo(s * 0.95, -s * 1.05, s, s * 0.2, s * 0.85, s * 1.5);
      f.quadraticCurveTo(s * 0.6, s * 1.1, s * 0.42, s * 1.5); f.quadraticCurveTo(s * 0.2, s * 1.85, 0, s * 1.45); f.quadraticCurveTo(-s * 0.2, s * 1.1, -s * 0.42, s * 1.5); f.quadraticCurveTo(-s * 0.65, s * 1.85, -s * 0.85, s * 1.5); f.fill();
      oval(f, -s * 0.3, -s * 0.32, s * 0.13, s * 0.19, '#1d1030'); oval(f, s * 0.3, -s * 0.32, s * 0.13, s * 0.19, '#1d1030'); oval(f, 0, s * 0.1, s * 0.15, s * 0.21, '#1d1030');
      oval(f, -s * 0.95, s * 0.2, s * 0.3, s * 0.15, 'rgba(245,245,255,.95)', -0.6); oval(f, s * 0.95, s * 0.2, s * 0.3, s * 0.15, 'rgba(245,245,255,.95)', 0.6);
      if (!bats.length) for (i = 0; i < 6; i++) bats.push({ x: rand(0, W), y: rand(0.2, 0.5) * H, vx: rand(40, 80) * (i % 2 ? 1 : -1), vy: 0, ph: rand(0, 9), s: rand(0.45, 0.95) });
    };
    me.act = function () { if (boo <= 0) { boo = 1.5; flock(10, W / 2, H * 0.5); } };
    me.tap = function (x, y) {
      var i, p, r = pumpOn.r;
      for (i = 0; i < pumpkins.length; i++) { p = pumpkins[i]; if (Math.abs(x - p.x) < r * 1.2 * p.s && Math.abs(y - p.y) < r * 1.1 * p.s) { p.on = !p.on; p.hop = 0.5; return; } }
      if (Math.abs(x - ghost.x) < S * 0.13 && Math.abs(y - ghost.y) < S * 0.15) { me.act(); return; }
      flock(5, x, y);
    };
    me.draw = function (t, dt) {
      var i, b, p, u, k, s;
      for (i = bats.length - 1; i >= 0; i--) {
        b = bats[i]; b.x += b.vx * dt; b.y += b.vy * dt + Math.sin(t * 2.2 + b.ph) * 14 * dt;
        if (b.x < -60 || b.x > W + 60 || b.y < -60) { if (b.once) { bats.splice(i, 1); continue; } b.x = b.vx > 0 ? -50 : W + 50; b.y = rand(0.18, 0.5) * H; }
        k = Math.floor(t * 11 + b.ph) % 4;
        spriteAt(batCv[k], b.x, b.y, 0, b.s, b.s);
      }
      plain();
      ghost.x = W * (0.52 + 0.3 * Math.sin(t * 0.13)); ghost.y = H * (0.6 + 0.05 * Math.sin(t * 0.7));
      ctx.drawImage(fg, 0, fgY, fg.w, fg.h);
      for (i = 0; i < windows.length; i++) {
        p = windows[i]; u = 0.55 + 0.25 * Math.sin(t * 2.3 + p.ph) + 0.15 * Math.sin(t * 7.1 + p.ph * 3);
        if (Math.sin(t * 0.23 + p.ph * 5) > 0.72) u = 0.06; // someone walked past
        ctx.fillStyle = 'rgba(255,190,80,' + Math.max(0.05, u) + ')'; ctx.fillRect(p.x, p.y, p.w, p.h);
        ctx.fillStyle = '#170a26'; ctx.fillRect(p.x + p.w / 2 - 1, p.y, 2, p.h); ctx.fillRect(p.x, p.y + p.h * 0.45, p.w, 2);
      }
      if (boo <= 0) { ctx.globalAlpha = 0.62 + 0.2 * Math.sin(t * 0.9); spriteAt(ghostCv, ghost.x, ghost.y, Math.sin(t * 0.8) * 0.08, 1, 1); plain(); ctx.globalAlpha = 1; }
      for (i = 0; i < 4; i++) { u = ((t * 0.012 * (1 + i * 0.3) + i * 0.27) % 1.4) - 0.2; ctx.drawImage(fogCv, W * u - W * 0.4, H * (0.78 + (i % 2) * 0.07), W * 0.8, H * 0.2); }
      for (i = 0; i < pumpkins.length; i++) {
        p = pumpkins[i]; p.hop = Math.max(0, p.hop - dt); s = pumpOn.r * p.s;
        u = Math.sin(p.hop / 0.5 * Math.PI) * s * 0.5;
        oval(ctx, p.x, p.y + s * 0.75, s * 1.1, s * 0.16, 'rgba(0,0,0,.4)');
        if (p.on) { ctx.globalAlpha = 0.8 + 0.2 * Math.sin(t * 9 + p.ph) * Math.sin(t * 3.7 + p.ph); glowAt(halo, p.x, p.y, s * 2.7); ctx.globalAlpha = 1; }
        spriteAt(p.on ? pumpOn : pumpOff, p.x, p.y - u, Math.sin(p.hop * 25) * 0.08, p.s, p.s); plain();
      }
      if (boo > 0) { // the ghost rushes up
        boo -= dt; u = 1 - Math.max(0, boo) / 1.5; k = 1 + Math.pow(Math.min(1, u * 1.6), 2) * (Math.max(W, H) / ghostCv.h) * 0.9;
        ctx.globalAlpha = u < 0.6 ? 0.92 : Math.max(0, (1 - u) / 0.4) * 0.92;
        spriteAt(ghostCv, ghost.x + (W / 2 - ghost.x) * Math.min(1, u * 1.6), ghost.y + (H * 0.55 - ghost.y) * Math.min(1, u * 1.6), Math.sin(t * 16) * 0.05, k, k); plain(); ctx.globalAlpha = 1;
      }
    };
    return me;
  };

  // ================================================================ Bonfire Night
  SCENES.bonfire = function () {
    var me = { page: '#060a18', col1: '#ffeed2', col2: '#ffb45e', crackle: true, bangs: true, action: 'Big finale', fgTop: 0.5 };
    var flames = [], embers = [], fire = {}, hot, mid, low, light, sparkers = [], nextFw = 1.2, finale = 0, smoke;
    me.minute = function () { titles('Bonfire Night', 'Remember, remember the fifth of November'); };
    me.size2 = 0.052;
    function person(g, x, y, h, arm) { // from behind, in a woolly hat
      var ink = '#0b0a14';
      g.fillStyle = ink; g.strokeStyle = ink; g.lineCap = 'round';
      g.fillRect(x - h * 0.1, y - h * 0.34, h * 0.08, h * 0.34); g.fillRect(x + h * 0.02, y - h * 0.34, h * 0.08, h * 0.34);
      g.beginPath(); g.moveTo(x - h * 0.15, y - h * 0.28); g.quadraticCurveTo(x - h * 0.18, y - h * 0.76, x, y - h * 0.77); g.quadraticCurveTo(x + h * 0.18, y - h * 0.76, x + h * 0.15, y - h * 0.28); g.fill();
      disc(g, x, y - h * 0.86, h * 0.095); g.beginPath(); g.arc(x, y - h * 0.885, h * 0.105, Math.PI, 0); g.fill(); disc(g, x, y - h * 1.0, h * 0.035);
      g.lineWidth = h * 0.065; g.beginPath(); g.moveTo(x + arm * h * 0.1, y - h * 0.68); if (arm) { g.quadraticCurveTo(x + arm * h * 0.24, y - h * 0.66, x + arm * h * 0.29, y - h * 0.84); g.stroke(); }
      line(g, [x - h * 0.13, y - h * 0.3, x - h * 0.15, y - h * 0.72], 'rgba(255,150,70,.35)', 1.5);
    }
    me.build = function (g) {
      var i, f = fg.g, s = Math.min(S * 0.2, W * 0.2), rnd = seeded(8), x, h, base = H * 0.86, a;
      me.ground = H * 0.8;
      g.fillStyle = vgrad(g, 0, H * 0.85, ['#050817', '#0e1636', '#2a2448']); g.fillRect(0, 0, W, H); stars(g, 110, H * 0.65);
      hills(f, H * 0.77, H * 0.012, 2, '#0a1020');
      for (x = -10; x < W + 20; x += S * 0.045) { h = S * (0.05 + rnd() * 0.06); a = Math.abs(x - W / 2) / W; if (a > 0.12) { oval(f, x, H * 0.775 - h * 0.5, S * 0.035, h, '#0a1020'); } }
      f.fillStyle = vgrad(f, H * 0.8, H, ['#141a22', '#0a0d14']); f.fillRect(0, H * 0.79, W, H);
      a = f.createRadialGradient(W / 2, base, 0, W / 2, base, S * 0.75); a.addColorStop(0, 'rgba(255,140,50,.5)'); a.addColorStop(0.4, 'rgba(255,110,40,.16)'); a.addColorStop(1, 'rgba(255,100,30,0)');
      f.save(); f.beginPath(); f.rect(0, H * 0.79, W, H); f.clip(); f.translate(0, base * 0.7); f.scale(1, 0.3); f.fillStyle = a; f.fillRect(0, -H * 2, W, H * 6); f.restore();
      fire = { x: W / 2, y: base, s: s };
      for (i = 0; i < 11; i++) { a = (i - 5) / 5; line(f, [fire.x + a * s * 0.85, base + s * 0.08 * (1 - a * a), fire.x + a * s * 0.12 + (rnd() - 0.5) * s * 0.2, base - s * (0.95 + rnd() * 0.25)], i % 2 ? '#3a2015' : '#2a160f', s * 0.085); }
      hot = softDot('#ffe08a'); mid = softDot('#ff8a2a'); low = softDot('#e0401a'); light = glow(128, [[0, 'rgba(255,150,60,.55)'], [0.4, 'rgba(255,110,40,.18)'], [1, 'rgba(255,90,30,0)']]); smoke = glow(64, [[0, 'rgba(120,115,130,.16)'], [1, 'rgba(120,115,130,0)']]);
      sparkers = [];
      (W < 600 ? [[0.1, 0.3, 0], [0.24, 0.23, 1], [0.8, 0.31, 0], [0.92, 0.22, -1]] : [[0.07, 0.24, 0], [0.13, 0.27, 0], [0.205, 0.17, 1], [0.27, 0.25, 0], [0.73, 0.26, 0], [0.785, 0.16, -1], [0.86, 0.27, 0], [0.92, 0.25, 1]]).forEach(function (p, k) {
        var hh = S * p[1], y = H * (0.945 + (k % 2) * 0.02);
        person(f, W * p[0], y, hh, p[2]);
        if (p[2]) { line(f, [W * p[0] + p[2] * hh * 0.29, y - hh * 0.84, W * p[0] + p[2] * hh * 0.34, y - hh * 1.06], '#8a8a96', 1.5); sparkers.push({ x: W * p[0] + p[2] * hh * 0.34, y: y - hh * 1.06, r: S * 0.034 }); }
      });
    };
    me.act = function () { finale = 6; nextFw = 0; };
    me.tap = function (x, y) {
      if (Math.abs(x - fire.x) < fire.s && y > fire.y - fire.s * 1.8) { for (var i = 0; i < 26; i++) ember(rand(1, 2.2)); return; }
      launch(x, y);
    };
    function ember(k) { if (embers.length < (lite ? 40 : 80)) embers.push({ x: fire.x + rand(-0.4, 0.4) * fire.s, y: fire.y - fire.s * rand(0.3, 1.1), vx: rand(-14, 14) * k, vy: -rand(45, 110) * k, age: 0, life: rand(1.4, 3), ph: rand(0, 6) }); }
    me.draw = function (t, dt) {
      var i, p, u, s = fire.s, r, a, want = lite ? 32 : 58;
      nextFw -= dt; finale = Math.max(0, finale - dt);
      if (nextFw <= 0) { launch(undefined, undefined, finale ? rand(0.9, 1.25) : undefined); nextFw = finale ? rand(0.15, 0.4) : rand(1.6, 3.6); }
      drawFireworks(dt);
      ctx.drawImage(fg, 0, fgY, fg.w, fg.h);
      ctx.globalAlpha = 0.75 + 0.12 * Math.sin(t * 7) + 0.1 * Math.sin(t * 12.7);
      ctx.globalCompositeOperation = 'lighter';
      glowAt(light, fire.x, fire.y - s * 0.6, s * 3.1);
      while (flames.length < want) flames.push({ u: Math.random(), x: 0, v: 1, w: 1, fresh: true });
      for (i = 0; i < flames.length; i++) { // soft blobs that shrink and redden as they climb
        p = flames[i]; p.u += dt * p.v;
        if (p.u >= 1 || p.fresh) { p.u = p.fresh ? p.u : 0; p.fresh = false; p.x = (rand(-1, 1) + rand(-1, 1)) * 0.42; p.v = rand(0.65, 1.25); p.w = rand(0.75, 1.25); p.h = rand(1.2, 2.25) * (1 - Math.abs(p.x) * 0.75); p.ph = rand(0, 6); }
        u = p.u; r = s * 0.52 * p.w * (1 - u * 0.78) * Math.min(1, u * 5 + 0.35);
        ctx.globalAlpha = Math.min(1, (1 - u) * 1.5) * 0.42;
        a = u < 0.16 ? hot : u < 0.6 ? mid : low;
        var fx = fire.x + p.x * s * (1 - u * 0.65) + Math.sin(t * 3.4 + p.ph + u * 5) * s * 0.09 * u, fy = fire.y - s * 0.1 - u * p.h * s;
        ctx.drawImage(a, fx - r * 0.7, fy - r * 1.4, r * 1.4, r * 2.6);
      }
      if (Math.random() < dt * (lite ? 7 : 13)) ember(1);
      ctx.fillStyle = '#ffb45e';
      for (i = embers.length - 1; i >= 0; i--) {
        p = embers[i]; p.age += dt;
        if (p.age > p.life) { embers.splice(i, 1); continue; }
        p.x += (p.vx + Math.sin(t * 2.5 + p.ph) * 18) * dt; p.y += p.vy * dt;
        ctx.globalAlpha = (1 - p.age / p.life) * (0.6 + 0.4 * Math.sin(t * 15 + p.ph)); ctx.fillRect(p.x, p.y, 2.3, 2.3);
      }
      ctx.globalAlpha = 1;
      for (i = 0; i < sparkers.length; i++) { // sparklers
        p = sparkers[i];
        glowAt(hot, p.x, p.y, p.r * 1.5);
        ctx.strokeStyle = '#fff3cf'; ctx.lineWidth = 1.1; ctx.beginPath();
        for (u = 0; u < 13; u++) { a = rand(0, 6.283); r = p.r * rand(0.35, 1.25); ctx.moveTo(p.x + Math.cos(a) * r * 0.25, p.y + Math.sin(a) * r * 0.25); ctx.lineTo(p.x + Math.cos(a) * r, p.y + Math.sin(a) * r); }
        ctx.stroke();
      }
      ctx.globalCompositeOperation = 'source-over';
    };
    return me;
  };

  // ---------------------------------------------------------------- start
  var scene = (SCENES[day] || SCENES.newyear)();
  function resize() {
    W = window.innerWidth || 800; H = window.innerHeight || 600; S = Math.min(W, H);
    DPR = lite ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
    bg = layer(W, H);
    fgY = Math.floor(H * (scene.fgTop === undefined ? 0.35 : scene.fgTop)); // the part in front only covers the lower screen
    fg = layer(W, H - fgY);
    fg.g.translate(0, -fgY);
    bits = []; shells = []; booms = [];
    $('title').style.paddingTop = Math.round(H * 0.045) + 'px';
    scene.build(bg.g);
    fitTitles();
  }
  var hudEl = $('hud'), hudT = null, dim = 0, DIM = [[0, 'Off'], [0.35, '65%'], [0.65, '35%']];
  function hud() {
    var act = typeof scene.action === 'function' ? scene.action() : scene.action, snd = !!(scene.tune || scene.crackle || scene.bangs);
    $('btn-act').style.display = act ? '' : 'none';
    setIfNew($('btn-act'), 'textContent', act || '');
    $('btn-sound').style.display = snd ? '' : 'none';
    $('btn-sound').textContent = scene.tune ? (playing ? 'Stop the tune' : 'Play the tune') : 'Sound: ' + (playing ? 'On' : 'Off');
    $('btn-sound').className = playing ? 'btn active' : 'btn';
    $('btn-dim').textContent = 'Dim: ' + DIM[dim][1];
    $('btn-dim').className = dim ? 'btn active' : 'btn';
    $('dimmer').style.opacity = DIM[dim][0];
  }
  function showHud(ms) {
    if (scene.quiet && scene.quiet()) return;
    setIfNew(hudEl, 'className', '');
    clearTimeout(hudT);
    hudT = setTimeout(function () { hudEl.className = 'hidden'; }, ms || 4500);
  }
  function close() { try { window.parent.postMessage({ td: 'saver-close' }, '*'); } catch (e) { /* not in TapDeck */ } }
  function button(id, fn) { $(id).addEventListener('click', function (e) { e.stopPropagation(); fn(); hud(); showHud(); }); }
  if (isEmbed) $('btn-back').style.display = 'inline-block';
  button('btn-back', close);
  button('btn-act', function () { scene.act(); });
  button('btn-sound', function () { if (playing) stopSound(); else startSound(); });
  button('btn-dim', function () { dim = (dim + 1) % DIM.length; });

  function tap(x, y) { showHud(); scene.tap(x, y); }
  var lastTouch = 0;
  document.addEventListener('touchstart', function (e) {
    lastTouch = Date.now();
    if (e.target === canvas && e.touches[0]) tap(e.touches[0].clientX, e.touches[0].clientY);
  }, { passive: true });
  document.addEventListener('touchend', function () { if (playing) wakeAudio(); }, { passive: true });
  document.addEventListener('click', function (e) { if (e.target === canvas && Date.now() - lastTouch > 600) tap(e.clientX, e.clientY); });
  // tells the deck someone is here, so its black screen waits
  ['touchstart', 'mousedown'].forEach(function (ev) {
    document.addEventListener(ev, function () { if (isEmbed) window.parent.postMessage({ td: 'saver-touch' }, '*'); }, true);
  });
  document.addEventListener('mousemove', function () { if (Date.now() - lastTouch > 1000) showHud(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && isEmbed) close(); });

  function keepAwake() {
    try { if (navigator.wakeLock) navigator.wakeLock.request('screen').then(null, function () {}); } catch (e) { /* not supported */ }
  }
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { last = 0; keepAwake(); if (playing) wakeAudio(); } });
  window.addEventListener('resize', resize);

  // The threshold sits just under the screen's refresh (or two of them on slow tablets), so no frame is skipped by a hair
  var last = 0, time = 0;
  function tick(ts) {
    window.requestAnimationFrame(tick);
    if (!last) { last = ts; return; }
    var el = ts - last;
    if (el < (lite ? 28 : 12)) return;
    last = ts;
    el = Math.min(el / 1000, 0.08);
    time += el;
    frame(time, el);
  }
  function frame(t, dt) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (day === 'fools') ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!scene.seeThrough || !scene.seeThrough()) ctx.drawImage(bg, 0, 0);
    plain();
    scene.draw(t, dt);
    if (bits.length) drawBits(dt);
  }
  if (day !== 'fools') document.body.style.background = scene.page;
  $('t1').style.color = scene.col1; $('t2').style.color = scene.col2; $('when').style.color = scene.col1;
  resize();
  clock();
  setInterval(clock, 5000);
  hud();
  showHud(10000);
  keepAwake();
  window.requestAnimationFrame(tick);
  // figures and words drawn before the font arrived are drawn again with it
  try { document.fonts.load('700 40px "TapDeck Birthday"', '0').then(resize, function () {}); } catch (e) { /* the built-in fonts do */ }
})();

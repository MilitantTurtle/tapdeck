/* TapDeck Mic & Soundboard mixer. Plain ES2017 (also opens on the iPad's Safari). */
(function () {
  'use strict';
  function $(s) { return document.querySelector(s); }
  function h(tag, props) {
    var el = document.createElement(tag);
    if (props) for (var k in props) {
      var v = props[k];
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'html') el.innerHTML = v;
      else if (k === 'style') el.style.cssText = v;
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (var i = 2; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  }
  function add(el, c) {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { add(el, x); }); return; }
    el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  function api(method, path, body, timeout) {
    return new Promise(function (resolve, reject) {
      var x = new XMLHttpRequest();
      x.open(method, '/api/' + path);
      x.timeout = timeout || 15000;
      x.setRequestHeader('Content-Type', 'application/json');
      x.onload = function () {
        var d;
        try { d = JSON.parse(x.responseText); } catch (e) { return reject(new Error('Bad reply from the PC')); }
        if (x.status >= 400 || d.ok === false) return reject(new Error(d.error || ('HTTP ' + x.status)));
        resolve(d);
      };
      x.onerror = function () { reject(new Error("Can't reach TapDeck")); };
      x.ontimeout = function () { reject(new Error('TapDeck took too long to answer')); };
      x.send(body instanceof Blob ? body : body ? JSON.stringify(body) : null);
    });
  }
  var toastT;
  function toast(msg, bad, undo) {
    var t = $('#toast');
    t.textContent = msg;
    if (undo) add(t, h('button', { class: 'small', style: 'margin:0 0 0 10px;pointer-events:auto', text: 'Undo', onclick: function () { t.className = ''; t.textContent = ''; undo(); } }));
    t.className = 'show' + (bad ? ' bad' : '');
    clearTimeout(toastT);
    toastT = setTimeout(function () { t.className = ''; if (undo) t.textContent = ''; }, undo ? 8000 : bad ? 4000 : 2200);
  }
  var LOCAL = /^(127\.|localhost$|\[::1\]$)/.test(location.hostname);

  var info = null, S = null, pending = {}, patchT = null, soundsKey = '', draggingSound = false;

  // ------------------------------------------------------------------ collapsible & movable cards + layout toggle
  var CARD_STORE = 'td-mixer-collapsed', LAYOUT_STORE = 'td-mixer-layout', ORDER_STORE = 'td-mixer-order';
  var DEFAULT_ORDER = {
    left: ['card-levels', 'card-mpresets', 'card-mon', 'card-clean', 'card-fx'],
    right: ['card-sounds', 'card-voice', 'card-devs']
  };
  var cardState = {};
  try { cardState = JSON.parse(localStorage.getItem(CARD_STORE) || '{}') || {}; } catch (e) { cardState = {}; }
  function saveCardState() {
    try { localStorage.setItem(CARD_STORE, JSON.stringify(cardState)); } catch (e) { /* private mode */ }
  }
  function setCardCollapsed(card, collapsed) {
    if (!card || !card.id) return;
    if (collapsed) card.classList.add('collapsed');
    else card.classList.remove('collapsed');
    var tog = card.querySelector('.card-tog');
    if (tog) tog.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    cardState[card.id] = !!collapsed;
    saveCardState();
  }
  function expandCard(card) {
    if (card && card.classList.contains('collapsed')) setCardCollapsed(card, false);
  }
  function currentCardOrder() {
    function ids(col) {
      return col ? Array.prototype.map.call(col.querySelectorAll('.card'), function (c) { return c.id; }) : [];
    }
    return { left: ids($('#col-left')), right: ids($('#col-right')) };
  }
  function isDefaultOrder(ord) {
    return JSON.stringify(ord.left) === JSON.stringify(DEFAULT_ORDER.left) &&
      JSON.stringify(ord.right) === JSON.stringify(DEFAULT_ORDER.right);
  }
  function syncResetLayoutBtn() {
    var btn = $('#btn-reset-layout');
    if (!btn) return;
    if (isDefaultOrder(currentCardOrder())) btn.classList.add('hidden');
    else btn.classList.remove('hidden');
  }
  function saveCardOrder() {
    var ord = currentCardOrder();
    try {
      if (isDefaultOrder(ord)) localStorage.removeItem(ORDER_STORE);
      else localStorage.setItem(ORDER_STORE, JSON.stringify(ord));
    } catch (e) { /* private mode */ }
    syncResetLayoutBtn();
  }
  function applyCardOrder(ord) {
    var left = $('#col-left'), right = $('#col-right');
    if (!left || !right || !ord) return;
    var map = {};
    Array.prototype.forEach.call(document.querySelectorAll('#cols .card'), function (c) { if (c.id) map[c.id] = c; });
    var placed = {};
    (ord.left || []).forEach(function (id) { if (map[id] && !placed[id]) { left.appendChild(map[id]); placed[id] = true; } });
    (ord.right || []).forEach(function (id) { if (map[id] && !placed[id]) { right.appendChild(map[id]); placed[id] = true; } });
    Object.keys(map).forEach(function (id) {
      if (!placed[id]) {
        (DEFAULT_ORDER.right.indexOf(id) >= 0 ? right : left).appendChild(map[id]);
      }
    });
    syncResetLayoutBtn();
  }
  (function () {
    var saved = null;
    try { saved = JSON.parse(localStorage.getItem(ORDER_STORE) || 'null'); } catch (e) { saved = null; }
    if (saved && (Array.isArray(saved.left) || Array.isArray(saved.right))) applyCardOrder(saved);
    else syncResetLayoutBtn();
    var rbtn = $('#btn-reset-layout');
    if (rbtn) rbtn.addEventListener('click', function () {
      applyCardOrder(DEFAULT_ORDER);
      try { localStorage.removeItem(ORDER_STORE); } catch (e) { /* private mode */ }
      syncResetLayoutBtn();
      toast('Mixer layout reset to default');
    });
  })();

  function startCardDrag(card, ev) {
    if (ev.type === 'mousedown' && ev.button !== 0) return;
    if (ev.cancelable) ev.preventDefault();
    var titleEl = card.querySelector('.card-title');
    var title = titleEl ? titleEl.textContent : 'Panel';
    var cols = [$('#col-left'), $('#col-right')].filter(function (c) { return !!c; });
    card.classList.add('card-dragging');
    var ghost = h('div', { class: 'card-ghost', text: '⋮⋮  ' + title });
    document.body.appendChild(ghost);

    var targetCard = null, targetCol = null, dropAfter = false;
    function pt(e) {
      var t = e.touches && e.touches.length ? e.touches[0] : e;
      return { x: t.clientX, y: t.clientY };
    }
    function placeGhost(p) {
      ghost.style.left = Math.min(window.innerWidth - 160, Math.max(8, p.x + 14)) + 'px';
      ghost.style.top = Math.min(window.innerHeight - 44, Math.max(8, p.y - 16)) + 'px';
    }
    function clearMarks() {
      Array.prototype.forEach.call(document.querySelectorAll('#cols .card'), function (el) {
        el.classList.remove('card-drop-top');
        el.classList.remove('card-drop-bot');
      });
      cols.forEach(function (c) { c.classList.remove('card-drop-empty'); });
    }
    function isStacked() {
      if (document.body.classList.contains('layout-1') || cols.length < 2) return true;
      return Math.abs(cols[0].getBoundingClientRect().left - cols[1].getBoundingClientRect().left) < 20;
    }
    function pickColumn(x, y) {
      if (isStacked()) {
        var nonEmpty = cols.filter(function (c) {
          return Array.prototype.some.call(c.querySelectorAll('.card'), function (el) { return el !== card; });
        });
        var pool = nonEmpty.length ? nonEmpty : cols;
        for (var i = 0; i < pool.length; i++) {
          var r = pool[i].getBoundingClientRect();
          if (y <= r.bottom) return pool[i];
        }
        return pool[pool.length - 1];
      }
      var best = cols[0], bestDist = 1e9;
      cols.forEach(function (c) {
        var r = c.getBoundingClientRect();
        var cx = r.left + r.width / 2;
        var d = (x >= r.left && x <= r.right) ? 0 : Math.abs(x - cx);
        if (d < bestDist) { bestDist = d; best = c; }
      });
      return best;
    }
    function onMove(e) {
      if (e.cancelable) e.preventDefault();
      var p = pt(e);
      placeGhost(p);
      if (p.y < 56) window.scrollBy(0, -16);
      else if (p.y > window.innerHeight - 56) window.scrollBy(0, 16);
      clearMarks();
      targetCard = null;
      targetCol = pickColumn(p.x, p.y);
      dropAfter = false;
      var cards = Array.prototype.slice.call(targetCol.querySelectorAll('.card')).filter(function (el) { return el !== card; });
      if (!cards.length) {
        targetCol.classList.add('card-drop-empty');
        return;
      }
      var hit = null, after = false;
      for (var i = 0; i < cards.length; i++) {
        var r = cards[i].getBoundingClientRect();
        if (p.y <= r.bottom) {
          hit = cards[i];
          after = p.y > (r.top + r.height / 2);
          break;
        }
      }
      if (!hit) { hit = cards[cards.length - 1]; after = true; }
      targetCard = hit;
      dropAfter = after;
      hit.classList.add(after ? 'card-drop-bot' : 'card-drop-top');
    }
    function onEnd() {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onEnd);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onEnd);
      window.removeEventListener('touchcancel', onEnd);
      clearMarks();
      card.classList.remove('card-dragging');
      if (ghost && ghost.parentNode) ghost.parentNode.removeChild(ghost);
      var beforeStr = JSON.stringify(currentCardOrder());
      if (targetCard && targetCard.parentNode) {
        if (dropAfter) {
          if (targetCard.nextSibling) targetCard.parentNode.insertBefore(card, targetCard.nextSibling);
          else targetCard.parentNode.appendChild(card);
        } else {
          targetCard.parentNode.insertBefore(card, targetCard);
        }
      } else if (targetCol) {
        targetCol.appendChild(card);
      }
      if (JSON.stringify(currentCardOrder()) !== beforeStr) {
        saveCardOrder();
        toast('Moved "' + title + '"');
      }
    }
    placeGhost(pt(ev));
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onEnd);
    window.addEventListener('touchmove', onMove, { passive: false });
    window.addEventListener('touchend', onEnd);
    window.addEventListener('touchcancel', onEnd);
  }

  Array.prototype.forEach.call(document.querySelectorAll('.card'), function (card) {
    var tog = card.querySelector('.card-tog'), drag = card.querySelector('.card-drag');
    if (!tog || !card.id) return;
    if (cardState[card.id]) {
      card.classList.add('collapsed');
      tog.setAttribute('aria-expanded', 'false');
    }
    tog.addEventListener('click', function () {
      setCardCollapsed(card, !card.classList.contains('collapsed'));
    });
    if (drag) {
      drag.addEventListener('mousedown', function (ev) { startCardDrag(card, ev); });
      drag.addEventListener('touchstart', function (ev) { startCardDrag(card, ev); }, { passive: false });
    }
  });

  function applyLayout(mode) {
    var one = mode === '1';
    if (one) document.body.classList.add('layout-1');
    else document.body.classList.remove('layout-1');
    Array.prototype.forEach.call(document.querySelectorAll('#layout-seg button'), function (b) {
      b.className = b.getAttribute('data-layout') === (one ? '1' : '2') ? 'on' : '';
    });
    try { localStorage.setItem(LAYOUT_STORE, one ? '1' : '2'); } catch (e) { /* private mode */ }
  }
  (function () {
    var saved = '2';
    try { saved = localStorage.getItem(LAYOUT_STORE) || '2'; } catch (e) { saved = '2'; }
    applyLayout(saved);
    Array.prototype.forEach.call(document.querySelectorAll('#layout-seg button'), function (b) {
      b.addEventListener('click', function () { applyLayout(b.getAttribute('data-layout')); });
    });
  })();

  function setMeta(id, text, on, named) { // named = it's a name someone chose, not to be translated
    var el = $('#' + id);
    if (!el) return;
    el.setAttribute('translate', named ? 'no' : 'yes');
    el.textContent = text || '';
    el.className = 'card-meta' + (on ? ' on' : '');
  }
  function updateCardMeta() {
    if (!info || !S) return;
    var st = info.status || {};
    setMeta('meta-levels', st.on ? 'Live' : 'Off', !!st.on);
    var mps = info.micPresets || [], curMp = info.micPreset || '';
    var mpObj = mps.filter(function (p) { return p.id === curMp; })[0];
    setMeta('meta-mpresets', mpObj ? ((mpObj.emoji ? mpObj.emoji + ' ' : '') + mpObj.name) : (mps.length ? mps.length + ' saved' : ''), !!mpObj, !!mpObj);
    setMeta('meta-mon', S.monitor && S.monitor.on ? ('On · ' + Math.round(S.monitor.vol) + '%') : 'Off', !!(S.monitor && S.monitor.on));
    var c = S.clean || {}, cn = (c.denoise || c.ai ? 1 : 0) + (c.notch ? 1 : 0) + (c.lowCut ? 1 : 0) + (c.highCut ? 1 : 0);
    setMeta('meta-clean', cn ? (cn + ' on') : 'Off', cn > 0);
    setMeta('meta-fx', S.bypass ? 'Bypassed' : 'On', !S.bypass);
    var sc = (info.sounds || []).length;
    setMeta('meta-sounds', sc ? (sc + (sc === 1 ? ' sound' : ' sounds')) : 'Empty', false);
    var v = S.voice || {}, vObj = (info.voices || []).filter(function (x) { return x.id === v.preset; })[0];
    setMeta('meta-voice', v.on && vObj ? (vObj.emoji + ' ' + vObj.name) : 'Normal', !!v.on, !!(v.on && vObj && vObj.custom));
    var cab = cableNow();
    setMeta('meta-devs', cab ? short(cab) : 'No cable', !!cab);
  }

  // ------------------------------------------------------------------ saving
  var patchSeq = 0; // bumped on every change, so a refresh that started before it doesn't undo it on screen
  function patch(p) {
    patchSeq++;
    for (var k in p) {
      if (p[k] && typeof p[k] === 'object') {
        pending[k] = pending[k] || {};
        for (var kk in p[k]) pending[k][kk] = p[k][kk];
      } else pending[k] = p[k];
    }
    clearTimeout(patchT);
    patchT = setTimeout(flush, 120);
  }
  function flush() {
    patchT = null;
    var body = pending;
    pending = {};
    api('PUT', 'mic', body).then(function (r) { info = r; S = r.settings; drawStatus(); },
      function (e) { toast(e.message, true); });
  }

  // ------------------------------------------------------------------ controls
  function sw(on, onchange, mini) {
    var b = h('button', { class: 'sw' + (mini ? ' mini' : '') + (on ? ' on' : ''), onclick: function () {
      on = !on; b.className = 'sw' + (mini ? ' mini' : '') + (on ? ' on' : ''); onchange(on);
    } });
    return b;
  }
  function slider(label, value, min, max, step, fmt, onchange) {
    var val = h('div', { class: 'val', text: fmt(value) });
    var r = h('input', { type: 'range', min: min, max: max, step: step, value: value });
    r.addEventListener('input', function () { val.textContent = fmt(+r.value); onchange(+r.value); });
    return h('div', { class: 'row' }, h('label', { text: label }), h('div', { class: 'grow' }, r), val);
  }
  function seg(options, value, onchange) {
    var wrap = h('div', { class: 'seg' });
    options.forEach(function (o) {
      var bt = h('button', { class: o[0] === value ? 'on' : '', text: o[1], onclick: function () {
        Array.prototype.forEach.call(wrap.children, function (c) { c.className = ''; });
        bt.className = 'on'; onchange(o[0]);
      } });
      wrap.appendChild(bt);
    });
    return wrap;
  }
  function db(v) { return (v > 0 ? '+' : '') + (Math.round(v * 10) / 10) + ' dB'; }
  function ms(v) { return Math.round(v) + ' ms'; }
  function pct(v) { return Math.round(v) + '%'; }

  // ------------------------------------------------------------------ effects
  var PRESETS = [
    ['Natural', { gain: 0, gate: { on: true, threshold: -55 }, comp: { on: true, threshold: -20, ratio: 2, attack: 10, release: 200, makeup: 2 },
      norm: { on: false }, limiter: { on: true, ceiling: -1 } }],
    ['Boosted', { gain: 10, gate: { on: true, threshold: -50 }, comp: { on: true, threshold: -26, ratio: 3, attack: 5, release: 150, makeup: 5 },
      norm: { on: true, target: -20, maxBoost: 12 }, limiter: { on: true, ceiling: -1 } }],
    ['Broadcast', { gain: 8, gate: { on: true, threshold: -48 }, comp: { on: true, threshold: -30, ratio: 4, attack: 3, release: 120, makeup: 8 },
      norm: { on: true, target: -18, maxBoost: 12 }, limiter: { on: true, ceiling: -1 } }],
    ['Loud & proud', { gain: 14, gate: { on: true, threshold: -45 }, comp: { on: true, threshold: -32, ratio: 6, attack: 2, release: 100, makeup: 10 },
      norm: { on: true, target: -15, maxBoost: 18 }, limiter: { on: true, ceiling: -1 } }]
  ];
  function drawPresets() {
    var box = $('#presets');
    box.innerHTML = '';
    add(box, h('span', { class: 'note', style: 'margin:0 8px 6px 0', text: 'Presets:' }));
    PRESETS.forEach(function (p) {
      add(box, h('button', { class: 'small', text: p[0], onclick: function () {
        var x = p[1];
        for (var k in x) {
          if (typeof x[k] === 'object') { for (var kk in x[k]) S[k][kk] = x[k][kk]; } else S[k] = x[k];
        }
        x.bypass = false; S.bypass = false;
        patch(x); drawFx(); drawStatus(); toast(p[0] + ' preset');
      } }));
    });
  }
  function fxBlock(title, hint, key, body) {
    var wrap = h('div', { class: 'fx-body' + (key && !S[key].on ? ' off' : '') }, body);
    var head = h('div', { class: 'fx-head' },
      key ? sw(S[key].on, function (v) { S[key].on = v; var o = {}; o[key] = { on: v }; patch(o); wrap.className = 'fx-body' + (v ? '' : ' off'); }, true) : null,
      h('b', { text: title }), h('span', { class: 'hint', text: hint }));
    return [head, wrap];
  }
  function set(key, sub) {
    return function (v) {
      var o = {};
      if (sub) { S[key][sub] = v; o[key] = {}; o[key][sub] = v; } else { S[key] = v; o[key] = v; }
      patch(o);
    };
  }
  // ------------------------------------------------------------------ my mic presets
  function redrawMic() { drawPresets(); drawClean(); drawFx(); drawStatus(); }
  var mpKey = '';
  function drawMicPresets() {
    var box = $('#mpresets'), list = info.micPresets || [], cur = info.micPreset || '';
    mpKey = JSON.stringify([list, cur]);
    box.innerHTML = '';
    var chips = h('div', { class: 'chips' });
    list.forEach(function (p) {
      add(chips, h('span', { class: 'notch', style: 'padding:0;margin:0 6px 6px 0;border-radius:8px' },
        h('button', { translate: 'no', class: 'small vbtn' + (p.id === cur ? ' on' : ''), style: 'margin:0;border:0', text: (p.emoji ? p.emoji + ' ' : '') + p.name, onclick: function () {
          api('POST', 'mic/presetapply', { id: p.id }).then(function (r) { info = r; S = r.settings; redrawMic(); drawMicPresets(); toast(r.msg); },
            function (e) { toast(e.message, true); });
        } }),
        h('button', { text: '×', title: 'Delete this preset', onclick: function () {
          if (!confirm('Delete your mic preset "' + p.name + '"? (Its deck keys go too.)')) return;
          api('POST', 'mic/presetdelete', { id: p.id }).then(function (r) { info = r; drawMicPresets(); toast('Deleted'); }, function (e) { toast(e.message, true); });
        } })));
    });
    if (!list.length) add(chips, h('span', { class: 'note', style: 'margin:0 0 6px', text: 'None yet.' }));
    var current = list.filter(function (p) { return p.id === cur; })[0];
    add(box, [chips, h('div', { class: 'chips' },
      h('button', { class: 'small primary', text: 'Save current settings…', onclick: function () {
        var name = prompt('Name for this mic preset', current ? current.name : 'My mic');
        if (name === null || !name.trim()) return;
        var emoji = prompt('Emoji for its deck key (optional)', current ? current.emoji : '\uD83C\uDFA4');
        if (patchT) { clearTimeout(patchT); flush(); }
        setTimeout(function () {
          api('POST', 'mic/presetsave', { name: name.trim(), emoji: emoji || '' }).then(function (r) { info = r; drawMicPresets(); toast(r.msg); },
            function (e) { toast(e.message, true); });
        }, 300);
      } })),
      h('div', { class: 'note', text: 'Saves clean-up (noise reduction, whine notches, cuts), boost, gate, compressor, normaliser and limiter. Not the voice changer, devices or sound volumes. Saving with the same name updates it. Long-press a deck key and pick "Mic preset" to switch from the tablet.' })]);
    updateCardMeta();
  }

  // ------------------------------------------------------------------ clean-up filters
  function hz(v) { return v >= 1000 ? (Math.round(v / 10) / 100) + ' kHz' : Math.round(v) + ' Hz'; }
  function setClean(sub) { return set('clean', sub); }
  var AI_NOTE = 'For fans, keyboards and other noise, but not other people talking. Used instead of Noise reduction below; adds 0.05 seconds of delay.';
  var aiShown = '';
  function drawClean() {
    var box = $('#clean'), c = S.clean;
    box.innerHTML = '';
    function head(key, title, hint, onflip) {
      return h('div', { class: 'fx-head' }, sw(c[key], function (v) {
        c[key] = v; var o = { clean: {} }; o.clean[key] = v; patch(o); if (onflip) onflip(v); updateCardMeta();
      }, true), h('b', { text: title }), h('span', { class: 'hint', text: hint }));
    }
    var notchBody = h('div', { class: 'fx-body' + (c.notch ? '' : ' off') });
    var findBtn = h('button', { class: 'small primary', text: 'Find whine', onclick: function () {
      findBtn.disabled = true;
      findBtn.textContent = 'Listening… stay quiet';
      api('POST', 'mic/findwhine', null, 20000).then(function (r) {
        info = r; S = r.settings;
        var w = r.whine || {};
        if (!w.notches || !w.notches.length) toast('No whine found: the mic sounds clean');
        else if (w.base) toast('Found a whine every ' + hz(w.base) + ': ' + w.notches.length + ' notches set');
        else toast('Found ' + w.notches.length + ' tone' + (w.notches.length > 1 ? 's' : '') + ': notches set');
        drawClean();
      }, function (e) { toast(e.message, true); findBtn.disabled = false; findBtn.textContent = 'Find whine'; });
    } });
    var noiseBtn = h('button', { class: 'small primary', text: 'Find background noise', onclick: function () {
      noiseBtn.disabled = findBtn.disabled = true;
      noiseBtn.textContent = 'Get quiet…';
      var listenT = setTimeout(function () { noiseBtn.textContent = 'Listening… stay quiet'; }, 500); // the PC waits as long
      api('POST', 'mic/findnoise', null, 25000).then(function (r) {
        clearTimeout(listenT);
        info = r; S = r.settings;
        toast('Background noise found and removed');
        drawClean();
      }, function (e) {
        clearTimeout(listenT);
        toast(e.message, true);
        noiseBtn.disabled = findBtn.disabled = false;
        noiseBtn.textContent = 'Find background noise';
      });
    } });
    var learned = (c.noise || []).length > 0;
    var addIn = h('input', { type: 'text', class: 'hz', placeholder: 'Hz', inputmode: 'decimal' });
    function setNotches(list) {
      S.clean.notches = list.slice().sort(function (a, b) { return a - b; });
      patch({ clean: { notches: S.clean.notches } });
      drawClean();
    }
    var chips = h('div', { style: 'margin:6px 0' });
    c.notches.forEach(function (f) {
      add(chips, h('span', { class: 'notch' }, hz(f), h('button', { text: '×', title: 'Remove', onclick: function () {
        setNotches(S.clean.notches.filter(function (x) { return x !== f; }));
      } })));
    });
    if (!c.notches.length) add(chips, h('span', { class: 'note', text: 'No notches yet. Press Find whine while you\'re quiet, or add a frequency.' }));
    add(notchBody, [
      h('div', { class: 'chips' }, findBtn, addIn,
        h('button', { class: 'small', text: 'Add', onclick: function () {
          var v = parseFloat(String(addIn.value).replace(/k/i, '000'));
          if (!(v >= 30 && v <= 23850)) { toast('Give a frequency between 30 and 23850 Hz', true); return; }
          setNotches(S.clean.notches.concat([v])); // S, not c: each refresh replaces it
        } }),
        c.notches.length ? h('button', { class: 'small', text: 'Clear', onclick: function () { setNotches([]); } }) : null),
      chips,
      slider('Notch width', c.notchWidth, 5, 200, 1, function (v) { return Math.round(v) + ' Hz'; }, setClean('notchWidth'))
    ]);
    var lowBody = h('div', { class: 'fx-body' + (c.lowCut ? '' : ' off') }, slider('Below', c.lowCutHz, 20, 300, 5, hz, setClean('lowCutHz')));
    var highBody = h('div', { class: 'fx-body' + (c.highCut ? '' : ' off') }, slider('Above', c.highCutHz, 3000, 20000, 100, hz, setClean('highCutHz')));
    var dnBody = h('div', { class: 'fx-body' + (c.denoise ? '' : ' off') }, slider('Reduce by', c.denoiseDb, 3, 40, 1, function (v) { return Math.round(v) + ' dB'; }, setClean('denoiseDb')),
      h('div', { class: 'note', text: learned ? 'Your background is learned: silent between words, and reduced this much while you talk. Press the button again if your fan or mic changes.'
        : 'Learns the background by itself in a second or two. Too much makes your voice sound watery: 10-20 dB is usually right.' }));
    // the AI does the same job better, so the older noise reduction rests while it's on
    var dnBox = h('div', c.ai ? { style: 'opacity:.45' } : {});
    if (info.aiNoise || c.ai) add(box, [
      head('ai', 'AI noise remover', 'keeps your voice and removes the rest, also while you talk', function (v) { dnBox.style.opacity = v ? .45 : 1; aiShown = ''; }),
      h('div', { class: 'note', id: 'ai-state', text: AI_NOTE }),
      head('aiQuiet', 'Keep quiet speech', 'stops the AI from cutting off your voice when you talk softly'),
      head('aiEnds', 'Keep word endings', 'keeps the soft end of a word, like the d in bad; a click right after a word can get through')
    ]);
    aiShown = '';
    add(box, dnBox);
    add(dnBox, [
      head('denoise', 'Noise reduction', 'removes steady hiss, static and fan noise, even under your voice', function (v) { dnBody.className = 'fx-body' + (v ? '' : ' off'); }),
      h('div', { class: 'chips' }, noiseBtn, learned ? h('button', { class: 'small', text: 'Forget', title: 'Forget the learned background', onclick: function () {
        S.clean.noise = [];
        patch({ clean: { noise: [] } });
        drawClean();
      } }) : null, h('span', { class: 'note', style: 'margin:0', text: learned ? 'Learned ✓' : 'Stay quiet for 5 seconds and leave the fan on.' })),
      dnBody
    ]);
    add(box, [
      head('notch', 'Whine filter', 'removes steady tones (USB whine, electrical hum)', function (v) { notchBody.className = 'fx-body' + (v ? '' : ' off'); }),
      notchBody,
      head('lowCut', 'Low cut', 'removes rumble, desk knocks and mains hum', function (v) { lowBody.className = 'fx-body' + (v ? '' : ' off'); }),
      lowBody,
      head('highCut', 'High cut', 'removes hiss and very high whine', function (v) { highBody.className = 'fx-body' + (v ? '' : ' off'); }),
      highBody,
      h('div', { class: 'note', text: 'Clean-up comes first and stays on when Effects are off. Use "Hear myself" (with headphones) to check the result.' })
    ]);
    updateCardMeta();
  }
  var COMP_DEFAULT = { threshold: -24, ratio: 3, attack: 5, release: 150, makeup: 4 }; // the same as in micfx.py
  function setComp(o) { // the sliders only: whether the compressor is on stays as it is
    for (var k in o) S.comp[k] = o[k];
    patch({ comp: o });
    drawFx();
  }
  function resetComp() {
    var old = {};
    for (var k in COMP_DEFAULT) old[k] = S.comp[k];
    setComp(COMP_DEFAULT);
    toast('Compressor reset to default', false, function () { setComp(old); });
  }
  function drawFx() {
    var box = $('#fx');
    box.innerHTML = '';
    add(box, [
      fxBlock('Boost', 'turns your mic up before everything else', null,
        slider('Gain', S.gain, -12, 36, 0.5, db, set('gain'))),
      fxBlock('Noise gate', 'silences the mic between words', 'gate',
        slider('Threshold', S.gate.threshold, -80, -10, 1, db, set('gate', 'threshold'))),
      fxBlock('Compressor', 'evens out quiet and loud speech', 'comp', [
        slider('Threshold', S.comp.threshold, -60, 0, 1, db, set('comp', 'threshold')),
        slider('Ratio', S.comp.ratio, 1, 20, 0.5, function (v) { return v + ' : 1'; }, set('comp', 'ratio')),
        slider('Attack', S.comp.attack, 0.5, 100, 0.5, ms, set('comp', 'attack')),
        slider('Release', S.comp.release, 10, 1000, 10, ms, set('comp', 'release')),
        slider('Make-up gain', S.comp.makeup, 0, 24, 0.5, db, set('comp', 'makeup')),
        h('button', { class: 'small', text: 'Reset to default', onclick: resetComp })]),
      fxBlock('Normaliser', 'slowly keeps your voice at the same loudness', 'norm', [
        slider('Target', S.norm.target, -40, -6, 1, db, set('norm', 'target')),
        slider('Max boost', S.norm.maxBoost, 0, 24, 1, db, set('norm', 'maxBoost'))]),
      fxBlock('Limiter', 'stops anything (voice or sounds) clipping', 'limiter',
        slider('Ceiling', S.limiter.ceiling, -12, 0, 0.5, db, set('limiter', 'ceiling')))
    ]);
  }

  // ------------------------------------------------------------------ voice changer
  var voiceKey = '', pluginsLooked = false;
  function voiceNow() { return JSON.stringify([S.voice, info.plugin]); }
  function drawVoice() {
    var box = $('#voice'), v = S.voice, vs = info.voices || [];
    voiceKey = voiceNow();
    box.innerHTML = '';
    var chips = h('div', { class: 'chips' });
    vs.forEach(function (x) {
      var on = x.id === 'off' ? !v.on : v.on && v.preset === x.id;
      if (x.custom) {
        add(chips, h('span', { class: 'notch', style: 'padding:0;margin:0 6px 6px 0;border-radius:8px' },
          h('button', { translate: 'no', class: 'small vbtn' + (on ? ' on' : ''), style: 'margin:0;border:0', text: x.emoji + ' ' + x.name, onclick: function () { pickVoice(x); } }),
          h('button', { text: '×', title: x.isPlugin ? 'Remove from the voices' : 'Delete this preset', onclick: function () {
            if (!confirm(x.isPlugin ? 'Remove "' + x.name + '" from the voices? (Its deck keys go too. The plugin stays on the PC.)' : 'Delete your preset "' + x.name + '"? (Its deck keys go too.)')) return;
            api('POST', 'mic/voicedelete', { id: x.id }).then(function (r) { info = r; S = r.settings; drawVoice(); toast('Deleted'); }, function (e) { toast(e.message, true); });
          } })));
        return;
      }
      add(chips, h('button', { class: 'small vbtn' + (on ? ' on' : ''), text: x.emoji + ' ' + x.name, onclick: function () { pickVoice(x); } }));
    });
    function pickVoice(x) {
      (function () {
        var v = S.voice; // each refresh replaces S
        if (x.id === 'off') { v.on = false; patch({ voice: { on: false } }); }
        else {
          for (var k in x.settings) v[k] = x.settings[k];
          v.on = true; v.preset = x.id;
          var o = { on: true, preset: x.id };
          for (var k2 in x.settings) o[k2] = x.settings[k2];
          patch({ voice: o });
        }
        drawVoice();
      })();
    }
    function vs_(key) { return function (val) { S.voice[key] = val; var o = { voice: {} }; o.voice[key] = val; patch(o); }; }
    function p100(x) { return Math.round(x * 100) + '%'; }
    var body = h('div', { class: 'fx-body' + (v.on ? '' : ' off'), style: 'margin-top:8px' },
      slider('Pitch', v.pitch, -12, 12, 0.1, function (x) { return (x > 0 ? '+' : '') + (Math.round(x * 10) / 10) + ' semitones'; }, vs_('pitch')),
      h('div', { class: 'row' }, h('label', { text: 'Natural' }), h('div', { class: 'grow' }, sw(v.natural, function (on) { vs_('natural')(on); drawVoice(); }, true), h('span', { class: 'hint', style: 'margin-left:8px', text: 'changes pitch without the chipmunk sound' }))),
      v.natural ? slider('Voice size', v.size, -6, 6, 0.1, function (x) { x = Math.round(x * 10) / 10; return x ? (x > 0 ? 'smaller +' + x : 'bigger ' + x) : 'yours'; }, vs_('size')) : null,
      v.natural ? slider('One note', v.flat, 0, 300, 5, function (x) { return x ? Math.round(x) + ' Hz' : 'off'; }, vs_('flat')) : null,
      slider('Ring mod', v.ring, 0, 600, 5, function (x) { return x ? Math.round(x) + ' Hz' : 'off'; }, vs_('ring')),
      slider('Ring amount', v.ringMix, 0, 1, 0.05, p100, vs_('ringMix')),
      slider('Echo delay', v.echoMs, 0, 800, 5, function (x) { return x ? Math.round(x) + ' ms' : 'off'; }, vs_('echoMs')),
      slider('Echo repeats', v.echoFb, 0, 0.9, 0.05, p100, vs_('echoFb')),
      slider('Echo amount', v.echoMix, 0, 1, 0.05, p100, vs_('echoMix')),
      slider('Grit', v.drive, 0, 1, 0.05, p100, vs_('drive')),
      h('div', { class: 'row' }, h('label', { text: 'Radio' }), h('div', { class: 'grow' }, sw(v.radio, vs_('radio'), true))));
    var cur = vs.filter(function (x) { return x.id === v.preset && x.custom; })[0];
    add(box, [chips, body, drawPlugins(),
      h('div', { class: 'note', text: 'Pick a voice, then fine-tune it with the sliders, and Save as preset to keep it (saving with the same name updates it). Turn on "Hear myself" with headphones to try them.' }),
      h('div', { class: 'chips' },
        h('button', { class: 'small primary', text: 'Save as preset…', onclick: function () {
          var name = prompt('Name for this voice preset', cur ? cur.name : 'My voice');
          if (name === null || !name.trim()) return;
          var emoji = prompt('Emoji for its key (optional)', cur ? cur.emoji : '\uD83C\uDF99\uFE0F');
          api('POST', 'mic/voicesave', { name: name.trim(), emoji: emoji || '', settings: S.voice }).then(function (r) {
            info = r; S = r.settings; drawVoice(); toast(r.msg);
          }, function (e) { toast(e.message, true); });
        } }),
        h('button', { class: 'small', text: 'Add a Voice changer page to the deck', onclick: function () {
          api('POST', 'mic/voicepage').then(function (r) { toast(r.msg); }, function (e) { toast(e.message, true); });
        } }))]);
    updateCardMeta();
  }

  // VST3 plugins (free voice changers such as Beatrice) as extra voices
  function drawPlugins() {
    var p = info.plugin;
    if (!p) return null;
    var box = h('div', { style: 'margin-top:10px' }, h('b', { text: 'Voice plugins (VST3)' }));
    if (!p.available) { add(box, h('div', { class: 'note', text: p.why })); return box; }
    function call(path, id, wait) {
      return api('POST', path, id ? { id: id } : {}, wait).then(function (r) {
        info = r; S = r.settings; drawVoice(); if (r.msg) toast(r.msg);
      }, function (e) { toast(e.message, true); });
    }
    p.added.forEach(function (x) {
      var mine = p.id === x.id, say = !mine ? '' : p.state === 'loading' ? 'loading… (your mic is silent until it\'s ready)' :
        p.state === 'ready' ? (p.editor ? 'its window is open on the PC' : 'loaded') : p.state === 'error' ? p.error + ' Your mic is silent while this voice is on.' : '';
      add(box, h('div', { class: 'row' }, h('label', { translate: 'no', text: x.name }),
        h('div', { class: 'grow note', style: 'margin:0' + (mine && p.state === 'error' ? ';color:#fbbf24' : ''), text: say }),
        h('button', { class: 'small', text: 'Open settings', title: 'Opens the plugin\'s own window on the PC', onclick: function () { call('mic/pluginedit', x.id, 20000); } })));
    });
    if (p.found.length) add(box, h('div', { class: 'chips' }, p.found.map(function (x) {
      return h('button', { translate: 'no', class: 'small', text: '+ ' + x.name, onclick: function () { call('mic/pluginadd', x.id); } });
    })));
    else if (pluginsLooked && !p.added.length) add(box, h('div', { class: 'note', text: 'No VST3 plugins found on this PC.' }));
    add(box, [h('div', { class: 'chips' }, h('button', { class: 'small', text: 'Look for plugins on this PC', onclick: function () { pluginsLooked = true; call('mic/plugins'); } })),
      h('div', { class: 'note', text: 'Install a VST3 voice plugin on the PC, look for it here, then add it as a voice. If it stays silent, open its settings: AI voices often need a voice model chosen there first. Only use plugins from makers you trust: they are programs that run on your PC.' })]);
    return box;
  }

  // ------------------------------------------------------------------ status, devices, monitor
  function drawStatus() {
    var st = info.status, el = $('#status');
    $('#sw-on').className = 'sw' + (S.enabled ? ' on' : '');
    $('#btn-fx').textContent = 'Effects: ' + (S.bypass ? 'off' : 'on');
    $('#btn-fx').className = 'small' + (S.bypass ? ' danger' : '');
    if (!info.available) { el.className = 'status bad'; el.innerHTML = '<b>Not available.</b> '; add(el, info.why); }
    else if (st.on) { el.className = 'status ok'; el.innerHTML = '<b>On</b> · '; add(el, short(st.input) + ' → ' + short(st.output)); }
    else if (S.enabled) { el.className = 'status bad'; el.innerHTML = '<b>Not running.</b> '; add(el, st.error || 'Starting…'); }
    else { el.className = 'status'; el.innerHTML = '<b>Off.</b> Sounds still play on your speakers; turn this on to send your mic and sounds to Discord.'; }
    if (st.speakersError) add(el, h('div', { style: 'color:#fbbf24', text: 'Speakers: ' + st.speakersError }));
    if (st.silent) add(el, h('div', { style: 'color:#fbbf24', text: st.silent }));
    drawHelp();
    updateCardMeta();
  }
  // "Microphone (3- USB Audio Device   )" -> "Microphone (USB Audio Device)": the bracket part is what tells mics apart
  function short(n) { return String(n || '').replace(/\(\d+- /, '(').replace(/\s+\)/g, ')').replace(/\s+/g, ' ').trim(); }
  function cableNow() { var d = info.devices || {}; return S.output || d.autoOut || ''; }
  function listenName(out) { var d = info.devices || {}; return (d.listen || {})[out] || ''; }
  function drawHelp() {
    var box = $('#help'), d = info.devices || {};
    box.innerHTML = '';
    var needCable = info.available && !cableNow();
    var seen = false;
    try { seen = localStorage.getItem('td-mic-discord') === '1'; } catch (e) { /* private mode */ }
    if (needCable) {
      box.innerHTML = '<b>One-time setup: a cable for TapDeck Mic.</b> Windows only lets a driver create a microphone, so TapDeck ' +
        'plays your voice and sounds into a virtual cable, and Discord listens to the other end of it.' +
        '<ul style="margin:6px 0 0 18px;padding:0">' +
        '<li><b>Free VB-CABLE you don\'t use for anything else?</b> Just pick it below under <b>Devices &gt; Cable</b> ("CABLE Input").</li>' +
        '<li><b>Otherwise</b>, get <b>VB-CABLE A+B</b> (vb-audio.com/Cable, donationware), run setup as administrator and reboot. ' +
        'TapDeck finds "CABLE-A Input" by itself. Optional: in Control Panel &gt; Sound, rename it to <b>TapDeck Feed</b> ' +
        '(Playback) and "CABLE-A Output" to <b>TapDeck Mic</b> (Recording) so it\'s easy to spot in Discord.</li>' +
        '<li>Then switch TapDeck Mic on (top left) and pick the cable\'s recording side as the input device in Discord.</li></ul>' +
        '<div class="note">Until then the soundboard plays on your speakers only.</div>';
    } else if (info.status.on && !seen) {
      box.innerHTML = '<b>In Discord:</b> User Settings &gt; Voice &amp; Video &gt; Input Device: ';
      add(box, [h('b', { text: short(listenName(info.status.output)) || 'the cable\'s recording side' }),
        '. Discord\'s own noise suppression and input sensitivity still work on top. ']);
      add(box, h('button', { class: 'small', text: 'Got it', onclick: function () {
        try { localStorage.setItem('td-mic-discord', '1'); } catch (e) { /* private mode */ }
        drawHelp();
      } }));
    }
    box.className = box.innerHTML ? 'help' : 'help hidden';
  }
  function drawDevices() {
    var d = info.devices || {}, box = $('#devs');
    box.innerHTML = '';
    var cables = d.cables || [], cableIns = d.cableInputs || [];
    function opts(list) { return list.map(function (n) { return [n, short(n)]; }); }
    function notIn(list, other) { return list.filter(function (n) { return other.indexOf(n) < 0; }); }
    // groups: [label or null, [[value, text]...]]
    function sel(groups, v, onchange) {
      var s = h('select', { onchange: function () { onchange(s.value); } }), found = false;
      groups.forEach(function (g) {
        if (!g[1].length) return;
        var parent = s;
        if (g[0]) { parent = h('optgroup', { label: g[0] }); s.appendChild(parent); }
        g[1].forEach(function (o) { if (o[0] === v) found = true; parent.appendChild(h('option', { value: o[0], text: o[1] })); });
      });
      if (v && !found) s.appendChild(h('option', { value: v, text: short(v) + ' (not connected)' }));
      s.value = v;
      return s;
    }
    var inGroups = [
      [null, [['', 'Windows default: ' + (short(d.defaultIn) || 'none')]]],
      ['Microphones', opts(notIn(d.inputs || [], cableIns))],
      ['Virtual cables (not a real mic)', opts(cableIns)]];
    var outGroups = [
      [null, [['', d.autoOut ? 'Automatic: ' + short(d.autoOut) : 'Automatic: none found (pick a cable)']]],
      ['Virtual cables', opts(cables)],
      ['Speakers (Discord can\'t hear these)', opts(notIn(d.outputs || [], cables))]];
    var cur = cableNow(), hint;
    if (!cur) hint = h('div', { class: 'note', html: 'Pick a <b>virtual cable</b> here: the free VB-CABLE ("CABLE Input") works, or Cable A from the A+B pack.' });
    else if (cables.indexOf(cur) < 0) hint = h('div', { class: 'note', style: 'color:#fbbf24', text: short(cur) + ' isn\'t a virtual cable, so Discord can\'t use it as a microphone.' });
    else {
      hint = h('div', { class: 'note' }, 'In Discord, set the input device to ', h('b', { text: short(listenName(cur)) || 'this cable\'s recording side' }),
        '. Anything else listening to that cable hears TapDeck too.');
    }
    add(box, [
      h('div', { class: 'row' }, h('label', { text: 'Your mic' }), h('div', { class: 'grow' },
        sel(inGroups, S.input, function (v) { S.input = v; patch({ input: v }); drawDevices(); }))),
      h('div', { class: 'row' }, h('label', { text: 'Cable' }), h('div', { class: 'grow' },
        sel(outGroups, S.output, function (v) { S.output = v; patch({ output: v }); drawDevices(); drawHelp(); }))),
      hint
    ]);
    if (cur && cables.indexOf(cur) >= 0) {
      var exclOn = !!S.cableExclusive;
      add(box, h('div', { class: 'row', style: 'margin-top:6px' }, h('label', { text: 'Exclusive cable' }), h('div', { class: 'grow' },
        sw(exclOn, function (v) { S.cableExclusive = v; patch({ cableExclusive: v }); drawDevices(); }, true))));
      if (info.status && info.status.on && exclOn && info.status.cableExclusive === false) {
        add(box, h('div', { class: 'note', style: 'color:#fbbf24', text: 'Exclusive mode wasn\'t allowed on this cable, so TapDeck fell back to shared mode (check Windows Sound > cable Properties > Advanced > Allow exclusive control).' }));
      } else {
        add(box, h('div', { class: 'note', text: 'Leave this off unless Discord\'s "Entire Screen" share doubles your voice. It adds about 20 ms of delay.' }));
      }
    }
    if (S.input && cableIns.indexOf(S.input) >= 0) {
      add(box, h('div', { class: 'note', style: 'color:#fbbf24', text: 'Your mic is set to a virtual cable, not a real microphone.' }));
    }
    if (info.winMic && !info.winMic.error && !S.input) {
      add(box, slider('Windows level', info.winMic.vol, 0, 100, 1, pct, function (v) {
        clearTimeout(drawDevices.t);
        drawDevices.t = setTimeout(function () { api('POST', 'mic/winlevel', { value: v }).then(null, function (e) { toast(e.message, true); }); }, 150);
      }));
      add(box, h('div', { class: 'note', text: 'Your default mic\'s own level in Windows. Turn this up first (cleaner than Gain), then use Gain for the rest.' }));
    }
    add(box, h('button', { class: 'small', style: 'margin-top:6px', text: 'Look for new devices', onclick: function () {
      api('POST', 'mic/rescan').then(function () { load(true); toast('Devices refreshed'); }, function (e) { toast(e.message, true); });
    } }));
    updateCardMeta();
  }
  function drawMonitor() {
    var box = $('#mon');
    box.innerHTML = '';
    add(box, [
      h('div', { class: 'row' }, h('label', { text: 'Hear myself' }), h('div', { class: 'grow' },
        sw(S.monitor.on, function (v) { S.monitor.on = v; patch({ monitor: { on: v } }); updateCardMeta(); }, true))),
      slider('Volume', S.monitor.vol, 0, 150, 1, pct, function (v) { S.monitor.vol = v; patch({ monitor: { vol: v } }); updateCardMeta(); }),
      h('div', { class: 'note', text: 'Plays your processed mic on your speakers so you can hear the effects (only while TapDeck Mic is on). Use headphones, or it will feed back.' })
    ]);
    updateCardMeta();
  }

  // ------------------------------------------------------------------ soundboard
  function drawSoundCtl() {
    var box = $('#snd-ctl'), ytBox, ytUrl, exBox;
    box.innerHTML = '';
    add(box, [
      slider('To Discord', S.soundsMic, 0, 200, 1, pct, set('soundsMic')),
      slider('To me', S.soundsLocal, 0, 200, 1, pct, set('soundsLocal')),
      h('div', { class: 'row' }, h('label', { text: 'Tap a playing one' }), h('div', { class: 'grow' },
        seg([['restart', 'Restart it'], ['stop', 'Stop it'], ['overlap', 'Play again on top']], S.retrigger, function (v) { S.retrigger = v; patch({ retrigger: v }); }))),
      h('div', { class: 'row' }, h('label', { text: 'When page is full' }), h('div', { class: 'grow' },
        seg([['fit', 'Auto-fit grid'], ['page', 'New page'], ['stop', 'Keep size']], S.soundsOverflow || 'fit', function (v) { S.soundsOverflow = v; patch({ soundsOverflow: v }); }))),
      h('div', { class: 'row' }, h('label', { text: 'Sort order' }), h('div', { class: 'grow' },
        seg([['alpha', 'Alphabetical'], ['added', 'Date added'], ['custom', 'Custom order']], S.soundsSort || 'alpha', function (v) {
          S.soundsSort = v;
          api('PUT', 'mic', { soundsSort: v }).then(function (r) {
            info = r; S = r.settings;
            drawSounds(); updateCardMeta();
            var lbl = v === 'alpha' ? 'Alphabetical' : (v === 'added' ? 'Date added' : 'Custom order');
            toast('Sort order: ' + lbl + (r.sbSynced ? ' (Soundboard synced)' : ''));
          }, function (e) { toast(e.message, true); });
        }))),
      h('div', { class: 'row' }, h('label', { text: 'Trim start silence' }), h('div', { class: 'grow', style: 'display:flex;align-items:center' },
        sw(!!S.trimSilence, function (v) { S.trimSilence = v; patch({ trimSilence: v }); }, true),
        h('span', { class: 'note', style: 'margin:0 0 0 8px', text: 'Skip dead air at the start so sounds play straight away' }))),
      h('div', { class: 'row' }, h('label', { text: 'Normalise volume' }), h('div', { class: 'grow', style: 'display:flex;align-items:center' },
        sw(S.soundsNorm !== false, function (v) { S.soundsNorm = v; patch({ soundsNorm: v }); }, true),
        h('span', { class: 'note', style: 'margin:0 0 0 8px', text: 'Match loudness across sounds without clipping (originals stay untouched)' }))),
      h('div', { class: 'chips', style: 'margin-top:8px' },
        h('button', { class: 'small', text: '■ Stop all', onclick: function () { api('POST', 'sounds/stop'); } }),
        h('button', { class: 'small primary', text: 'Sync Soundboard', title: 'Adds new sounds to the deck, applies sort order & colours, and keeps control buttons at the end', onclick: function () {
          api('POST', 'sounds/todeck').then(function (r) { toast(r.msg); }, function (e) { toast(e.message, true); });
        } }),
        LOCAL ? h('button', { class: 'small', text: 'Open sounds folder', onclick: function () { api('POST', 'sounds/folder'); } }) : null,
        h('button', { class: 'small', text: 'Rename files to match', title: 'Renames files in the sounds folder to match their names below (updates deck keys too)', onclick: function () {
          api('POST', 'sounds/renamefiles').then(function (r) {
            toast(r.msg);
            if (r.sounds) { info.sounds = r.sounds; drawSounds(); }
          }, function (e) { toast(e.message, true); });
        } }),
        h('button', { class: 'small', text: 'Import from Discord', title: 'Copies soundboard sounds from the Discord app on this PC', onclick: function () {
          api('POST', 'sounds/discord', null, 30000).then(function (r) { toast(r.msg); if (r.added && r.added.length) load(); }, function (e) { toast(e.message, true); });
        } }),
        h('button', { class: 'small', text: 'Add from YouTube', title: 'Pull audio (or a short clip) from a YouTube link', onclick: function () {
          ytBox.className = ytBox.className.indexOf('hidden') >= 0 ? 'yt-box' : 'yt-box hidden';
          if (ytBox.className.indexOf('hidden') < 0) ytUrl.focus();
        } }),
        h('button', { class: 'small', text: 'Export to zip', title: 'Saves sounds, already trimmed, as a zip to share', onclick: function () {
          if (exBox.className.indexOf('hidden') < 0) exBox.className = 'yt-box hidden';
          else drawExport(exBox);
        } }),
        h('label', { class: 'upload' }, h('button', { class: 'small', text: 'Import zip', title: 'Adds the sounds in a zip that you don\'t have yet' }),
          h('input', { type: 'file', accept: '.zip', onchange: function () { upload(this.files); this.value = ''; } }))),
      (exBox = h('div', { class: 'yt-box hidden' })),
      (function () {
        ytUrl = h('input', { type: 'text', placeholder: 'Paste a YouTube link (youtube.com/watch?v=... or youtu.be/...)' });
        var ytName = h('input', { type: 'text', class: 'yt-name', placeholder: 'Name (optional — defaults to video title)' });
        var ytStart = h('input', { type: 'text', class: 'yt-t', placeholder: 'Start 0:00', title: 'Optional start time (e.g. 0:05 or 5)' });
        var ytEnd = h('input', { type: 'text', class: 'yt-t', placeholder: 'End', title: 'Optional end time (e.g. 0:12 or 12)' });
        var ytGo = h('button', { class: 'small primary', style: 'margin:0', text: 'Pull audio', onclick: function () {
          var u = ytUrl.value.trim();
          if (!u) { toast('Paste a YouTube link first', true); ytUrl.focus(); return; }
          ytGo.disabled = true; ytGo.textContent = 'Pulling audio…';
          toast('Downloading audio from YouTube…');
          api('POST', 'sounds/youtube', { url: u, name: ytName.value.trim(), start: ytStart.value.trim(), end: ytEnd.value.trim() }, 180000).then(function (r) {
            ytGo.disabled = false; ytGo.textContent = 'Pull audio';
            ytUrl.value = ''; ytName.value = ''; ytStart.value = ''; ytEnd.value = '';
            toast(r.msg + '. Click "Sync Soundboard" to add its key.');
            if (r.sounds) { info.sounds = r.sounds; drawSounds(); }
          }, function (e) {
            ytGo.disabled = false; ytGo.textContent = 'Pull audio';
            toast(e.message, true);
          });
        } });
        ytUrl.addEventListener('keydown', function (e) { if (e.key === 'Enter') ytGo.click(); });
        ytBox = h('div', { class: 'yt-box hidden' },
          ytUrl,
          h('div', { class: 'yt-row' }, ytName, ytStart, ytEnd, ytGo),
          h('div', { class: 'note', style: 'margin:6px 0 0', text: 'Tip: for long videos, set Start and End (e.g. 1:23 and 1:28) to grab just the soundbite.' }));
        return ytBox;
      })(),
      h('div', { class: 'note', text: 'Import from Discord: Discord keeps your favourites online, but every sound it plays is cached on this PC. Play or preview your favourites in Discord once, then press Import. Built-in sounds keep their names; server sounds come in as "Discord sound 1234": rename them below.' })
    ]);
  }
  // Pick the sounds to share; the PC writes the zip to its Downloads folder
  function drawExport(box) {
    var list = info.sounds || [], boxes = [], go, all;
    if (!list.length) { toast('No sounds to export yet', true); return; }
    function count() {
      var n = boxes.filter(function (c) { return c.checked; }).length;
      go.textContent = 'Export ' + n + (n === 1 ? ' sound' : ' sounds');
      go.disabled = !n;
      all.textContent = n === boxes.length ? 'Untick all' : 'Tick all';
    }
    all = h('button', { class: 'small', onclick: function () {
      var on = boxes.some(function (c) { return !c.checked; });
      boxes.forEach(function (c) { c.checked = on; });
      count();
    } });
    go = h('button', { class: 'small primary', onclick: function () {
      var files = boxes.filter(function (c) { return c.checked; }).map(function (c) { return c.value; });
      go.disabled = true; go.textContent = 'Exporting…';
      api('POST', 'sounds/export', { files: files }, 300000).then(function (r) {
        box.className = 'yt-box hidden';
        toast(r.msg, !!r.failed.length);
      }, function (e) { count(); toast(e.message, true); });
    } });
    box.innerHTML = '';
    add(box, [
      h('div', { class: 'note', style: 'margin:0', text: 'Trimmed sounds (✂) are saved as just the trimmed part. The zip goes to this PC\'s Downloads folder.' }),
      h('div', { class: 'ex-list' }, list.map(function (s) {
        var c = h('input', { type: 'checkbox', value: s.file, checked: true, onchange: count });
        boxes.push(c);
        return h('label', null, c, h('span', { translate: 'no', text: s.name + (s.trimmed ? ' ✂' : '') }));
      })),
      h('div', { class: 'trim-btns' }, go, all)]);
    count();
    box.className = 'yt-box';
  }
  var soundsCollapsed = false;
  try { soundsCollapsed = localStorage.getItem('td-sounds-collapsed') === '1'; } catch (e) { /* private mode */ }
  function updateSoundsToggle(count) {
    var tog = $('#snd-toggle'), box = $('#sounds'), hint = $('#sounds-hint');
    if (!tog) return;
    var custom = !!(S && S.soundsSort === 'custom');
    if (!count) {
      tog.className = 'snd-toggle hidden';
      if (hint) hint.className = 'sort-hint hidden';
      box.className = '';
      return;
    }
    tog.className = 'snd-toggle';
    tog.innerHTML = '';
    add(tog, [
      (soundsCollapsed ? '▸ ' : '▾ ') + 'Sounds (' + count + ')',
      h('span', { text: soundsCollapsed ? 'Show' : 'Hide' })
    ]);
    box.className = soundsCollapsed ? 'hidden' : '';
    if (hint) {
      if (custom && count > 1 && !soundsCollapsed) {
        hint.textContent = 'Drag sounds by ⋮⋮ to set your custom order — your TapDeck Soundboard updates automatically.';
        hint.className = 'sort-hint';
      } else {
        hint.className = 'sort-hint hidden';
      }
    }
  }
  $('#snd-toggle').addEventListener('click', function () {
    soundsCollapsed = !soundsCollapsed;
    try { localStorage.setItem('td-sounds-collapsed', soundsCollapsed ? '1' : '0'); } catch (e) { /* private mode */ }
    updateSoundsToggle((info && info.sounds ? info.sounds : []).length);
  });
  var openTrimFile = '', trimCleanup = null, trimLive = null;
  // The trims a sound had before, newest last, as [start, end]: kept on this device so Undo still works after saving
  function oldTrims(file, set) {
    var all = {};
    try { all = JSON.parse(localStorage.getItem('td-old-trims')) || {}; } catch (e) { /* none yet, or private mode */ }
    if (set) {
      all[file] = set.slice(-10);
      try { localStorage.setItem('td-old-trims', JSON.stringify(all)); } catch (e) { /* private mode */ }
    }
    return Array.isArray(all[file]) ? all[file] : [];
  }
  function sameTrim(a, b) { return Math.abs(a[0] - b[0]) < 0.002 && Math.abs(a[1] - b[1]) < 0.002; }
  function putTrim(file, t, dur) {
    var full = t[0] <= 0.01 && t[1] >= dur - 0.01;
    return api('PUT', 'sounds/meta', full ? { file: file, clearTrim: true } : { file: file, start: +t[0].toFixed(3), end: +t[1].toFixed(3) }).then(function (r) {
      info.sounds = r.sounds;
      if (openTrimFile === file) closeTrimmer();
      if (!openTrimFile) drawSounds(); // else the list is redrawn once that trimmer closes
      return full;
    });
  }
  function closeTrimmer() {
    openTrimFile = '';
    if (trimCleanup) { trimCleanup(); trimCleanup = null; }
    trimLive = null;
    var ex = $('.trim-box');
    if (ex && ex.parentNode) ex.parentNode.removeChild(ex);
  }
  function openTrimmer(s, rowEl) {
    if (openTrimFile === s.file) { closeTrimmer(); return; }
    closeTrimmer();
    openTrimFile = s.file;
    var box = h('div', { class: 'trim-box' }, h('div', { class: 'note', text: 'Loading waveform…' }));
    if (rowEl.nextSibling) rowEl.parentNode.insertBefore(box, rowEl.nextSibling);
    else rowEl.parentNode.appendChild(box);
    api('GET', 'sounds/peaks?rate=100&file=' + encodeURIComponent(s.file), null, 30000).then(function (d) {
      if (openTrimFile !== s.file) return;
      var dur = Math.max(0.05, d.duration || 0.05), peaks = d.peaks || [];
      var tS = d.start !== null && d.start !== undefined ? Math.max(0, Math.min(dur - 0.05, +d.start)) : 0;
      var tE = d.end !== null && d.end !== undefined ? Math.max(tS + 0.05, Math.min(dur, +d.end)) : dur;
      var cvs = h('canvas');
      // The part of the sound on screen (all of it until zoomed), and the handle moved last
      var v0 = 0, v1 = dur, minSpan = Math.min(dur, 0.5), last = 's';
      function zoomed() { return v1 - v0 < dur - 0.001; }
      function setView(from, span) {
        span = Math.max(minSpan, Math.min(dur, span));
        v0 = Math.max(0, Math.min(dur - span, from)); v1 = v0 + span;
        zOut.disabled = zAll.disabled = !zoomed();
        zIn.disabled = span <= minSpan + 0.001;
        drawWave();
      }
      // Zoom by f, keeping the time t at the same place on screen
      function zoomAt(t, f) {
        var was = v1 - v0, span = Math.max(minSpan, Math.min(dur, was / f));
        setView(t - (t - v0) * span / was, span);
      }
      function zoomBtn(f) {
        return function () {
          var t = last === 's' ? tS : tE;
          if (t < v0 || t > v1) setView(t - (v1 - v0) / 2, v1 - v0);
          zoomAt(t, f);
        };
      }
      var zOut = h('button', { class: 'small', text: '−', title: 'Zoom out', disabled: true, onclick: zoomBtn(0.5) });
      var zIn = h('button', { class: 'small', text: '+', title: 'Zoom in on the handle you moved last (or Ctrl + mouse wheel on the waveform)', onclick: zoomBtn(2) });
      var zAll = h('button', { class: 'small', text: 'Show all', title: 'Show the whole sound', disabled: true, onclick: function () { setView(0, dur); } });
      var inS = h('input', { type: 'text', title: 'Start time, like 1:05.50 or 65.5 (up and down arrows nudge it)' });
      var inE = h('input', { type: 'text', title: 'End time, like 1:05.50 or 65.5 (up and down arrows nudge it)' });
      var tinfo = h('span', { class: 'tinfo' }), unsaved = h('span', { class: 'tinfo', style: 'color:#fbbf24;margin:0 10px 0 0', text: 'Not saved yet' });
      var saved = [tS, tE], undo = oldTrims(s.file).slice(), marked = 0;
      // Remember the handles before they're moved. soft: held arrow keys count as one move
      function mark(soft) {
        var now = Date.now();
        if (!soft || now - marked > 800) undo.push([tS, tE]);
        marked = soft ? now : 0;
      }
      function canUndo() { return undo.some(function (t) { return !sameTrim(t, [tS, tE]); }); }
      function moveBoth(t) {
        tS = Math.max(0, Math.min(dur - 0.05, t[0]));
        tE = Math.min(dur, Math.max(tS + 0.05, t[1]));
        if (zoomed() && (tS < v0 || tE > v1)) setView(0, dur);
        follow('s'); syncText(); drawWave();
      }
      var bUndo = h('button', { class: 'small', text: 'Undo', title: 'Go back one step, also to trims you saved before', onclick: function () {
        marked = 0;
        while (undo.length) {
          var t = undo.pop();
          if (!sameTrim(t, [tS, tE])) { moveBoth(t); return; }
        }
      } });
      var bReset = h('button', { class: 'small', text: 'Back to saved', title: 'Put the handles back to the trim you saved last', onclick: function () { mark(); moveBoth(saved); } });
      var bFull = h('button', { class: 'small', text: 'Full sound', title: 'Select the whole sound', onclick: function () { mark(); moveBoth([0, dur]); } });
      // 5.20 for short clips, 1:05.20 once the sound is a minute or longer
      function clock(x) {
        var c = Math.round(Math.max(0, x) * 100);
        if (dur < 60) return (c / 100).toFixed(2);
        var m = Math.floor(c / 6000), sec = ((c % 6000) / 100).toFixed(2);
        return m + ':' + (sec.length < 5 ? '0' : '') + sec;
      }
      function fmt(x) { return clock(x) + (dur < 60 ? 's' : ''); }
      function parseTime(v) {
        v = v.trim().replace(',', '.');
        if (!/^(\d+:){0,2}\d*\.?\d*$/.test(v) || !/\d/.test(v)) return NaN;
        return v.split(':').reduce(function (n, x) { return n * 60 + (parseFloat(x) || 0); }, 0);
      }
      function syncText() {
        inS.value = clock(tS);
        inE.value = clock(tE);
        var at = [tS, tE], changed = !sameTrim(at, saved);
        unsaved.style.display = changed ? '' : 'none';
        bReset.disabled = !changed;
        bFull.disabled = sameTrim(at, [0, dur]);
        bUndo.disabled = !canUndo();
        tinfo.textContent = 'Kept: ' + fmt(Math.max(0, tE - tS)) + ' of ' + fmt(dur);
      }
      // What's playing now: {key, from, to, at}. The place is worked out from the clock; the levels say when it stopped.
      var play = null, raf = 0, playSeq = 0, replayT = null;
      function playPos() { return play ? play.from + (performance.now() - play.at) / 1000 : 0; }
      function tick() {
        raf = 0;
        if (play && playPos() >= play.to) play = null;
        if (play && !drag) { // zoomed in: turn the page when the marker runs off the right side
          var pos = playPos();
          if (play.seen && pos > v1) setView(pos, v1 - v0);
          play.seen = pos >= v0 && pos <= v1;
        }
        drawWave();
        if (play) raf = requestAnimationFrame(tick);
      }
      function setPlay(p) { play = p; if (!raf) raf = requestAnimationFrame(tick); }
      function preview(from, to) {
        var seq = ++playSeq;
        clearTimeout(replayT);
        api('POST', 'sounds/preview', { file: s.file, start: from, end: to }).then(function () {
          if (seq === playSeq) setPlay({ key: '__preview__', from: from, to: to, at: performance.now() });
        }, function (e) { toast(e.message, true); });
      }
      // The trim moved during a preview: play the new part (a moved end carries on from here, or plays the last 2 s)
      function follow(which) {
        clearTimeout(replayT);
        replayT = setTimeout(function () {
          if (!play || play.key !== '__preview__') return;
          var pos = playPos();
          preview(which === 's' ? tS : pos >= tS && pos < tE - 0.3 ? pos : Math.max(tS, tE - 2), tE);
        }, 150);
      }
      function drawWave() {
        var dpr = window.devicePixelRatio || 1;
        var w = cvs.clientWidth || 400, ch = cvs.clientHeight || 68;
        if (cvs.width !== Math.round(w * dpr) || cvs.height !== Math.round(ch * dpr)) {
          cvs.width = Math.round(w * dpr); cvs.height = Math.round(ch * dpr);
        }
        var ctx = cvs.getContext('2d');
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, ch);
        function xOf(t) { return (t - v0) / (v1 - v0) * w; }
        var x1 = xOf(tS), x2 = xOf(tE), seeS = tS >= v0 && tS <= v1, seeE = tE >= v0 && tE <= v1;
        ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
        ctx.fillRect(x1, 0, Math.max(1, x2 - x1), ch);
        // One bar per 2 px at most: each shows the loudest of the k peaks it covers
        var n = peaks.length || 1, pd = dur / n, k = Math.max(1, Math.ceil((v1 - v0) / pd / (w / 2))), bw = xOf(v0 + k * pd);
        for (var i = Math.floor(v0 / pd / k) * k; i < n && i * pd < v1; i += k) {
          var bx = xOf(i * pd), mid = (i + k / 2) * pd, inside = mid >= tS && mid <= tE, pk = 0;
          for (var j = i; j < i + k && j < n; j++) if (peaks[j] > pk) pk = peaks[j];
          var bh = Math.max(2, (pk / 100) * (ch - 14));
          ctx.fillStyle = inside ? '#38bdf8' : '#39414a';
          ctx.fillRect(bx, (ch - bh) / 2, Math.max(1, bw - 0.6), bh);
        }
        // Start handle (green) and End handle (amber)
        function grip(x, color) {
          ctx.fillStyle = color;
          ctx.fillRect(Math.max(0, Math.min(w - 3, x - 1.5)), 0, 3, ch);
          ctx.fillRect(Math.max(0, Math.min(w - 10, x - 5)), 0, 10, 9);
        }
        if (seeS) grip(x1, '#22c55e');
        if (seeE) grip(x2, '#fbbf24');
        // Their times, on the outer side of each handle where there's room
        ctx.font = '600 11px system-ui, sans-serif';
        ctx.textBaseline = 'middle';
        function tagW(txt) { return Math.ceil(ctx.measureText(txt).width) + 8; }
        function tag(txt, x, y, color) {
          ctx.fillStyle = color; ctx.fillRect(x, y, tagW(txt), 15);
          ctx.fillStyle = '#0b0e13'; ctx.fillText(txt, x + 4, y + 8);
        }
        var ts = clock(tS), te = clock(tE), sw_ = tagW(ts), ew = tagW(te);
        var sx = Math.max(0, x1 - sw_), ex = Math.min(w - ew, x2);
        if (seeS && seeE && ex < sx + sw_ + 2) { if (sx < w / 2) ex = sx + sw_ + 2; else sx = ex - sw_ - 2; }
        var ty = ch - (zoomed() ? 19 : 15);
        if (seeS) tag(ts, sx, ty, '#22c55e');
        if (seeE) tag(te, ex, ty, '#fbbf24');
        if (zoomed()) { // which part of the sound is on screen
          ctx.fillStyle = '#262c32'; ctx.fillRect(0, ch - 3, w, 3);
          ctx.fillStyle = '#93a1ad'; ctx.fillRect(Math.min(w - 8, v0 / dur * w), ch - 3, Math.max(8, (v1 - v0) / dur * w), 3);
        }
        var pos = play ? Math.min(playPos(), play.to) : -1;
        if (pos >= v0 && pos <= v1) {
          var px = xOf(pos), pt = clock(pos);
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(Math.max(0, Math.min(w - 2, px - 1)), 0, 2, ch);
          tag(pt, Math.max(0, Math.min(w - tagW(pt), px - tagW(pt) / 2)), 0, '#ffffff');
        }
      }
      var drag = null, dragX = 0, edgeT = null;
      function clientX(ev) { return ev.touches && ev.touches.length ? ev.touches[0].clientX : ev.clientX; }
      function timeAt(x) {
        var r = cvs.getBoundingClientRect();
        return v0 + Math.max(0, Math.min(1, (x - r.left) / Math.max(1, r.width))) * (v1 - v0);
      }
      function posToTime(ev) { return timeAt(clientX(ev)); }
      function startDrag(ev) {
        ev.preventDefault();
        var t = posToTime(ev);
        mark();
        drag = last = Math.abs(t - tS) <= Math.abs(t - tE) ? 's' : 'e';
        moveDrag(ev);
        clearInterval(edgeT);
        edgeT = setInterval(function () { // zoomed in and held at a side: keep going that way
          var r = cvs.getBoundingClientRect(), by = dragX <= r.left + 6 ? -1 : dragX >= r.right - 6 ? 1 : 0;
          if (!drag || !by || !zoomed()) return;
          setView(v0 + by * (v1 - v0) * 0.03, v1 - v0);
          moveTo(timeAt(dragX));
        }, 50);
      }
      function moveDrag(ev) {
        if (!drag) return;
        if (ev.cancelable) ev.preventDefault();
        dragX = clientX(ev);
        moveTo(posToTime(ev));
      }
      function moveTo(t) {
        if (drag === 's') tS = Math.max(0, Math.min(tE - 0.05, t));
        else tE = Math.min(dur, Math.max(tS + 0.05, t));
        syncText(); drawWave();
      }
      function endDrag() { clearInterval(edgeT); if (drag) follow(drag); drag = null; }
      cvs.addEventListener('wheel', function (ev) {
        var unit = ev.deltaMode === 1 ? 33 : ev.deltaMode === 2 ? 300 : 1, dx = ev.deltaX * unit, dy = ev.deltaY * unit;
        if (ev.ctrlKey || ev.metaKey) { // also a pinch on a touchpad
          ev.preventDefault();
          zoomAt(timeAt(ev.clientX), Math.exp(-Math.max(-300, Math.min(300, dy)) * 0.0025));
        } else if (zoomed() && (ev.shiftKey || Math.abs(dx) > Math.abs(dy))) {
          ev.preventDefault();
          setView(v0 + (dx || dy) * 0.0015 * (v1 - v0), v1 - v0);
        }
      }, { passive: false });
      cvs.addEventListener('mousedown', startDrag);
      window.addEventListener('mousemove', moveDrag);
      window.addEventListener('mouseup', endDrag);
      cvs.addEventListener('touchstart', startDrag);
      window.addEventListener('touchmove', moveDrag);
      window.addEventListener('touchend', endDrag);
      window.addEventListener('touchcancel', endDrag);
      window.addEventListener('resize', drawWave);
      trimCleanup = function () {
        window.removeEventListener('mousemove', moveDrag);
        window.removeEventListener('mouseup', endDrag);
        window.removeEventListener('touchmove', moveDrag);
        window.removeEventListener('touchend', endDrag);
        window.removeEventListener('touchcancel', endDrag);
        window.removeEventListener('resize', drawWave);
        cancelAnimationFrame(raf); clearTimeout(replayT); clearInterval(edgeT);
        play = null; playSeq++;
      };
      trimLive = {
        // The sound's own play button. With "Trim start silence" an untrimmed sound skips an unknown bit, so no marker then.
        played: function () {
          var cut = d.start != null || d.end != null;
          if (!cut && S.trimSilence) return;
          playSeq++;
          setPlay({ key: s.file, from: d.start != null ? +d.start : 0, to: d.end != null ? Math.min(dur, +d.end) : dur, at: performance.now() });
        },
        levels: function (playing, asked) { if (play && asked > play.at && playing.indexOf(play.key) < 0) { play = null; drawWave(); } }
      };
      function show(t) { if (t < v0 || t > v1) setView(t - (v1 - v0) / 2, v1 - v0); } // bring it on screen
      function setS(v) { if (!isNaN(v)) { tS = Math.max(0, Math.min(tE - 0.05, v)); last = 's'; follow('s'); show(tS); } syncText(); drawWave(); }
      function setE(v) { if (!isNaN(v)) { tE = Math.min(dur, Math.max(tS + 0.05, v)); last = 'e'; follow('e'); show(tE); } syncText(); drawWave(); }
      function nudge(set, get) {
        return function (ev) {
          var by = ev.key === 'ArrowUp' ? 0.05 : ev.key === 'ArrowDown' ? -0.05 : 0;
          if (by) { ev.preventDefault(); mark(true); set(get() + by); }
        };
      }
      inS.addEventListener('change', function () { mark(); setS(parseTime(inS.value)); });
      inE.addEventListener('change', function () { mark(); setE(parseTime(inE.value)); });
      inS.addEventListener('keydown', nudge(setS, function () { return tS; }));
      inE.addEventListener('keydown', nudge(setE, function () { return tE; }));
      box.innerHTML = '';
      add(box, [
        cvs,
        h('div', { class: 'trim-ctl' },
          h('label', { text: 'Start' }), inS,
          h('label', { text: 'End' }), inE,
          tinfo, unsaved, h('span', { style: 'white-space:nowrap' }, zOut, ' ', zIn, ' ', zAll)),
        h('div', { class: 'trim-btns' },
          h('button', { class: 'small', text: '▶ Preview (me only)', title: 'Plays only the selected part on your speakers (not sent to Discord)', onclick: function () { show(tS); preview(tS, tE); } }),
          h('button', { class: 'small', text: '■ Stop', onclick: function () { playSeq++; play = null; clearTimeout(replayT); drawWave(); api('POST', 'sounds/stop'); } }),
          h('button', { class: 'small primary', text: 'Save trim', onclick: function () {
            var now = [tS, tE], before = saved;
            if (sameTrim(now, before)) { closeTrimmer(); return; }
            putTrim(s.file, now, dur).then(function (full) {
              oldTrims(s.file, oldTrims(s.file).concat([before]));
              toast(full ? 'Saved: the full sound plays' : 'Saved trim (' + fmt(now[0]) + ' – ' + fmt(now[1]) + ')', false, function () {
                putTrim(s.file, before, dur).then(function () {
                  oldTrims(s.file, oldTrims(s.file).slice(0, -1).concat([now])); // so this can be undone too
                  toast('The trim is back to how it was');
                }, function (e) { toast(e.message, true); });
              });
            }, function (e) { toast(e.message, true); });
          } }),
          bUndo, bReset, bFull,
          h('button', { class: 'small', text: 'Close', onclick: closeTrimmer })),
        h('div', { class: 'note', style: 'margin:6px 0 0', text: 'Drag the green (start) and amber (end) handles on the waveform; the white line shows where it\'s playing. Move a handle during a preview and it plays the new part. Ctrl + mouse wheel zooms in and out, Shift + mouse wheel moves along. Nothing changes until you click Save trim, and the original file always stays whole.' })
      ]);
      syncText();
      setTimeout(drawWave, 0);
    }, function (e) {
      box.innerHTML = '';
      add(box, h('div', { class: 'note', style: 'color:#ffb4b4', text: e.message }));
    });
  }
  function startSoundDrag(rowEl, ev) {
    if (ev.type === 'mousedown' && ev.button !== 0) return;
    if (ev.cancelable) ev.preventDefault();
    closeTrimmer();
    var box = $('#sounds');
    draggingSound = true;
    rowEl.classList.add('dragging');
    var dropTarget = null, dropAfter = false;
    function clearMarks() {
      Array.prototype.forEach.call(box.querySelectorAll('.snd'), function (el) {
        el.classList.remove('drag-over-top');
        el.classList.remove('drag-over-bot');
      });
    }
    function clientY(e) { return e.touches && e.touches.length ? e.touches[0].clientY : e.clientY; }
    function onMove(e) {
      if (!draggingSound) return;
      if (e.cancelable) e.preventDefault();
      var y = clientY(e);
      if (y < 48) window.scrollBy(0, -14);
      else if (y > window.innerHeight - 48) window.scrollBy(0, 14);
      clearMarks();
      dropTarget = null;
      var rows = Array.prototype.slice.call(box.querySelectorAll('.snd'));
      if (!rows.length) return;
      var hit = null, after = false;
      for (var i = 0; i < rows.length; i++) {
        var r = rows[i].getBoundingClientRect();
        if (y <= r.bottom) {
          hit = rows[i];
          after = y > (r.top + r.height / 2);
          break;
        }
      }
      if (!hit) { hit = rows[rows.length - 1]; after = true; }
      if (hit && hit !== rowEl) {
        dropTarget = hit;
        dropAfter = after;
        hit.classList.add(after ? 'drag-over-bot' : 'drag-over-top');
      }
    }
    function onEnd() {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onEnd);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onEnd);
      window.removeEventListener('touchcancel', onEnd);
      clearMarks();
      rowEl.classList.remove('dragging');
      draggingSound = false;
      if (dropTarget && dropTarget !== rowEl) {
        if (dropAfter) {
          if (dropTarget.nextSibling) box.insertBefore(rowEl, dropTarget.nextSibling);
          else box.appendChild(rowEl);
        } else {
          box.insertBefore(rowEl, dropTarget);
        }
        var order = Array.prototype.map.call(box.querySelectorAll('.snd'), function (el) { return el.getAttribute('data-file'); });
        api('POST', 'sounds/order', { order: order }).then(function (r) {
          info.sounds = r.sounds;
          if (r.settings) S = r.settings;
          soundsKey = JSON.stringify(r.sounds);
          toast(r.synced ? 'Order saved & Soundboard updated' : 'Order saved');
        }, function (e) {
          toast(e.message, true);
          drawSounds();
        });
      }
    }
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onEnd);
    window.addEventListener('touchmove', onMove, { passive: false });
    window.addEventListener('touchend', onEnd);
    window.addEventListener('touchcancel', onEnd);
  }

  function drawSounds() {
    var box = $('#sounds'), list = info.sounds || [];
    soundsKey = JSON.stringify(list);
    closeTrimmer();
    box.innerHTML = '';
    updateSoundsToggle(list.length);
    updateCardMeta();
    if (!list.length) { add(box, h('div', { class: 'note', text: 'No sounds yet. Add wav, mp3, ogg, flac, opus or m4a files.' })); return; }
    var custom = !!(S && S.soundsSort === 'custom');
    list.forEach(function (s) {
      var name = h('input', { type: 'text', value: s.name, onchange: function () {
        api('PUT', 'sounds/meta', { file: s.file, name: name.value }).then(function (r) {
          info.sounds = r.sounds;
          if (S && S.soundsSort === 'alpha') drawSounds();
          else soundsKey = JSON.stringify(r.sounds);
        }, function (e) { toast(e.message, true); });
      } });
      var v = h('div', { class: 'v', text: s.vol + '%' });
      var r = h('input', { type: 'range', min: 0, max: 200, step: 5, value: s.vol, title: 'Volume of this sound' });
      r.addEventListener('input', function () { v.textContent = r.value + '%'; });
      r.addEventListener('change', function () {
        api('PUT', 'sounds/meta', { file: s.file, vol: +r.value }).then(function (x) { info.sounds = x.sounds; soundsKey = JSON.stringify(x.sounds); },
          function (e) { toast(e.message, true); });
      });
      var handle = custom ? h('span', { class: 'drag-handle', text: '⋮⋮', title: 'Drag up or down to reorder' }) : null;
      var rowEl = h('div', { class: 'snd', 'data-file': s.file },
        handle,
        h('button', { class: 'play', text: '▶', title: 'Play', onclick: function () {
          api('POST', 'sounds/play', { file: s.file }).then(function (x) { if (trimLive && openTrimFile === s.file && x.msg !== 'Stopped') trimLive.played(); }, function (e) { toast(e.message, true); });
        } }),
        h('button', { class: 'play stop', text: '■', title: 'Stop all sounds', onclick: function () {
          api('POST', 'sounds/stop').then(null, function (e) { toast(e.message, true); });
        } }),
        name, r, v,
        h('button', { class: 'small trim-btn' + (s.trimmed ? ' on' : ''), text: '✂', title: s.trimmed ? 'Trimmed (click to change)' : 'Trim start/end of this sound', onclick: function () {
          openTrimmer(s, rowEl);
        } }),
        h('button', { class: 'small danger', text: '✕', title: 'Delete (moved to sounds\\deleted)', onclick: function () {
          if (!confirm('Delete "' + s.name + '"? (The file is moved to the sounds\\deleted folder.)')) return;
          api('POST', 'sounds/delete', { file: s.file }).then(function (x) { info.sounds = x.sounds; drawSounds(); }, function (e) { toast(e.message, true); });
        } }));
      if (handle) {
        handle.addEventListener('mousedown', function (ev) { startSoundDrag(rowEl, ev); });
        handle.addEventListener('touchstart', function (ev) { startSoundDrag(rowEl, ev); }, { passive: false });
      }
      add(box, rowEl);
    });
  }
  function upload(files) {
    files = Array.prototype.slice.call(files || []);
    if (!files.length) return;
    var done = 0, added = [], zips = 0;
    function next() {
      if (!files.length) {
        if (added.length) {
          toast('Added ' + added.length + ' sound' + (added.length > 1 ? 's' : '') + '. Click "Sync Soundboard" to add keys.');
          load();
        } else if (zips) load();
        return;
      }
      var f = files.shift();
      if (/\.zip$/i.test(f.name)) {
        if (f.size > 300 * 1024 * 1024) { toast(f.name + ' is too big (300 MB max)', true); next(); return; }
        toast('Importing ' + f.name + '…');
        api('POST', 'sounds/import', f, 600000).then(function (r) {
          zips++;
          toast(r.msg + (r.added.length ? '. Click "Sync Soundboard" to add keys.' : ''), !!r.failed.length);
          if (files.length || added.length) setTimeout(next, 1500); else next();
        }, function (e) { toast(f.name + ': ' + e.message, true); setTimeout(next, 1500); });
        return;
      }
      if (f.size > 30 * 1024 * 1024) { toast(f.name + ' is too big (30 MB max)', true); next(); return; }
      toast('Adding ' + f.name + '…');
      var rd = new FileReader();
      rd.onload = function () {
        api('POST', 'sounds/upload', { name: f.name, data: rd.result }, 120000).then(function (r) { added.push(r.file); done++; next(); },
          function (e) { toast(f.name + ': ' + e.message, true); setTimeout(next, 1500); });
      };
      rd.onerror = function () { toast("Couldn't read " + f.name, true); next(); };
      rd.readAsDataURL(f);
    }
    next();
  }
  $('#file').addEventListener('change', function () { upload(this.files); this.value = ''; });
  var drop = $('#drop');
  function hasDraggedFiles(e) {
    var types = e.dataTransfer && e.dataTransfer.types;
    return !!(types && Array.prototype.indexOf.call(types, 'Files') >= 0);
  }
  document.addEventListener('dragover', function (e) { if (!hasDraggedFiles(e)) return; e.preventDefault(); drop.className = 'drop over'; });
  document.addEventListener('dragleave', function (e) { if (!e.relatedTarget) drop.className = 'drop'; });
  document.addEventListener('drop', function (e) { if (!hasDraggedFiles(e)) return; e.preventDefault(); drop.className = 'drop'; upload(e.dataTransfer.files); });

  // ------------------------------------------------------------------ meters
  function bar(id, frac) { $('#' + id + ' span').style.width = Math.max(0, Math.min(100, frac * 100)) + '%'; }
  var levelsBusy = false;
  function levels() {
    if (document.hidden || levelsBusy || !S) return;
    levelsBusy = true;
    var asked = performance.now();
    api('GET', 'mic/levels', null, 3000).then(function (L) {
      levelsBusy = false;
      var on = L.on;
      bar('m-in', on ? (L['in'] + 60) / 60 : 0);
      $('#v-in').textContent = on ? Math.round(L['in']) + ' dB' : '';
      $('#m-thr').style.left = ((S.gate.threshold + 60) / 60 * 100) + '%';
      $('#m-thr').style.display = S.gate.on && !S.bypass ? '' : 'none';
      $('#m-gate').className = 'dot' + (on && L.gate ? ' on' : '');
      $('#v-gate').textContent = !on ? '' : !S.gate.on || S.bypass ? 'off' : L.gate ? 'open (you\'re heard)' : 'closed';
      bar('m-gr', on ? L.gr / 24 : 0);
      $('#v-gr').textContent = on && S.comp.on && !S.bypass ? (L.gr >= 0.5 ? '−' + Math.round(L.gr) : '0') + ' dB' : '';
      bar('m-agc', on && S.norm.on ? (L.agc + 12) / 36 : 0);
      $('#v-agc').textContent = on && S.norm.on && !S.bypass ? db(L.agc) : '';
      bar('m-out', on ? (L.out + 60) / 60 : 0);
      $('#v-out').textContent = on ? Math.round(L.out) + ' dB' + (L.lim > 0.5 ? ' (lim −' + Math.round(L.lim) + ')' : '') : '';
      var ai = L.ai || {}, aiEl = $('#ai-state'), aiText = !S.clean.ai || ai.state === 'on' ? AI_NOTE : ai.error || ai.msg || 'Loading…';
      if (aiEl && aiText !== aiShown) { aiShown = aiText; aiEl.textContent = aiText; aiEl.style.color = S.clean.ai && ai.error ? '#fbbf24' : ''; }
      var playing = L.playing || [];
      if (trimLive) trimLive.levels(playing, asked);
      Array.prototype.forEach.call(document.querySelectorAll('.snd'), function (el) {
        if (playing.indexOf(el.getAttribute('data-file')) >= 0) el.classList.add('playing');
        else el.classList.remove('playing');
      });
    }, function () { levelsBusy = false; });
  }
  setInterval(levels, 100);

  // ------------------------------------------------------------------ load
  function load(full) {
    var seq = patchSeq;
    return api('GET', 'mic').then(function (r) {
      var first = !info;
      if (!first && !full && seq !== patchSeq) return; // a change was made meanwhile: wait for the next refresh
      info = r; S = r.settings;
      drawStatus();
      if (!first && !full && voiceNow() !== voiceKey) drawVoice(); // changed from the deck
      if (!first && !full && JSON.stringify([r.micPresets || [], r.micPreset || '']) !== mpKey) {
        drawMicPresets();
        if (S.gain !== undefined) redrawMic(); // a preset was applied from the deck
      }
      if (first || full) { drawMicPresets(); drawPresets(); drawClean(); drawFx(); drawVoice(); drawDevices(); drawMonitor(); drawSoundCtl(); }
      var editingName = document.activeElement && document.activeElement.closest && document.activeElement.closest('.snd');
      if (JSON.stringify(r.sounds) !== soundsKey && !editingName && !openTrimFile && !draggingSound) drawSounds();
    }, function (e) { $('#status').className = 'status bad'; $('#status').textContent = e.message; });
  }
  $('#sw-on').addEventListener('click', function () {
    if (!S) return;
    S.enabled = !S.enabled; patch({ enabled: S.enabled }); drawStatus();
    if (!S.enabled) return;
    setTimeout(function () {
      load().then(function () {
        if (info.status.on) toast('TapDeck Mic is on');
        else toast('TapDeck Mic isn\'t working: ' + (info.status.error || 'still starting'), true);
      });
    }, 1500);
  });
  $('#btn-fx').addEventListener('click', function () { if (!S) return; S.bypass = !S.bypass; patch({ bypass: S.bypass }); drawStatus(); });

  // ------------------------------------------------------------------ guided tour (?tour=1 or ? Guide button)
  var TOUR = [
    { el: '#card-levels', title: 'Levels & main switch', text: 'Use the big switch at top-left to turn TapDeck Mic on or off. Talk normally so the Microphone bar hits yellow; the white line shows where the noise gate opens.' },
    { el: '#card-mpresets', title: 'My mic presets', text: 'Once you like how your mic sounds, save your Clean-up and Effects settings here under a name (e.g. "Desk" or "Headset") — you can even switch presets from a deck key.' },
    { el: '#card-mon', title: 'Hear myself', text: 'Switch this on while wearing headphones right below your presets to hear your processed voice and voice changer live (avoid speakers or it will feed back).' },
    { el: '#card-clean', title: 'Clean-up filters', text: 'These run first and stay on even if Effects are bypassed. Low cut removes desk rumble; Find whine removes steady USB hum after 3 seconds of silence; Find background noise learns your fan in 5 quiet seconds and silences it.' },
    { el: '#card-fx', title: 'Effects & quick presets', text: 'Start with Natural, Boosted or Broadcast. Gain boosts quiet mics, Gate silences background noise between sentences, Compressor/Normaliser even out loudness, and Limiter prevents clipping.' },
    { el: '#card-sounds', title: 'Soundboard', text: 'Drop audio files here, import from Discord, or pull clips from YouTube. Pick Alphabetical, Date added, or Custom order (drag ⋮⋮ to reorder), trim clips with ✂, and click Sync Soundboard.' },
    { el: '#card-voice', title: 'Voice changer', text: 'Try built-in voice presets or tweak Pitch, Voice size, Echo, Grit and Radio, or add a VST3 voice plugin. Save your own favourites and click Add a Voice changer page to the deck to switch voices from your tablet.' },
    { el: '#card-devs', title: 'Devices', text: 'Pick your microphone and virtual cable here. The note underneath shows the exact Input Device name to choose in Discord > Voice & Video.' }
  ];
  var tourIdx = -1;
  function clearTourHi() {
    Array.prototype.forEach.call(document.querySelectorAll('.tour-hi'), function (el) { el.classList.remove('tour-hi'); });
  }
  function closeTour() {
    tourIdx = -1;
    clearTourHi();
    var box = $('#tour');
    if (box) box.className = 'hidden';
    if (location.search.indexOf('tour=') >= 0 && window.history && history.replaceState) {
      history.replaceState(null, '', location.pathname);
    }
  }
  function showTour(i) {
    tourIdx = Math.max(0, Math.min(TOUR.length - 1, i));
    clearTourHi();
    var step = TOUR[tourIdx], target = $(step.el), box = $('#tour');
    if (target) {
      expandCard(target);
      target.classList.add('tour-hi');
      try { target.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { target.scrollIntoView(); }
    }
    box.className = '';
    box.innerHTML = '';
    var last = tourIdx === TOUR.length - 1;
    add(box, [
      h('div', { class: 'th' }, h('b', { text: step.title }), h('span', { text: (tourIdx + 1) + ' of ' + TOUR.length })),
      h('p', { text: step.text }),
      h('div', { class: 'ta' },
        h('div', { class: 'left' }, h('button', { class: 'small', style: 'margin:0', text: 'Skip', onclick: closeTour })),
        tourIdx > 0 ? h('button', { class: 'small', text: 'Back', onclick: function () { showTour(tourIdx - 1); } }) : null,
        h('button', { class: 'small primary', text: last ? 'Done' : 'Next', onclick: function () { if (last) closeTour(); else showTour(tourIdx + 1); } }))
    ]);
  }
  var guideBtn = $('#btn-guide');
  if (guideBtn) guideBtn.addEventListener('click', function () { showTour(0); });

  // ------------------------------------------------------------------ update banner button
  var updBtn = $('#btn-upd'), updInfo = null, updPoll = null;
  function isUpdBusy(u) {
    return !!(u && (u.state === 'downloading' || u.state === 'verifying' || u.state === 'installing'));
  }
  function renderUpd(u) {
    updInfo = u;
    if (!updBtn || !u) return;
    if (u.state === 'available' && u.latest) {
      updBtn.className = 'small primary';
      updBtn.disabled = false;
      updBtn.textContent = 'Update to v' + u.latest;
    } else if (isUpdBusy(u)) {
      updBtn.className = 'small primary';
      updBtn.disabled = true;
      updBtn.textContent = u.state === 'downloading' && u.progress ? 'Downloading ' + u.progress + '%…' : (u.state === 'installing' ? 'Restarting…' : 'Updating…');
    } else {
      updBtn.className = 'small primary hidden';
    }
  }
  function pollUpd() {
    if (updPoll) return;
    var startVer = updInfo && updInfo.current;
    var lastMsg = '', downSince = 0, downToasted = false;
    updPoll = setInterval(function () {
      api('GET', 'update', null, 5000).then(function (u) {
        downSince = 0; downToasted = false;
        if (startVer && u.current && u.current !== startVer) {
          clearInterval(updPoll); updPoll = null;
          toast('Updated to TapDeck v' + u.current + '!');
          setTimeout(function () { location.reload(); }, 1000);
          return;
        }
        renderUpd(u);
        if (u.msg && u.msg !== lastMsg && (u.state === 'error' || u.state === 'uptodate' || u.state === 'verifying' || u.state === 'installing')) {
          lastMsg = u.msg;
          toast(u.msg, u.state === 'error');
        }
        if (u.state === 'error' || u.state === 'uptodate' || u.state === 'available') { clearInterval(updPoll); updPoll = null; }
      }, function () {
        if (!downSince) downSince = Date.now();
        if (!downToasted) { downToasted = true; toast('TapDeck is restarting with the new version…'); }
        if (Date.now() - downSince > 120000) {
          clearInterval(updPoll); updPoll = null;
          if (updBtn) { updBtn.disabled = false; updBtn.textContent = 'Check TapDeck'; }
          toast('Update timed out waiting for TapDeck to restart — check downloads\\update.log', true);
        }
      });
    }, 900);
  }
  if (updBtn) updBtn.addEventListener('click', function () {
    if (!updInfo || updInfo.state !== 'available') return;
    if (!updInfo.frozen) { window.open(updInfo.url, '_blank'); return; }
    if (!confirm('Update TapDeck to v' + updInfo.latest + ' now?\n\nTapDeck will restart automatically and keep all your settings and sounds.')) return;
    updBtn.disabled = true;
    api('POST', 'update/install', null, 15000).then(function (u) {
      renderUpd(u);
      toast('Downloading TapDeck v' + updInfo.latest + '…');
      pollUpd();
    }, function (e) { updBtn.disabled = false; toast(e.message, true); });
  });
  api('GET', 'update', null, 5000).then(function (u) { renderUpd(u); if (isUpdBusy(u)) pollUpd(); }, function () {});

  load().then(function () {
    if (/[?&]tour=1\b/.test(location.search)) showTour(0);
  });
  setInterval(function () { if (!document.hidden && !patchT && !Object.keys(pending).length) load(); }, 3000);
})();

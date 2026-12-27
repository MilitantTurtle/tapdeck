/* TapDeck setup wizard: tablet, microphone & Discord (VB-CABLE), mixer guide, TapDeck guide, Home Assistant, start with Windows. */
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
      x.timeout = timeout || 20000;
      x.setRequestHeader('Content-Type', 'application/json');
      x.onload = function () {
        var d;
        try { d = JSON.parse(x.responseText); } catch (e) { return reject(new Error('Bad reply from TapDeck')); }
        if (x.status >= 400) return reject(new Error(d.error || ('HTTP ' + x.status)));
        resolve(d);
      };
      x.onerror = function () { reject(new Error("Can't reach TapDeck")); };
      x.ontimeout = function () { reject(new Error('TapDeck took too long to answer')); };
      x.send(body ? JSON.stringify(body) : null);
    });
  }
  function short(n) { return String(n || '').replace(/\(\d+- /, '(').replace(/\s+\)/g, ')').replace(/\s+/g, ' ').trim(); }
  function status(kind, text) { return h('div', { class: 'status ' + (kind || '') }, h('span', { class: 'dot' }), h('div', null, text)); }

  var info = null, step = 0, timers = [], opened = Date.now() / 1000, resumedSession = false;
  var STEPS = [welcome, tablet, mic, phonemic, homeAssistant, birthday, mixerGuide, deckGuide, finish];
  var STEP_IDS = ['welcome', 'tablet', 'mic', 'phonemic', 'ha', 'birthday', 'mixer', 'deck', 'finish'];
  // the steps that can be left out; the PC remembers which (settings.setupSkipped) so Setup can offer them later
  var PARTS = [
    { id: 'tablet', name: 'Connect a phone or tablet', text: 'Shows the address and QR code to open on it. Devices can connect even if you skip this.' },
    { id: 'mic', name: 'Microphone & soundboard', text: 'Installs a virtual audio cable if you need one, and sets up your mic and sounds for Discord or other voice chat.' },
    { id: 'phonemic', name: 'Phone or tablet as microphone', text: 'Optional. No PC mic? Use your phone or tablet\'s mic over Wi-Fi straight into Discord and TapDeck.' },
    { id: 'ha', name: 'Home Assistant', text: 'Connects TapDeck to your Home Assistant, for lights, plugs, scenes and sensors.' },
    { id: 'birthday', name: 'Special day surprises', text: 'Pick days for TapDeck to do something special on: birthdays, Halloween, New Year\'s Eve and more.' },
    { id: 'mixer', guide: true, name: 'Mixer guide', text: 'Explains what each part of Mic & Soundboard does.' },
    { id: 'deck', guide: true, name: 'TapDeck guide', text: 'Explains getting around, editing keys and adding pages.' }
  ];
  var leftOut = {};   // steps this run passes over
  var solo = false;   // one part opened from the overview, not a run through the wizard
  var view = '';      // 'overview', 'done' or 'step'
  var skipSeq = 0, saving = Promise.resolve();

  function every(fn, ms) { fn(); timers.push(setInterval(fn, ms)); }
  function saveStep(idx, clearResume) {
    if (!info || (info.setupDone && !info.setupResume)) return;
    var body = { step: STEP_IDS[idx] };
    if (clearResume) { body.clearResume = true; info.setupResume = false; }
    api('POST', 'setup/step', body).then(null, function () {});
  }
  function isSkipped(id) { return (info.setupSkipped || []).indexOf(id) >= 0; }
  function noteSkipped(add, clear) {
    info.setupSkipped = PARTS.map(function (p) { return p.id; }).filter(function (id) {
      return (isSkipped(id) || add.indexOf(id) >= 0) && clear.indexOf(id) < 0;
    });
    skipSeq++;
    saving = saving.then(function () { return api('POST', 'setup/skip', { add: add, clear: clear }); }).then(null, function () {});
  }
  function isSetUp(id) {
    return id === 'tablet' ? !!info.tablet
      : id === 'mic' ? info.mic.enabled
      : id === 'phonemic' ? !!(info.phonemic && info.phonemic.usingPhone && info.phonemic.micOn)
      : id === 'ha' ? info.ha
      : id === 'birthday' ? info.birthdays.length > 0 || (info.days.on || []).length > 0
      : false;
  }
  // Leaving a step forwards. "Next" without having set the thing up counts as leaving it out too. Once setup has been
  // finished, going through it again only ever ticks things off.
  function leave(ids, skipped) {
    var add = [], clear = [];
    PARTS.forEach(function (p) {
      var id = p.id, guide = p.guide;
      if (ids.indexOf(id) < 0) return;
      if (guide ? !skipped : isSetUp(id)) { if (isSkipped(id)) clear.push(id); }
      else if (!info.setupDone && !(id === 'mic' && !info.mic.available)) add.push(id);
    });
    if (add.length || clear.length) noteSkipped(add, clear);
  }
  function near(dir) {
    var i = step + dir;
    while (i > 0 && i < STEPS.length - 1 && leftOut[STEP_IDS[i]]) i += dir;
    return i;
  }
  function startRun() {
    solo = false;
    leftOut = {};
    (info.setupSkipped || []).forEach(function (id) { leftOut[id] = true; });
  }
  function openPart(id) { solo = true; go(STEP_IDS.indexOf(id)); }
  function show(name, draw) {
    timers.forEach(clearInterval); timers = [];
    view = name;
    $('#steps').innerHTML = '';
    var page = $('#page');
    page.innerHTML = '';
    draw(page);
    window.scrollTo(0, 0);
  }
  function openOverview() {
    if (info.setupResume) {  // leaving the microphone step: don't reopen it after the next sign-in
      info.setupResume = false;
      api('POST', 'setup/step', { clearResume: true }).then(null, function () {});
    }
    solo = false;
    resumedSession = false;
    function draw() { show('overview', overview); }
    saving.then(refresh).then(draw, draw);
  }
  function go(i, initial) {
    timers.forEach(clearInterval); timers = [];
    view = 'step';
    step = Math.max(0, Math.min(STEPS.length - 1, i));
    if (!initial) {
      var leavingMic = info && info.setupResume && STEP_IDS[step] !== 'mic';
      saveStep(step, leavingMic);
    }
    var dots = $('#steps');
    dots.innerHTML = '';
    if (!solo) STEPS.forEach(function (s, k) { if (k === step || !leftOut[STEP_IDS[k]]) add(dots, h('span', { class: k === step ? 'on' : k < step ? 'done' : '' })); });
    var page = $('#page');
    page.innerHTML = '';
    PARTS.forEach(function (p) {
      if (p.id === STEP_IDS[step]) add(page, h('div', { class: 'kind', text: p.guide ? 'Guide: just for reading, nothing changes on this page' : 'Set up' }));
    });
    STEPS[step](page);
    window.scrollTo(0, 0);
  }
  function nav(page, opts) {
    opts = opts || {};
    var id = STEP_IDS[step];
    function forward(fn) { // a page with something to save does that first, and stays put if it can't
      return function () { if (opts.save) opts.save().then(fn, function () {}); else fn(); };
    }
    if (solo) {
      add(page, h('div', { class: 'nav' },
        h('div', { class: 'left' }, h('button', { text: 'Back to Setup', onclick: openOverview })),
        h('button', { class: 'primary', text: 'Done', onclick: forward(function () { leave([id], false); openOverview(); }) })));
      return;
    }
    add(page, h('div', { class: 'nav' },
      h('div', { class: 'left' }, step > 0 ? h('button', { text: 'Back', onclick: function () { go(near(-1)); } }) : null),
      opts.skip ? h('button', { text: opts.skip, onclick: opts.onSkip || function () { leave([id], true); go(near(1)); } }) : null,
      h('button', { class: 'primary', text: opts.next || 'Next', onclick: opts.onNext || forward(function () { leave([id], false); go(near(1)); }) })));
  }
  function refresh() {
    var n = skipSeq;
    return Promise.all([api('GET', 'setup'), api('GET', 'config')]).then(function (both) {
      var r = both[0], b = both[1].config.birthdays;
      r.days = both[1].config.days || {};
      r.birthdays = Array.isArray(b) ? b : [];
      if (n !== skipSeq) r.setupSkipped = info.setupSkipped;  // asked before the last change here: ours is newer
      info = r;
      return r;
    });
  }

  // ------------------------------------------------------------------ 1. welcome
  function welcome(page) {
    add(page, [
      h('h2', { text: 'Welcome!' }),
      h('p', { class: 'lead', text: 'TapDeck turns a tablet or phone into a touch control panel for this PC: media keys, volume, apps, a soundboard, your smart home and more.' }),
      h('p', { text: 'This takes a couple of minutes. Tick what you want to go through now. Unticking only skips that page. It never turns anything off, and you can come back to it later in the Setup tab of the TapDeck Launcher.' }),
      h('h3', { class: 'group', text: 'Set up' }),
      h('div', { class: 'note', text: 'These connect, install or save something.' }),
      PARTS.filter(function (p) { return !p.guide; }).map(tick),
      h('h3', { class: 'group', text: 'Guides' }),
      h('div', { class: 'note', text: 'These only explain how TapDeck works.' }),
      PARTS.filter(function (p) { return p.guide; }).map(tick)
    ]);
    function tick(p) {
      var cb = h('input', { type: 'checkbox', onchange: function () { leftOut[p.id] = !cb.checked; } });
      cb.checked = !leftOut[p.id];
      return h('label', { class: 'part' }, cb,
        h('div', { class: 'grow' }, h('b', { text: p.name }), h('div', { class: 'note', text: p.text })));
    }
    function start() {
      leave(PARTS.map(function (p) { return p.id; }).filter(function (id) { return leftOut[id]; }), true);
      go(near(1));
    }
    nav(page, { skip: 'Skip everything', onSkip: function () {
      PARTS.forEach(function (p) { leftOut[p.id] = true; });
      start();
    }, next: "Let's go", onNext: start });
  }

  // ------------------------------------------------------------------ Setup, once the wizard has been finished
  function overview(page) {
    var todo = PARTS.filter(function (p) { return isSkipped(p.id); });
    var rest = PARTS.filter(function (p) { return !isSkipped(p.id); });
    function row(p) {
      var none = p.id === 'mic' && !info.mic.available, on = isSetUp(p.id), skipped = isSkipped(p.id);
      var optional = p.id === 'mic' || p.id === 'phonemic' || p.id === 'ha' || p.id === 'birthday';
      var tag = none ? 'Not available' : on ? (p.id === 'tablet' ? 'Connected' : 'Set up') : skipped ? 'Skipped' : optional ? 'Not set up' : '';
      return h('div', { class: 'part' },
        h('div', { class: 'grow' }, h('b', { text: p.name }), h('div', { class: 'note', text: p.text })),
        tag ? h('span', { class: 'tag ' + (on ? 'ok' : skipped ? 'skipped' : ''), text: tag }) : null,
        h('button', { class: skipped ? 'primary' : '', text: p.guide ? 'Read' : p.id === 'tablet' ? 'Show address' : !on && !none ? 'Set up' : 'Open',
          onclick: function () { openPart(p.id); } }));
    }
    add(page, [
      h('h2', { text: todo.length ? 'Pick up what you skipped' : 'Setup' }),
      h('p', { class: 'lead', text: todo.length ? 'You left these out earlier. Come back to them whenever you like.' : 'Set up or change a part, or read a guide.' }),
      todo.map(row),
      todo.length && rest.length ? h('h2', { text: 'Everything else', style: 'margin-top:20px' }) : null,
      rest.map(row),
      h('div', { class: 'nav' }, h('button', { text: 'Run the whole wizard again', onclick: function () { startRun(); go(0); } }))
    ]);
  }
  // The Launcher keeps this page loaded: catch up when its Setup tab is opened again.
  window.addEventListener('message', function (e) {
    if (e.origin !== location.origin) return;
    var d;
    try { d = JSON.parse(e.data); } catch (err) { return; }
    if (d && d.td === 'shown' && (view === 'overview' || view === 'done')) openOverview();
  });

  // ------------------------------------------------------------------ 2. tablet
  function device(ua) {
    if (/iPad/.test(ua) || (/Macintosh/.test(ua) && /Mobile|Safari/.test(ua) && !/Chrome/.test(ua))) return 'an iPad';
    if (/iPhone/.test(ua)) return 'an iPhone';
    if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'an Android phone' : 'an Android tablet';
    return 'a device';
  }
  function tablet(page) {
    var a = info.addresses[0] || { url: 'http://localhost:' + info.port };
    var st = h('div'), fwBox = h('div');
    function drawFirewall(fw, isLocal) {
      fwBox.innerHTML = '';
      if (!fw || !fw.checked) return;
      if (fw.ok) {
        var portsTxt = fw.extraPort ? (' (ports ' + info.port + ' & ' + fw.extraPort + ')') : (' on port ' + info.port);
        add(fwBox, status('ok', 'Windows Firewall allows TapDeck' + portsTxt + '.'));
        return;
      }
      var why = fw.blocked
        ? 'Windows Firewall has a rule blocking TapDeck on port ' + info.port + '.'
        : fw.publicNet
          ? 'This PC\'s network is set to Public, so Windows Firewall will likely block your tablet until TapDeck is allowed.'
          : fw.outBlocked
            ? 'Windows Firewall on this PC stops programs from connecting out, so Home Assistant keys, cameras and updates won\'t work until TapDeck is allowed.'
            : 'Windows Firewall may block incoming connections from your tablet on port ' + info.port + '.';
      var btn = isLocal ? h('button', { class: 'primary', style: 'margin-top:8px', text: 'Allow TapDeck in Windows Firewall', onclick: function () {
        btn.disabled = true;
        btn.textContent = 'Waiting for Windows permission…';
        api('POST', 'setup/firewall', {}, 45000).then(function (r) {
          if (!r || !r.ok) {
            btn.disabled = false;
            btn.textContent = 'Allow TapDeck in Windows Firewall';
            add(fwBox, status('bad', (r && r.error) || 'Could not update Windows Firewall'));
            return;
          }
          drawFirewall(r.firewall, true);
        }, function (e) {
          btn.disabled = false;
          btn.textContent = 'Allow TapDeck in Windows Firewall';
          add(fwBox, status('bad', e.message));
        });
      } }) : null;
      add(fwBox, [
        status('warn', why),
        btn,
        isLocal ? h('div', { class: 'note', text: 'Asks Windows once for administrator permission. Only allows port ' + info.port + ' from your local Wi-Fi/LAN and private VPNs — never the public internet.' }) : null,
        isLocal && fw.outBlocked ? h('div', { class: 'note', text: 'It also lets TapDeck connect out.' }) : null
      ]);
    }
    api('GET', 'setup/firewall', null, 15000).then(function (r) {
      if (r && r.firewall) drawFirewall(r.firewall, r.local);
    }, function () {});

    add(page, [
      h('h2', { text: 'Connect your tablet' }),
      h('p', { class: 'lead', text: 'Your tablet needs to be on the same Wi-Fi as this PC, or on the same VPN (such as ZeroTier or Tailscale) using this PC\'s address there.' }),
      h('div', { class: 'tablet' },
        h('div', { class: 'qr' }, h('img', { alt: 'QR code', src: '/api/qr?text=' + encodeURIComponent(a.url) })),
        h('div', null,
          h('div', { class: 'note', text: 'Point the tablet\'s camera at the code, or type this into its browser:' }),
          h('div', { class: 'addr', text: a.url.replace('http://', '') }),
          h('ol', null,
            h('li', { html: 'Open it in <b>Safari</b> (iPad/iPhone) or <b>Chrome</b> (Android).' }),
            h('li', { html: 'For a full-screen app: <b>Share &gt; Add to Home Screen</b> (Safari) or <b>⋮ &gt; Add to Home screen</b> (Chrome).' }),
            h('li', { html: 'Long-press any key to change it. Swipe for more pages.' })),
          info.addresses.length > 1 ? h('div', { class: 'note', text: 'Other addresses for this PC: ' + info.addresses.slice(1).map(function (x) { return x.url.replace('http://', '') + ' (' + x.name + ')'; }).join(', ') }) : null)),
      fwBox,
      st,
      h('div', { class: 'note', html: 'Still not loading on the tablet? Check the tablet isn\'t on a guest network or mobile data, and if you use a third-party firewall, allow TCP port <b>' + info.port + '</b>.' })
    ]);
    every(function () {
      refresh().then(function () {
        st.innerHTML = '';
        var t = info.tablet;
        if (t && t.t > opened - 600) add(st, status('ok', 'Connected: ' + device(t.ua) + ' (' + t.ip + ') opened TapDeck. Nice!'));
        else add(st, status('busy', 'Waiting for your tablet to open the address…'));
      });
    }, 2500);
    nav(page, { skip: 'Skip for now' });
  }

  // ------------------------------------------------------------------ 3. microphone & Discord
  var PRESETS = [
    ['Natural', { gain: 0, gate: { on: true, threshold: -55 }, comp: { on: true, threshold: -20, ratio: 2, attack: 10, release: 200, makeup: 2 }, norm: { on: false }, limiter: { on: true, ceiling: -1 } }],
    ['Boosted', { gain: 10, gate: { on: true, threshold: -50 }, comp: { on: true, threshold: -26, ratio: 3, attack: 5, release: 150, makeup: 5 }, norm: { on: true, target: -20, maxBoost: 12 }, limiter: { on: true, ceiling: -1 } }],
    ['Broadcast', { gain: 8, gate: { on: true, threshold: -48 }, comp: { on: true, threshold: -30, ratio: 4, attack: 3, release: 120, makeup: 8 }, norm: { on: true, target: -18, maxBoost: 12 }, limiter: { on: true, ceiling: -1 } }]
  ];
  function mic(page) {
    var m = info.mic;
    var hwInputs = (m.inputs || []).filter(function (x) {
      return x !== 'Phone / Tablet Mic (Wi-Fi)' && (m.cableInputs || []).indexOf(x) < 0;
    });
    add(page, [
      h('h2', { text: 'Microphone & soundboard for Discord' }),
      h('p', { class: 'lead', text: 'Optional. TapDeck can clean up your mic (boost, noise reduction, whine filter) and play soundboard sounds and voice effects into Discord, Teams or any voice chat.' }),
      !hwInputs.length ? h('div', { class: 'callout' },
        h('b', { text: 'No PC microphone detected? ' }),
        'You can use your phone or tablet as your PC\'s microphone over Wi-Fi instead. ',
        h('button', { class: 'primary', style: 'margin-left:8px', text: 'Use phone / tablet as mic', onclick: function () { openPart('phonemic'); } })
      ) : null
    ]);
    if (!m.available) {
      add(page, status('bad', 'The mic features aren\'t available on this copy: ' + m.why));
      nav(page, { skip: null });
      return;
    }
    var cableBox = h('div'), micBox = h('div', { class: 'sub' });
    add(page, [cableBox, micBox]);
    function restartPc(btn) {
      if (!confirm('Save any open work first.\n\nRestart Windows now? TapDeck will open back up right here after you sign in.')) return;
      btn.disabled = true;
      btn.textContent = 'Restarting Windows…';
      api('POST', 'setup/restartpc').then(function () {
        add(cableBox, status('busy', 'Windows is restarting in 5 seconds. TapDeck will resume here when you sign back in.'));
      }, function (e) {
        btn.disabled = false;
        btn.textContent = 'Restart Windows now';
        add(cableBox, status('bad', e.message));
      });
    }
    function restartControls(extraNote) {
      return h('div', { style: 'margin: 8px 0 4px' },
        h('button', { class: 'primary', text: 'Restart Windows now', onclick: function (e) { restartPc(e.target); } }),
        h('div', { class: 'note', html: extraNote || 'Prefer to restart yourself? Go ahead whenever you\'re ready — TapDeck is already set to open this wizard right back here after you sign in.' }));
    }
    function drawCable() {
      cableBox.innerHTML = '';
      var vb = info.vb || {}, using = info.mic.on ? info.mic.using : '';
      var free = info.mic.freeCable;
      if (resumedSession && vb.state === 'idle') {
        if (using || free || info.mic.cables.length) {
          add(cableBox, status('ok', 'Welcome back! VB-CABLE is ready after the restart — let\'s finish setting up your mic.'));
        } else {
          add(cableBox, status('warn', 'Welcome back! Windows still isn\'t showing VB-CABLE yet. If you didn\'t finish its installer before restarting, click Install VB-CABLE below.'));
        }
      }
      if (using) {
        add(cableBox, status('ok', 'TapDeck Mic is on, sending to ' + short(using) + '.'));
        if (vb.needsRestart) {
          add(cableBox, [
            h('div', { class: 'callout', html: '<b>Restart recommended:</b> VB-CABLE needs a Windows restart before audio works reliably in Discord. Restart now and TapDeck will pick up right here.' }),
            restartControls()
          ]);
        }
        drawMic();
        return;
      }
      if (['finding', 'downloading', 'verifying', 'installing', 'checking'].indexOf(vb.state) >= 0) {
        add(cableBox, status('busy', vb.msg));
        if (vb.state === 'installing') add(cableBox, h('div', { class: 'note', html: 'Can\'t see it? Look for a flashing shield or <b>VB-Audio</b> icon on the taskbar. When it finishes, you\'ll want to restart Windows (TapDeck will pick up right here).' }));
        return;
      }
      if (vb.state === 'error') add(cableBox, status('bad', vb.msg));
      if (vb.state === 'restart') {
        add(cableBox, [
          status('warn', vb.msg),
          restartControls()
        ]);
        return;
      }
      if (free) {
        add(cableBox, [
          status(vb.state === 'done' ? 'warn' : '', (vb.state === 'done' ? vb.msg : 'Found VB-CABLE on this PC. TapDeck plays your mic and sounds into it, and Discord listens to its other end.')),
          vb.needsRestart ? restartControls('Or try using it right away below (if audio glitches in Discord, restart Windows).') : null,
          info.mic.cables.length > 1 || vb.state !== 'done' ? h('div', { class: 'note', text: 'If another program already uses this cable, it will hear TapDeck too. You can pick a different cable later in the mixer.' }) : null,
          h('button', { class: vb.needsRestart ? '' : 'primary', text: vb.needsRestart ? 'Try using it now without restarting' : 'Use it for TapDeck Mic', onclick: function (e) { useCable(free, e.target); } })
        ]);
      } else if (info.mic.cables.length) {
        add(cableBox, [
          status('', 'Found a virtual cable: ' + short(info.mic.cables[0]) + '.'),
          h('button', { class: 'primary', text: 'Use it for TapDeck Mic', onclick: function (e) { useCable(info.mic.cables[0], e.target); } }),
          h('button', { text: 'Install VB-CABLE instead', onclick: installVb })
        ]);
      } else {
        add(cableBox, [
          h('p', { html: 'Windows only lets a <b>driver</b> add a new microphone, so TapDeck uses <b>VB-CABLE</b>, a free virtual audio cable from VB-Audio. TapDeck downloads it from vb-audio.com, checks it\'s signed by VB-Audio, and starts its installer.' }),
          h('div', { class: 'callout', html: '<b>Restart required:</b> Installing VB-CABLE requires restarting Windows so the new audio cable works properly. TapDeck will save your place and pick up this wizard right here after you sign back in.' }),
          h('button', { class: 'primary', text: 'Install VB-CABLE (free)', onclick: installVb }),
          h('div', { class: 'note', html: 'VB-CABLE is donationware by VB-Audio: <a href="https://vb-audio.com/Cable/" target="_blank">vb-audio.com/Cable</a>. You\'ll need to say Yes to a Windows prompt and click Install Driver.' })
        ]);
      }
    }
    function installVb() {
      api('POST', 'setup/vbcable').then(function () { info.vb = { state: 'finding', msg: 'Starting…' }; drawCable(); poll(); },
        function (e) { alert(e.message); });
    }
    var polling = false;
    function poll() {
      if (polling) return;
      polling = true;
      var t = setInterval(function () {
        refresh().then(function () {
          var s = (info.vb || {}).state;
          if (['finding', 'downloading', 'verifying', 'installing', 'checking'].indexOf(s) < 0) {
            clearInterval(t); polling = false;
            if (s === 'done' && info.vb.device && !info.vb.needsRestart) { useCable(info.vb.device); return; }
          }
          drawCable();
        });
      }, 1500);
      timers.push(t);
    }
    function useCable(dev, btn) {
      if (btn) { btn.disabled = true; btn.textContent = 'Starting TapDeck Mic…'; }
      api('POST', 'setup/usecable', { device: dev }, 15000).then(function (r) {
        info = r.setup;
        drawCable();
        if (!r.ok) add(cableBox, status('bad', 'TapDeck Mic didn\'t start: ' + r.error));
      }, function (e) { if (btn) { btn.disabled = false; btn.textContent = 'Use it for TapDeck Mic'; } add(cableBox, status('bad', e.message)); });
    }
    function drawMic() {
      micBox.innerHTML = '';
      var mm = info.mic;
      var mics = mm.inputs.filter(function (n) { return mm.cableInputs.indexOf(n) < 0; });
      var sel = h('select', { onchange: function () {
        api('PUT', 'mic', { input: sel.value }).then(function () { setTimeout(refresh, 1500); });
      } });
      add(sel, h('option', { value: '', text: 'Windows default: ' + (short(mm.defaultIn) || 'none') }));
      mics.forEach(function (n) { add(sel, h('option', { value: n, text: short(n) })); });
      sel.value = mm.input || '';
      var bar = h('span');
      var segBox = h('div', { class: 'seg' });
      PRESETS.forEach(function (p) {
        var b = h('button', { text: p[0], onclick: function () {
          Array.prototype.forEach.call(segBox.children, function (c) { c.className = ''; });
          b.className = 'on';
          var o = JSON.parse(JSON.stringify(p[1])); o.bypass = false;
          api('PUT', 'mic', o);
        } });
        add(segBox, b);
      });
      var whineMsg = h('span', { class: 'note', style: 'margin-left:6px' });
      var listen = mm.listen[mm.using] || 'CABLE Output (VB-Audio Virtual Cable)';
      add(micBox, [
        h('div', { class: 'row' }, h('label', { text: 'Your microphone' }), h('div', { class: 'grow' }, sel)),
        h('div', { class: 'row' }, h('label', { text: 'Say something' }), h('div', { class: 'grow' }, h('div', { class: 'meter' }, bar))),
        h('div', { class: 'row' }, h('label', { text: 'Sound' }), h('div', { class: 'grow' }, segBox)),
        h('div', { class: 'row' }, h('label', { text: 'Clean-up' }), h('div', { class: 'grow' },
          h('button', { text: 'Turn on noise reduction', onclick: function (e) {
            api('PUT', 'mic', { clean: { denoise: true, denoiseDb: 15, lowCut: true } }).then(function () { e.target.textContent = 'Noise reduction is on'; e.target.disabled = true; });
          } }),
          h('button', { text: 'Find & remove whine', onclick: function (e) {
            e.target.disabled = true; whineMsg.textContent = 'Stay quiet for 3 seconds…';
            api('POST', 'mic/findwhine', null, 20000).then(function (r) {
              var w = r.whine || {};
              whineMsg.textContent = !w.notches || !w.notches.length ? 'No whine found: your mic sounds clean.' : 'Removed ' + w.notches.length + ' whine tone' + (w.notches.length > 1 ? 's' : '') + '.';
              e.target.disabled = false;
            }, function (er) { whineMsg.textContent = er.message; e.target.disabled = false; });
          } }), whineMsg)),
        h('div', { class: 'sub' },
          h('b', { text: 'Now in Discord' }),
          h('ol', null,
            h('li', { html: 'Open <b>User Settings</b> (the cog next to your name) &gt; <b>Voice &amp; Video</b>.' }),
            h('li', { html: 'Set <b>Input Device</b> to <b>' + short(listen).replace(/</g, '&lt;') + '</b>.' }),
            h('li', { html: 'Leave Output Device as your headphones or speakers.' })),
          h('div', { class: 'note', text: 'Your voice only reaches Discord while TapDeck is running.' }))
      ]);
      every(function () {
        api('GET', 'mic/levels', null, 3000).then(function (L) { bar.style.width = L.on ? Math.max(0, Math.min(100, (L['in'] + 60) / 60 * 100)) + '%' : '0'; });
      }, 120);
    }
    drawCable();
    var s = (info.vb || {}).state;
    if (['finding', 'downloading', 'verifying', 'installing', 'checking'].indexOf(s) >= 0) poll();
    nav(page, { skip: info.mic.on ? null : 'Skip' });
  }

  // ------------------------------------------------------------------ 3b. phone or tablet as microphone
  function phonemic(page) {
    var body = h('div');
    var pm = info.phonemic || {};
    var started = !!(pm.httpsOn && pm.usingPhone);

    add(page, [
      h('h2', { text: 'Use your phone or tablet as a microphone' }),
      h('p', { class: 'lead', text: 'No microphone on this PC? Stream your phone or tablet\'s built-in mic over Wi-Fi straight into TapDeck Mic (with noise removal, soundboard, and Discord support).' }),
      body
    ]);

    function renderAsk() {
      body.innerHTML = '';
      var goBtn = h('button', { class: 'primary', text: 'Yes — set up my phone or tablet as the mic', onclick: function () {
        goBtn.disabled = true;
        goBtn.textContent = 'Setting up secure local connection…';
        api('POST', 'setup/phonemic/enable', { selectInput: true, enableMic: true }, 30000).then(function (r) {
          if (!r.ok) {
            goBtn.disabled = false;
            goBtn.textContent = 'Yes — set up my phone or tablet as the mic';
            add(body, status('bad', r.error || 'Could not start Phone Mic'));
            return;
          }
          if (r.setup) info = r.setup;
          pm = r.phonemic || info.phonemic || {};
          started = true;
          renderGuide(r.micError || '');
        }, function (e) {
          goBtn.disabled = false;
          goBtn.textContent = 'Yes — set up my phone or tablet as the mic';
          add(body, status('bad', e.message));
        });
      } });
      add(body, [
        h('div', { class: 'callout', html: '<b>Do you want to use your phone or tablet as your microphone?</b><br>TapDeck will automatically set up a private HTTPS connection on this PC, switch TapDeck Mic to listen to your phone, and show a QR code to scan. You can switch back or turn this on anytime later in <b>Setup</b>.' }),
        h('div', { style: 'margin:14px 0 8px' }, goBtn)
      ]);
    }

    function renderGuide(micErr) {
      body.innerHTML = '';
      var u = (pm.urls && pm.urls[0]) || { url: 'https://localhost:' + (pm.httpsPort || (info.port + 1)) + '/phonemic.html' };
      var hasCable = !!(info.mic && (info.mic.on || info.mic.freeCable || (info.mic.cables && info.mic.cables.length)));
      var fwBox = h('div'), liveBox = h('div');
      var mFill = h('div', { class: 'fill', style: 'width:0%' });
      var meterRow = h('div', { style: 'margin:10px 0' },
        h('div', { class: 'note', style: 'margin-bottom:4px', text: 'Live level from your phone / tablet:' }),
        h('div', { class: 'meter' }, mFill));

      function drawFw(fw, isLocal) {
        fwBox.innerHTML = '';
        if (!fw || !fw.checked) return;
        if (fw.ok) {
          add(fwBox, status('ok', 'Windows Firewall allows TapDeck (ports ' + info.port + ' & ' + pm.httpsPort + ').'));
          return;
        }
        var btn = isLocal ? h('button', { class: 'primary', style: 'margin-top:8px', text: 'Allow TapDeck in Windows Firewall', onclick: function () {
          btn.disabled = true;
          btn.textContent = 'Waiting for Windows permission…';
          api('POST', 'setup/firewall', {}, 45000).then(function (r) {
            if (!r || !r.ok) {
              btn.disabled = false;
              btn.textContent = 'Allow TapDeck in Windows Firewall';
              add(fwBox, status('bad', (r && r.error) || 'Could not update Windows Firewall'));
              return;
            }
            drawFw(r.firewall, true);
          }, function (e) {
            btn.disabled = false;
            btn.textContent = 'Allow TapDeck in Windows Firewall';
            add(fwBox, status('bad', e.message));
          });
        } }) : null;
        add(fwBox, [
          status('warn', 'Windows Firewall may block your phone on secure port ' + pm.httpsPort + '.'),
          btn
        ]);
      }
      api('GET', 'setup/firewall?https=1', null, 15000).then(function (r) {
        if (r && r.firewall) drawFw(r.firewall, r.local);
      }, function () {});

      add(body, [
        !hasCable ? h('div', { class: 'callout' },
          h('b', { text: 'One more step for Discord: ' }),
          'You don\'t have a virtual audio cable (VB-CABLE) installed yet, so Discord can\'t pick TapDeck Mic yet. ',
          h('button', { class: 'primary', style: 'margin-left:6px', text: 'Install VB-CABLE (free)', onclick: function () { openPart('mic'); } })
        ) : (micErr ? status('warn', micErr) : status('ok', 'PC ready! TapDeck Mic is listening for your phone or tablet.')),
        fwBox,
        h('div', { class: 'tablet', style: 'margin-top:14px' },
          h('div', { class: 'qr' }, h('img', { alt: 'QR code', src: '/api/qr?text=' + encodeURIComponent(u.url) })),
          h('div', null,
            h('div', { class: 'note', text: '1. Scan this QR code on your phone or tablet (or type it in):' }),
            h('div', { class: 'addr', text: u.url }),
            h('ol', null,
              h('li', { html: '<b>Accept the one-time browser security notice:</b> phones require HTTPS for mic access, and TapDeck creates a private certificate right on your PC. Tap <b>Advanced → Proceed</b> (Chrome/Android) or <b>Show Details → Visit this website</b> (iPhone/iPad).' }),
              h('li', { html: 'Tap the big <b>Tap to Start</b> mic button and choose <b>Allow</b> when asked for microphone access.' }),
              h('li', { html: 'Talk normally — the green bar below will bounce as soon as this PC hears you!' })),
            pm.urls && pm.urls.length > 1 ? h('div', { class: 'note', text: 'Other PC addresses: ' + pm.urls.slice(1).map(function (x) { return x.url + ' (' + x.name + ')'; }).join(', ') }) : null)),
        liveBox,
        meterRow,
        h('div', { class: 'note', html: 'In <b>Discord</b> (Settings → Voice &amp; Video → Input Device), pick <b>TapDeck Mic</b> (or your virtual cable). Keep the mic page open on your phone while talking.' }),
        h('div', { style: 'margin-top:12px' },
          h('button', { text: 'Switch back to a PC microphone', onclick: function () {
            api('POST', 'setup/phonemic/disable').then(function (r) {
              if (r.setup) info = r.setup;
              pm = r.phonemic || {};
              started = false;
              renderAsk();
            }, function (e) { add(body, status('bad', e.message)); });
          } }))
      ]);

      every(function () {
        api('GET', 'setup/phonemic', null, 5000).then(function (r) {
          if (!r || !r.ok) return;
          pm = r;
          var p = r.phone || {};
          liveBox.innerHTML = '';
          if (p.connected) {
            var lbl = p.muted ? ('Connected (' + device(p.ua) + ' · ' + p.ip + ') — currently muted on the phone.')
              : ('Live! Receiving microphone audio from ' + device(p.ua) + ' (' + p.ip + ').');
            add(liveBox, status(p.muted ? 'warn' : 'ok', lbl));
            var pct = Math.max(0, Math.min(100, Math.round(((p.pk || -90) + 60) * (100 / 55))));
            mFill.style.width = pct + '%';
          } else {
            add(liveBox, status('busy', 'Waiting for your phone or tablet to tap Start on the mic page…'));
            mFill.style.width = '0%';
          }
        }, function () {});
      }, 1000);
    }

    if (started) renderGuide('');
    else renderAsk();

    nav(page, { skip: started ? null : 'Skip for now' });
  }

  // ------------------------------------------------------------------ 4. Mixer guide (skippable)
  var MIXER_TOPICS = [
    {
      tab: 'Levels & On/Off',
      title: 'Top bar & live meters',
      intro: 'The mixer (tray icon > Mic & Soundboard) is where you tune your mic, play sounds, and try voice effects.',
      items: [
        '<b>Main switch (top left):</b> turns TapDeck Mic on or off. When on, your cleaned-up voice and soundboard go into the virtual cable for Discord.',
        '<b>Effects: on/off:</b> temporarily bypasses boost, gate, compressor, normaliser and voice changer while keeping your clean-up filters on.',
        '<b>Microphone bar:</b> talk normally and aim for the yellow zone. The white tick shows where the noise gate opens.',
        '<b>To Discord bar:</b> shows the final output level (voice + soundboard combined).'
      ]
    },
    {
      tab: 'Clean-up',
      title: 'Removing rumble, whine and hiss',
      intro: 'Clean-up runs first on your raw mic and stays on even when Effects are bypassed.',
      items: [
        '<b>Low cut:</b> trims deep rumble like desk bumps, breath pops and PC fans (80–120 Hz is a good start).',
        '<b>Whine filter (Find whine):</b> stay quiet for 3 seconds and TapDeck finds and removes steady USB/electrical hum automatically.',
        '<b>Noise reduction:</b> learns steady room hiss or fan noise and reduces it without making your voice sound robotic.'
      ]
    },
    {
      tab: 'Effects & Presets',
      title: 'Making your voice clear and even',
      intro: 'Start with a built-in preset (Natural, Boosted, Broadcast), then tweak only what you need.',
      items: [
        '<b>Boost / Gain:</b> makes a quiet mic louder (turn up Windows mic level under Devices first for cleaner sound).',
        '<b>Noise gate:</b> mutes your mic between sentences so keyboard clicks and room noise stay quiet.',
        '<b>Compressor &amp; Normaliser:</b> brings up quiet speech and tames loud moments so friends don\'t have to adjust your volume.',
        '<b>Limiter:</b> safety ceiling so neither your voice nor a loud soundboard clip can ever distort.',
        '<b>My mic presets:</b> save your favourite mic setup under a name and switch presets right from a TapDeck key.'
      ]
    },
    {
      tab: 'Soundboard & Voice',
      title: 'Sounds and voice changer',
      intro: 'Play clips into Discord and your speakers at the same time, or change your voice live.',
      items: [
        '<b>Adding sounds:</b> drag audio files into the drop box, or click <b>Import from Discord</b> (play/preview favourites in Discord once, then import).',
        '<b>Volumes:</b> <b>To Discord</b> and <b>To me</b> let you hear sounds quieter than Discord does (or vice versa), plus a per-sound slider.',
        '<b>Put new sounds on the deck:</b> creates keys on a Soundboard page for any new sounds automatically. Use <b>Rename files to match</b> if you want filenames on disk updated to your display names.',
        '<b>Voice changer:</b> pick a preset or tweak Pitch, Echo, Grit and Radio, then <b>Save as preset</b> or <b>Add a Voice changer page to the deck</b>.'
      ]
    },
    {
      tab: 'Devices & Hear myself',
      title: 'Choosing devices and testing how you sound',
      intro: 'Switch mics or cables anytime, and listen back to your processed voice before joining a call.',
      items: [
        '<b>Your mic &amp; Cable:</b> pick which microphone TapDeck listens to and which virtual cable it sends into. The note below tells you the exact Input Device name to choose in Discord.',
        '<b>Hear myself:</b> plays your processed mic back to your headphones so you can dial in settings or test voice effects. <b>Use headphones</b> — speakers will feed back.'
      ]
    }
  ];
  function mixerGuide(page) {
    var active = 0;
    var tabs = h('div', { class: 'gtabs' }), panel = h('div', { class: 'gpanel' });
    function draw() {
      tabs.innerHTML = '';
      MIXER_TOPICS.forEach(function (t, idx) {
        add(tabs, h('button', { class: idx === active ? 'on' : '', text: t.tab, onclick: function () { active = idx; draw(); } }));
      });
      var cur = MIXER_TOPICS[active];
      panel.innerHTML = '';
      add(panel, [
        h('h3', { text: cur.title }),
        h('p', { text: cur.intro }),
        h('ul', null, cur.items.map(function (it) { return h('li', { html: it }); }))
      ]);
    }
    draw();
    add(page, [
      h('h2', { text: 'Quick guide: The Mixer' }),
      h('p', { class: 'lead', text: 'Optional. Here\'s what each section of Mic & Soundboard does — click through the tabs, launch the live interactive tour, or skip straight ahead.' }),
      tabs,
      panel,
      h('div', null,
        h('button', { text: 'Open Mixer with interactive tour', onclick: function () {
          if (window.parent && window.parent !== window) {
            try { window.parent.postMessage(JSON.stringify({ td: 'open-mixer', tour: true }), location.origin); return; } catch (e) { /* fallback */ }
          }
          window.open('/mixer.html?tour=1', '_blank');
        } }),
        h('span', { class: 'note', text: 'You can also click "? Guide" in the Mixer top bar anytime later.' }))
    ]);
    nav(page, { skip: 'Skip guide' });
  }

  // ------------------------------------------------------------------ 5. TapDeck guide (skippable)
  function deckGuide(page) {
    add(page, [
      h('h2', { text: 'Quick guide: Navigating & editing TapDeck' }),
      h('p', { class: 'lead', text: 'Optional. How to get around your deck, customize keys, and build your own pages — or skip straight ahead.' }),
      h('div', { class: 'gcards' },
        h('div', { class: 'gcard' }, h('div', null,
          h('h3', { text: '1. Switching pages' }),
          h('p', { html: '<b>Swipe left or right</b> anywhere on the tablet (or click the <b>page dots</b> in the top-left header) to flip between pages like PC, Apps, Soundboard and Home.' }))),
        h('div', { class: 'gcard' }, h('div', null,
          h('h3', { text: '2. Running & editing keys' }),
          h('p', { html: '<b>Tap</b> a key to run it. <b>Long-press</b> any key (or an empty slot) to change its label, icon, colour, or action — apps, hotkeys, websites, sounds, voice presets or Home Assistant.' }))),
        h('div', { class: 'gcard' }, h('div', null,
          h('h3', { text: '3. Edit mode & adding keys (✎)' }),
          h('p', { html: 'Tap the <b>pencil icon</b> at top-right to enter Edit mode. Tap any <b>+</b> slot to add a new key, tap a key to edit or <b>Move</b> it (even onto another page), or use the top bar to <b>Rename page</b>, change its <b>Grid</b>, add a <b>New page</b>, reorder or delete pages.' }))),
        h('div', { class: 'gcard' }, h('div', null,
          h('h3', { text: '4. Themes & settings (⚙)' }),
          h('p', { html: 'Tap the <b>cog icon</b> at top-right to pick a colour theme, set the default grid size, choose which PC stats show in the top bar, or configure Home Assistant.' })))),
      h('div', null,
        h('button', { text: 'Open TapDeck with interactive tour', onclick: function () {
          if (window.parent && window.parent !== window) {
            try { window.parent.postMessage(JSON.stringify({ td: 'open-deck', tour: true }), location.origin); return; } catch (e) { /* fallback */ }
          }
          window.open('/?tour=1', '_blank');
        } }),
        h('span', { class: 'note', text: 'You can also start this tour anytime from Settings > Quick guide inside TapDeck.' }))
    ]);
    nav(page, { skip: 'Skip guide' });
  }

  // ------------------------------------------------------------------ 6. Home Assistant
  function homeAssistant(page) {
    var url = h('input', { type: 'text', value: info.haUrl || '', placeholder: 'http://homeassistant.local:8123' });
    var tok = h('input', { type: 'password', placeholder: info.ha ? '(saved: leave empty to keep it)' : 'Paste a long-lived access token' });
    var msg = h('div');
    add(page, [
      h('h2', { text: 'Home Assistant' }),
      h('p', { class: 'lead', text: 'Optional. If you use Home Assistant, TapDeck can show and switch your lights, plugs, scenes and sensors.' }),
      h('div', { class: 'row' }, h('label', { text: 'Address' }), h('div', { class: 'grow' }, url)),
      h('div', { class: 'row' }, h('label', { text: 'Token' }), h('div', { class: 'grow' }, tok)),
      h('div', { class: 'note', html: 'Make a token in Home Assistant: click your name (bottom left) &gt; <b>Security</b> &gt; <b>Long-lived access tokens</b> &gt; <b>Create token</b>.' }),
      h('button', { class: 'primary', text: 'Save & test', style: 'margin-top:8px', onclick: function () {
        var body = { haUrl: url.value.trim() };
        if (tok.value.trim()) body.haToken = tok.value.trim();
        msg.innerHTML = '';
        add(msg, status('busy', 'Connecting…'));
        api('PUT', 'settings', body, 20000).then(function (r) {
          msg.innerHTML = ''; add(msg, status(r.ok ? 'ok' : 'bad', r.msg));
          info.ha = !!r.ha; if (r.ok) tok.value = '';
        }, function (e) { msg.innerHTML = ''; add(msg, status('bad', e.message)); });
      } }),
      msg,
      h('div', { class: 'note', text: 'Then long-press an empty key on the tablet and choose Home Assistant to add things.' })
    ]);
    if (info.ha) add(msg, status('ok', 'Home Assistant is already set up.'));
    nav(page, { skip: 'Skip' });
  }

  // ------------------------------------------------------------------ 7. surprises for special days (optional)
  // Kept in config.json with the pages (birthdays, and days: see specialdays.js); the deck's Settings > Special days edits the same.
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function birthday(page) {
    function two(n) { return (n < 10 ? '0' : '') + n; }
    function pick(first, names) {
      var s = h('select', { 'aria-label': first }, h('option', { value: '', text: first }));
      names.forEach(function (x, i) { add(s, h('option', { value: two(i + 1), text: String(x) })); });
      return s;
    }
    var P = info.days, had = info.birthdays.length > 0, nums = [], msg = h('div'), ticks = {}, cards = {}, now = new Date();
    for (var i = 1; i <= 31; i++) nums.push(i);
    var name = h('input', { type: 'text', maxlength: 40, placeholder: 'Name (optional)' }), day = pick('Day', nums), month = pick('Month', MONTHS);
    var country = h('select', { 'aria-label': 'Country', onchange: dates });
    TD_DAYS.countries.forEach(function (c) { add(country, h('option', { value: c[0], text: c[1] })); });
    country.value = P.country === undefined ? TD_DAYS.guess() : P.country;

    var bday = h('input', { type: 'checkbox', onchange: sync });
    bday.checked = had;
    bday.disabled = had; // saved ones are removed on the deck, not by unticking
    var bdayMore = h('div', { class: 'daymore' },
      had ? status('ok', 'Saved: ' + info.birthdays.map(function (b) {
        var md = String(b.date).split('-');
        return (b.name ? b.name + ', ' : '') + (+md[1]) + ' ' + (MONTHS[md[0] - 1] || '');
      }).join(' · ') + '. You can add someone else here.') : null,
      h('div', { class: 'row' }, h('label', { text: 'Name' }), h('div', { class: 'grow' }, name)),
      h('div', { class: 'row' }, h('label', { text: 'Birthday' }), h('div', { class: 'grow', style: 'display:flex' }, day, h('span', { style: 'width:10px;flex:none' }), month)));
    var whens = {};
    var grid = h('div', { class: 'days' }, h('label', { class: 'part' }, bday, h('div', { class: 'grow' }, h('b', { text: 'Birthdays' }), h('div', { class: 'note', text: 'Yours, or anyone\'s' }))),
      TD_DAYS.list.map(function (d) {
        var cb = ticks[d.id] = h('input', { type: 'checkbox', onchange: sync });
        cb.checked = TD_DAYS.chosen(P, d.id);
        whens[d.id] = h('div', { class: 'note' });
        return h('label', { class: 'part' }, cb, h('div', { class: 'grow' }, h('b', { text: d.name }), whens[d.id]));
      }));
    var rows = {}, familyMore = h('div', { class: 'daymore' });
    TD_DAYS.list.forEach(function (d) {
      if (!d.card) return;
      cards[d.id] = h('input', { type: 'text', maxlength: 40, placeholder: 'Such as ' + d.card + ' (optional)', value: (P.names || {})[d.id] || '' });
      add(familyMore, rows[d.id] = h('div', { class: 'row' }, h('label', { text: d.name + ' card for' }), h('div', { class: 'grow' }, cards[d.id])));
    });
    add(familyMore, [h('div', { class: 'row' }, h('label', { text: 'Country' }), h('div', { class: 'grow' }, country)),
      h('div', { class: 'note', text: 'Mother\'s Day and Father\'s Day fall on different dates around the world. This is a guess from your PC\'s time zone, so change it if it\'s wrong.' })]);
    function dates() {
      TD_DAYS.list.forEach(function (d) {
        var w = TD_DAYS.next(d.id, now, country.value);
        whens[d.id].textContent = w.getDate() + ' ' + MONTHS[w.getMonth()] + ' ' + w.getFullYear();
      });
    }
    function sync() {
      bdayMore.className = 'daymore' + (bday.checked ? '' : ' hidden');
      rows.mother.className = 'row' + (ticks.mother.checked ? '' : ' hidden');
      rows.father.className = 'row' + (ticks.father.checked ? '' : ' hidden');
      familyMore.className = 'daymore' + (ticks.mother.checked || ticks.father.checked ? '' : ' hidden');
      all.textContent = anyOff() ? 'Tick them all' : 'Untick them all';
    }
    function anyOff() { return TD_DAYS.list.some(function (d) { return !ticks[d.id].checked; }); }
    var all = h('button', { onclick: function () { var on = anyOff(); TD_DAYS.list.forEach(function (d) { ticks[d.id].checked = on; }); sync(); } });
    function problem(text) { msg.innerHTML = ''; add(msg, status('bad', text)); return Promise.reject(new Error(text)); }
    function save() {
      var who = name.value.trim(), date = month.value + '-' + day.value, adding = bday.checked && (day.value || month.value || who);
      if (adding && (!day.value || !month.value)) return problem('Pick both a day and a month for the birthday, or clear the boxes to leave it out.');
      if (adding && +day.value > new Date(2024, +month.value, 0).getDate()) return problem(MONTHS[month.value - 1] + ' doesn\'t have ' + (+day.value) + ' days.');
      return api('GET', 'config').then(function (r) {
        var c = r.config, base = JSON.parse(JSON.stringify(c)), list = Array.isArray(c.birthdays) ? c.birthdays : [], names = {}, on;
        if (adding && !list.some(function (b) { return b.name === who && b.date === date; })) { list = list.concat([{ name: who, date: date }]); c.birthdays = list; }
        on = TD_DAYS.list.filter(function (d) { return ticks[d.id].checked; }).map(function (d) { return d.id; });
        for (var k in cards) if (cards[k].value.trim()) names[k] = cards[k].value.trim();
        if (on.length || c.days) c.days = { on: on, names: names, country: country.value };
        return api('PUT', 'config', { config: c, base: base, rev: r.rev }).then(function () { info.birthdays = list; info.days = c.days || {}; });
      }).then(null, function (e) { return problem('Not saved: ' + e.message); });
    }
    add(page, [
      h('h2', { text: 'Which days would you like a surprise on?' }),
      h('p', { class: 'lead', text: 'Optional. On the days you tick, TapDeck opens something special on your phone or tablet, and it\'s gone when the day is over.' }),
      grid, h('div', null, all), bdayMore, familyMore, msg,
      h('div', { class: 'note', text: 'Names and dates stay on your own devices: TapDeck keeps them with your pages on this PC and doesn\'t send them to anyone. To change these later, open Settings > Special days on the deck.' })
    ]);
    dates(); sync();
    nav(page, { skip: 'Skip', save: save });
  }

  // ------------------------------------------------------------------ 8. finish
  function finish(page) {
    var cb = h('input', { type: 'checkbox' });
    cb.checked = info.startup || !info.setupDone;
    var left = PARTS.filter(function (p) { return isSkipped(p.id); }).map(function (p) { return p.name; });
    add(page, [
      h('h2', { text: 'All done!' }),
      h('label', { class: 'check' }, cb, h('span', { html: '<b>Start TapDeck with Windows</b> (recommended, so the tablet always works)' })),
      left.length ? h('div', null, h('p', null, h('b', { text: 'Skipped for now: ' }), left.join(', ') + '.'),
        h('p', { class: 'note', text: 'Pick these up whenever you like in the Setup tab of the TapDeck Launcher.' })) : null,
      h('p', { text: 'TapDeck lives in the taskbar tray (the icon near the clock). Right-click it for:' }),
      h('ul', null,
        h('li', { html: '<b>Open TapDeck Launcher</b>: the mixer, sounds, voice changer, tablet address and Setup' }),
        h('li', { html: '<b>Start with Windows</b>, Restart and Quit' })),
      h('p', { class: 'note', text: 'On the tablet: long-press any key to change it, tap the pencil to edit pages, and the cog for themes and layout.' })
    ]);
    nav(page, { next: 'Finish', onNext: function (e) {
      var btn = e.target; btn.disabled = true;
      api('POST', 'setup/startup', { on: cb.checked }).then(null, function () {}).then(function () {
        return api('POST', 'setup/done');
      }).then(function () {
        info.setupDone = true; info.setupResume = false;
        show('done', function (p) { add(p, [h('h2', { text: 'Enjoy TapDeck!' }), h('p', { class: 'lead', text: 'You can switch tabs above or close this window — TapDeck stays running in your system tray.' }),
          h('button', { class: 'primary', text: 'Open the mixer', onclick: function () {
            if (window.parent && window.parent !== window) {
              try { window.parent.postMessage(JSON.stringify({ td: 'open-mixer' }), location.origin); return; } catch (e) { /* fallback */ }
            }
            location.href = '/mixer.html';
          } }),
          h('button', { text: 'Open the deck here', onclick: function () {
            if (window.parent && window.parent !== window) {
              try { window.parent.postMessage(JSON.stringify({ td: 'open-deck' }), location.origin); return; } catch (e) { /* fallback */ }
            }
            location.href = '/';
          } }),
          h('button', { text: 'Back to Setup', onclick: openOverview })]); });
      }, function (er) { btn.disabled = false; alert(er.message); });
    } });
  }

  refresh().then(function () {
    var start = 0;
    startRun();
    if (info.setupDone && !info.setupResume) return openOverview();
    if ((!info.setupDone || info.setupResume) && info.setupStep) {
      var idx = STEP_IDS.indexOf(info.setupStep);
      if (idx >= 0) {
        start = idx;
        delete leftOut[info.setupStep];
        if (info.setupResume) resumedSession = true;
        if (info.setupDone) solo = true;  // picked up from Setup, then restarted for VB-CABLE
      }
    }
    go(start, true);
  }, function (e) { $('#page').textContent = e.message; });
})();

/* TapDeck setup wizard: tablet, microphone & Discord (VB-CABLE), Home Assistant, start with Windows. */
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

  var info = null, step = 0, timers = [], opened = Date.now() / 1000;
  var STEPS = [welcome, tablet, mic, homeAssistant, finish];
  function every(fn, ms) { fn(); timers.push(setInterval(fn, ms)); }
  function go(i) {
    timers.forEach(clearInterval); timers = [];
    step = Math.max(0, Math.min(STEPS.length - 1, i));
    var dots = $('#steps');
    dots.innerHTML = '';
    STEPS.forEach(function (s, k) { add(dots, h('span', { class: k === step ? 'on' : k < step ? 'done' : '' })); });
    var page = $('#page');
    page.innerHTML = '';
    STEPS[step](page);
    window.scrollTo(0, 0);
  }
  function nav(page, opts) {
    opts = opts || {};
    add(page, h('div', { class: 'nav' },
      h('div', { class: 'left' }, step > 0 ? h('button', { text: 'Back', onclick: function () { go(step - 1); } }) : null),
      opts.skip ? h('button', { text: opts.skip, onclick: function () { go(step + 1); } }) : null,
      h('button', { class: 'primary', text: opts.next || 'Next', onclick: opts.onNext || function () { go(step + 1); } })));
  }
  function refresh() { return api('GET', 'setup').then(function (r) { info = r; return r; }); }

  // ------------------------------------------------------------------ 1. welcome
  function welcome(page) {
    add(page, [
      h('h2', { text: 'Welcome!' }),
      h('p', { class: 'lead', text: 'TapDeck turns a tablet or phone into a touch control panel for this PC: media keys, volume, apps, a soundboard, your smart home and more.' }),
      h('p', { text: 'This takes about two minutes. You can skip anything optional and come back later from the TapDeck icon in the taskbar tray (Setup wizard).' }),
      h('ul', null,
        h('li', { text: 'Connect your tablet' }),
        h('li', { text: 'Microphone and soundboard for Discord (optional)' }),
        h('li', { text: 'Home Assistant (optional)' }),
        h('li', { text: 'Start with Windows' }))
    ]);
    nav(page, { next: "Let's go" });
  }

  // ------------------------------------------------------------------ 2. tablet
  function device(ua) {
    if (/iPad/.test(ua) || (/Macintosh/.test(ua) && /Mobile|Safari/.test(ua) && !/Chrome/.test(ua))) return 'an iPad';
    if (/iPhone/.test(ua)) return 'an iPhone';
    if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'an Android phone' : 'an Android tablet';
    return 'a device';
  }
  function tablet(page) {
    var a = info.addresses[0] || { url: 'http://localhost:' + info.port };
    var st = h('div');
    add(page, [
      h('h2', { text: 'Connect your tablet' }),
      h('p', { class: 'lead', text: 'Your tablet needs to be on the same Wi-Fi as this PC.' }),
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
      st,
      h('div', { class: 'note', html: 'Not loading on the tablet? If Windows asked whether TapDeck may use the network, choose <b>Allow</b> for <b>private networks</b>. Check the tablet isn\'t on a guest network or mobile data.' })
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
    add(page, [
      h('h2', { text: 'Microphone & soundboard for Discord' }),
      h('p', { class: 'lead', text: 'Optional. TapDeck can clean up your mic (boost, noise reduction, whine filter) and play soundboard sounds and voice effects into Discord, Teams or any voice chat.' })
    ]);
    if (!m.available) {
      add(page, status('bad', 'The mic features aren\'t available on this copy: ' + m.why));
      nav(page, { skip: null });
      return;
    }
    var cableBox = h('div'), micBox = h('div', { class: 'sub' });
    add(page, [cableBox, micBox]);
    function drawCable() {
      cableBox.innerHTML = '';
      var vb = info.vb || {}, using = info.mic.on ? info.mic.using : '';
      var free = info.mic.freeCable;
      if (using) {
        add(cableBox, status('ok', 'TapDeck Mic is on, sending to ' + short(using) + '.'));
        drawMic();
        return;
      }
      if (['finding', 'downloading', 'verifying', 'installing', 'checking'].indexOf(vb.state) >= 0) {
        add(cableBox, status('busy', vb.msg));
        if (vb.state === 'installing') add(cableBox, h('div', { class: 'note', html: 'Can\'t see it? Look for a flashing shield or <b>VB-Audio</b> icon on the taskbar.' }));
        return;
      }
      if (vb.state === 'error') add(cableBox, status('bad', vb.msg));
      if (vb.state === 'restart') add(cableBox, status('warn', vb.msg));
      if (free) {
        add(cableBox, [
          status(vb.state === 'done' ? 'ok' : '', (vb.state === 'done' ? 'VB-CABLE is installed. ' : 'Found VB-CABLE on this PC. ') + 'TapDeck plays your mic and sounds into it, and Discord listens to its other end.'),
          info.mic.cables.length > 1 || vb.state !== 'done' ? h('div', { class: 'note', text: 'If another program already uses this cable, it will hear TapDeck too. You can pick a different cable later in the mixer.' }) : null,
          h('button', { class: 'primary', text: 'Use it for TapDeck Mic', onclick: function (e) { useCable(free, e.target); } })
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
            if (s === 'done' && info.vb.device) { useCable(info.vb.device); return; }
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
          h('div', { class: 'note', text: 'Your voice only reaches Discord while TapDeck is running. The mixer (tray icon > Mic & Soundboard) has every setting, the soundboard and the voice changer.' }))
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

  // ------------------------------------------------------------------ 4. Home Assistant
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
          if (r.ok) { tok.value = ''; info.ha = true; }
        }, function (e) { msg.innerHTML = ''; add(msg, status('bad', e.message)); });
      } }),
      msg,
      h('div', { class: 'note', text: 'Then long-press an empty key on the tablet and choose Home Assistant to add things.' })
    ]);
    if (info.ha) add(msg, status('ok', 'Home Assistant is already set up.'));
    nav(page, { skip: 'Skip' });
  }

  // ------------------------------------------------------------------ 5. finish
  function finish(page) {
    var cb = h('input', { type: 'checkbox' });
    cb.checked = info.startup || !info.setupDone;
    add(page, [
      h('h2', { text: 'All done!' }),
      h('label', { class: 'check' }, cb, h('span', { html: '<b>Start TapDeck with Windows</b> (recommended, so the tablet always works)' })),
      h('p', { text: 'TapDeck lives in the taskbar tray (the icon near the clock). Right-click it for:' }),
      h('ul', null,
        h('li', { html: '<b>Mic &amp; Soundboard</b>: the mixer, sounds and voice changer' }),
        h('li', { html: '<b>Copy tablet address</b>, <b>Setup wizard</b>, Restart and Quit' })),
      h('p', { class: 'note', text: 'On the tablet: long-press any key to change it, tap the pencil to edit pages, and the cog for themes and layout.' })
    ]);
    nav(page, { next: 'Finish', onNext: function (e) {
      var btn = e.target; btn.disabled = true;
      api('POST', 'setup/startup', { on: cb.checked }).then(null, function () {}).then(function () {
        return api('POST', 'setup/done');
      }).then(function () {
        var p = $('#page'); p.innerHTML = '';
        add(p, [h('h2', { text: 'Enjoy TapDeck!' }), h('p', { class: 'lead', text: 'You can close this window. The setup wizard is in the tray menu if you need it again.' }),
          h('button', { class: 'primary', text: 'Open the mixer', onclick: function () { location.href = '/mixer.html'; } }),
          h('button', { text: 'Open the deck here', onclick: function () { location.href = '/'; } })]);
      }, function (er) { btn.disabled = false; alert(er.message); });
    } });
  }

  refresh().then(function () { go(0); }, function (e) { $('#page').textContent = e.message; });
})();

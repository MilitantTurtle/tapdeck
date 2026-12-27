/* TapDeck Unified Launcher (WebView2 & Browser). Plain ES2017. */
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
        try { d = JSON.parse(x.responseText); } catch (e) { return reject(new Error('Bad reply from TapDeck')); }
        if (x.status >= 400 || d.ok === false) return reject(new Error(d.error || ('HTTP ' + x.status)));
        resolve(d);
      };
      x.onerror = function () { reject(new Error("Can't reach TapDeck")); };
      x.ontimeout = function () { reject(new Error('TapDeck took too long to answer')); };
      x.send(body ? JSON.stringify(body) : null);
    });
  }
  var toastT;
  function toast(msg, bad) {
    var t = $('#toast');
    t.textContent = msg;
    t.className = 'show' + (bad ? ' bad' : '');
    clearTimeout(toastT);
    toastT = setTimeout(function () { t.className = ''; }, bad ? 4000 : 2400);
  }
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast('Copied: ' + text); }, function () { fallbackCopy(text); });
    } else {
      fallbackCopy(text);
    }
  }
  function fallbackCopy(text) {
    var ta = h('textarea', { style: 'position:fixed;left:-9999px;top:0' });
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); toast('Copied: ' + text); } catch (e) { toast('Copy failed — select address manually', true); }
    document.body.removeChild(ta);
  }
  function shortDev(n) { return String(n || '').replace(/\(\d+- /, '(').replace(/\s+\)/g, ')').replace(/\s+/g, ' ').trim(); }

  var TAB_STORE = 'td-launcher-tab';
  var TAB_URLS = { mixer: '/mixer.html', deck: '/app.html', setup: '/setup.html' };
  var currentTab = 'home';
  var state = null;
  var updPoll = null;

  function switchTab(tab, save) {
    if (['home', 'mixer', 'deck', 'setup'].indexOf(tab) < 0) tab = 'home';
    currentTab = tab;
    Array.prototype.forEach.call(document.querySelectorAll('#tabs .tab'), function (b) {
      b.className = 'tab' + (b.getAttribute('data-tab') === tab ? ' on' : '');
    });
    ['home', 'mixer', 'deck', 'setup'].forEach(function (id) {
      var p = $('#pane-' + id);
      if (p) p.className = 'pane' + (id === tab ? '' : ' hidden');
    });
    if (TAB_URLS[tab]) {
      var fr = $('#fr-' + tab);
      if (fr && !fr.getAttribute('src')) {
        fr.setAttribute('src', TAB_URLS[tab]);
      } else if (fr && fr.contentWindow) {
        try { fr.contentWindow.postMessage(JSON.stringify({ td: 'shown' }), location.origin); } catch (e) { /* ignore */ }
        setTimeout(function () {
          try { fr.contentWindow.postMessage(JSON.stringify({ td: 'shown' }), location.origin); } catch (e) { /* ignore */ }
        }, 50);
      }
    }
    if (save !== false) {
      try { localStorage.setItem(TAB_STORE, tab); } catch (e) { /* private mode */ }
    }
    if (tab === 'home') load();
  }

  Array.prototype.forEach.call(document.querySelectorAll('#tabs .tab'), function (b) {
    b.addEventListener('click', function () { switchTab(b.getAttribute('data-tab')); });
  });

  // Never let WebView2 navigate to / execute a dropped .lnk or .exe file on the outer Launcher frame
  document.addEventListener('dragover', function (e) { e.preventDefault(); }, true);
  document.addEventListener('drop', function (e) { e.preventDefault(); }, true);

  // Allow embedded Deck / Setup iframes to jump to a tab inside the Launcher
  window.addEventListener('message', function (e) {
    if (e.origin && e.origin !== location.origin) return;
    var d = e.data;
    if (typeof d === 'string') {
      try { d = JSON.parse(d); } catch (err) { return; }
    }
    if (!d || typeof d !== 'object') return;
    if (d.td === 'open-mixer') {
      if (d.tour) { var fm = $('#fr-mixer'); if (fm) fm.setAttribute('src', '/mixer.html?tour=1'); }
      switchTab('mixer');
    } else if (d.td === 'open-deck') {
      if (d.tour) { var fd = $('#fr-deck'); if (fd) fd.setAttribute('src', '/app.html?tour=1'); }
      switchTab('deck');
    } else if (d.td === 'open-setup') switchTab('setup');
    else if (d.td === 'open-home') switchTab('home');
  });

  function openExternal(page) {
    if (state && state.local) {
      api('POST', 'launcher/browser', { page: page }).then(function () { toast('Opened in your browser'); }, function (e) { toast(e.message, true); });
    } else {
      window.open('/' + page, '_blank');
    }
  }
  $('#nav-browser').addEventListener('click', function () {
    var page = currentTab === 'mixer' ? 'mixer.html' : (currentTab === 'setup' ? 'setup.html' : (currentTab === 'deck' ? '' : 'launcher.html'));
    openExternal(page);
  });

  function toggleMic() {
    if (!state || !state.mic || !state.mic.available) return;
    var want = !state.mic.enabled;
    api('PUT', 'mic', { enabled: want }).then(function () {
      toast(want ? 'Turning TapDeck Mic on…' : 'TapDeck Mic off');
      setTimeout(load, want ? 1200 : 250);
    }, function (e) { toast(e.message, true); });
  }
  $('#nav-mic').addEventListener('click', toggleMic);

  function triggerUpdate(u) {
    if (!u) return;
    if (u.state === 'available') {
      if (!u.frozen) { window.open(u.url, '_blank'); return; }
      if (!confirm('Update TapDeck to v' + u.latest + ' now?\n\nTapDeck will restart automatically and keep all your settings and sounds.')) return;
      api('POST', 'update/install', null, 15000).then(function (nu) {
        if (state) state.update = nu;
        renderAll();
        toast('Downloading TapDeck v' + u.latest + '…');
        pollUpdate(u.current);
      }, function (e) { toast(e.message, true); });
      return;
    }
    toast('Checking for updates…');
    api('POST', 'update/check', null, 20000).then(function (nu) {
      if (state) state.update = nu;
      renderAll();
      toast(nu.msg || 'Checked', nu.state === 'error');
    }, function (e) { toast(e.message, true); });
  }
  function pollUpdate(startVer) {
    if (updPoll) return;
    var downSince = 0, downToasted = false;
    updPoll = setInterval(function () {
      api('GET', 'update', null, 5000).then(function (u) {
        downSince = 0; downToasted = false;
        if (startVer && u.current && u.current !== startVer) {
          clearInterval(updPoll); updPoll = null;
          toast('Updated to TapDeck v' + u.current + '!');
          setTimeout(function () { location.reload(); }, 1000);
          return;
        }
        if (state) state.update = u;
        renderAll();
        if (u.state === 'error' || u.state === 'uptodate' || u.state === 'available') {
          clearInterval(updPoll); updPoll = null;
          if (u.msg) toast(u.msg, u.state === 'error');
        }
      }, function () {
        if (!downSince) downSince = Date.now();
        if (!downToasted) { downToasted = true; toast('TapDeck is restarting with the update…'); }
        if (Date.now() - downSince > 120000) {
          clearInterval(updPoll); updPoll = null;
          toast('Update timed out waiting for TapDeck to restart', true);
        }
      });
    }, 900);
  }
  $('#nav-upd').addEventListener('click', function () { if (state) triggerUpdate(state.update); });

  function renderNav() {
    if (!state) return;
    $('#srv-dot').className = 'sdot';
    $('#srv-dot').title = 'TapDeck running on port ' + state.port;
    $('#nav-ver').textContent = 'v' + state.version;
    $('#nav-port').textContent = 'Port ' + state.port;
    var mb = $('#nav-mic'), ml = $('#nav-mic-lbl'), m = state.mic || {};
    if (m.available) {
      mb.className = 'nav-btn' + (m.on ? ' mic-on' : '');
      ml.textContent = m.on ? 'Mic On' : (m.enabled ? 'Mic…' : 'Mic Off');
    } else {
      mb.className = 'nav-btn hidden';
    }
    var ub = $('#nav-upd'), u = state.update || {};
    if (u.state === 'available' && u.latest) {
      ub.className = 'nav-btn primary';
      ub.textContent = 'Update v' + u.latest;
    } else if (u.state === 'downloading' || u.state === 'verifying' || u.state === 'installing') {
      ub.className = 'nav-btn primary';
      ub.textContent = u.state === 'downloading' && u.progress ? ('Updating ' + u.progress + '%…') : 'Updating…';
    } else {
      ub.className = 'nav-btn primary hidden';
    }
  }

  function renderMic() {
    var box = $('#box-mic'), pill = $('#mic-pill'), sp = $('#sounds-pill'), m = state.mic || {};
    box.innerHTML = '';
    if (!m.available) {
      pill.className = 'pill';
      pill.textContent = 'Unavailable';
      if (sp) sp.textContent = '';
      add(box, h('div', { class: 'srow' }, h('div', { class: 'lbl' }, h('b', { text: 'TapDeck Mic unavailable' }), h('span', { class: 'err', text: m.error || 'Missing audio packages' }))));
      return;
    }
    pill.className = 'pill' + (m.on ? ' ok' : '');
    pill.textContent = m.on ? 'Live' : (m.enabled ? 'Starting…' : 'Off');
    if (sp) sp.textContent = m.soundsCount + (m.soundsCount === 1 ? ' sound' : ' sounds');

    var routeText = m.on ? (shortDev(m.input) + ' → ' + shortDev(m.output))
      : (m.enabled ? (m.error || 'Starting audio stream…') : 'Off · soundboard still plays to your speakers');
    add(box, [
      h('div', { class: 'srow' },
        h('div', { class: 'lbl' },
          h('b', { text: 'TapDeck Mic' }),
          h('span', { class: (m.enabled && !m.on && m.error) ? 'err' : '', text: routeText, title: routeText })),
        h('button', { type: 'button', class: 'sw' + (m.enabled ? ' on' : ''), 'aria-label': 'Toggle TapDeck Mic', onclick: toggleMic })),
      h('div', { class: 'srow' },
        h('div', { class: 'lbl' },
          h('b', { text: 'Mic effects' }),
          h('span', { text: m.bypass ? 'Bypassed (clean-up filters stay on)' : 'Boost, gate, compressor & voice changer active' })),
        h('button', {
          type: 'button',
          class: 'sw' + (!m.bypass ? ' on' : ''),
          'aria-label': 'Toggle Mic effects',
          onclick: function () {
            api('PUT', 'mic', { bypass: !m.bypass }).then(function () {
              load();
              toast(m.bypass ? 'Mic effects on' : 'Mic effects bypassed');
            }, function (e) { toast(e.message, true); });
          }
        }))
    ]);
  }

  function renderTablet() {
    var box = $('#box-tablet'), addrs = state.addresses || [];
    $('#port-pill').textContent = addrs.length ? addrs[0].name : ('Port ' + state.port);
    box.innerHTML = '';
    if (!addrs.length) {
      add(box, h('div', { class: 'srow' }, h('div', { class: 'lbl' }, h('b', { text: 'No network address found' }), h('span', { text: 'Connect this PC to Wi-Fi or Ethernet' }))));
      return;
    }
    var primary = addrs[0];
    add(box, h('div', { class: 'connect-top' },
      h('div', { class: 'qr' }, h('img', { src: '/api/qr?text=' + encodeURIComponent(primary.url), alt: 'QR code' })),
      h('div', { class: 'addr-info' },
        h('div', { class: 'addr-lbl', text: 'Tablet / Phone Address' }),
        h('div', { class: 'addr-url', text: primary.url }),
        h('div', { class: 'chips' },
          h('button', { type: 'button', class: 'btn primary sm', text: 'Copy address', onclick: function () { copyText(primary.url); } }),
          h('button', { type: 'button', class: 'btn sm', text: '↗ Open Deck', onclick: function () { openExternal(''); } })))));

    if (addrs.length > 1) {
      var alts = h('div', { class: 'alt-list' });
      addrs.slice(1).forEach(function (a) {
        add(alts, h('div', { class: 'alt-row' },
          h('div', { class: 'at' }, a.url, h('span', { text: a.name })),
          h('button', { type: 'button', class: 'btn sm', text: 'Copy', onclick: function () { copyText(a.url); } })));
      });
      add(box, alts);
    }
  }

  function renderSystem() {
    var box = $('#box-sys'), u = state.update || {};
    box.innerHTML = '';

    var updBusy = u.state === 'downloading' || u.state === 'verifying' || u.state === 'installing';
    var updLabel = u.state === 'available' && u.latest ? ('Update to v' + u.latest)
      : (updBusy ? (u.state === 'downloading' && u.progress ? ('Downloading ' + u.progress + '%…') : 'Updating…') : 'Check');
    var updSub = u.state === 'available' && u.latest ? ('v' + u.latest + ' is ready to install')
      : (u.msg || 'Up to date');

    var leftCol = h('div', { class: 'sys-col' },
      h('div', { class: 'srow' },
        h('div', { class: 'lbl' }, h('b', { text: 'Start with Windows' }), h('span', { text: 'Run quietly in the tray when you sign in' })),
        h('button', {
          type: 'button',
          class: 'sw' + (state.startup ? ' on' : ''),
          'aria-label': 'Start with Windows',
          onclick: function () {
            var want = !state.startup;
            api('POST', 'setup/startup', { on: want }).then(function (r) {
              state.startup = !!r.startup;
              renderSystem();
              toast(state.startup ? 'TapDeck will start when you sign in' : "Won't start with Windows");
            }, function (e) { toast(e.message, true); });
          }
        })),
      h('div', { class: 'srow' },
        h('div', { class: 'lbl' }, h('b', { text: 'Software updates' }), h('span', { text: updSub })),
        h('button', {
          type: 'button',
          class: 'btn sm' + (u.state === 'available' ? ' primary' : ''),
          style: 'margin:0',
          disabled: updBusy,
          text: updLabel,
          onclick: function () { triggerUpdate(u); }
        })));

    var rightCol = state.local ? h('div', { class: 'sys-col right-col' },
      h('div', { class: 'sub-group' },
        h('div', { class: 'sub-lbl', text: 'Folders & Log' }),
        h('div', { class: 'chips' },
          h('button', { type: 'button', class: 'btn sm', text: 'Data folder', onclick: function () { api('POST', 'launcher/data').then(null, function (e) { toast(e.message, true); }); } }),
          state.mic && state.mic.available ? h('button', { type: 'button', class: 'btn sm', text: 'Sounds folder', onclick: function () { api('POST', 'sounds/folder').then(null, function (e) { toast(e.message, true); }); } }) : null,
          h('button', { type: 'button', class: 'btn sm', text: 'View log', onclick: function () { api('POST', 'launcher/log').then(null, function (e) { toast(e.message, true); }); } }))),
      h('div', { class: 'sub-group' },
        h('div', { class: 'sub-lbl', text: 'Service' }),
        h('div', { class: 'chips' },
          h('button', { type: 'button', class: 'btn sm', text: 'Restart TapDeck', onclick: function () {
            api('POST', 'launcher/restart').then(function (r) { toast(r.msg || 'Restarting TapDeck…'); }, function (e) { toast(e.message, true); });
          } }),
          h('button', { type: 'button', class: 'btn sm danger', text: 'Quit TapDeck', onclick: function () {
            if (!confirm('Quit TapDeck completely? Your tablet deck and TapDeck Mic will stop until you open TapDeck again.')) return;
            api('POST', 'launcher/quit').then(function () { toast('Closing TapDeck…'); }, function (e) { toast(e.message, true); });
          } })))) : null;

    add(box, h('div', { class: 'sys-split' }, leftCol, rightCol));
    $('#foot-tip').textContent = state.local ? 'Closing this window keeps TapDeck running quietly in your system tray.' : '';
  }

  // A box is only drawn again when what it shows changed: a button replaced mid-click would lose the click.
  var drawn = {};
  function draw(name, shows, fn) {
    var key = JSON.stringify(shows);
    if (drawn[name] === key) return;
    drawn[name] = key;
    fn();
  }
  function renderAll() {
    if (!state) return;
    renderNav();
    draw('mic', state.mic, renderMic);
    draw('tablet', [state.addresses, state.port], renderTablet);
    draw('system', [state.update, state.startup, state.local, state.mic && state.mic.available], renderSystem);
    var u = state.update;
    if (u && (u.state === 'downloading' || u.state === 'verifying' || u.state === 'installing') && !updPoll) {
      pollUpdate(u.current);
    }
  }

  function load() {
    return api('GET', 'launcher', null, 6000).then(function (r) {
      state = r;
      renderAll();
    }, function (e) {
      $('#srv-dot').className = 'sdot off';
      $('#srv-dot').title = 'TapDeck server offline';
      if (!state) {
        $('#box-mic').textContent = e.message;
      }
    });
  }

  // Initial tab: hash (#setup / #mixer / #deck / #home) overrides saved tab
  var hashTab = (location.hash || '').replace(/^#/, '').toLowerCase();
  var initTab = 'home';
  if (['home', 'mixer', 'deck', 'setup'].indexOf(hashTab) >= 0) {
    initTab = hashTab;
  } else {
    try { initTab = localStorage.getItem(TAB_STORE) || 'home'; } catch (e) { initTab = 'home'; }
  }
  switchTab(initTab, !hashTab);
  load();
  setInterval(function () { if (!document.hidden) load(); }, 4000);
})();

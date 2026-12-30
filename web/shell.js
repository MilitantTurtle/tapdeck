/* TapDeck shell (loaded fresh by index.html). Plain ES5 for iOS 12.

   The shell never navigates; the deck (app.html) runs in a frame and talks to it with postMessage.
   - Served by the PC: the deck comes from the same server. New versions just reload the frame.
   - Hosted on Home Assistant (/local/tapdeck/ with shell-config.js setting TD_SHELL.pc): the full deck is
     loaded from the PC. If the PC doesn't answer, the shell switches to the Home Assistant-only deck
     (app.html?mode=ha, from HA), which uses the layout and token the PC deck handed over, and switches
     back once the PC is reachable again.
*/
(function () {
  var C = window.TD_SHELL || {};
  var HOST = String(location.hostname || '').toLowerCase();
  var PC_RAW = (C.pcByHost && C.pcByHost[HOST]) || C.pc || '';
  var PC = String(PC_RAW).replace(/\/+$/, '');               // '' = this server is the PC
  var SELF = location.protocol + '//' + location.host;
  var PC_ORIGIN = PC ? originOf(PC) : SELF;
  var SA = window.navigator.standalone ? '1' : '0';
  var PWA = (window.matchMedia && (window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: fullscreen)').matches)) ? '1' : '0';
  var msg = document.getElementById('msg'), frame = null, current = null, ready = false, timer = null;

  function originOf(u) { var m = /^(https?:\/\/[^\/]+)/i.exec(u); return m ? m[1].toLowerCase() : ''; }
  function store(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } }
  function read(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function canFallback() { return !!PC && !!read('td-layout'); }

  var wantTour = /[?&]tour=1\b/.test(location.search);
  function deckUrl(which) {
    var q = '?sa=' + SA + '&pwa=' + PWA + '&shell=' + encodeURIComponent(SELF) + '&t=' + Date.now();
    if (wantTour && which !== 'ha') { q += '&tour=1'; wantTour = false; }
    if (which === 'ha') return 'app.html' + q + '&mode=ha';
    var h = '';
    if (PC) {
      var tok = read('td-auth');
      if (tok) h = '#td-auth=' + encodeURIComponent(tok);
    }
    return (PC ? PC + '/' : '') + 'app.html' + q + h;
  }
  // a fresh frame each time: one stuck on an error page won't always navigate again
  function show(which) {
    current = which;
    ready = false;
    var f = document.createElement('iframe');
    f.id = 'deck';
    f.title = 'TapDeck';
    f.setAttribute('scrolling', 'no');
    f.setAttribute('allow', 'fullscreen');
    f.setAttribute('allowfullscreen', '');
    f.src = deckUrl(which);
    if (frame) frame.parentNode.replaceChild(f, frame);
    else document.body.insertBefore(f, document.body.firstChild);
    frame = f;
    watch();
  }
  // the deck says "ready" once it has its layout; if it doesn't, fall back or show the message
  function watch() {
    clearTimeout(timer);
    timer = setTimeout(function () {
      if (ready) return;
      if (current === 'pc' && canFallback()) { show('ha'); return; }
      msg.style.display = 'block';
    }, 8000);
  }
  function probePc(cb) {
    var img = new Image(), done = false;
    function end(ok) { if (!done) { done = true; clearTimeout(t); cb(ok); } }
    var t = setTimeout(function () { end(false); }, 4000);
    img.onload = function () { end(true); };
    img.onerror = function () { end(false); };
    img.src = PC + '/icon-180.png?t=' + Date.now();
  }
  function toDeck(m) { try { frame.contentWindow.postMessage(JSON.stringify(m), current === 'ha' ? SELF : PC_ORIGIN); } catch (e) { /* gone */ } }

  window.addEventListener('message', function (e) {
    var d;
    try { d = typeof e.data === 'string' ? JSON.parse(e.data) : e.data; } catch (x) { return; }
    if (!d || !d.td) return;
    var origin = String(e.origin).toLowerCase(), fromPc = origin === PC_ORIGIN, fromSelf = origin === SELF.toLowerCase();
    if (!fromPc && !fromSelf) return;
    if (d.td === 'ready') { ready = true; clearTimeout(timer); msg.style.display = 'none'; }
    else if (d.td === 'reloading') { ready = false; watch(); }
    else if (d.td === 'bg' && d.color) {
      document.body.style.background = d.color;
      var tc = document.querySelector('meta[name="theme-color"]');
      if (tc) tc.setAttribute('content', d.color);
    }
    else if (d.td === 'offline' && current === 'pc' && canFallback()) show('ha');
    else if (PC && fromPc && d.td === 'lang' && /^(en|de)$/.test(d.lang)) store('td-lang', d.lang); // for the PC-off deck
    else if (PC && fromPc && d.td === 'auth' && typeof d.token === 'string') {
      if (d.token) store('td-auth', d.token);
      else { try { localStorage.removeItem('td-auth'); } catch (x) { /* private mode */ } }
    }
    // only the PC's deck may hand over the layout and the Home Assistant token
    else if (PC && fromPc && d.td === 'layout' && d.cfg) {
      store('td-layout', JSON.stringify(d.cfg));
      if (d.blocklist) store('td-block', JSON.stringify(d.blocklist));
    } else if (PC && fromPc && d.td === 'ha' && d.token) {
      store('td-ha', JSON.stringify({ token: d.token, blocklist: d.blocklist || [] }));
      toDeck({ td: 'ha-saved' });
    } else if (PC && fromPc && d.td === 'ha-status') {
      toDeck({ td: 'ha-status', saved: !!read('td-ha'), layout: !!read('td-layout') });
    } else if (PC && fromPc && d.td === 'ha-forget') {
      try { localStorage.removeItem('td-ha'); } catch (x) { /* private mode */ }
      toDeck({ td: 'ha-status', saved: false, layout: !!read('td-layout') });
    }
  });

  setInterval(function () {
    // on the Home Assistant-only deck: go back to the full deck once the PC answers
    if (PC && current === 'ha') { probePc(function (up) { if (up && current === 'ha') show('pc'); }); return; }
    if (!ready && msg.style.display === 'block') { msg.style.display = 'none'; show('pc'); }
  }, 10000);

  if (PC) probePc(function (up) { show(up || !canFallback() ? 'pc' : 'ha'); });
  else show('pc');
})();

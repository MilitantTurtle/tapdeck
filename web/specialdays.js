/* When each special day falls. Shared by the deck (app.js) and the setup wizard (setup.js); the screens are in days.html.
   What people picked is kept with their pages, in config.json: days = { on: ['halloween', ...], country: 'GB', names: { mother: 'Mum' } }.
   Nothing opens by itself unless it was picked. */
(function () {
  'use strict';
  function sunday(y, m, n) { // the nth Sunday of a month (1-12); n = -1 is the last one
    if (n < 0) { var e = new Date(y, m, 0); return new Date(y, m - 1, e.getDate() - e.getDay()); }
    var first = new Date(y, m - 1, 1).getDay();
    return new Date(y, m - 1, 1 + (7 - first) % 7 + (n - 1) * 7);
  }
  function easter(y) { // Western Easter Sunday (Gregorian calendar)
    var a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
    var h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), n = h + l - 7 * m + 114;
    return new Date(y, Math.floor(n / 31) - 1, n % 31 + 1);
  }
  function fromEaster(y, days) { var d = easter(y); return new Date(y, d.getMonth(), d.getDate() + days); }

  // Mother's Day and Father's Day by country: [code, name, mother, father]. Rules: [month, nth Sunday], 'M-D', or E and days from Easter
  var COUNTRIES = [
    ['AU', 'Australia', [5, 2], [9, 1]], ['AT', 'Austria', [5, 2], [6, 2]], ['BE', 'Belgium', [5, 2], [6, 2]], ['BR', 'Brazil', [5, 2], [8, 2]],
    ['CA', 'Canada', [5, 2], [6, 3]], ['DK', 'Denmark', [5, 2], '6-5'], ['FI', 'Finland', [5, 2], [11, 2]], ['FR', 'France', 'FR', [6, 3]],
    ['DE', 'Germany', [5, 2], 'E39'], ['IS', 'Iceland', [5, 2], [11, 2]], ['IN', 'India', [5, 2], [6, 3]], ['IE', 'Ireland', 'E-21', [6, 3]],
    ['IT', 'Italy', [5, 2], '3-19'], ['JP', 'Japan', [5, 2], [6, 3]], ['MX', 'Mexico', '5-10', [6, 3]], ['NL', 'Netherlands', [5, 2], [6, 3]],
    ['NZ', 'New Zealand', [5, 2], [9, 1]], ['NO', 'Norway', [2, 2], [11, 2]], ['PL', 'Poland', '5-26', '6-23'], ['PT', 'Portugal', [5, 1], '3-19'],
    ['ZA', 'South Africa', [5, 2], [6, 3]], ['ES', 'Spain', [5, 1], '3-19'], ['SE', 'Sweden', [5, -1], [11, 2]], ['CH', 'Switzerland', [5, 2], [6, 1]],
    ['GB', 'United Kingdom', 'E-21', [6, 3]], ['US', 'United States', [5, 2], [6, 3]], ['', 'Somewhere else', [5, 2], [6, 3]]
  ];
  function family(y, code, which) {
    var c = COUNTRIES.filter(function (x) { return x[0] === (code || ''); })[0] || COUNTRIES[COUNTRIES.length - 1], r = c[which], d, md;
    if (r === 'FR') { d = sunday(y, 5, -1); return +d === +fromEaster(y, 49) ? new Date(y, 5, 7 - (31 - d.getDate())) : d; } // a week later when it meets Whit Sunday
    if (typeof r !== 'string') return sunday(y, r[0], r[1]);
    if (r.charAt(0) === 'E') return fromEaster(y, +r.slice(1));
    md = r.split('-');
    return new Date(y, md[0] - 1, +md[1]);
  }
  function fixed(m, d) { return function (y) { return new Date(y, m - 1, d); }; }

  // hours = how long it lasts from midnight at the start of the day (April Fools' ends at noon, New Year's Eve runs through New Year's Day)
  var LIST = [
    { id: 'pancake', name: 'Pancake Day', icon: 'pancake', color: '#25434b', on: function (y) { return fromEaster(y, -47); } },
    { id: 'valentine', name: 'Valentine\'s Day', icon: 'heart', color: '#2a0f33', on: fixed(2, 14) },
    { id: 'mother', name: 'Mother\'s Day', icon: 'flower', color: '#26384a', card: 'Mum', on: function (y, c) { return family(y, c, 2); } },
    { id: 'patrick', name: 'St Patrick\'s Day', icon: 'clover', color: '#1d5f78', on: fixed(3, 17) },
    { id: 'fools', name: 'April Fools\' Day', icon: 'sparkle', color: '', hours: 12, note: 'A harmless trick, until someone taps the screen. Ends at noon.', on: fixed(4, 1) },
    { id: 'easter', name: 'Easter', icon: 'egg', color: '#4a93b8', on: easter },
    { id: 'may4', name: 'Star Wars Day', icon: 'star', color: '#02030a', on: fixed(5, 4) },
    { id: 'father', name: 'Father\'s Day', icon: 'fish', color: '#2b1f4a', card: 'Dad', on: function (y, c) { return family(y, c, 3); } },
    { id: 'halloween', name: 'Halloween', icon: 'pumpkin', color: '#0d0820', on: fixed(10, 31) },
    { id: 'bonfire', name: 'Bonfire Night', icon: 'flame', color: '#050817', on: fixed(11, 5) },
    { id: 'newyear', name: 'New Year\'s Eve', icon: 'firework', color: '#070b1f', hours: 48, on: fixed(12, 31) }
  ];

  function chosen(days, id) { return !!(days && Array.isArray(days.on) && days.on.indexOf(id) >= 0); }
  function span(day, year, country) {
    var a = day.on(year, country), h = day.hours || 24;
    return [a, new Date(a.getFullYear(), a.getMonth(), a.getDate() + Math.floor(h / 24), h % 24)];
  }
  window.TD_DAYS = {
    list: LIST,
    countries: COUNTRIES.map(function (c) { return [c[0], c[1]]; }),
    get: function (id) { return LIST.filter(function (d) { return d.id === id; })[0]; },
    chosen: chosen,
    // the picked days going on at this moment: [{ day, year }]
    active: function (now, days) {
      var out = [];
      LIST.forEach(function (d) {
        if (!chosen(days, d.id)) return;
        [now.getFullYear() - 1, now.getFullYear()].forEach(function (y) {
          var s = span(d, y, days.country);
          if (now >= s[0] && now < s[1]) out.push({ day: d, year: y });
        });
      });
      return out;
    },
    // when it's on now or next
    next: function (id, now, country) {
      var d = this.get(id), y = now.getFullYear() - 1, s;
      for (;; y++) { s = span(d, y, country); if (now < s[1]) return s[0]; }
    },
    // A first guess at the country from this device's time zone; '' when it doesn't tell
    guess: function () {
      var z = '', city, map = {
        London: 'GB', Belfast: 'GB', Jersey: 'GB', Guernsey: 'GB', Isle_of_Man: 'GB', Dublin: 'IE', Vienna: 'AT', Brussels: 'BE', Copenhagen: 'DK', Helsinki: 'FI', Mariehamn: 'FI', Paris: 'FR',
        Berlin: 'DE', Busingen: 'DE', Reykjavik: 'IS', Calcutta: 'IN', Kolkata: 'IN', Rome: 'IT', Tokyo: 'JP', Amsterdam: 'NL', Auckland: 'NZ', Chatham: 'NZ', Oslo: 'NO', Warsaw: 'PL', Lisbon: 'PT', Madeira: 'PT', Azores: 'PT',
        Johannesburg: 'ZA', Madrid: 'ES', Ceuta: 'ES', Canary: 'ES', Stockholm: 'SE', Zurich: 'CH',
        Sao_Paulo: 'BR', Bahia: 'BR', Fortaleza: 'BR', Recife: 'BR', Manaus: 'BR', Belem: 'BR', Cuiaba: 'BR', Maceio: 'BR', Porto_Velho: 'BR', Rio_Branco: 'BR', Campo_Grande: 'BR',
        Mexico_City: 'MX', Tijuana: 'MX', Monterrey: 'MX', Cancun: 'MX', Merida: 'MX', Chihuahua: 'MX', Hermosillo: 'MX', Mazatlan: 'MX',
        Toronto: 'CA', Montreal: 'CA', Vancouver: 'CA', Edmonton: 'CA', Winnipeg: 'CA', Halifax: 'CA', St_Johns: 'CA', Regina: 'CA', Moncton: 'CA', Whitehorse: 'CA', Yellowknife: 'CA', Iqaluit: 'CA', Glace_Bay: 'CA',
        New_York: 'US', Chicago: 'US', Denver: 'US', Los_Angeles: 'US', Phoenix: 'US', Anchorage: 'US', Honolulu: 'US', Detroit: 'US', Boise: 'US', Juneau: 'US', Indianapolis: 'US', Louisville: 'US' };
      try { z = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { /* no time zone names */ }
      if (/^Australia\//.test(z)) return 'AU';
      if (/^America\/(Indiana|Kentucky|North_Dakota)\//.test(z)) return 'US';
      city = z.split('/').pop();
      return map[city] || '';
    }
  };
})();

(function(){
'use strict';

/* ---------- 1. SETTINGS ---------- */
var R = Math.PI / 180;
var MINZ = 1.15, MAXZ = 8, DEFZ = 4.3, REVEALZ = 1.4, MAXTILT = 1.55, MAXDPR = 1.5, MARKER = 0.8;
// Day / night shading and sun glow
var NIGHT    = 0.25;          // night-side brightness (1 = no shading)
var SUN_LON  = null;         // null = real UTC time of day; or fixed longitude, e.g. 0
var SUNDIST  = 500;           // sun distance from globe centre
var SUNSIZE  = 100.0;          // sun glow apparent size
var SUNFADE  = 0.0;          // fade zone width at frame edge (0-1; higher = starts fading sooner)
var SUNVIS   = 0.8;          // fraction of the sprite that is visibly bright (the outer part is nearly transparent)

// Stars (stars.js). They sit on the celestial sphere in the globe's own frame, so they turn with the globe
// and stay in the right place relative to the sun.
var STAR_RADIUS = 500;       // distance from globe centre. Far away, so zooming barely shifts them. Must be below the camera's far plane (CAM_FAR)
var STAR_MAGLIM = 6.0;       // show stars at least this bright (stars.js holds everything down to 6.0; a lower number shows fewer stars)
var STAR_MIN_PX = 3.0;       // size of the faintest stars in CSS pixels (much smaller and they flicker while the globe is dragged)
var STAR_MAX_PX = 12.0;       // size cap for the brightest stars
var STAR_GROW   = 0.6;       // extra size per magnitude brighter than 6
var STAR_FAINT  = 0.40;      // brightness of a magnitude-6 star (0-1)
var STAR_STEP   = 0.18;      // extra brightness per magnitude brighter (full brightness at about magnitude 2.7)
var STAR_BRIGHT = 1.0;       // overall brightness multiplier
var STAR_COLOR  = 0.5;       // 0 = all stars white, 1 = full star colours
var CAM_FAR     = 1000;      // camera far plane

// City lights on the night side: NASA Black Marble image (same equirectangular projection as the day textures)
var NIGHT_TEXTURE = 'assets/textures/earth_night_4k.avif';   // if the file is missing there are simply no lights
var LIGHTS = 1.0;            // brightness of the lights (raise for stronger glow, 0 = none)
var NIGHT_BLACK = 0.07;      // ignore night-image pixels darker than this (0-1), so a not-quite-black ocean (e.g. #04060f) adds no tint

// Atmosphere glow
var GLOWR    = 1.3;          // how far the glow can reach (1 = globe surface)
var LINEW    = 0.012;        // thickness of the thin limb line
var SKYW     = 0.05;         // softness of the wider halo
var LINESTR  = 0.9;          // brightness of the limb line
var SKYSTR   = 0.3;          // brightness of the wide halo
var SUNSTR   = 2.0;          // extra brightness near the sun
var SUNREACH = 60;           // how tightly the sun's influence is focused (higher = tighter)
var COL_LINE = 0x9fd0ff, COL_SKY = 0x4f8fd0, COL_SUN = 0xffa040;
var NIGHTGLOW = 0.04;        // limb glow brightness on the side facing away from the sun (0 = none, 1 = same as day side)
var FIT = 0.7, TANH = Math.tan(17.5 * R);
var TEXTURE_SRC = 'earth.avif', THREE_SRC = 'js/three.min.js'; // Remove earth.avif fallback, not needed anymore
var TEXTURE_MONTHLY = true;
var TEXMONTH_KEY = 'jordglobsquiz.texturmanad.v1';   // month of the texture last loaded in full (that file is in the browser cache)
var DETAIL_NOTE_DELAY = 700;                          // ms before "Laddar mer detalj..." appears (so fast loads never flash it)
var TEXTURE_DIR = 'assets/textures/';
var PREVIEW_TEXTURE = TEXTURE_DIR + 'earth_preview.avif';   // small image shown while the full texture loads
var COL_GUESS = 0xd1432b, COL_TRUTH = 0x1c8a5a, COL_ARC = 0xffd24a;

// Scoring
var CORRECT_KM = 100;        // within this distance counts as correct
var ZERO_KM   = 4000;        // distance at which a round's accuracy reaches 0%
// Per-round accuracy = 100% at 0 km, falling linearly to 0% at ZERO_KM.

// Menu / game length
var QUICK_ROUNDS = 10;       // questions per round

// Spaced repetition
// Each city has a "stability": the number of days until the chance of remembering it has dropped to 50 %.
// The chance right now is  0.5 ^ (days since last seen / stability), computed when needed, never stored.
var STORE_KEY = 'jordglobsquiz.framsteg.v2';   // new key: the data has a different shape from v1
var MS_PER_DAY = 86400000;
var MIN_STABILITY = 1;       // days, floor after a wrong answer
var MAX_STABILITY = 365;     // days, cap
var LAPSE_FACTOR = 0.5;      // a wrong answer multiplies stability by this
var GAIN = 3.0;              // largest stability increase for a correct answer (placing a pin = production)
var ALMOST_GAIN = 1.2;       // increase for a near miss
var MIN_GAIN = 0.10;         // a correct answer always raises stability by at least this fraction (10 %), even if the city was
                             // answered a moment ago (recall 100 %), so that cramming is not completely pointless
var LOG_SPACING = true;      // print one line per answer in the console showing how the spacing model reacted
var FIRST_STABILITY = 3;     // first meeting with a city: correct
var FIRST_ALMOST = 1.2;      // first meeting with a city: near miss
var ALMOST_KM = 500;         // closer than this (but not within CORRECT_KM) counts as a near miss
// Selection weights: a weighted draw where cities that are due for repetition weigh by far the most,
// new cities a little, and cities that are known well very little (especially if already answered today)
var RECALL_HIGH = 0.85;      // above this chance of remembering, a city counts as "known right now"
var RECALL_AFTER_LAPSE = 0.5; // a city last answered wrongly is held at or below this until answered correctly again
var DUE_WEIGHT = 10;         // due for repetition (recall below RECALL_HIGH), times 1-2 depending on how forgotten it is
var NEW_WEIGHT = 1;          // cities never seen
var WEIGHT_FLOOR = 0.02;     // cities that are known: floor + (1 - recall)^2
var SEEN_TODAY_FACTOR = 0.1; // known cities answered today are rarely drawn again
// Mastery: a city counts as fully mastered at this many days of stability (logarithmic scale)
var MASTERY_TARGET_DAYS = 30;
// Displayed mastery of a city = (stability mastery) x min(1, MASTERY_RECALL_BASE + chance of remembering right now).
// While the chance of remembering is above 1 - MASTERY_RECALL_BASE (50 %) nothing changes; after that, mastery fades
// with time, down to MASTERY_RECALL_BASE of its stability-based value if the city is never practised again.
var MASTERY_RECALL_BASE = 0.5;
// Gold star: a category counts as fully mastered (shown as 100 % with a star) when the average mastery is at least
// MASTER_AVG and no single city is below MASTER_MIN. Below that, the displayed percentage never goes above 99.
// (0.60 is a stability of about 8 days)
var MASTER_AVG = 0.95;
var MASTER_MIN = 0.60;
// Results screen info icon: shown only when every city in the pool was saturated when the round started, i.e. the
// spacing-based gain of a correct answer right now (before the MIN_GAIN floor) is below this fraction (0.10 = 10 %).
var SATURATED_GAIN = 0.10;
var SATURATED_RECALL = 0.85; // results tip: shown when every answer in the round had at least this chance of being remembered
// Sun (day/night shading) toggle, remembered between visits. The sun is ON the first time.
var SUN_KEY = 'jordglobsquiz.sol.v1';
// Sounds
var SOUND_DIR = 'assets/sounds/';
var SOUND_KEY = 'jordglobsquiz.ljud.v1';
// After each answer: correct / wrong. Results screen: success if every answer was right, otherwise verycorrect.
var SOUND_FILES = { correct: 'sci_fi_select.mp3', wrong: 'sci_fi_cancel.mp3',
                    verycorrect: 'sci_fi_select_big.mp3', success: 'success.mp3' };
// Difficulty levels. A city is included if its svårighet (0..1 in platser.js) is <= the level's max.
// Levels are cumulative: "Medel" includes the easy cities too, "Svårt" includes everything.
var LEVELS = [
  { name:'Lätt',  max:0.30, desc:'Bara de mest kända städerna',   descLand:'Bara de mest kända länderna' },
  { name:'Medel', max:0.70, desc:'Kända och medelsvåra städer',   descLand:'Kända och medelsvåra länder' },
  { name:'Svårt', max:1.00, desc:'Alla städer, även de svåraste', descLand:'Alla länder, även de svåraste' }
];
var DEFAULT_LEVEL = 0;       // index in LEVELS used the first time (0 = Lätt, 1 = Medel, 2 = Svårt = all cities)
var DIFFICULTY_FIELD = 'svårighet';
var DEFAULT_DIFFICULTY = 1;  // used for cities that have no svårighet value (1 = only shown on "Svårt")
var LEVEL_KEY = 'jordglobsquiz.niva.v1';
var CONTINENT_FIELD = 'världsdel';
var DEFAULT_CONTINENTS = ['Europa'];   // checked the first time; categories are listed alphabetically
// Bars on a category card: one bar for each limit that the average chance of remembering has reached.
// Never-seen items count as 0. An item last answered wrongly counts as at most RECALL_AFTER_LAPSE (0.5).
var RECALL_BARS = [0.45, 0.65, 0.85];
// Other cities than capitals (for the future). A city in platser.js can have  typ: 'stad'  (or any value other than CAPITAL_VALUE);
// cities WITHOUT a typ field count as capitals, so the current data needs no changes. They are only played when the
// "Andra städer" switch on the start page is on.
var TYPE_FIELD = 'typ';
var CAPITAL_VALUE = 'huvudstad';
var OTHERS_KEY = 'jordglobsquiz.andrastader.v1';
var SHOW_OTHERS_SWITCH = false;   // false = the "Andra städer" switch is hidden and only capitals are played. Set to true when other cities are added.
var THEME_KEY = 'jordglobsquiz.tema.v1';   // start page theme: 'dark' | 'light' (not set = DEFAULT_THEME)
var DEFAULT_THEME = 'dark';

// Game type, chosen on the start page like the difficulty. 'stad' = place a pin on the capital,
// 'land' = the globe highlights a country and the player picks its name among CHOICES alternatives.
var GAME_TYPES = [
  { id:'land', name:'Länder',      desc:'Känn igen det markerade landet' },
  { id:'stad', name:'Städer', desc:'Sätt en nål på platsen' }
];
var DEFAULT_TYPE = 'land';   // first visit: the country game
var GAME_TYPE_KEY = 'jordglobsquiz.spellage.v1';
// Country shapes: Natural Earth GeoJSON in the same folder. A capital in platser.js is matched to a country by its
// land field, compared (case-insensitive) with NAME_SV, then NAME, ADMIN and NAME_LONG. Countries that cannot be
// matched are listed in the console; add them here as  'name in platser.js': 'name in the GeoJSON'.
var COUNTRIES_SRC = 'js/ne_50m_admin_0_countries.json';
var COUNTRY_ALIASES = { 'Cypern': 'Cyprus' };
// Extra categories next to the continents (country game only). Their items come from a GeoJSON file, one feature per item.
var US_STATES_SRC = 'js/us_states.geojson';   // properties: iso_3166_2, name_sv, name_en (an optional 'svårighet' property overrides the levels below)
var STATES_CATEGORY = 'USA:s delstater';
var FI_REGIONS_SRC = 'js/fi_landskap.geojson';
var FI_CATEGORY = 'Finlands landskap';
var MARINE_SRC = 'js/oceans-seas.geo.json';
var SEA_CATEGORY = 'Vattenområden';
var SEA_HIGHLIGHT_COLOR = '#4db8ff';   // highlight and arrow for seas and oceans
var TAG_MOBILE_PX = 600, TAG_SCALE_MOBILE = 0.9;   // screens narrower than this use the smaller scale
var TAG_SCALE_DESKTOP = 1.3;   // size of the floating name and flag (1 = as in the stylesheet)
var FI_ZOOM = 1.4;   // camera distance for a region (smaller = closer, at least MINZ)
// ---- Category registry (country game) ----
// Everything the country game needs to know about a kind of item is described here, once. The loader, the
// question text, the answer alternatives, the highlight colour, the flag and the unit words all read these objects,
// so a new category is ONE new entry in REGION_CATEGORIES (plus its GeoJSON file). Fields:
//   name      menu name; also the value of each item's CONTINENT_FIELD and the key in OTHER_CATEGORIES
//   typ       value of item.typ and the first part of the progress key ('stat:US-CA')
//   label     name in the console loading log
//   src       GeoJSON file
//   parse     function(geojson) -> [{ id, name, geom, difficulty, question? }]; id is the second part of the progress key
//   one, many unit words;  question, hint  texts on the question screen (hint null = show the item's continent)
//   color     highlight colour (null = HIGHLIGHT_COLOR);  zoom  fixed camera distance (null = fit to the shape)
//   flags     show a flag next to the name after answering
//   list      the loaded items (filled by loadRegionCategory);  state  'loading' | 'ok' | 'error'
// The countries themselves (grouped by continent, shapes from COUNTRIES_SRC) are the one category without its own file.
var COUNTRY_CAT = { typ: 'land', one: 'land', many: 'länder', question: 'Vilket land?', hint: null, color: null, zoom: null, flags: true, list: [] };

// Difficulty from the file's own 'svårighet' property, otherwise 0.2 / 0.5 / 0.9 from two lists of codes
function tieredDifficulty(p, code, easy, medium){
  return p[DIFFICULTY_FIELD] != null ? p[DIFFICULTY_FIELD] : easy.indexOf(code) >= 0 ? 0.2 : medium.indexOf(code) >= 0 ? 0.5 : 0.9;
}

var REGION_CATEGORIES = [
  { name: STATES_CATEGORY, typ: 'stat', label: 'Delstater', src: US_STATES_SRC,
    one: 'delstat', many: 'delstater', question: 'Vilken delstat?', hint: 'USA', color: null, zoom: null, parent: ['United States of America', 'USA', 'Förenta staterna'],
    parse: function(gj){
      // US_EASY / US_MEDIUM are lists of state codes defined elsewhere (e.g. platser.js); without them every state is 0.9
      var easy = typeof US_EASY !== 'undefined' ? US_EASY : [], medium = typeof US_MEDIUM !== 'undefined' ? US_MEDIUM : [], out = [];
      (gj.features || []).forEach(function(ft){
        var p = ft.properties || {}, name = p.name_sv || p.name_en || p.name, iso = p.iso_3166_2 || name;
        if(!name || !polygonsOf(ft.geometry).length) return;
        out.push({ id: iso, name: name, geom: ft.geometry,
                   difficulty: tieredDifficulty(p, String(iso).replace(/^US-/, ''), easy, medium) });
      });
      return out;
    } },
  { name: FI_CATEGORY, typ: 'landskap', label: 'Landskap', src: FI_REGIONS_SRC,
    one: 'landskap', many: 'landskap', question: 'Vilket landskap?', hint: 'Finland', color: null, zoom: FI_ZOOM, parent: ['Finland'], parentAlso: ['Åland', 'Aland'],
    parse: function(gj){
      var easy = ['01', '02', '06', '19', '21'], medium = ['04', '09', '12', '13', '15', '17', '18'], out = [];
      (gj.features || []).forEach(function(ft){
        var p = ft.properties || {}, name = p.NAMESWE || p.NAMEFIN, code = String(p.NATCODE),
            polys = polygonsOf(ft.geometry).map(function(poly){   // the file is in metres (ETRS-TM35FIN): convert to degrees
              return poly.map(function(ring){ return ring.map(tm35ToLonLat); });
            });
        if(!name || !polys.length) return;
        out.push({ id: code, name: name, geom: { type: 'MultiPolygon', coordinates: polys, noRings: true },
                   difficulty: tieredDifficulty(p, code, easy, medium) });
      });
      return out;
    } },
  { name: SEA_CATEGORY, typ: 'hav', label: 'Hav', src: MARINE_SRC,
    one: 'hav', many: 'hav', question: 'Vilket hav?', hint: '', color: SEA_HIGHLIGHT_COLOR, zoom: null,
    parse: function(gj){
      var byName = {}, out = [];   // features with the same name are merged into one item
      (gj.features || []).forEach(function(ft){
        var p = ft.properties || {}, name = p.name_sv || p.name_en,
            polys = polygonsOf(ft.geometry).map(function(poly){ return poly.map(densify); });
        if(!name || !polys.length) return;
        var s = byName[name] || (byName[name] = { p: p, polys: [] });
        s.polys = s.polys.concat(polys);
      });
      Object.keys(byName).forEach(function(name){
        var p = byName[name].p, kind = String(p.featurecla).toLowerCase();
        out.push({ id: String(p.name_en || name), name: name,
                   geom: { type: 'MultiPolygon', coordinates: byName[name].polys, noRings: true },
                   difficulty: p[DIFFICULTY_FIELD],
                   question: kind === 'ocean' || kind === 'sea' ? 'Vilket hav?' : 'Vilket vattenområde?' });
      });
      return out;
    } }
];
REGION_CATEGORIES.forEach(function(c){ c.list = []; c.state = 'loading'; c.flags = false; });
// Every category shown under "Övrig", by menu name (the pin game adds its own just below)
var OTHER_CATEGORIES = {};
REGION_CATEGORIES.forEach(function(c){ OTHER_CATEGORIES[c.name] = c; });

// Categories for the pin game (Huvudstäder), shown under "Övrig" like the sea and region categories of the country game.
// An item in platser.js belongs to a category when its  typ  equals the category's typ. The place name goes in  stad,
// the country or area in  land,  and  svårighet  works as for the capitals. Capitals (no typ) stay in the continents.
// To add a new kind of place: add a line here, then add the places to platser.js with that typ.
var PIN_CATEGORIES = [
  { name: 'Större städer', typ: 'stad', one: 'stad', many: 'städer' }
  // , { name: 'Berg', typ: 'berg', one: 'berg', many: 'berg' }
];
PIN_CATEGORIES.forEach(function(p){ OTHER_CATEGORIES[p.name] = p; });
function pinCategoryOf(c){
  var t = c[TYPE_FIELD];
  for(var i = 0; i < PIN_CATEGORIES.length; i++) if(t === PIN_CATEGORIES[i].typ) return PIN_CATEGORIES[i];
  return null;
}
// Unit word for the results note: "städer" for capitals, the category's word when all places belong to one, otherwise "platser"
function pinUnit(pool){
  if(pool.every(isCapital)) return 'städer';
  var cats = {};
  pool.forEach(function(c){ var p = pinCategoryOf(c); cats[p ? p.name : '-'] = 1; });
  var k = Object.keys(cats);
  return k.length === 1 && k[0] !== '-' ? OTHER_CATEGORIES[k[0]].many : 'platser';
}
var CHOICES = 3;             // alternatives per question
var CHOICES_DELAY = 300;     // ms after the camera has landed before the alternatives appear (they are hidden during the flight)
var DISTRACTOR_POOL = 8;     // the wrong alternatives are drawn from this many nearest countries (nearby = harder)
// Camera flight to the next country: ease in/out, rising in an arc (zoomed out mid-way) like Google Earth
var FLY_MS_BASE = 1800;      // duration = base + per-radian x distance, kept between MIN and MAX
var FLY_MS_PER_RAD = 900;
var FLY_MS_MIN = 1500, FLY_MS_MAX = 2700;
var FLY_ACCEL = 0.35;        // share of the flight spent speeding up; the rest is a long, soft braking
var FLY_SOFT = 4;            // softness of the braking (2 = plain, higher = longer gentle glide at the end)
var FLY_ARC = 1.4;           // how far the camera rises mid-way per radian of distance (capped near the default zoom)
var FLY_ARC_FROM = 0.08, FLY_ARC_FULL = 0.45;   // radians (~500 and ~2900 km): no arc below FROM, growing to full at FULL.
                             // Short hops then only zoom as much as the next country's size needs.
var COUNTRY_MIN_Z = 2.05;     // closest zoom for a country question (small countries keep their surroundings)
var COUNTRY_ZOOM_OUT = 1.65;  // how much room around a country (1 = the country fills the view, higher = more surroundings)
var HIGHLIGHT_RES = 2048;    // width of the highlight texture in pixels (height is half)
var HIGHLIGHT_COLOR = '#8cff9e';   // light green (also used for the arrow that points back to the country)
var PARENT_STR = 0.08;       // colour fill over the whole parent country around a subregion (0 = none)
var PARENT_LIT = 0.5;        // how much of the outside-dimming is lifted over the parent country (0 = none, 1 = all)
var PARENT_BORDER_OPACITY = 0.3;   // opacity of the parent country's border line
var HIGHLIGHT_STR = 0.3;     // strength of the colour fill inside the country (0 = border only)
var DIM_OUTSIDE = 0.8;       // brightness of everything outside the country while it is shown (1 = no dimming)

var BORDER_R = 1.0015;       // border height above the surface (1 = surface)
var MATCH_KM = 60;           // a capital that lies just outside every country shape (coast, small islands) is matched to the nearest shape within this distance
var NEXT_DELAY_OK = 2000;    // country game: ms before the next question after a right answer
var NEXT_DELAY_WRONG = 3000; // ... and after a wrong answer
var SMALL_COUNTRY_KM2 = 8000;  // countries with less land than this get a ring (one per group of nearby islands)
var RING_GROUP_DEG = 4;      // islands closer than this (degrees) share one ring
var RING_MIN_DEG = 0.6, RING_MARGIN_DEG = 0.35;   // smallest ring radius, and the gap between the land and the ring
var COUNTRY_DIFFICULTY_FIELD = 'landsvårighet';   // optional per-country difficulty in platser.js; without it the capital's svårighet is used

/* ---------- 2. QUESTIONS: edit platser.js, not this file ---------- */
var CITIES = window.PLATSER || [];
// Every item carries ONE progress key, set once when the item is created: 'Stockholm|Sverige' for places,
// 'land:Sverige' for countries (makeCountryItem), 'stat:US-CA' for regions (loadRegionCategory).
// A country and its capital are separate items with separate progress.
CITIES.forEach(function(c){ c.key = c.stad + '|' + c.land; });

/* ---------- 3. HELPERS ---------- */
function $(id){ return document.getElementById(id); }
function clamp(x, lo, hi){ return Math.max(lo, Math.min(hi, x)); }
function clampZ(z){ return clamp(z, MINZ, MAXZ); }
function clampTilt(x){ return clamp(x, -MAXTILT, MAXTILT); }
function wrap(x){ while(x > Math.PI) x -= 2*Math.PI; while(x < -Math.PI) x += 2*Math.PI; return x; }
function vec(lat, lon, r){
  return new THREE.Vector3(Math.cos(lat*R)*Math.cos(lon*R), Math.sin(lat*R), -Math.cos(lat*R)*Math.sin(lon*R)).multiplyScalar(r || 1);
}
function latlon(v){ v = v.clone().normalize(); return { lat: Math.asin(v.y)/R, lon: Math.atan2(-v.z, v.x)/R }; }
function hav(a, b, c, d){
  var dLat=(c-a)*R, dLon=(d-b)*R,
      h=Math.sin(dLat/2)*Math.sin(dLat/2)+Math.cos(a*R)*Math.cos(c*R)*Math.sin(dLon/2)*Math.sin(dLon/2);
  return 2*6371*Math.asin(Math.sqrt(h));
}
function angleBetween(p, q){ return Math.acos(clamp(p.dot(q), -1, 1)); }
function slerp(p, q, w, t){
  return p.clone().multiplyScalar(Math.sin((1-t)*w)).add(q.clone().multiplyScalar(Math.sin(t*w))).divideScalar(Math.sin(w));
}
function rotationFor(p){ return { y: -Math.PI/2 - p.lon*R, x: clampTilt(p.lat*R) }; }
// Flight easing: quick quadratic start up to FLY_ACCEL, then a long braking curve of power FLY_SOFT.
// The two parts meet with the same speed, so there is no jolt where they join.
function smooth01(x){ x = clamp(x, 0, 1); return x*x*(3 - 2*x); }
function flyEase(t){
  var a = FLY_ACCEL, k = FLY_SOFT, B = 1/(1 + k*a/(2*(1 - a))), A = 1 - B;
  return t < a ? A*(t/a)*(t/a) : 1 - B*Math.pow((1 - t)/(1 - a), k);
}
function fitZ(th){ th = Math.max(th, 0.04); return clampZ(Math.cos(th) + Math.sin(th)/(FIT*TANH)); }
function subsolar(){
  var now = new Date(), N = (now - Date.UTC(now.getUTCFullYear(),0,1))/864e5 + 1,
      lat = -23.44*Math.cos(2*Math.PI/365*(N+10)), B = 2*Math.PI*(N-81)/364,
      eot = 9.87*Math.sin(2*B) - 7.53*Math.cos(B) - 1.5*Math.sin(B),
      h = now.getUTCHours() + now.getUTCMinutes()/60 + now.getUTCSeconds()/3600,
      lon = SUN_LON !== null ? SUN_LON : 15*(12 - h - eot/60);
  return { lat: lat, lon: ((lon+540)%360)-180 };
}
// 1x1 black texture used until (or unless) the night texture has loaded
function blackTex(){
  var t = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  t.needsUpdate = true;
  return t;
}

// Soft radial sun glow built from smooth falloffs (no gradient stops, so no visible rings)
function glowTex(){
  var N = 256, data = new Uint8Array(N * N * 4);
  for(var j = 0; j < N; j++){
    for(var i = 0; i < N; i++){
      var x = (i + .5) / N * 2 - 1, y = (j + .5) / N * 2 - 1,
          r = Math.sqrt(x * x + y * y);

      var a = 0.9 * Math.exp(-r * r / 0.004)     // bright white core
            + 0.5 * Math.exp(-r / 0.15)          // warm inner glow
            + 0.3 * Math.exp(-r / 0.4);          // wide orange halo

      var u = clamp((r - 0.6) / 0.4, 0, 1);      // window: exactly 0 at the sprite edge
      a *= 1 - u * u * (3 - 2 * u);
      a = Math.min(a, 1);

      var t = Math.exp(-r / 0.2),                // colour: white-yellow centre -> orange outside
          k = (j * N + i) * 4;
      data[k]     = 255;
      data[k + 1] = Math.round(110 + 135 * t);
      data[k + 2] = Math.round(35  + 165 * t);
      data[k + 3] = Math.round(a * 255);
    }
  }
  var tex = new THREE.DataTexture(data, N, N);   // RGBA, unsigned byte by default
  tex.magFilter = tex.minFilter = THREE.LinearFilter;   // DataTexture defaults to Nearest
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

// --- Country shapes (GeoJSON) ---
function polygonsOf(geom){
  return !geom ? [] : geom.type === 'Polygon' ? [geom.coordinates] : geom.type === 'MultiPolygon' ? geom.coordinates : [];
}
// Rough size of a ring in square degrees (enough to find a country's main land mass)
function ringArea(r){
  var a = 0;
  for(var i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] - r[i][0])*(r[j][1] + r[i][1]);
  return Math.abs(a/2)*Math.cos(r[0][1]*R);
}
// Point in polygon (lon/lat plane, even-odd rule); holes count as outside
function inRing(lon, lat, ring){
  var inside = false;
  for(var i = 0, j = ring.length - 1; i < ring.length; j = i++){
    var xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
    if((yi > lat) !== (yj > lat) && lon < (xj - xi)*(lat - yi)/(yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function inGeom(lon, lat, geom){
  return polygonsOf(geom).some(function(p){
    if(!inRing(lon, lat, p[0])) return false;
    for(var h = 1; h < p.length; h++) if(inRing(lon, lat, p[h])) return false;
    return true;
  });
}
// Border as line segments on the sphere. Long edges are split into ~1 degree pieces so they follow the curve
// instead of cutting under the surface; edges along the antimeridian (where Natural Earth cuts Russia and Fiji) are skipped.
function borderGeometry(geom){
  var pos = [];
  polygonsOf(geom).forEach(function(poly){ poly.forEach(function(ring){
    for(var i = 1; i < ring.length; i++){
      var p0 = ring[i-1], p1 = ring[i];
      if(Math.abs(Math.abs(p0[0]) - 180) < 1e-6 && Math.abs(Math.abs(p1[0]) - 180) < 1e-6) continue;
      var a = vec(p0[1], p0[0]), b = vec(p1[1], p1[0]), w = angleBetween(a, b),
          n = Math.max(1, Math.ceil(w/R)), prev = a;
      for(var k = 1; k <= n; k++){
        var q = (n === 1 || w < 1e-9) ? b : slerp(a, b, w, k/n);
        pos.push(prev.x*BORDER_R, prev.y*BORDER_R, prev.z*BORDER_R, q.x*BORDER_R, q.y*BORDER_R, q.z*BORDER_R);
        prev = q;
      }
    }
  }); });
  smallRings(geom).forEach(function(g){ ringSegments(g, pos); });
  var g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return g;
}
// Small countries: one ring per group of nearby islands, as { ctr (unit vector), rad (radians) }. Empty for larger countries.
function smallRings(geom){
  if(geom && geom.type === 'Point') return [{ ctr: vec(geom.coordinates[1], geom.coordinates[0]), rad: 1.5*RING_MIN_DEG*R }];
  var polys = polygonsOf(geom),
      km2 = polys.reduce(function(sum, p){ return sum + ringArea(p[0]); }, 0)*111.32*111.32;
  if(!polys.length || geom.noRings || km2 > SMALL_COUNTRY_KM2) return [];
  var groups = [];
  polys.forEach(function(p){
    var sum = new THREE.Vector3();
    p[0].forEach(function(q){ sum.add(vec(q[1], q[0])); });
    var c = sum.normalize(), r = p[0].reduce(function(m, q){ return Math.max(m, angleBetween(c, vec(q[1], q[0]))); }, 0),
        g = groups.filter(function(g){ return angleBetween(g.ctr, c) < RING_GROUP_DEG*R; })[0];
    if(g) g.rad = Math.max(g.rad, angleBetween(g.ctr, c) + r);
    else groups.push({ ctr: c, rad: r });
  });
  groups.forEach(function(g){ g.rad = Math.max(g.rad + RING_MARGIN_DEG*R, RING_MIN_DEG*R); });
  return groups;
}
// Circle on the sphere as line segments, appended to pos
function ringSegments(g, pos){
  var c = g.ctr, u = new THREE.Vector3(0, 1, 0).cross(c);
  if(u.length() < 1e-6) u.set(1, 0, 0);
  u.normalize();
  var v = c.clone().cross(u).normalize(), prev = null;
  for(var i = 0; i <= 64; i++){
    var t = i/64*2*Math.PI,
        q = c.clone().multiplyScalar(Math.cos(g.rad))
             .add(u.clone().multiplyScalar(Math.sin(g.rad)*Math.cos(t)))
             .add(v.clone().multiplyScalar(Math.sin(g.rad)*Math.sin(t))).multiplyScalar(BORDER_R);
    if(prev) pos.push(prev.x, prev.y, prev.z, q.x, q.y, q.z);
    prev = q;
  }
}
// Draws the highlight mask on an equirectangular canvas (x = longitude, y = latitude), the same projection the globe
// shader reads it in. Red = the country (tinted, not dimmed), green = the area inside a small country's ring (not dimmed).
// null clears it.
function drawCountry(ctx, W, H, geom, parent){
  ctx.clearRect(0, 0, W, H);
  var polys = polygonsOf(geom); if(!polys.length && !(geom && geom.type === 'Point')) return;
  var X = function(lon){ return (lon + 180)/360*W; }, Y = function(lat){ return (90 - lat)/180*H; };
  ctx.globalCompositeOperation = 'lighter'; if(parent){ ctx.beginPath(); polygonsOf(parent).forEach(function(poly){ poly.forEach(function(ring){ ring.forEach(function(p, i){ if(i) ctx.lineTo(X(p[0]), Y(p[1])); else ctx.moveTo(X(p[0]), Y(p[1])); }); ctx.closePath(); }); }); ctx.fillStyle = 'rgb(0,0,255)'; ctx.fill('evenodd'); }   // the channels add up where they overlap
  ctx.fillStyle = 'rgb(0,255,0)';
  smallRings(geom).forEach(function(g){
    var ll = latlon(g.ctr), ry = g.rad/R*H/180, rx = ry/Math.max(Math.cos(ll.lat*R), 0.05);
    [-W, 0, W].forEach(function(dx){   // also drawn one world-width to each side, for rings that cross the antimeridian
      ctx.beginPath(); ctx.ellipse(X(ll.lon) + dx, Y(ll.lat), rx, ry, 0, 0, 2*Math.PI); ctx.fill();
    });
  });
  ctx.beginPath();
  polys.forEach(function(poly){ poly.forEach(function(ring){
    ring.forEach(function(p, i){ if(i) ctx.lineTo(X(p[0]), Y(p[1])); else ctx.moveTo(X(p[0]), Y(p[1])); });
    ctx.closePath();
  }); });
  ctx.fillStyle = 'rgb(255,0,0)'; ctx.fill('evenodd');   // even-odd: lakes and enclaves (holes) stay outside
  ctx.globalCompositeOperation = 'source-over';
}

// --- Stars ---
// Right ascension of the sun right now, in degrees (the sun's place among the stars)
function sunRA(){
  var d = Date.now()/864e5 + 2440587.5 - 2451545.0,                    // days since J2000
      L = 280.460 + 0.9856474*d, g = (357.528 + 0.9856003*d)*R,
      lam = (L + 1.915*Math.sin(g) + 0.020*Math.sin(2*g))*R,           // sun's ecliptic longitude
      eps = (23.439 - 0.0000004*d)*R;
  return Math.atan2(Math.cos(eps)*Math.sin(lam), Math.cos(lam))/R;
}
// A star with right ascension ra is straight overhead at longitude ra + skyTurn(). Tied to subsolar(), so the sun
// always sits in the right constellation (also when SUN_LON is fixed).
function skyTurn(){ return subsolar().lon - sunRA(); }

// Colour from the B-V index: approximate blackbody temperature -> RGB, then blended toward white by STAR_COLOR
function starColor(bv){
  var T = 4600*(1/(0.92*bv + 1.7) + 1/(0.92*bv + 0.62)),
      t = clamp(T, 1000, 40000)/100,
      r = t <= 66 ? 255 : 329.698727446*Math.pow(t - 60, -0.1332047592),
      g = t <= 66 ? 99.4708025861*Math.log(t) - 161.1195681661 : 288.1221695283*Math.pow(t - 60, -0.0755148492),
      b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231*Math.log(t - 10) - 305.0447927307;
  return [r, g, b].map(function(x){ return 1 + (clamp(x, 0, 255)/255 - 1)*STAR_COLOR; });
}

var CONST_OPACITY = 0.18;   // faintness of the lines (0-1)

function buildConstellations(){
  var segs = [], name, i;
  for(name in window.CONSTELLATIONS) for(i = 0; i < window.CONSTELLATIONS[name].length; i++) segs.push(window.CONSTELLATIONS[name][i]);
  var pos = new Float32Array(segs.length*6);
  segs.forEach(function(s, k){
    var a = vec(s[1], s[0], STAR_RADIUS), b = vec(s[3], s[2], STAR_RADIUS);
    pos.set([a.x, a.y, a.z, b.x, b.y, b.z], k*6);
  });
  var geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  var lines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({
    color: 0x9bb8d6, transparent: true, opacity: CONST_OPACITY, depthWrite: false
  }));
  lines.frustumCulled = false;
  return lines;
}

// One Points object with every star (a single draw call). Returns null if stars.js is missing or empty.
function buildStars(pxRatio){
  var S = window.STARS, i, k = 0, n = 0;
  if(!S || S.length < 4) return null;
  for(i = 0; i < S.length; i += 4) if(S[i+2]/10 <= STAR_MAGLIM) n++;
  if(!n) return null;
  var pos = new Float32Array(n*3), col = new Float32Array(n*3), size = new Float32Array(n), alpha = new Float32Array(n);
  for(i = 0; i < S.length; i += 4){
    var m = S[i+2]/10; if(m > STAR_MAGLIM) continue;
    var v = vec(S[i+1]/100, S[i]/100, STAR_RADIUS), c = starColor(S[i+3]/10);
    pos[3*k] = v.x; pos[3*k+1] = v.y; pos[3*k+2] = v.z;
    col[3*k] = c[0]; col[3*k+1] = c[1]; col[3*k+2] = c[2];
    size[k]  = clamp(STAR_MIN_PX + (6 - m)*STAR_GROW, STAR_MIN_PX, STAR_MAX_PX);
    alpha[k] = clamp((STAR_FAINT + (6 - m)*STAR_STEP)*STAR_BRIGHT, 0, 1);
    k++;
  }
  var geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aCol',     new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aSize',    new THREE.BufferAttribute(size, 1));
  geo.setAttribute('aAlpha',   new THREE.BufferAttribute(alpha, 1));
  var pts = new THREE.Points(geo, new THREE.ShaderMaterial({
    uniforms: { pxRatio: { value: pxRatio } },
    vertexShader:
      'attribute vec3 aCol;\n' +
      'attribute float aSize;\n' +
      'attribute float aAlpha;\n' +
      'uniform float pxRatio;\n' +
      'varying vec3 vCol;\n' +
      'varying float vA;\n' +
      'void main(){\n' +
      '  vCol = aCol; vA = aAlpha;\n' +
      '  gl_PointSize = aSize * pxRatio;\n' +
      '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);\n' +
      '}',
    fragmentShader:
      'varying vec3 vCol;\n' +
      'varying float vA;\n' +
      'void main(){\n' +
      '  float d = length(gl_PointCoord - 0.5) * 2.0;\n' +               // 0 at the centre, 1 at the sprite edge
      '  if(d > 1.0) discard;\n' +
      '  float a = exp(-d * d * 3.2) * (1.0 - smoothstep(0.7, 1.0, d));\n' +   // soft round dot, exactly 0 at the edge
      '  gl_FragColor = vec4(vCol, a * vA);\n' +
      '}',
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false   // depth test stays on, so the globe hides stars behind it
  }));
  pts.frustumCulled = false;
  var sky = new THREE.Group();
  sky.rotation.y = skyTurn()*R;     // turning about the polar axis by t adds t to every longitude
  sky.add(pts);
  sky.add(buildConstellations());
  return sky;
}

// The texture of the month last loaded in full, if that is not the current month (otherwise null)
function oldMonthTexture(){
  if(!TEXTURE_MONTHLY) return null;
  var cur = ('0' + (new Date().getMonth() + 1)).slice(-2), last = null;
  try{ last = localStorage.getItem(TEXMONTH_KEY); }catch(e){}
  return last && /^\d\d$/.test(last) && last !== cur ? TEXTURE_DIR + 'earth_' + last + '.avif' : null;
}
function textureList(){
  var m = ('0' + (new Date().getMonth() + 1)).slice(-2);
  return TEXTURE_MONTHLY ? [TEXTURE_DIR + 'earth_' + m + '.avif', TEXTURE_SRC] : [TEXTURE_SRC];
}
function fullUrl(p){ try{ return new URL(p, location.href).href; }catch(e){ return p; } }

// --- Load timing: one console line per file (time since page start, size, and whether the server compresses it) ---
var LOADED_AT = {};
function kb(n){ return Math.round(n/1024).toLocaleString('sv') + ' kB'; }
function sizeNote(url, isText){
  var e = performance.getEntriesByName(fullUrl(url)).pop();
  if(!e) return '';
  var note = ' · ' + (e.transferSize ? kb(e.transferSize) + ' över nätet' : 'från cache');
  if(e.decodedBodySize) note += ', ' + kb(e.decodedBodySize) + ' uppackad';
  if(isText && e.decodedBodySize) note += e.encodedBodySize < e.decodedBodySize*0.9 ? ' (komprimerad)' : ' (OKOMPRIMERAD)';
  return note;
}
function loadLog(label, url){
  var t0 = performance.now();
  return function(){
    var t1 = performance.now();
    console.info('[laddning] ' + label + ': ' + Math.round(t1 - t0) + ' ms (start ' + Math.round(t0) + ', klar ' + Math.round(t1) +
      ' ms efter sidstart)' + sizeNote(url, /\.(json|geojson|js)$/.test(url)));
    return t1;
  };
}
// fetch + JSON.parse with timing
function timedJson(label, url, opts){
  var done = loadLog(label, url);
  return fetch(url, opts).then(function(r){ if(!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).then(function(gj){
    LOADED_AT[label] = done();
    return gj;
  });
}
function processed(label){ console.info('[laddning] ' + label + ' bearbetade: ' + Math.round(performance.now() - LOADED_AT[label]) + ' ms'); }
// Table of every file the page has fetched so far. Runs when the page has loaded; type jgqResurser() in the console to see it again.
window.jgqResurser = function(){
  console.table(performance.getEntriesByType('resource').map(function(e){
    return { fil: e.name.replace(location.origin + '/', ''), start_ms: Math.round(e.startTime), tid_ms: Math.round(e.duration),
             nät_kB: Math.round(e.transferSize/1024), uppackad_kB: Math.round(e.decodedBodySize/1024) };
  }).sort(function(a, b){ return a.start_ms - b.start_ms; }));
};
window.addEventListener('load', function(){ setTimeout(window.jgqResurser, 0); });

// Start the downloads that the first screen depends on right away, in parallel with Three.js
var PREFETCH = {};
PREFETCH.countries = timedJson('Länder', COUNTRIES_SRC, { priority: 'high' });
PREFETCH.countries.catch(function(){});   // the error is reported by loadCountries
try{ var pre = new Image(); pre.crossOrigin = 'anonymous'; pre.src = PREVIEW_TEXTURE; }catch(e){}
function shuffle(a){
  a = a.slice();
  for(var i=a.length-1; i>0; i--){ var j = Math.floor(Math.random()*(i+1)), t=a[i]; a[i]=a[j]; a[j]=t; }
  return a;
}
function accuracy(km){ return clamp(100*(1 - km/ZERO_KM), 0, 100); }
function fmt(n){ return Math.round(n).toLocaleString('sv'); }
function r1(n){ return Math.round(n*10)/10; }   // one decimal, as a number
function fmt1(n){ return n.toLocaleString('sv', { minimumFractionDigits:1, maximumFractionDigits:1 }); }   // 12,3
function esc(s){ return String(s).replace(/[&<>"]/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); }

/* ---------- 4. GLOBE ENGINE ---------- */
function createGlobe(host, onPlace){
  var G = { keep:0, raf:0, target:null, camZ:DEFZ, pts:{}, down:null, pinch:null, moved:false,
            guess:null, ans:null, locked:false, sunOn:true, pinOff:false };
  G.dragRot = null;
  var _sunPos = new THREE.Vector3(), _sunView = new THREE.Vector3();

  var ren = new THREE.WebGLRenderer({ antialias:true, alpha:true });
  ren.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAXDPR));
  var cv = ren.domElement; cv.style.opacity = 0; host.appendChild(cv);

  var sc = new THREE.Scene(), cam = new THREE.PerspectiveCamera(35, 1, 0.05, CAM_FAR);
  cam.position.z = DEFZ;

  // Country highlight: a transparent equirectangular canvas, blended over the globe in its shader
  var hiCv = document.createElement('canvas'), hiW = Math.min(HIGHLIGHT_RES, ren.capabilities.maxTextureSize);
  hiCv.width = hiW; hiCv.height = hiW/2;
  var hiCtx = hiCv.getContext('2d'), hiTex = new THREE.CanvasTexture(hiCv);
  hiTex.generateMipmaps = false; hiTex.minFilter = THREE.LinearFilter;
  var hiU = { value: hiTex }, hiOnU = { value: 0 }, hiColU = { value: new THREE.Color(HIGHLIGHT_COLOR) };

  var sunLocal = vec(subsolar().lat, subsolar().lon);
  var sunU = { value: sunLocal.clone() }, nightU = { value: NIGHT };
  var lightsU = { value: blackTex() }, lightStrU = { value: LIGHTS };
  var mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  mat.onBeforeCompile = function(sh){
    sh.uniforms.sunDir = sunU; sh.uniforms.night = nightU;
    sh.uniforms.lightsMap = lightsU; sh.uniforms.lightStr = lightStrU;
    sh.uniforms.hiMap = hiU; sh.uniforms.hiOn = hiOnU; sh.uniforms.hiCol = hiColU;
    sh.uniforms.hiStr = { value: HIGHLIGHT_STR }; sh.uniforms.parStr = { value: PARENT_STR }; sh.uniforms.parLit = { value: PARENT_LIT }; sh.uniforms.dimOut = { value: DIM_OUTSIDE };
    sh.vertexShader = sh.vertexShader
      .replace('void main() {', 'varying vec3 vObjN;\nvoid main() {')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvObjN=normalize(position);');
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {',
        'varying vec3 vObjN;\nuniform vec3 sunDir;\nuniform float night;\n' +
        'uniform sampler2D lightsMap;\nuniform float lightStr;\nuniform sampler2D hiMap;\n' +
        'uniform vec3 hiCol;\nuniform float hiStr, dimOut, hiOn, parStr, parLit;\n' +
        'void main() {')
      .replace('#include <dithering_fragment>',
        '#include <dithering_fragment>\n' +
        'vec3 n = normalize(vObjN);\n' +
        'float dayAmt = smoothstep(-0.1,0.15,dot(n,sunDir));\n' +
        'gl_FragColor.rgb *= mix(night,1.0,dayAmt);\n' +
        // lat/lon -> equirectangular UV, matching vec()
        'vec2 luv = vec2(atan(-n.z,n.x)/6.2831853+0.5, asin(clamp(n.y,-1.0,1.0))/3.1415927+0.5);\n' +
        'float dark = 1.0 - smoothstep(-0.15,0.05,dot(n,sunDir));\n' +
        'vec3 lit = max(texture2D(lightsMap,luv).rgb - vec3(' + NIGHT_BLACK.toFixed(4) + '), 0.0) / (1.0 - ' + NIGHT_BLACK.toFixed(4) + ');\n' +
        'gl_FragColor.rgb += lit * dark * lightStr;\n' +
        // country highlight on top, after the night shading, so it is visible on the night side too
        'vec4 hi = texture2D(hiMap,luv);\n' +
        'float tint = hi.r * hi.a, spot = max(hi.r, hi.g) * hi.a, par = hi.b * hi.a;\n' +
        'gl_FragColor.rgb *= mix(dimOut, 1.0, max(max(spot, par * parLit), 1.0 - hiOn));\n' +   // dim everything outside the country
        'gl_FragColor.rgb = mix(gl_FragColor.rgb, hiCol, max(tint * hiStr, par * parStr));');
  };
  var globe = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 64), mat);
  sc.add(globe);

  // Stars: children of the globe, so they turn with it exactly like the sun does
  var stars = buildStars(ren.getPixelRatio());
  if(stars) globe.add(stars);

  // Atmosphere: thin bright limb line + soft halo, warm and strong near the sun
  var glowSunDir = { value: new THREE.Vector3() }, glowSunPos = { value: new THREE.Vector3() },   // updated every frame
      glowVis = { value: 1 },                                                                        // fades out when zoomed in close
      nightGlowU = { value: NIGHTGLOW }, sunAmtU = { value: 1 };                                     // both change with the sun toggle
  var glow = new THREE.Mesh(
    new THREE.SphereGeometry(GLOWR, 64, 48),
    new THREE.ShaderMaterial({
      uniforms: {
        sunDir: glowSunDir, sunPos: glowSunPos, vis: glowVis,
        colLine: { value: new THREE.Color(COL_LINE) },
        colSky:  { value: new THREE.Color(COL_SKY) },
        colSun:  { value: new THREE.Color(COL_SUN) },
        lineW: { value: LINEW },   skyW:  { value: SKYW },
        lineStr: { value: LINESTR }, skyStr: { value: SKYSTR },
        sunStr: { value: SUNSTR }, sunReach: { value: SUNREACH },
        nightGlow: nightGlowU, sunAmt: sunAmtU,
        outer: { value: GLOWR - 1.0 }
      },
      vertexShader:
        'varying vec3 vWP;\n' +
        'void main(){\n' +
        '  vWP = (modelMatrix * vec4(position, 1.0)).xyz;\n' +
        '  gl_Position = projectionMatrix * viewMatrix * vec4(vWP, 1.0);\n' +
        '}',
      fragmentShader:
        'uniform vec3 sunDir, sunPos, colLine, colSky, colSun;\n' +
        'uniform float vis, lineW, skyW, lineStr, skyStr, sunStr, sunReach, outer, nightGlow, sunAmt;\n' +
        'varying vec3 vWP;\n' +
        'void main(){\n' +
        // view ray for this pixel, and its closest point to the globe centre
        '  vec3 rd = normalize(vWP - cameraPosition);\n' +
        '  vec3 P  = cameraPosition + rd * -dot(cameraPosition, rd);\n' +
        '  float alt = max(length(P) - 1.0, 0.0);\n' +             // height above the limb
        '  vec3 n = normalize(P);\n' +                             // surface direction at the limb
        '  float day = mix(nightGlow, 1.0, smoothstep(-0.2, 0.7, dot(n, sunDir)));\n' +
        // 1 when this pixel is right next to the sun on screen, 0 far from it (and 0 when the sun is switched off)
        '  float near = pow(max(dot(rd, normalize(sunPos - cameraPosition)), 0.0), sunReach) * sunAmt;\n' +
        '  float line = exp(-alt / lineW) * lineStr;\n' +
        '  float sky  = exp(-alt / (skyW * (1.0 + 2.0 * near))) * skyStr;\n' +
        '  float edge = 1.0 - smoothstep(outer * 0.3, outer, alt);\n' +    // no visible cut-off
        '  vec3 col = mix(colLine, colSky, smoothstep(0.0, 0.1, alt));\n' +
        '  col = mix(col, colSun, clamp(near * 1.5, 0.0, 1.0));\n' +
        '  float a = (line + sky) * day * (1.0 + sunStr * near) * edge * vis;\n' +
        '  gl_FragColor = vec4(col, min(a, 1.0));\n' +
        '}',
      side: THREE.BackSide,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    })
  );
  sc.add(glow);

  var mk = new THREE.Group(); globe.add(mk);
  var sun = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTex(), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, dithering: true
  }));
  sun.scale.set(SUNSIZE, SUNSIZE, 1); sc.add(sun);

  var unitSphere = new THREE.SphereGeometry(1,16,12), ray = new THREE.Raycaster();

  G.home = function(){
    // Initial view when the page loads: centred roughly on Europe
    var europe = { lat: 50, lon: 15 };

    globe.rotation.x = europe.lat * R;
    globe.rotation.y = -Math.PI/2 - europe.lon * R;
    globe.rotation.z = 0;

    G.camZ = DEFZ;
    cam.position.z = DEFZ;
    G.target = null;
  };
  G.home();

  // Between questions: a region game glides to its region; a global game stays where it is and just zooms out
  G.resetView = function(view, smooth){
    if(smooth){ G.target = null; if(view) G.flyTo(view); else G.zoomOut(); return; }   // the pin game: a gentle flight
    G.target = null;
    if(view){ G.target = rotationFor(view); G.camZ = view.z; }
    else G.camZ = DEFZ;
    kick();
  };
  G.cam = cam;
  G.flight = null;
  // Lift: shifts the whole picture up by this many CSS px (e.g. above stacked answer buttons). Eased in frame().
  G.lift = 0; G.liftT = 0;
  G.setLift = function(px){ G.liftT = Math.round(px); kick(); };
  G.flyTo = function(view){
    G.target = null; G.dragRot = null;
    var to = rotationFor(view), y0 = globe.rotation.y, x0 = globe.rotation.x,
        ang = angleBetween(vec(x0/R, (-Math.PI/2 - y0)/R), vec(view.lat, view.lon)),   // from the view centre now
        z0 = cam.position.z, z1 = fitWidth(view, cam.aspect);
    G.flight = {
      t0: performance.now(), dur: clamp(FLY_MS_BASE + FLY_MS_PER_RAD*ang, FLY_MS_MIN, FLY_MS_MAX),
      y0: y0, x0: x0, dy: wrap(to.y - y0), dx: to.x - x0, z0: z0, z1: z1,
      h: Math.min(ang*FLY_ARC*smooth01((ang - FLY_ARC_FROM)/(FLY_ARC_FULL - FLY_ARC_FROM)), Math.max(0, DEFZ + 0.8 - Math.max(z0, z1)))
    };
    kick();
  };
  // Zoom out to the overview level without moving the view; the player steers to the next place.
  // A zoom-only flight does not touch the rotation and does not stop when the player starts dragging.
  G.zoomOut = function(){
    var z0 = cam.position.z, z1 = Math.max(z0, DEFZ);
    G.target = null;
    if(z1 - z0 < .01){ G.flight = null; G.camZ = z0; kick(); return; }
    G.flight = { t0: performance.now(), dur: FLY_MS_BASE, y0: globe.rotation.y, x0: globe.rotation.x, dy: 0, dx: 0,
                 z0: z0, z1: z1, h: 0, zoomOnly: true };
    kick();
  };
  G.worldOf = function(v){ return v.clone().applyQuaternion(globe.quaternion); };   // globe frame -> world

  function frame(){
    G.raf = 0;
    var busy = G.keep > 0; if(busy) G.keep--;
    if(G.flight){
      var f = G.flight, ft = Math.min(1, (performance.now() - f.t0)/f.dur),
          fe = flyEase(ft);
      if(!f.zoomOnly){
        globe.rotation.y = f.y0 + f.dy*fe;
        globe.rotation.x = f.x0 + f.dx*fe;
      }
      cam.position.z = G.camZ = f.z0 + (f.z1 - f.z0)*fe + f.h*Math.sin(Math.PI*fe);   // the arc: highest mid-way, eases down with the braking
      if(ft >= 1){ G.flight = null; G.camZ = cam.position.z = f.z1; land(); }
      busy = true;
    }
    if(G.liftT !== G.lift){
      G.lift += (G.liftT - G.lift)*.15;
      if(Math.abs(G.liftT - G.lift) < .5) G.lift = G.liftT;
      applyLift(); busy = true;
    }
    if(G.target){
      var t = G.target;
      globe.rotation.y += wrap(t.y - globe.rotation.y)*.08;
      globe.rotation.x += (t.x - globe.rotation.x)*.08;
      if(Math.abs(wrap(t.y-globe.rotation.y)) + Math.abs(t.x-globe.rotation.x) < .003) G.target = null;
      busy = true;
    }
    if(G.dragRot){
      var dx = wrap(G.dragRot.y - globe.rotation.y);
      var dy = G.dragRot.x - globe.rotation.x;

      globe.rotation.y += dx * 0.33;
      globe.rotation.x += dy * 0.33;

      if(Math.abs(dx) + Math.abs(dy) < 0.001){
        globe.rotation.y = G.dragRot.y;
        globe.rotation.x = G.dragRot.x;
        G.dragRot = null;
      } else {
        busy = true;
      }
    }
    var dz = G.camZ - cam.position.z;
    if(Math.abs(dz) > .0005){ cam.position.z += dz*.15; busy = true; }

    var s = clamp((cam.position.z-1)/3.2, .08, 1)*MARKER, c = mk.children;
    for(var n=0; n<c.length; n++) if(c[n].isMesh) c[n].scale.setScalar(c[n].userData.size*s);

    _sunPos.copy(sunLocal).applyQuaternion(globe.quaternion).multiplyScalar(SUNDIST);
    sun.position.copy(_sunPos);
    glowSunDir.value.copy(sunLocal).applyQuaternion(globe.quaternion);
    glowSunPos.value.copy(sun.position);
    glowVis.value = clamp((cam.position.z - GLOWR) / 0.5, 0, 1);   // fade out as the camera nears the glow
    glow.visible = glowVis.value > 0;
    cam.updateMatrixWorld();
    _sunView.copy(_sunPos).applyMatrix4(cam.matrixWorldInverse);
    var fade = 0;
    if(_sunView.z < 0){                          // in front of the camera
      // Half the glow's size in screen units (NDC, where the frame edge is at ±1)
      var hy = (SUNSIZE * SUNVIS / 2) / (-_sunView.z * TANH),
          hx = hy / cam.aspect;
      _sunPos.project(cam);
      // 1 while well inside the frame, 0 once the whole glow has left it
      var fx = (1 + hx - Math.abs(_sunPos.x)) / (SUNFADE + hx),
          fy = (1 + hy - Math.abs(_sunPos.y)) / (SUNFADE + hy);
      fade = clamp(Math.min(fx, fy), 0, 1);
      fade = fade * fade * (3 - 2 * fade);       // smoothstep
    }
    if(!G.sunOn) fade = 0;
    sun.material.opacity = fade; sun.visible = fade > 0;

    ren.render(sc, cam);
    if(G.onFrame) G.onFrame();
    if(busy) G.raf = requestAnimationFrame(frame);
  }
  G.onLand = null;   // called once when the current flight ends or the player takes over
  function land(){ var cb = G.onLand; G.onLand = null; if(cb) cb(); }
  function applyLift(){
    var w = host.clientWidth, h = host.clientHeight;
    if(!G.lift || !w || !h) cam.clearViewOffset();
    else cam.setViewOffset(w, h, 0, G.lift, w, h);   // view a window lower in the full image = picture moves up
  }
  function kick(){ G.keep = 2; if(!G.raf) G.raf = requestAnimationFrame(frame); }

  var preview = null, texFull = false, detailNote = null;
  // Full texture arrived (or everything failed): drop the note and remember which month's file is now cached
  function fullTexDone(url){
    texFull = true; hideDetailNote();
    try{ var m = /earth_(\d\d)\.avif$/.exec(url); if(m) localStorage.setItem(TEXMONTH_KEY, m[1]); }catch(e){}
  }
  // New month: show last month's (cached) texture while this month's downloads. Held in `preview`, so the
  // normal code disposes it when the real texture is ready.
  function startInterim(){
    var old = oldMonthTexture(); if(!old) return;
    var done = loadLog('Jordtextur (förra månaden)', old);
    new THREE.TextureLoader().load(old, function(t){
      done();
      if(texFull){ t.dispose(); return; }   // the new one won the race
      t.generateMipmaps = true; t.minFilter = THREE.LinearFilter;
      t.anisotropy = ren.capabilities.getMaxAnisotropy();
      if(preview) preview.dispose();
      preview = t; mat.map = t; mat.needsUpdate = true; kick();
    });
  }
  function showDetailNote(){
    setTimeout(function(){
      if(texFull || detailNote) return;
      detailNote = document.createElement('div');
      detailNote.textContent = 'Laddar mer detalj...';
      detailNote.setAttribute('role', 'status');
      detailNote.style.cssText = 'position:fixed;left:50%;bottom:max(6px,env(safe-area-inset-bottom));transform:translateX(-50%);' +
        'z-index:1000;padding:4px 12px;border-radius:12px;background:rgba(0,0,0,.55);color:#fff;' +
        'font:12px/1.3 system-ui,sans-serif;pointer-events:none;transition:opacity .4s;opacity:0';
      document.body.appendChild(detailNote);
      requestAnimationFrame(function(){ if(detailNote) detailNote.style.opacity = 1; });
    }, DETAIL_NOTE_DELAY);
  }
  function hideDetailNote(){
    if(!detailNote) return;
    var n = detailNote; detailNote = null; n.style.opacity = 0;
    setTimeout(function(){ n.remove(); }, 450);
  }
  // The preview goes first and alone; the large textures start when it has loaded (or failed)
  function loadPreview(){
    var done = loadLog('Förhandsbild', PREVIEW_TEXTURE);
    new THREE.TextureLoader().load(PREVIEW_TEXTURE, function(t){
      done();
      t.generateMipmaps = false; t.minFilter = THREE.LinearFilter;
      preview = t; mat.map = t; mat.needsUpdate = true;
      cv.style.transition = 'opacity .25s'; cv.style.opacity = 1; kick();
      loadTex();
    }, undefined, function(){
      console.warn('Kunde inte ladda ' + fullUrl(PREVIEW_TEXTURE));
      loadTex();
    });
  }
  function loadTex(i){
    i = i || 0; var list = textureList();
    if(!i){ showDetailNote(); startInterim(); }
    var done = loadLog('Jordtextur', list[i]);
    new THREE.TextureLoader().load(list[i], function(t){
      done();
      warmSounds(); fullTexDone(list[i]);
      t.generateMipmaps = true; t.minFilter = THREE.LinearFilter;
      t.anisotropy = ren.capabilities.getMaxAnisotropy();
      mat.map = t; mat.needsUpdate = true;
      if(preview){ preview.dispose(); preview = null; }
      var max = ren.capabilities.maxTextureSize, im = t.image;
      console.log('Globe texture ' + list[i] + ': ' + im.width + 'x' + im.height + ', this device\'s max is ' + max + 'px' +
        (im.width > max ? ' (it will be scaled down)' : ''));
      cv.style.transition = 'opacity .25s'; cv.style.opacity = 1; kick();
      loadNight();   // the lights come last
    }, undefined, function(){
      if(i + 1 < list.length) return loadTex(i + 1);   // e.g. this month's file is missing: use the default texture
      texFull = true; hideDetailNote();
      if(!preview) mat.color.set(0x9fc3d6);   // with a preview on screen, keep it untinted
      cv.style.opacity = 1; kick();
      loadNight();   // the day texture failed: the lights are still loaded
      $('msg').textContent = 'Kunde inte ladda ' + fullUrl(TEXTURE_SRC) + ' (filen saknas, har fel namn eller kan inte öppnas av webbläsaren).';
    });
  }
  // Night-side lights: loaded in the background
  function loadNight(){
    var done = loadLog('Nattljus', NIGHT_TEXTURE);
    new THREE.TextureLoader().load(NIGHT_TEXTURE, function(t){
      done();
      t.generateMipmaps = true; t.minFilter = THREE.LinearFilter;
      t.anisotropy = ren.capabilities.getMaxAnisotropy();
      lightsU.value = t; kick();
    });
  }
  loadPreview();

  function dot(lat, lon, col, size, opacity){
    var m = new THREE.Mesh(unitSphere, new THREE.MeshBasicMaterial({ color:col, transparent:opacity<1, opacity:opacity }));
    m.userData.size = size; m.scale.setScalar(size); m.position.copy(vec(lat, lon, 1)); mk.add(m);
  }
  function arc(g, a){
    var p = vec(g.lat,g.lon), q = vec(a.lat,a.lon), w = angleBetween(p,q);
    if(w <= 1e-3) return;
    var lift = Math.min(.05, .02*w), pts = [];
    for(var i=0; i<=48; i++){ var t=i/48; pts.push(slerp(p,q,w,t).multiplyScalar(1.003 + lift*Math.sin(Math.PI*t))); }
    mk.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color:COL_ARC })));
  }
  function marks(){
    while(mk.children.length){
      var m = mk.children[mk.children.length-1]; mk.remove(m);
      if(!m.isMesh) m.geometry.dispose(); m.material.dispose();
    }
    if(G.ans){
      dot(G.ans.lat, G.ans.lon, COL_TRUTH, .045, .35);
      dot(G.ans.lat, G.ans.lon, COL_TRUTH, .022, 1);
      if(G.guess) arc(G.guess, G.ans);
    }
    if(G.guess) dot(G.guess.lat, G.guess.lon, COL_GUESS, .024, 1);
    kick();
  }

  // Show the answer and frame both pins
  G.reveal = function(ans){
    G.ans = ans; G.locked = true; marks();
    var guess = G.guess, p = vec(guess.lat,guess.lon), q = vec(ans.lat,ans.lon),
        ang = angleBetween(p,q), z = fitZ(ang/2), centre = p.clone().add(q);
    if(ang/2 > Math.acos(1/z)*.92){
      z = MAXZ;
      if(ang > 3.1) centre = q.clone();
      else { var s = Math.min(Math.acos(1/z)*.8, ang/2); centre = slerp(p,q,ang,(ang-s)/ang); }
    }
    var mid = centre.length() > .05 ? latlon(centre) : ans;
    G.flyTo({ lat: mid.lat, lon: mid.lon, z: Math.max(z, REVEALZ) });   // the same gentle flight as in the country game
  };

  // Highlight one country (a GeoJSON geometry), or none with null
  var border = null, parentBorder = null;
  G.highlight = function(geom, color, parent){
    hiColU.value.set(color || HIGHLIGHT_COLOR);
    if(border){ globe.remove(border); border.geometry.dispose(); border.material.dispose(); border = null; }
    if(geom){
      border = new THREE.LineSegments(borderGeometry(geom), new THREE.LineBasicMaterial({ color: color || HIGHLIGHT_COLOR }));
      globe.add(border);   // child of the globe, so it turns with it; the globe hides the part on the far side
    }
    if(parentBorder){ globe.remove(parentBorder); parentBorder.geometry.dispose(); parentBorder.material.dispose(); parentBorder = null; }
    if(geom && parent){
      parentBorder = new THREE.LineSegments(borderGeometry(parent), new THREE.LineBasicMaterial({ color: color || HIGHLIGHT_COLOR, transparent: true, opacity: PARENT_BORDER_OPACITY }));
      globe.add(parentBorder);
    }
    hiOnU.value = geom ? 1 : 0;
    drawCountry(hiCtx, hiCv.width, hiCv.height, geom, geom ? parent : null);
    hiTex.needsUpdate = true; kick();
  };

  // Screen position (CSS px) of a point given in the globe's own frame
  G.screenOf = function(v){
    globe.updateMatrixWorld(); cam.updateMatrixWorld();
    var p = v.clone().applyMatrix4(globe.matrixWorld).project(cam), r = cv.getBoundingClientRect();
    return { x: r.left + (p.x + 1)/2*r.width, y: r.top + (1 - p.y)/2*r.height };
  };

  // Sun on: night side is darkened and the sun glow is shown. Sun off: the whole globe is evenly lit.
  G.setSun = function(on){
    G.sunOn = on;
    nightU.value = on ? NIGHT : 1;           // night shading
    lightStrU.value = on ? LIGHTS : 0;       // city lights
    nightGlowU.value = on ? NIGHTGLOW : 1;   // atmosphere: even all round when the sun is off
    sunAmtU.value = on ? 1 : 0;              // atmosphere: no warm patch near the sun
    kick();
  };

  // Clear pins for the next question
  G.next = function(view, smooth){ G.ans = null; G.guess = null; G.locked = false; G.resetView(view, smooth); marks(); };

  function pinchDist(){ var k = Object.keys(G.pts), a = G.pts[k[0]], b = G.pts[k[1]]; return Math.hypot(a.x-b.x, a.y-b.y); }
  function place(e){
    var r = cv.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2((e.clientX-r.left)/r.width*2-1, -((e.clientY-r.top)/r.height*2-1)), cam);
    var hit = ray.intersectObject(globe)[0]; if(!hit) return;
    G.guess = latlon(globe.worldToLocal(hit.point.clone()));
    marks(); onPlace(G.guess);
  }
  cv.addEventListener('pointerdown', function(e){
    cv.setPointerCapture(e.pointerId); G.pts[e.pointerId] = { x:e.clientX, y:e.clientY }; G.target = null; if(G.flight && (!G.flight.zoomOnly || Object.keys(G.pts).length >= 2)){ G.flight = null; land(); }
    if(Object.keys(G.pts).length >= 2){ G.pinch = { d:pinchDist(), z:G.camZ }; G.down = null; return; }
    G.dragRot = { x:globe.rotation.x, y:globe.rotation.y };
    G.down = { x:e.clientX, y:e.clientY, lx:e.clientX, ly:e.clientY }; G.moved = false; cv.style.cursor = 'grabbing';
  });
  cv.addEventListener('pointermove', function(e){
    if(G.pts[e.pointerId]) G.pts[e.pointerId] = { x:e.clientX, y:e.clientY };
    if(G.pinch && Object.keys(G.pts).length >= 2){ G.camZ = clampZ(1 + (G.pinch.z-1)*G.pinch.d/pinchDist()); kick(); return; }
    var d = G.down; if(!d) return;
    if(!G.moved && Math.hypot(e.clientX-d.x, e.clientY-d.y) < 6) return;
    G.moved = true;
    var k = .0055*(G.camZ-1)/3.2;
    if(!G.dragRot){
      G.dragRot = { x:globe.rotation.x, y:globe.rotation.y };
    }
    G.dragRot.y += (e.clientX-d.lx)*k;
    G.dragRot.x = clampTilt(G.dragRot.x + (e.clientY-d.ly)*k);
    d.lx = e.clientX; d.ly = e.clientY; kick();
  });
  cv.addEventListener('pointerup', function(e){
    delete G.pts[e.pointerId];
    if(!G.pinch && G.down && !G.moved && !G.locked && !G.pinOff) place(e);   // pinOff: country game, no pins
    G.down = null; if(!Object.keys(G.pts).length) G.pinch = null; cv.style.cursor = 'grab';
  });
  cv.addEventListener('pointercancel', function(e){
    delete G.pts[e.pointerId]; G.down = null; if(!Object.keys(G.pts).length) G.pinch = null;
  });
  cv.addEventListener('wheel', function(e){
    e.preventDefault(); if(G.flight){ G.flight = null; land(); } G.camZ = clampZ(1 + (G.camZ-1)*(1 + e.deltaY*.001)); kick();
  }, { passive:false });

  function size(){
    var w = host.clientWidth, h = host.clientHeight;
    if(w && h){ ren.setSize(w, h, false); cam.aspect = w/h; applyLift(); cam.updateProjectionMatrix(); kick(); }
  }
  window.addEventListener('resize', size); size();
  return G;
}

/* ---------- 5. MENU & GAME ---------- */
var G, order, idx, results, t0, timerId, currentMode, masteryBefore, advanceId, roundRecall = [];

function clock(ms){ var s = Math.floor(ms/1000); return Math.floor(s/60) + ':' + ('0' + (s%60)).slice(-2); }
function tick(){ $('timer').textContent = clock(Date.now() - t0); }

/* --- Game type (Länder / Huvudstäder), saved in localStorage --- */
var gameType = (function(){
  try{ var v = localStorage.getItem(GAME_TYPE_KEY); if(GAME_TYPES.some(function(t){ return t.id === v; })) return v; }catch(e){}
  return DEFAULT_TYPE;
})();
/* --- Game types as strategy objects ---
   The rest of the file asks `game` what to do instead of checking which game is being played.
   Both games provide the same members:
     id, bodyClass, smoothReset, othersSwitch, modesTitle, progressLabel, scoreLabel, colName, colValue
     lead()                text under the menu title           emptyText()          text on an empty category card
     groupLabel(k)         menu label of a continent           unitWord(n)          'land' / 'länder', 'stad' / 'städer'
     poolUnit(pool)        unit word for the results note      items()              every item of the game
     trackedItems()        the items the progress bar counts   isLoading()          item lists still downloading
     categoryOf(c)         menu group of an item               inPlay(c)            filter besides the difficulty level
     difficultyRaw(c)      the item's difficulty value         startView(mode, c)   camera for the first question
     beforeNext()          camera between questions            present(c)           put question c on the screen
     check()               main button, a guess is waiting     resultCell(r)        cell in the results table
   A third game = another object with these members, an entry in GAME_TYPES and one in GAMES. */
var CountryGame = {
  id: 'land', bodyClass: true, smoothReset: false, othersSwitch: false,
  modesTitle: 'Länder', progressLabel: 'Framsteg länder', scoreLabel: 'rätt svar', colName: 'Land', colValue: 'Svar',
  lead: function(){ return 'Lär dig känna igen världens länder, tio länder per omgång.'; },
  emptyText: function(){
    return countriesState === 'loading' ? 'Laddar länder…'
         : countriesState === 'error' ? 'Kunde inte ladda ' + COUNTRIES_SRC
         : 'Inga länder med de här inställningarna';
  },
  groupLabel: function(k){ return genitive(k) + ' länder'; },
  unitWord: function(n){ return n === 1 ? 'land' : 'länder'; },
  poolUnit: function(pool){   // all items of one category: that category's word, otherwise 'länder'
    var first = pool[0].cat;
    return pool.every(function(c){ return c.cat === first; }) ? first.many : 'länder';
  },
  items: function(){ return COUNTRY_LIST.concat(regionItems()); },
  trackedItems: function(){ return this.items(); },
  isLoading: function(){ return countriesState === 'loading' || regionsLoading(); },
  categoryOf: function(c){ return c[CONTINENT_FIELD]; },
  inPlay: function(){ return true; },
  difficultyRaw: function(c){ return c[COUNTRY_DIFFICULTY_FIELD] != null ? c[COUNTRY_DIFFICULTY_FIELD] : c[DIFFICULTY_FIELD]; },
  startView: function(mode){ return mode.view; },
  beforeNext: function(){ G.next(currentMode.view); },
  present: function(c){
    var cat = c.cat, info = infoOf(c), hiColor = colorOf(cat);
    $('city').textContent = c.question || cat.question;
    $('hint').textContent = cat.hint != null ? cat.hint : (c[CONTINENT_FIELD] || '');
    $('msg').textContent = '';
    $('btn').hidden = true;   // the country game moves on by itself
    G.pinOff = true;
    G.highlight(info.geom, hiColor, info.parent);
    $('arrow').style.color = hiColor;
    G.flyTo(info.view);
    arrowView = info.view;
    var fc = cat.flags ? flagCode(c.land) : null;
    if(fc) new Image().src = FLAG_DIR + fc + '.svg';
    $('choices').classList.add('waiting');   // before the new names go in, so they never flash
    $('choices').innerHTML = choicesFor(c).map(function(n, k){
      return '<button type="button" data-n="' + esc(n) + '"><span class="k">' + (k+1) + '</span>' + esc(n) + '</button>';
    }).join('');
    $('choices').hidden = false;
    G.setLift(choicesLift());
    // Hidden (but keeping their place) while the camera flies, so the player can try to recognise the country first
    clearTimeout(revealId);
    G.onLand = function(){ revealId = setTimeout(function(){ $('choices').classList.remove('waiting'); }, CHOICES_DELAY); };
  },
  check: function(){},   // answers come from the buttons (answerCountry), not from the main button
  resultCell: function(r){ return '<span role="img" aria-label="' + (r.ok ? 'Rätt' : 'Fel') + '">' + (r.ok ? '✓' : '✗') + '</span>'; }
};

var PinGame = {
  id: 'stad', bodyClass: false, smoothReset: true, othersSwitch: true,
  modesTitle: 'Huvudstäder', progressLabel: 'Framsteg platser', scoreLabel: 'inom ' + CORRECT_KM + ' km', colName: 'Plats', colValue: 'Avstånd',
  lead: function(){
    return othersActive() ? 'Lär dig var världens städer ligger, tio städer per omgång.'
                          : 'Lär dig var världens huvudstäder och andra platser ligger, tio per omgång.';
  },
  emptyText: function(){ return 'Inga städer med de här inställningarna'; },
  groupLabel: function(k){ return genitive(k) + (othersActive() ? ' städer' : ' huvudstäder'); },
  unitWord: function(n){ return n === 1 ? 'stad' : 'städer'; },
  poolUnit: pinUnit,
  items: function(){ return CITIES; },
  trackedItems: function(){ return CITIES.filter(function(c){ return SHOW_OTHERS_SWITCH || isCapital(c) || !!pinCategoryOf(c); }); },
  isLoading: function(){ return false; },
  // The menu category of a place: its own category (PIN_CATEGORIES), otherwise its continent
  categoryOf: function(c){ var p = pinCategoryOf(c); return p ? p.name : c[CONTINENT_FIELD]; },
  inPlay: function(c){ return othersOn || isCapital(c) || !!pinCategoryOf(c); },
  difficultyRaw: function(c){ return c[DIFFICULTY_FIELD]; },
  startView: function(mode, first){ return firstPinView(first) || mode.view; },
  beforeNext: function(){ G.next(undefined, true); },
  present: function(c){
    $('city').textContent = c.stad; $('hint').textContent = c.land;
    $('msg').textContent = 'Tryck på jordgloben för att sätta din nål.';
    $('btn').textContent = 'Kontrollera svar'; $('btn').hidden = false;
    G.pinOff = false; G.highlight(null); arrowView = null; G.setLift(0);
    $('choices').hidden = true;
  },
  check: function(){ checkPin(); },
  resultCell: function(r){ return fmt(r.km) + ' km'; }
};

var GAMES = { land: CountryGame, stad: PinGame };   // keyed by the ids in GAME_TYPES
var game = GAMES[gameType];

/* --- Countries from ne_50m_admin_0_countries.json. A country is represented by its capital's entry in platser.js,
       so it gets the capital's difficulty and continent. --- */
var COUNTRY = {}, COUNTRY_LIST = COUNTRY_CAT.list, countriesState = 'loading';   // COUNTRY[item.key] = { geom, view }
function regionItems(){ return [].concat.apply([], REGION_CATEGORIES.map(function(c){ return c.list; })); }
function regionsLoading(){ return REGION_CATEGORIES.some(function(c){ return c.state === 'loading'; }); }
function colorOf(cat){ return cat.color || HIGHLIGHT_COLOR; }
function items(){ return game.items(); }
function infoOf(c){ return COUNTRY[c.key]; }   // { geom, view } of a country or a region
function isOtherCat(id){ return !!OTHER_CATEGORIES[id]; }
// A country is its own item (a copy of its capital's entry, so it keeps the capital's continent and difficulty)
function countryKey(c){ return 'land:' + c.land; }
function makeCountryItem(c){ var it = Object.assign({}, c); it.key = countryKey(c); it.cat = COUNTRY_CAT; return it; }

// Centre and zoom for a country: framed on its largest land mass (so France is not zoomed out to fit French Guiana)
// Centre and zoom for a country. Framed on its largest land mass plus other large parts nearby
// (both halves of Malaysia, the big islands of Indonesia), but not on far-away ones (Alaska, French Guiana).
var MAIN_PART_SHARE = 0.25, MAIN_PART_DEG = 30;
var SCATTER_ZOOM_OUT = 1.5;   // room around small countries made of several far-apart island groups (Kiribati, Micronesia)
function countryView(geom){
  if(geom.type === 'Point'){
    var pc = vec(geom.coordinates[1], geom.coordinates[0]);
    return { lat: geom.coordinates[1], lon: geom.coordinates[0], z: COUNTRY_MIN_Z, ctr: pc, north: pc, ew: 0 };
  }
  var parts = polygonsOf(geom).map(function(p){
    var sum = new THREE.Vector3();
    p[0].forEach(function(q){ sum.add(vec(q[1], q[0])); });
    return { ring: p[0], area: ringArea(p[0]), mid: sum.normalize() };
  }).sort(function(a, b){ return b.area - a.area; });
  var scattered = smallRings(geom).length > 1,   // small country with more than one island group: frame them all
      main = scattered ? parts : parts.filter(function(p){
        return p.area >= parts[0].area*MAIN_PART_SHARE && angleBetween(p.mid, parts[0].mid) <= MAIN_PART_DEG*R;
      }),
      points = [].concat.apply([], main.map(function(p){ return p.ring; })),
      vs = points.map(function(q){ return vec(q[1], q[0]); }), ctr = parts[0].mid;
  if(main.length > 1){   // several parts: the middle of the whole extent
    var box = new THREE.Box3().setFromPoints(vs);
    ctr = box.min.clone().add(box.max).normalize();
  }
  var ll = latlon(ctr), east = new THREE.Vector3(0, 1, 0).cross(ctr).normalize(),
      th = vs.reduce(function(m, v){ return Math.max(m, angleBetween(ctr, v)); }, 0),
      ew = vs.reduce(function(m, v){ return Math.max(m, Math.asin(Math.min(1, Math.abs(v.dot(east))))); }, 0),
      north = points.reduce(function(m, q){ return q[1] > m[1] ? q : m; });
  return { lat: ll.lat, lon: ll.lon, z: clamp(fitZ(Math.min(1.4, th*(scattered ? SCATTER_ZOOM_OUT : main.length > 1 ? 1.3 : COUNTRY_ZOOM_OUT))), COUNTRY_MIN_Z, DEFZ),
           ctr: ctr, north: vec(north[1], north[0]), ew: ew };
}
// Narrow (portrait) screens: zoom out further if the country would not fit sideways
function fitWidth(view, aspect){
  if(!view.ew || aspect >= 1) return view.z;
  var needed = Math.cos(view.ew) + Math.sin(view.ew)/(0.85*TANH*aspect);
  return Math.max(view.z, Math.min(needed, DEFZ));
}

function loadCountries(){
  var norm = function(s){ return String(s == null ? '' : s).trim().toLowerCase(); };
  return PREFETCH.countries.then(function(gj){
    LOADED_AT['Länder'] = performance.now();   // processing starts now, not when the file arrived
    var byName = {}, fields = ['NAME_LONG', 'ADMIN', 'NAME', 'NAME_SV'];   // later fields win, so NAME_SV has the last word
    fields.forEach(function(f){
      (gj.features || []).forEach(function(ft){
        var p = ft.properties || {}, v = p[f] != null ? p[f] : p[f.toLowerCase()];
        if(v && polygonsOf(ft.geometry).length) byName[norm(v)] = ft;
      });
    });
    COUNTRY_FEATURES = byName;
    var feats = (gj.features || []).filter(function(ft){ return polygonsOf(ft.geometry).length; }),
        used = [], capitals = [], seen = {}, byCoord = [], missing = [];
    CITIES.forEach(function(c){ if(isCapital(c) && !seen[c.land]){ seen[c.land] = 1; capitals.push(c); } });
    function claim(c, ft){
      used.push(ft);
      COUNTRY[countryKey(c)] = { geom: ft.geometry, view: countryView(ft.geometry) };
    }
    // 1. By name
    capitals.forEach(function(c){
      var ft = byName[norm(COUNTRY_ALIASES[c.land] || c.land)];
      if(ft && used.indexOf(ft) < 0) claim(c, ft);
    });
    // 2. By the capital's position: the shape that contains it, or else the nearest shape within MATCH_KM
    var bbox = feats.map(function(ft){
      var b = [180, 90, -180, -90];
      polygonsOf(ft.geometry).forEach(function(p){ p[0].forEach(function(q){
        b[0] = Math.min(b[0], q[0]); b[1] = Math.min(b[1], q[1]); b[2] = Math.max(b[2], q[0]); b[3] = Math.max(b[3], q[1]);
      }); });
      return b;
    });
    capitals.forEach(function(c){
      if(COUNTRY[countryKey(c)]) return;
      var best = null, bestKm = MATCH_KM, pad = MATCH_KM/111 + 0.5;
      feats.forEach(function(ft, i){
        var b = bbox[i];
        if(best && bestKm === 0 || used.indexOf(ft) >= 0) return;
        if(c.lon < b[0] - pad || c.lon > b[2] + pad || c.lat < b[1] - pad || c.lat > b[3] + pad) return;
        if(inGeom(c.lon, c.lat, ft.geometry)){ best = ft; bestKm = 0; return; }
        polygonsOf(ft.geometry).forEach(function(p){ p[0].forEach(function(q){
          var d = hav(c.lat, c.lon, q[1], q[0]); if(d < bestKm){ bestKm = d; best = ft; }
        }); });
      });
      if(best){
        claim(c, best);
        var pr = best.properties || {};
        byCoord.push(c.land + ' → ' + (pr.NAME_SV || pr.name_sv || pr.NAME || pr.name || '?'));
      } else {   // not in the file at all (e.g. Tuvalu in the 50m data): a ring around the capital instead
        COUNTRY[countryKey(c)] = { geom: { type: 'Point', coordinates: [c.lon, c.lat] } };
        COUNTRY[countryKey(c)].view = countryView(COUNTRY[countryKey(c)].geom);
        missing.push(c.land);
      }
    });
    capitals.forEach(function(c){ if(COUNTRY[countryKey(c)]) COUNTRY_LIST.push(makeCountryItem(c)); });
    console.info('Länder: ' + COUNTRY_LIST.length + ' av ' + capitals.length + ' huvudstäder fick en landsform.');
    if(byCoord.length) console.info('Matchade via huvudstadens position (kontrollera gärna): ' + byCoord.join(', '));
    if(missing.length) console.info('Ingen landsform i ' + COUNTRIES_SRC + ', visas som en ring runt huvudstaden: ' + missing.join(', '));
    processed('Länder');
    countriesState = 'ok';
  }).catch(function(e){
    countriesState = 'error';
    console.warn('Kunde inte ladda ' + fullUrl(COUNTRIES_SRC) + ': ' + e);
  }).then(function(){ if($('menu').classList.contains('on')) renderMenu(); });
}

// One loader for every region category of the registry: fetch the file, let the category's parse() turn it into
// { id, name, geom, difficulty }, then build the item the same way for all of them.
var COUNTRY_FEATURES = {};   // lower-case name -> Natural Earth feature, filled by loadCountries
// The parent country of a region category as one geometry (or null)
function parentGeometry(cat){
  if(!cat.parent) return null;
  var norm = function(s){ return String(s).trim().toLowerCase(); }, feats = [];
  function add(names){
    for(var i = 0; i < names.length; i++){
      var ft = COUNTRY_FEATURES[norm(names[i])];
      if(ft){ if(feats.indexOf(ft) < 0) feats.push(ft); return true; }
    }
    return false;
  }
  if(!add(cat.parent)){ console.info('Hittade ingen landsform att tona fram runt ' + cat.name + ' (' + cat.parent.join(', ') + ')'); return null; }
  (cat.parentAlso || []).forEach(function(n){ add([n]); });
  return { type: 'MultiPolygon', noRings: true,
           coordinates: [].concat.apply([], feats.map(function(f){ return polygonsOf(f.geometry); })) };
}

function loadRegionCategory(cat){
  return timedJson(cat.label, cat.src).then(function(gj){
    cat.parentGeom = parentGeometry(cat);
    cat.parse(gj).forEach(function(r){
      var view = countryView(r.geom), key = cat.typ + ':' + r.id;
      if(cat.zoom) view.z = cat.zoom;
      COUNTRY[key] = { geom: r.geom, view: view, parent: cat.parentGeom || null };
      var it = { land: r.name, stad: '', typ: cat.typ, key: key, cat: cat, lat: view.lat, lon: view.lon };
      it[CONTINENT_FIELD] = cat.name; it[DIFFICULTY_FIELD] = r.difficulty;
      if(r.question) it.question = r.question;
      cat.list.push(it);
    });
    processed(cat.label);
    cat.state = 'ok';
  }).catch(function(e){
    cat.state = 'error';
    console.warn('Kunde inte ladda ' + fullUrl(cat.src) + ': ' + e);
  }).then(function(){ if($('menu').classList.contains('on')) renderMenu(); });
}

// ETRS-TM35FIN (EPSG:3067, metres) -> [longitude, latitude] in degrees
function tm35ToLonLat(p){
  if(Math.abs(p[0]) <= 180) return p;   // already in degrees
  var a = 6378137, f = 1/298.257222101, k0 = 0.9996, e2 = f*(2 - f), ep2 = e2/(1 - e2),
      e1 = (1 - Math.sqrt(1 - e2))/(1 + Math.sqrt(1 - e2)),
      mu = p[1]/k0/(a*(1 - e2/4 - 3*e2*e2/64 - 5*e2*e2*e2/256)),
      f1 = mu + (3*e1/2 - 27*Math.pow(e1,3)/32)*Math.sin(2*mu) + (21*e1*e1/16 - 55*Math.pow(e1,4)/32)*Math.sin(4*mu) +
           (151*Math.pow(e1,3)/96)*Math.sin(6*mu),
      s = Math.sin(f1), c = Math.cos(f1), t = Math.tan(f1), C = ep2*c*c, T = t*t,
      N = a/Math.sqrt(1 - e2*s*s), M = a*(1 - e2)/Math.pow(1 - e2*s*s, 1.5), D = (p[0] - 500000)/(N*k0),
      lat = f1 - (N*t/M)*(D*D/2 - (5 + 3*T + 10*C - 4*C*C - 9*ep2)*Math.pow(D,4)/24 +
            (61 + 90*T + 298*C + 45*T*T - 252*ep2 - 3*C*C)*Math.pow(D,6)/720),
      lon = (D - (1 + 2*T + C)*Math.pow(D,3)/6 + (5 - 2*C + 28*T - 3*C*C + 8*ep2 + 24*T*T)*Math.pow(D,5)/120)/c;
  return [27 + lon/R, lat/R];
}

// Splits long edges in lon/lat, so the drawn border follows the same line as the filled area
function densify(ring){
  var out = [ring[0]];
  for(var i = 1; i < ring.length; i++){
    var a = ring[i-1], b = ring[i], dx = b[0] - a[0], dy = b[1] - a[1],
        n = Math.abs(dx) > 180 ? 1 : Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy))));
    for(var k = 1; k <= n; k++) out.push([a[0] + dx*k/n, a[1] + dy*k/n]);
  }
  return out;
}
// The right answer plus CHOICES-1 neighbours, picked at random among the DISTRACTOR_POOL nearest countries
function choicesFor(c){
  var group = c.cat.list,   // alternatives come from the same category: states with states, countries with countries
      me = infoOf(c).view.ctr,
      near = group.filter(function(o){ return o.land !== c.land; })
        .map(function(o){ return { land: o.land, d: angleBetween(me, infoOf(o).view.ctr) }; })
        .sort(function(a, b){ return a.d - b.d; })
        .slice(0, DISTRACTOR_POOL);
  return shuffle([c.land].concat(shuffle(near).slice(0, CHOICES - 1).map(function(x){ return x.land; })));
}

/* --- Sun on/off, saved in localStorage --- */
var sunOn = (function(){ try{ return localStorage.getItem(SUN_KEY) !== '0'; }catch(e){ return true; } })();
function renderSun(){
  var b = $('sunBtn');
  b.setAttribute('aria-pressed', sunOn);
  var t = sunOn ? 'Sol på (klicka för att lysa upp nattsidan)' : 'Sol av (klicka för att visa dag och natt)';
  b.title = t; b.setAttribute('aria-label', t);
  if(G) G.setSun(sunOn);
}
$('sunBtn').addEventListener('click', function(){
  sunOn = !sunOn;
  try{ localStorage.setItem(SUN_KEY, sunOn ? '1' : '0'); }catch(e){}
  renderSun();
  this.blur();   // so Space/Enter keeps meaning "check answer", not "toggle the sun"
});

/* --- Sounds --- */
var soundOn = (function(){ try{ return localStorage.getItem(SOUND_KEY) !== '0'; }catch(e){ return true; } })();
function renderSound(){
  var b = $('muteBtn');
  b.setAttribute('aria-pressed', soundOn);
  var t = soundOn ? 'Ljud på (klicka för att stänga av)' : 'Ljud av (klicka för att slå på)';
  b.title = t; b.setAttribute('aria-label', t);
}
var SOUNDS = {};
Object.keys(SOUND_FILES).forEach(function(n){
  var a = new Audio(SOUND_DIR + SOUND_FILES[n]); a.preload = 'none'; SOUNDS[n] = a;
});
var soundsWarm = false;
// The sounds are fetched after the first textures, so they do not compete with them
function warmSounds(){
  if(soundsWarm) return; soundsWarm = true;
  Object.keys(SOUNDS).forEach(function(n){ SOUNDS[n].preload = 'auto'; SOUNDS[n].load(); });
}
function play(n){
  var a = SOUNDS[n]; if(!a || !soundOn) return;
  try{ a.currentTime = 0; var p = a.play(); if(p && p.catch) p.catch(function(){}); }catch(e){}
}

renderSound();
$('muteBtn').addEventListener('click', function(){
  soundOn = !soundOn;
  try{ localStorage.setItem(SOUND_KEY, soundOn ? '1' : '0'); }catch(e){}
  renderSound();
  if(!soundOn) Object.keys(SOUNDS).forEach(function(n){ SOUNDS[n].pause(); });   // cut off anything still playing
  this.blur();
});

/* --- Start page theme (dark / light), saved in localStorage. Default: DEFAULT_THEME. --- */
var themeStored = (function(){ try{ var v = localStorage.getItem(THEME_KEY); return v === 'light' || v === 'dark' ? v : null; }catch(e){ return null; } })();
function currentTheme(){ return themeStored || DEFAULT_THEME; }
function renderTheme(){
  var t = currentTheme(), b = $('themeBtn'), label = t === 'dark' ? 'Byt till ljust läge' : 'Byt till mörkt läge';
  $('menu').setAttribute('data-theme', t);
  b.title = label; b.setAttribute('aria-label', label);
}
$('themeBtn').addEventListener('click', function(){
  themeStored = currentTheme() === 'dark' ? 'light' : 'dark';
  try{ localStorage.setItem(THEME_KEY, themeStored); }catch(e){}
  renderTheme();
  this.blur();
});
renderTheme();

/* --- Difficulty level, saved in localStorage --- */
var level = (function(){
  try{ var v = parseInt(localStorage.getItem(LEVEL_KEY), 10); if(v >= 0 && v < LEVELS.length) return v; }catch(e){}
  return DEFAULT_LEVEL;
})();
function difficultyOf(c){
  var v = game.difficultyRaw(c),
      d = parseFloat(v);
  return isNaN(d) ? DEFAULT_DIFFICULTY : d;
}
function inLevel(c){ return difficultyOf(c) <= LEVELS[level].max + 1e-9; }

/* --- Capitals / other cities, saved in localStorage --- */
function isCapital(c){ var t = c[TYPE_FIELD]; return !t || t === CAPITAL_VALUE; }
var othersOn = SHOW_OTHERS_SWITCH && (function(){ try{ return localStorage.getItem(OTHERS_KEY) === '1'; }catch(e){ return false; } })();
function othersActive(){ return othersOn && CITIES.some(function(c){ return !isCapital(c); }); }   // on AND there is something to play
function inPlay(c){ return inLevel(c) && game.inPlay(c); }
function renderOthers(){
  var others = CITIES.filter(function(c){ return !isCapital(c); }), atLevel = others.filter(inLevel).length, t = $('othersToggle');
  $('othersSwitch').hidden = !SHOW_OTHERS_SWITCH || !game.othersSwitch;
  t.disabled = !others.length;
  t.checked = othersActive();
  $('othersSwitch').classList.toggle('off', !others.length);
  $('othersHint').textContent = !others.length ? 'Inga andra städer tillagda ännu'
    : 'Städer som inte är huvudstäder (' + atLevel + (atLevel === 1 ? ' stad' : ' städer') + ' på den här nivån)';
  $('menuLead').textContent = game.lead();
  $('modesTitle').textContent = game.modesTitle;
}
function renderSeg(seg, list, attr, isOn){
  if(!seg.children.length){   // built once, so the clicked button keeps focus when the menu is redrawn
    seg.innerHTML = list.map(function(l, i){
      return '<button type="button" ' + attr + '="' + i + '">' + esc(l.name) + '</button>';
    }).join('');
  }
  Array.prototype.forEach.call(seg.children, function(b, i){ b.setAttribute('aria-pressed', String(isOn(i))); });
}
function renderLevel(){
  renderSeg($('levelSeg'), LEVELS, 'data-l', function(i){ return i === level; });
}
function renderType(){
  renderSeg($('typeSeg'), GAME_TYPES, 'data-t', function(i){ return GAME_TYPES[i].id === gameType; });
}

/* --- Spaced repetition, saved in localStorage --- */
var progress = (function(){
  try{
    var data = JSON.parse(localStorage.getItem(STORE_KEY)), ok = {};
    if(data && typeof data === 'object' && !Array.isArray(data)){
      Object.keys(data).forEach(function(k){
        var e = data[k];
        if(e && Number.isFinite(e.stability) && e.stability > 0 && Number.isFinite(e.lastSeen)) ok[k] = e;
      });
    }
    return ok;
  }catch(e){ return {}; }
})();
function saveProgress(){ try{ localStorage.setItem(STORE_KEY, JSON.stringify(progress)); }catch(e){} }
// Progress is stored under item.key (see CITIES above, makeCountryItem and loadRegionCategory).
function entryOf(c){ return progress[c.key]; }

// Chance of remembering right now. Nothing is stored for forgetting: it is computed when needed.
function recallProbability(e, now){
  var days = Math.max(0, (now - e.lastSeen)/MS_PER_DAY);
  return Math.pow(0.5, days / e.stability);
}

// Chance of remembering right now, for selection. A city last answered wrongly is held down until answered
// correctly again (time alone would give nearly 100 % straight after the answer).
function recallNow(e, now){
  var r = recallProbability(e, now);
  return e.failed ? Math.min(r, RECALL_AFTER_LAPSE) : r;
}

// 1 = correct, 0.5 = near miss, 0 = wrong
function pointsFor(km){ return km < CORRECT_KM ? 1 : km < ALMOST_KM ? 0.5 : 0; }

function updateEntry(e, points, now){
  if(!e){   // first meeting: fixed starting stability
    if(points === 1)   return { stability: FIRST_STABILITY, lastSeen: now, reps: 1, lapses: 0 };
    if(points === 0.5) return { stability: FIRST_ALMOST,    lastSeen: now, reps: 1, lapses: 0 };
    return { stability: MIN_STABILITY, lastSeen: now, reps: 0, lapses: 1, failed: true };
  }
  if(points === 0){
    e.stability = Math.max(MIN_STABILITY, e.stability * LAPSE_FACTOR);
    e.lapses++; e.failed = true;
  } else {
    // The gain scales with how much had actually been forgotten, so repeating a city
    // right after a correct answer gives little (but never less than MIN_GAIN).
    var r = recallProbability(e, now), g = points === 1 ? GAIN : ALMOST_GAIN,
        factor = 1 + (g - 1)*(1 - r);
    if(points === 1) factor = Math.max(factor, 1 + MIN_GAIN);   // floor: a correct answer is never worth less than MIN_GAIN
    e.stability = Math.min(MAX_STABILITY, e.stability * factor);
    e.reps++; delete e.failed;
  }
  e.lastSeen = now;
  return e;
}

// points: 1 = correct, 0.5 = near miss, 0 = wrong
function learn(c, points){
  var k = c.key, now = Date.now(), before = progress[k],
      oldStab = before ? before.stability : null,
      r = before ? recallProbability(before, now) : null;   // chance of remembering at the moment of the answer
  roundRecall.push(before ? recallNow(before, now) : null);   // recallNow: a city answered wrongly last time is not "known"
  var m0 = cityMastery(before, now);                         // before the update (it changes the old entry in place)
  progress[k] = updateEntry(before, points, now);
  var m1 = cityMastery(progress[k], now);
  saveProgress();
  if(LOG_SPACING){
    var nf = function(x){ return x.toLocaleString('sv', { maximumFractionDigits:2 }); }, st = progress[k].stability;
    console.log([
      k,
      points === 1 ? 'Rätt' : points === 0.5 ? 'Nästan rätt' : 'Fel',
      'sannolikhet att minnas ' + (r === null ? '– (ny)' : Math.round(r*100) + ' %'),
      'stabilitet ' + (oldStab === null ? '–' : nf(oldStab)) + ' → ' + nf(st) + ' dagar' +
        (oldStab === null ? ' (ny)' : ' (×' + nf(st/oldStab) + ')')
    ].join(' · '));
  }
  return { before: m0, after: m1 };   // mastery of this item, 0..1, for the results table
}

function seenToday(e, now){ return new Date(e.lastSeen).toDateString() === new Date(now).toDateString(); }

function weightOf(c, now){
  var e = entryOf(c);
  if(!e) return NEW_WEIGHT;
  var r = recallNow(e, now);
  if(r < RECALL_HIGH) return DUE_WEIGHT * (2 - r);   // the worse the memory, the higher the weight
  var w = WEIGHT_FLOOR + Math.pow(1 - r, 2);
  return seenToday(e, now) ? w * SEEN_TODAY_FACTOR : w;
}

// Draw n cities without replacement, weighted (Efraimidis–Spirakis), then shuffle the order
function pickWeighted(pool, n){
  var now = Date.now();
  var chosen = pool
    .map(function(c){ return { c:c, key: Math.pow(Math.random(), 1/weightOf(c, now)) }; })
    .sort(function(a, b){ return b.key - a.key; })
    .slice(0, Math.min(n, pool.length))
    .map(function(x){ return x.c; });
  return shuffle(chosen);
}

// 0 (never seen, or 1 day of stability) to 1 (stability of MASTERY_TARGET_DAYS or more), multiplied by
// min(1, MASTERY_RECALL_BASE + chance of remembering right now): fades with time, but only after a while.
function cityMastery(e, now){
  if(!e) return 0;
  var base = clamp(Math.log(e.stability)/Math.log(MASTERY_TARGET_DAYS), 0, 1);
  return base * Math.min(1, MASTERY_RECALL_BASE + recallNow(e, now || Date.now()));
}

// Could a correct answer on this city raise its stability noticeably right now? This looks at the spacing-based gain only
// (the MIN_GAIN floor is ignored, otherwise nothing would ever count as saturated).
// Never-seen cities always can. Recently answered cities (recall still near 100 %) and cities at MAX_STABILITY cannot.
function canGainNow(c, now){
  var e = entryOf(c);
  if(!e) return true;
  var next = Math.min(MAX_STABILITY, e.stability * (1 + (GAIN - 1)*(1 - recallProbability(e, now))));
  return next/e.stability - 1 >= SATURATED_GAIN;
}
// True when no city in the pool can gain anything worthwhile right now: the only way forward is to wait
function poolSaturated(pool){
  var now = Date.now();
  return pool.length > 0 && !pool.some(function(c){ return canGainNow(c, now); });
}

// What the menu and results screen show: {pct, gold}. Gold = fully mastered (100 %, star); otherwise at most 99 %
function masteryInfo(pool){
  if(!pool.length) return { pct:0, exact:0, gold:false };
  var now = Date.now(), m = pool.map(function(c){ return cityMastery(entryOf(c), now); }),
      avg = m.reduce(function(s, x){ return s + x; }, 0) / m.length,
      gold = avg >= MASTER_AVG && m.every(function(x){ return x >= MASTER_MIN; });
  // pct: whole percent for the menu. exact: unrounded percent for the results screen (never shows 100,0 without the star)
  return { pct: gold ? 100 : Math.min(99, Math.round(avg*100)), exact: gold ? 100 : Math.min(99.9, avg*100), gold: gold };
}

/* --- Menu: the list of game modes is built from the data in platser.js --- */
function genitive(w){ return /s$/.test(w) ? w : w + 's'; }   // Europa -> Europas, Asien -> Asiens

// Centre and zoom that frame a list of cities: average direction, zoom fitted to the spread (ignoring the ~10% most distant outliers)
function viewFor(list){
  if(!window.THREE) return null;   // the menu is drawn before Three.js has loaded
  var sum = new THREE.Vector3();
  list.forEach(function(c){ sum.add(vec(c.lat, c.lon)); });
  if(sum.length() < .05) return null;
  var ctr = sum.clone().normalize(),
      ang = list.map(function(c){ return angleBetween(ctr, vec(c.lat, c.lon)); }).sort(function(a, b){ return a - b; }),
      th = ang[Math.floor(.9*(ang.length-1))], ll = latlon(ctr);
  return { lat: ll.lat, lon: ll.lon, z: Math.min(fitZ(th), DEFZ) };
}

// One mode per continent (the checkboxes). The game itself is played on QUIZ: all checked continents together.
function buildModes(){
  var src = items(),
      empty = game.emptyText();
  // Group ALL items by continent first, so every continent stays in the menu even if the level leaves it empty
  var by = {}, modes = [];
  src.forEach(function(c){
    var k = game.categoryOf(c); if(!k) return;
    (by[k] = by[k] || []).push(c);
  });
  Object.keys(by).sort(function(a, b){ return a.localeCompare(b, 'sv'); }).forEach(function(k){
    var pool = by[k].filter(inPlay);
    modes.push({
      id: k, label: isOtherCat(k) ? k : game.groupLabel(k),
      desc: pool.length ? '' : empty, pool: pool, all: by[k],
      view: viewFor(by[k])   // uses all cities of the continent, so it stays the same on every level
    });
  });
  return modes;
}

/* --- Which continents are checked, saved in localStorage --- */
var CONTINENTS_KEY = 'jordglobsquiz.valdavarldsdelar.v1';
var selected = (function(){
  try{ var v = JSON.parse(localStorage.getItem(CONTINENTS_KEY)); if(Array.isArray(v)) return v; }catch(e){}
  return DEFAULT_CONTINENTS.slice();
})();
// "Övrig" categories (US states) start unchecked, so their checked ones are stored in their own list
var EXTRAS_KEY = 'jordglobsquiz.ovrigt.v1';
var extras = (function(){
  try{ var v = JSON.parse(localStorage.getItem(EXTRAS_KEY)); if(Array.isArray(v)) return v.map(function(x){ return x === 'USA:s stater' ? 'USA:s delstater' : x; }); }catch(e){}
  return [];
})();
function isChecked(id){ return isOtherCat(id) ? extras.indexOf(id) >= 0 : selected.indexOf(id) >= 0; }

function joinNames(a){ return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' och ' + a[a.length - 1]; }
// The quiz: the checked continents that have something to play at this level
function buildQuiz(){
  var sel = MODES.filter(function(m){ return isChecked(m.id) && m.pool.length; }),
      conts = MODES.filter(function(m){ return !isOtherCat(m.id) && m.pool.length; }),
      selC = sel.filter(function(m){ return !isOtherCat(m.id); }), selO = sel.filter(function(m){ return isOtherCat(m.id); }),
      ids = function(a){ return a.map(function(m){ return m.id; }); },
      pool = [].concat.apply([], sel.map(function(m){ return m.pool; }));
  return {
    id: 'quiz', quiz: true, cats: ids(sel), key: ids(sel).join('|'),
    label: sel.length === 1 ? sel[0].label
         : conts.length && selC.length === conts.length ? 'Hela världen' + (selO.length ? ' och ' + joinNames(ids(selO)) : '')
         : joinNames(ids(sel)),
    pool: pool, rounds: Math.min(QUICK_ROUNDS, pool.length),
    view: sel.length === 1 ? sel[0].view : viewFor([].concat.apply([], sel.map(function(m){ return m.all; })))
  };
}

var MODES = [], QUIZ = null;

function showMenu(){
  clearInterval(timerId); clearTimeout(advanceId);
  $('btn').hidden = false;
  $('tags').innerHTML = ''; document.body.classList.remove('country');
  arrowView = null; $('arrow').hidden = true;
  clearTimeout(revealId);
  if(G){ G.setLift(0); G.onLand = null; }
  $('end').classList.remove('on');
  $('city').textContent = 'Jordglobsquiz'; $('hint').textContent = '';
  $('count').textContent = ''; $('timer').textContent = '';
  $('choices').hidden = true;
  if(G){ G.highlight(null); G.pinOff = false; }
  renderMenu();   // refresh mastery after every game
  $('menu').classList.add('on'); document.body.classList.add('ov');
  var start = $('startQuiz'); if(start && !start.disabled) start.focus();
}

function unitOf(id, n){
  var o = OTHER_CATEGORIES[id];
  return o ? (n === 1 ? o.one : o.many) : game.unitWord(n);
}
function countText(n, id){ return n + ' ' + unitOf(id, n); }
// Average chance of remembering the items right now (0..1)
function averageRecall(pool){
  if(!pool.length) return 0;
  var now = Date.now();
  return pool.reduce(function(sum, c){ var e = entryOf(c); return sum + (e ? recallNow(e, now) : 0); }, 0) / pool.length;
}
function barsHtml(pool){
  var avg = averageRecall(pool),
      n = RECALL_BARS.filter(function(limit){ return avg >= limit; }).length,
      label = 'Minns just nu: ' + n + ' av ' + RECALL_BARS.length + ' staplar';
  return '<span class="m-bars" role="img" aria-label="' + label + '" title="' + label + '">' +
    RECALL_BARS.map(function(limit, i){ return '<i' + (i < n ? ' class="on"' : '') + '></i>'; }).join('') + '</span>';
}

// A category (continent or "Övrig"): a compact checkbox card
function continentHtml(m){
  var n = m.pool.length;
  return '<label class="m-card m-cont' + (n ? '' : ' empty') + '">' +
           '<input type="checkbox" data-c="' + esc(m.id) + '"' + (isChecked(m.id) ? ' checked' : '') + (n ? '' : ' disabled') + '>' +
           '<span class="m-check" aria-hidden="true"></span>' +
           '<span class="m-head"><span class="m-name">' + esc(m.id) + '</span><span class="m-count">' + countText(n, m.id) + '</span>' +
             (n ? '' : '<small class="m-status">' + esc(m.desc) + '</small>') + '</span>' +
           barsHtml(m.pool) +
         '</label>';
}

// The start button for the checked continents
function quizHtml(q){
  var n = q.pool.length, nOther = q.cats.filter(isOtherCat).length,
      unit = !nOther ? unitOf(null, n) : nOther === q.cats.length ? unitOf(q.cats[0], n) : (n === 1 ? 'plats' : 'platser'),
      sub = !n ? 'Välj minst en kategori' : q.label + ' · ' + n + ' ' + unit;
  return '<button type="button" id="startQuiz" class="m-card m-world"' + (n && G ? '' : ' disabled') + '>' +
           '<span class="m-head"><span class="m-name">' + (G ? 'Starta quiz' : 'Laddar…') + '</span></span>' +
           '<span class="m-play" aria-hidden="true">▶</span>' +
           '<span class="m-status"><span class="m-sel">' + esc(sub) + '</span></span>' +
         '</button>';
}

/* --- Total mastery over all game types, levels and categories --- */
// Mean mastery of all items of a game, in percent. It uses cityMastery, the same formula as the menu cards and the
// results screen. Never-seen items count as 0. null while the item lists are still downloading.
var totalBefore = null;
function totalMastery(g){
  if(g.isLoading()) return null;
  var now = Date.now(), list = g.trackedItems();
  if(!list.length) return null;
  return list.reduce(function(total, c){ return total + cityMastery(progress[c.key], now); }, 0)/list.length*100;
}
function oneDecimal(x){ return x.toLocaleString('sv', { minimumFractionDigits:1, maximumFractionDigits:1 }); }
function renderMastery(){   // one bar, for the chosen game type
  var pct = totalMastery(game), shown = pct === null ? 0 : Math.floor(pct*10)/10;
  $('masteryLabel').textContent = game.progressLabel;
  $('masteryPct').textContent = pct === null ? '…' : oneDecimal(shown) + ' %';
  $('masteryFill').style.width = shown + '%';
  $('masteryBar').setAttribute('aria-valuenow', shown);
}
// Results screen: only the change during the round, next to the time
function renderEndMastery(){
  var pct = totalMastery(game);
  $('rGain').hidden = pct === null || totalBefore === null;
  if($('rGain').hidden) return;
  var d = Math.round((pct - totalBefore)*10)/10;
  $('rGainValue').textContent = (d > 0 ? '+' : d < 0 ? '−' : '±') + oneDecimal(Math.abs(d)) + ' %';
}

function renderMenu(){
  renderMastery();
  renderType();
  renderLevel();
  renderOthers();
  MODES = buildModes();
  QUIZ = buildQuiz();
  var oth = MODES.filter(function(m){ return isOtherCat(m.id); });
  $('modes').innerHTML = MODES.filter(function(m){ return !isOtherCat(m.id); }).map(continentHtml).join('');
  $('otherModes').innerHTML = oth.map(continentHtml).join('');
  $('otherSection').hidden = !oth.length;
  $('worldCard').innerHTML = quizHtml(QUIZ);
}

$('typeSeg').addEventListener('click', function(e){
  var b = e.target.closest('button[data-t]'); if(!b) return;
  gameType = GAME_TYPES[+b.getAttribute('data-t')].id;
  game = GAMES[gameType];
  try{ localStorage.setItem(GAME_TYPE_KEY, gameType); }catch(err){}
  renderMenu();
});

$('levelSeg').addEventListener('click', function(e){
  var b = e.target.closest('button[data-l]'); if(!b) return;
  level = +b.getAttribute('data-l');
  try{ localStorage.setItem(LEVEL_KEY, String(level)); }catch(err){}
  renderMenu();   // the level buttons are only updated, not rebuilt, so the focus stays on the one you clicked
});

$('othersToggle').addEventListener('change', function(){
  othersOn = this.checked;
  try{ localStorage.setItem(OTHERS_KEY, othersOn ? '1' : '0'); }catch(err){}
  renderMenu();
});

// A category checkbox: save, redraw, and give the focus back to the same checkbox (the cards are rebuilt)
$('groups').addEventListener('change', function(e){
  var id = e.target.getAttribute && e.target.getAttribute('data-c'); if(id == null) return;
  if(isOtherCat(id)){
    extras = extras.filter(function(x){ return x !== id; });
    if(e.target.checked) extras.push(id);
    try{ localStorage.setItem(EXTRAS_KEY, JSON.stringify(extras)); }catch(err){}
  } else {
    selected = selected.filter(function(x){ return x !== id; });
    if(e.target.checked) selected.push(id);
    try{ localStorage.setItem(CONTINENTS_KEY, JSON.stringify(selected)); }catch(err){}
  }
  renderMenu();
  var again = $('groups').querySelector('input[data-c="' + id.replace(/"/g, '\\"') + '"]');
  if(again) again.focus({ preventScroll: true });
});

$('menu').addEventListener('click', function(e){
  var b = e.target.closest('#startQuiz'); if(!b || b.disabled) return;
  startGame(QUIZ);
});

/* --- Game --- */
function show(i){
  var c = order[i];
  $('count').textContent = (i+1) + ' / ' + order.length;
  $('btn').disabled = true;
  document.body.classList.toggle('country', game.bodyClass);
  game.present(c);
}

// Pin game, first question: the camera goes to the continent given in the place's data field.
// Later questions leave the camera where it is (it only zooms out), and the player steers to the next place.
function firstPinView(c){
  var m = MODES.filter(function(m){ return m.id === c[CONTINENT_FIELD] && m.view; })[0];
  return m ? m.view : null;
}

function startGame(mode){
  if(!mode.pool.length) return;
  clearTimeout(advanceId);
  currentMode = mode;
  totalBefore = totalMastery(game);
  masteryBefore = masteryInfo(mode.pool);   // for the "how much did it improve" figure on the results screen
  roundRecall = [];   // chance of remembering each item at the moment it was answered (null = new)
  order = pickWeighted(mode.pool, mode.rounds);
  idx = 0;
  results = [];

  t0 = Date.now();
  tick();
  clearInterval(timerId);
  timerId = setInterval(tick, 500);

  $('menu').classList.remove('on');
  $('end').classList.remove('on'); document.body.classList.remove('ov');
  // One history entry for the whole game (results included), so the browser's back button returns to the menu
  if(!history.state || history.state.jgq !== 'game'){ try{ history.pushState({ jgq:'game' }, ''); }catch(e){} }
  G.next(game.startView(mode, order[0]), game.smoothReset);
  show(0);
}

function checkPin(){
  var c = order[idx], g = G.guess, d = hav(g.lat, g.lon, c.lat, c.lon), acc = accuracy(d), ok = d < CORRECT_KM;
  var m = learn(c, pointsFor(d));
  results.push({ name:c.stad, km:d, acc:acc, ok:ok, m0:m.before, m1:m.after });
  play(ok ? 'correct' : 'wrong');
  G.reveal(c);
  $('msg').innerHTML = '<b>' + fmt(d) + ' km ifrån</b><br>' + (ok ? 'Rätt!' : 'Inte inom ' + CORRECT_KM + ' km') +
    '<br><span class="g">●</span> din gissning &nbsp; <span class="t">●</span> rätt plats';
  $('btn').textContent = idx === order.length-1 ? 'Visa resultat' : 'Nästa plats';
}

// Country game: the player picked one of the alternatives
function answerCountry(pick){
  if(G.locked) return;
  var c = order[idx], ok = pick === c.land;
  G.locked = true;
  var m = learn(c, ok ? 1 : 0);
  results.push({ name:c.land, pick:pick, acc: ok ? 100 : 0, ok:ok, m0:m.before, m1:m.after });
  play(ok ? 'correct' : 'wrong');
  Array.prototype.forEach.call($('choices').children, function(b){
    var n = b.getAttribute('data-n');
    b.disabled = true;
    if(n === c.land) b.classList.add('right'); else if(n === pick) b.classList.add('wrong');
  });
  flyTag(c.land, ok, infoOf(c).view, c.cat.flags ? flagCode(c.land) : null);
  clearTimeout(advanceId);
  advanceId = setTimeout(advance, ok ? NEXT_DELAY_OK : NEXT_DELAY_WRONG);
}

// Arrow at the screen edge pointing to the country when the player has turned it out of view. Updated every frame.
var arrowView = null;
function updateArrow(){
  var a = $('arrow'), cam = G.cam;
  if(!arrowView || G.target || G.flight){ a.hidden = true; return; }   // no country, or the camera is still gliding to it
  var w = G.worldOf(arrowView.ctr), front = w.z > 1/cam.position.z, p = w.clone().project(cam), dx, dy;
  if(front && Math.abs(p.x) < 0.9 && Math.abs(p.y) < 0.9){ a.hidden = true; return; }
  if(front){ dx = p.x*cam.aspect; dy = p.y; }   // on the near side but off screen: point straight at it
  else { dx = w.x; dy = w.y; }                  // on the far side: point the way to turn the globe
  if(Math.abs(dx) + Math.abs(dy) < 1e-6) dx = 1;
  var W = window.innerWidth, H = window.innerHeight, ang = Math.atan2(-dy, dx),
      ux = Math.cos(ang), uy = Math.sin(ang),
      t = Math.min((W/2 - 50)/Math.max(Math.abs(ux), 1e-6), (H/2 - 120)/Math.max(Math.abs(uy), 1e-6));
  a.style.left = (W/2 + ux*t) + 'px'; a.style.top = (H/2 + uy*t) + 'px';
  a.style.transform = 'translate(-50%,-50%) rotate(' + ang + 'rad)';
  a.hidden = false;
}
$('arrow').addEventListener('click', function(){ if(arrowView) G.flyTo(arrowView); this.blur(); });

// Phones (answers stacked): centre the country in the free area between the top texts and the answers,
// instead of in the middle of the screen. 0 on wider screens.
var revealId;
function choicesLift(){
  if(!window.matchMedia('(max-width:599px)').matches || $('choices').hidden) return 0;
  var top = document.querySelector('.top').getBoundingClientRect().bottom,
      ch = $('choices').getBoundingClientRect().top;
  return Math.max(0, window.innerHeight/2 - (top + ch)/2);
}
window.addEventListener('resize', function(){
  if(G && document.body.classList.contains('country')) G.setLift(choicesLift());
});

// The country's name rises from just above the country: green when right, red when wrong
// Flags (lipis/flag-icons, 4x3). The code is found from the Swedish country name with the browser's own list of names.
var FLAG_DIR = 'assets/flags/';
// Names that differ from the browser's: 'name in platser.js': 'code'. Missing ones are listed in the console.
var FLAG_CODES = {
  'Vitryssland':'by', 'Burma':'mm', 'Myanmar':'mm', 'Elfenbenskusten':'ci', 'Republiken Kongo':'cg', 'Demokratiska republiken Kongo':'cd',
  'Kongo-Kinshasa':'cd', 'Kongo-Brazzaville':'cg', 'Förenta staterna':'us', 'Palestina':'ps', 'Vatikanstaten':'va',
  'Östtimor':'tl', 'Swaziland':'sz', 'Eswatini':'sz', 'Kap Verde':'cv', 'Nordmakedonien':'mk', 'Kosovo':'xk',
  'Tonga':'to', 'Bhutan':'bt', 'Mikronesiska federationen':'fm'
};
var flagNames = null;
function flagKey(name){
  return String(name).toLowerCase().replace(/\(.*?\)/g, '').replace(/s:ta?|sankta?|saint/g, 'st').replace(/&/g, 'och').replace(/[^a-zåäöéô]/g, '');
}
function flagCode(name){
  if(!flagNames){
    flagNames = {};
    try{
      var dn = new Intl.DisplayNames(['sv'], { type: 'region', fallback: 'none' }), abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
      for(var i = 0; i < 26; i++) for(var j = 0; j < 26; j++){
        var code = abc[i] + abc[j], label = dn.of(code);
        // skip outdated codes (e.g. DD, which would replace DE for Germany)
        if(label && Intl.getCanonicalLocales('und-' + code)[0] === 'und-' + code) flagNames[flagKey(label)] = code.toLowerCase();
      }
    }catch(e){}
    Object.keys(FLAG_CODES).forEach(function(n){ flagNames[flagKey(n)] = FLAG_CODES[n]; });
  }
  var found = flagNames[flagKey(name)];
  if(!found) console.info('Ingen flaggkod för "' + name + '", lägg till den i FLAG_CODES.');
  return found || null;
}
function addFlag(el, code){
  var img = document.createElement('img');
  img.className = 'flag'; img.alt = ''; img.src = FLAG_DIR + code + '.svg';
  img.onerror = function(){ img.remove(); };
  el.insertBefore(img, el.firstChild);
}

// Makes the floating name and its flag TAG_SCALE times the size given by the stylesheet
function enlargeTag(el){
  var TAG_SCALE = window.innerWidth < TAG_MOBILE_PX ? TAG_SCALE_MOBILE : TAG_SCALE_DESKTOP;
  var img = el.querySelector('img'), w = 0, h = 0;
  if(img){ var s = getComputedStyle(img); w = parseFloat(s.width) || 0; h = parseFloat(s.height) || 0; }   // measure first
  el.style.fontSize = parseFloat(getComputedStyle(el).fontSize)*TAG_SCALE + 'px';
  if(w) img.style.width = w*TAG_SCALE + 'px';
  if(h) img.style.height = h*TAG_SCALE + 'px';
}

// Lets a long name wrap and keeps the whole tag inside the screen (assumes the stylesheet centres it on `left`)
function fitTag(el, x){
  var W = document.documentElement.clientWidth || window.innerWidth, pad = 10;
  el.style.boxSizing = 'border-box';
  el.style.width = 'max-content';
  el.style.maxWidth = (W - 2*pad) + 'px';
  el.style.whiteSpace = 'normal';
  el.style.textAlign = 'center';
  el.style.overflowWrap = 'anywhere';
  var half = el.offsetWidth/2;
  el.style.left = clamp(x, half + pad, W - half - pad) + 'px';
}

function flyTag(text, ok, view, code){
  var a = G.screenOf(view.ctr), b = G.screenOf(view.north), el = document.createElement('div');
  el.className = 'tag ' + (ok ? 'tag-ok' : 'tag-no');
  el.textContent = text;
  if(code) addFlag(el, code);
  el.style.left = clamp(a.x, 80, window.innerWidth - 80) + 'px';
  el.style.top = Math.max(120, Math.min(a.y, b.y) - 10) + 'px';
  el.style.animationDuration = ((ok ? NEXT_DELAY_OK : NEXT_DELAY_WRONG) - 150) + 'ms';
  el.addEventListener('animationend', function(){ el.remove(); });
  // With reduced motion there is no animation and so no animationend: remove it when its time is up
  setTimeout(function(){ el.remove(); }, (ok ? NEXT_DELAY_OK : NEXT_DELAY_WRONG) - 150);
  $('tags').appendChild(el);
  enlargeTag(el); fitTag(el, a.x);
}

$('choices').addEventListener('click', function(e){
  var b = e.target.closest('button[data-n]'); if(!b || b.disabled) return;
  answerCountry(b.getAttribute('data-n'));
  b.blur();   // so Space/Enter means "next"
});

/* --- Results screen note: shown when the round only had items the player knows well right now --- */
function setupInfo(show){
  var box = $('rInfoBox');
  box.hidden = !show;
  // the pulsing exclamation mark restarts every time, because the content is rebuilt
  if(show) box.innerHTML = '<span class="info-ico" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M12 7v6M12 17h.01"/></svg></span>' +
    '<span>Du kan dessa ' + game.poolUnit(currentMode.pool) + ' bra <b>just nu</b>, ' +
    'och därför ökar framstegen långsamt. Kom tillbaka en annan dag så får du en större boost.</span>';
}

function finish(){
  clearInterval(timerId); clearTimeout(advanceId); tick();
  var right = results.filter(function(r){ return r.ok; }).length, allRight = right === results.length;
  play(allRight ? 'success' : 'verycorrect');
  $('choices').hidden = true;
  $('rTitle').textContent = currentMode.label;
  $('rScore').textContent = right + ' / ' + results.length;
  $('rScoreLabel').textContent = game.scoreLabel;
  $('rTime').textContent = clock(Date.now() - t0);
  var after = masteryInfo(currentMode.pool);
  // The note: only when every answer was right and every item was already well known when it was answered
  setupInfo(!after.gold && allRight && roundRecall.length > 0 &&
            roundRecall.every(function(r){ return r !== null && r >= SATURATED_RECALL; }));
  $('rH1').textContent = game.colName;
  $('rH2').textContent = game.colValue; $('rH2').hidden = false;
  $('rH3').hidden = true;
  $('rRows').innerHTML = results.map(function(r){
    var cls = r.ok ? 'ok' : 'no';
    return '<tr><td class="' + cls + '">' + esc(r.name) + '</td><td class="n ' + cls + '">' + game.resultCell(r) + '</td></tr>';
  }).join('');
  $('end').classList.add('on'); document.body.classList.add('ov');
  renderEndMastery();
}

// Move on to the next question, or to the results. Used by the main button and by the country game's timer.
function advance(){
  clearTimeout(advanceId);
  if(idx < order.length-1){ idx++; game.beforeNext(); show(idx); }
  else finish();
}
$('btn').addEventListener('click', function(){
  if(!G.locked){ if(G.guess) game.check(); }
  else advance();
});
$('again').addEventListener('click', function(){ startGame(currentMode); });
$('toMenu').addEventListener('click', function(){
  if(history.state && history.state.jgq === 'game') history.back();   // popstate below shows the menu
  else { G.next(); showMenu(); }
});
window.addEventListener('popstate', function(){
  if(!$('menu').classList.contains('on')){ G.next(); showMenu(); }
  else if(history.state && history.state.jgq === 'game'){ try{ history.replaceState(null, ''); }catch(e){} }   // "forward" while in the menu
});

// Space or Enter does the same as the main button (the end screen's button when it is open).
// While the menu is open the keys are left alone, so Tab + Enter works on the menu buttons.
// In the country game, the number keys pick an alternative.
document.addEventListener('keydown', function(e){
  if($('menu').classList.contains('on') || e.repeat) return;
  if(/^[1-9]$/.test(e.key) && !$('choices').hidden && !$('choices').classList.contains('waiting') && !$('end').classList.contains('on')){
    var c = $('choices').children[+e.key - 1];
    if(c && !c.disabled) c.click();
    return;
  }
  if(e.key !== 'Enter' && e.key !== ' ') return;
  if(e.target.tagName === 'BUTTON') return;      // a focused button already handles these keys itself
  e.preventDefault();
  ($('end').classList.contains('on') ? $('again') : $('btn')).click();
});

function fail(title, detail){ $('menu').classList.remove('on'); document.body.classList.remove('ov'); $('city').textContent = title; $('msg').textContent = detail; }

function boot(){
  if(!window.THREE) return fail('Three.js hittades inte', THREE_SRC + ' laddades men definierar inte THREE. Använd den klassiska versionen (t.ex. r128).');
  if(!CITIES.length) return fail('Fil saknas', 'Kunde inte läsa platser från platser.js. Kontrollera att filen ligger i samma mapp.');
  try{
    G = createGlobe($('geo'), function(){
      $('btn').disabled = false;
      $('msg').textContent = 'Tryck igen för att flytta nålen, eller kontrollera svaret.';
    });
    G.onFrame = updateArrow;
    $('arrow').style.color = HIGHLIGHT_COLOR;
    renderSun();
    showMenu();
    // In the background; the menu is redrawn as each file is ready. Countries first, so they get the whole connection.
    loadCountries().then(function(){
      REGION_CATEGORIES.forEach(loadRegionCategory);
    });
  }catch(e){
    fail('Kunde inte starta', (e && e.message) ? e.message : String(e));
  }
}

renderMenu();

(function loadThree(){
  if(window.THREE) return boot();
  var s = document.createElement('script');
  var done = loadLog('Three.js', THREE_SRC);
  s.src = THREE_SRC; s.onload = function(){ done(); requestAnimationFrame(function(){ setTimeout(boot, 0); }); };   // let the menu paint first
  s.onerror = function(){ fail('Fil saknas', 'Kunde inte ladda ' + THREE_SRC + ' från den här mappen.'); };
  document.head.appendChild(s);
})();
})();

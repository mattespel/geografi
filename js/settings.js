/* Jordglobsquiz settings
   Every tunable number, colour, file path and storage key lives here, grouped by what it affects.
   game.js reads this object as window.JGQ_SETTINGS, so this file must be loaded before game.js.
   It is a plain script (no import/export), so the game still works when index.html is opened from disk. */
(function(){
'use strict';

var TEXTURE_DIR = 'assets/textures/';

window.JGQ_SETTINGS = {

  /* ---------- Camera and globe ---------- */
  view: {
    minZ: 1.4,            // closest camera distance
    maxZ: 8,               // farthest camera distance
    defZ: 4.3,             // default camera distance
    revealZ: 1.5,          // closest zoom when both pins are revealed
    maxTilt: 1.55,         // radians: how far the globe may be tilted up or down
    maxDpr: 1.5,           // cap on the device pixel ratio (lower = faster on phones)
    markerScale: 0.8,      // size of the pins
    fov: 35,               // camera field of view, degrees
    far: 1000,             // camera far plane (must be larger than stars.radius)
    fit: 0.7,              // share of the screen a framed area may fill
    pinZoom: 2.5,          // pin game: between questions the camera zooms out to at most this (defZ = the whole globe)
    keySpeed: 1.0          // arrow keys / WASD: radians per second at the default zoom (slower when zoomed in)
  },

  /* ---------- Day / night shading and sun glow ---------- */
  sun: {
    nightBrightness: 0.25, // night-side brightness (1 = no shading)
    lon: null,             // null = real UTC time of day; or a fixed longitude, e.g. 0
    dist: 500,             // sun distance from globe centre
    size: 100.0,           // sun glow apparent size
    fade: 0.0,             // fade zone width at the frame edge (0-1; higher = starts fading sooner)
    visible: 0.8           // fraction of the sprite that is visibly bright (the outer part is nearly transparent)
  },

  /* ---------- Stars (stars.js) and constellation lines ----------
     They sit on the celestial sphere in the globe's own frame, so they turn with the globe
     and stay in the right place relative to the sun. */
  stars: {
    radius: 500,           // distance from globe centre; far away, so zooming barely shifts them (below view.far)
    magLimit: 6.0,         // show stars at least this bright (stars.js holds everything down to 6.0)
    minPx: 3.0,            // size of the faintest stars in CSS pixels (much smaller and they flicker while dragging)
    maxPx: 12.0,           // size cap for the brightest stars
    grow: 0.6,             // extra size per magnitude brighter than 6
    faint: 0.40,           // brightness of a magnitude-6 star (0-1)
    step: 0.18,            // extra brightness per magnitude brighter (full brightness at about magnitude 2.7)
    bright: 1.0,           // overall brightness multiplier
    color: 0.5,            // 0 = all stars white, 1 = full star colours
    lineOpacity: 0.18      // faintness of the constellation lines (0-1)
  },

  /* ---------- Atmosphere glow ---------- */
  atmosphere: {
    radius: 1.3,           // how far the glow can reach (1 = globe surface)
    lineWidth: 0.012,      // thickness of the thin limb line
    skyWidth: 0.05,        // softness of the wider halo
    lineStrength: 0.9,     // brightness of the limb line
    skyStrength: 0.3,      // brightness of the wide halo
    sunStrength: 2.0,      // extra brightness near the sun
    sunReach: 60,          // how tightly the sun's influence is focused (higher = tighter)
    colLine: 0x9fd0ff,
    colSky: 0x4f8fd0,
    colSun: 0xffa040,
    nightGlow: 0.04        // limb glow on the side facing away from the sun (0 = none, 1 = same as day side)
  },

  /* ---------- Textures ---------- */
  textures: {
    lights: 1.0,           // brightness of the city lights on the night side (0 = none)
    nightBlack: 0.07       // ignore night-image pixels darker than this (0-1), so a not-quite-black ocean adds no tint
  },

  /* ---------- Files ---------- */
  files: {
    three: 'js/three.min.js',
    textureDir: TEXTURE_DIR,
    texturePreview: TEXTURE_DIR + 'earth_preview.avif',    // small image shown while the full texture loads
    textureNight: 'assets/textures/earth_night_4k.avif',   // NASA Black Marble; if missing there are simply no lights
    countries: 'js/ne_50m_admin_0_countries.json',         // Natural Earth country shapes
    usStates: 'js/us_states.geojson',                      // properties: iso_3166_2, name_sv, name_en (optional 'svårighet')
    fiRegions: 'js/fi_landskap.geojson',
    marine: 'js/oceans-seas.geo.json',
    flags: 'assets/flags/',
    sounds: 'assets/sounds/',
    factImages: 'assets/images/'
  },

  /* ---------- Pin game: marker colours ---------- */
  markers: {
    guess: 0xd1432b,
    truth: 0x1c8a5a,
    arc: 0xffd24a
  },

  /* ---------- Round, scoring and answer flow ---------- */
  play: {
    rounds: 10,            // questions per round
    distanceTagMs: 3000,   // pin game: how long the floating distance is shown (ms)
    correctKm: 100,        // pin game: within this distance counts as correct
    nearKm: 200,           // pin game: from correctKm to this the answer is "yellow" (half right on the results page);
                           // the stability factor eases from 1 (no penalty) at correctKm to spacing.lapseFactor here
    choices: 3,            // country game: alternatives per question
    choicesDelay: 300,     // ms after the camera has landed before the alternatives appear
    distractorPool: 8,     // wrong alternatives are drawn from this many nearest items (nearby = harder)
    nextDelayOk: 2000,     // country game: ms before the next question after a right answer
    nextDelayWrong: 3000   // ... and after a wrong answer
  },

  /* ---------- Country game: fun fact box (texts in fun_facts.js) ---------- */
  funFacts: {
    chance: 0,             // chance after an answer: 0 = off, 1 = every time (for testing)
    cooldownDays: 0.01,       // days before the same country's box can be shown again
    imageExt: '.avif'
  },

  /* ---------- Flag game: match flags with country names ----------
     Five flags on the left, five country names on the right. The player plays until every pair is right.
     The flags are drawn like the questions of the other games (weighted by the spaced-repetition model, within the chosen
     continents and difficulty level). A flag updates its stability at most ONCE per round, on its first attempt (right = gain, wrong = lapse); a
     later try in the same round (wrong, then right) changes nothing. */
  flags: {
    count: 5,                          // flags per round
    // Share of the normal gain for the 1st, 2nd, 3rd ... flag matched correctly. Flags beyond the end of the list are not learned
    // at all, neither when matched right nor wrong at that point: with four of five solved, the last pair is found by elimination, so
    // clicking it says nothing about what the player knows. (A miss made earlier in the round still counts as a lapse.)
    gainSteps: [2, 1, 1, 1],
    missMs: 800,                       // how long a wrong (red) line stays on the screen
    doneMs: 2000                       // celebration on the board before the results page
  },

  /* ---------- Menu and interface ---------- */
  ui: {
    gameTypes: [
      { id: 'land', name: 'Länder' },    // the globe highlights a country and the player picks its name
      { id: 'stad', name: 'Städer' },     // the player places a pin on the capital
      { id: 'flagga', name: 'Flaggor' }  // the player matches five flags with five country names
    ],
    defaultType: 'land',                 // first visit
    defaultContinents: ['Europa'],       // checked the first time; categories are listed alphabetically
    recallBars: [0.45, 0.65, 0.85],      // a category card shows one bar per limit the average recall has reached
    showOthersSwitch: false,             // false = the "Andra städer" switch is hidden and only capitals are played
    tagMobilePx: 600,                    // screens narrower than this use tagScaleMobile
    tagScaleMobile: 1.4,                 // size of the floating name and flag (1 = as in the stylesheet)
    tagScaleDesktop: 1.3,
    detailNoteDelay: 700                 // ms before "Laddar mer detalj..." appears (so fast loads never flash it)
  },

  /* ---------- Spaced repetition ----------
     Each item has a "stability": the number of days until the chance of remembering it has dropped to 50 %.
     The chance right now is 0.5 ^ (days since last seen / stability), computed when needed, never stored. */
  spacing: {
    msPerDay: 86400000,
    minStability: 1,          // days, floor after a wrong answer
    maxStability: 365,        // days, cap
    lapseFactor: 0.5,         // a wrong answer multiplies stability by this (pin game: 200 km or more away)
    gain: 3.0,                // largest stability increase for a correct answer (placing a pin = production)
    minGain: 0.10,            // a correct answer always raises stability by at least this fraction, so cramming is not pointless
    firstStability: 3,        // first meeting with an item: correct
    // Selection weights: the less likely you are to remember an item, the more it weighs (exponentially, no thresholds)
    recallAfterLapse: 0.5,    // an item last answered wrongly is held at or below this until answered correctly again
    weightSteepness: 6,       // weight = exp(steepness x (1 - recall)): recall 1 -> 1, 0.75 -> 4.5, 0.5 -> 20, 0 -> 403
    newRecall: 0.75,          // a never-seen item is drawn as often as an item with this chance of remembering
    masteredWeightFactor: 0.5,   // draw weight x this when stability is above masteryTargetDays
    seenTodayFactor: 0.1,     // items answered correctly today are rarely drawn again
    // Mastery shown in the menu
    masteredShare: 0.95,      // the progress bar reaches 100 % when this share of the items is fully mastered (the weakest rest is ignored)
    masteryTargetDays: 25,    // fully mastered at this many days of stability (logarithmic scale)
    masteryRecallBase: 0.5,   // mastery fades with time down to this share of its stability-based value
    // Note on the results screen ("you know these well right now, so progress is slow"). It is shown when every answer was right and
    // had at least tipRecall chance of being remembered, unless the whole pool is already well known:
    tipRecall: 0.85,          // every answer must have had at least this chance of being remembered
    tipHideAvg: 0.95,         // hide the note when the pool's average mastery is at least this ...
    tipHideMin: 0.60          // ... and no single item is below this (0.60 is a stability of about 8 days)
  },

  /* ---------- Difficulty ----------
     An item is included if its difficulty (0..1) is <= the level's max. Levels are cumulative. */
  difficulty: {
    levels: [
      { name: 'Lätt',  max: 0.30, unlockAt: 0  },   // only the best-known places
      { name: 'Medel', max: 0.70, unlockAt: 3  },   // known and medium
      { name: 'Svårt', max: 1.00, unlockAt: 6 }    // everything
      // unlockAt = the progress (%, the bar on the start page) at which the level opens, per game type
    ],
    defaultLevel: 0,                   // index into levels used the first time
    fallback: 1                        // difficulty for items without a value (1 = only on the hardest level)
  },

  /* ---------- Field names in platser.js (and in the region files) ---------- */
  fields: {
    difficulty: 'svårighet',
    continent: 'världsdel',
    type: 'typ',                       // items without a type count as capitals
    capital: 'huvudstad',
    countryDifficulty: 'landsvårighet' // optional per-country difficulty; otherwise the capital's is used
  },

  /* ---------- Renamed items ----------
     Progress is saved under an item's name (land:Sverige, flagga:Sverige, Stockholm|Sverige), so renaming something in platser.js would
     leave its saved progress behind and the item would start from scratch. List the rename here and the saved progress is moved the next
     time the game starts. Keep old entries in the list: it costs nothing, and people who come back later are fixed too.
     If both names already have progress, the one that was answered most recently wins. */
  renames: {
    countries: {                       // 'old name': 'new name', as in the "land" field. Covers the country, its flag and its capital
      'Mikronesiens federerade stater': 'Mikronesiska federationen'
    },
    keys: {}                           // any single saved key: 'old key': 'new key' (e.g. a renamed city: 'Palikir|Mikronesiska federationen': 'Kolonia|…')
  },

  /* ---------- localStorage keys (changing one resets that stored value) ---------- */
  keys: {
    progress: 'jordglobsquiz.framsteg.v2',
    trophies: 'jordglobsquiz.pokaler.v1',   // game types that are at 100 %
    sun: 'jordglobsquiz.sol.v1',
    sound: 'jordglobsquiz.ljud.v1',
    level: 'jordglobsquiz.niva.v1',
    others: 'jordglobsquiz.andrastader.v1',
    gameType: 'jordglobsquiz.spellage.v1',
    textureMonth: 'jordglobsquiz.texturmanad.v1',
    continents: 'jordglobsquiz.valdavarldsdelar.v1',
    extras: 'jordglobsquiz.ovrigt.v1',
    today: 'jordglobsquiz.idag.v1',
    funFacts: 'jordglobsquiz.funfacts.v1',   // { country: time last shown }
    unlocked: 'jordglobsquiz.upplast.v1'
  },

  /* ---------- Sounds (files are in files.sounds) ---------- */
  audio: {
    files: {   // after each answer: correct / wrong. Results: success if every answer was right (not in the flag game, which always plays verycorrect), otherwise verycorrect
      correct: 'sci_fi_select.mp3',
      wrong: 'sci_fi_cancel.mp3',
      verycorrect: 'sci_fi_select_big.mp3',
      success: 'success.mp3',
      levelup: 'levelup.mp3'    // 100 % progress
    }
  },

  /* ---------- Country game: camera flight to the next item ----------
     Ease in/out, rising in an arc (zoomed out mid-way) like Google Earth. */
  flight: {
    msBase: 1800,          // duration = base + perRad x distance, kept between min and max
    msPerRad: 900,
    msMin: 1500,
    msMax: 2700,
    accel: 0.35,           // share of the flight spent speeding up; the rest is a long, soft braking
    soft: 4,               // softness of the braking (2 = plain, higher = longer gentle glide at the end)
    arc: 1.4,              // how far the camera rises mid-way per radian of distance (capped near the default zoom)
    arcFrom: 0.08,         // radians (~500 km): no arc below this ...
    arcFull: 0.45          // ... growing to the full arc at this (~2900 km)
  },

  /* ---------- Country game: highlight on the globe ---------- */
  highlight: {
    res: 2048,             // width of the highlight texture in pixels (height is half)
    color: '#8cff9e',      // light green (also used for the arrow that points back to the country)
    seaColor: '#4db8ff',   // highlight and arrow for seas and oceans
    parentFill: 0.08,      // colour fill over the whole parent country around a subregion (0 = none)
    parentLit: 0.5,        // how much of the outside-dimming is lifted over the parent country (0 = none, 1 = all)
    parentBorder: 0.3,     // opacity of the parent country's border line
    fill: 0.3,             // strength of the colour fill inside the shape (0 = border only)
    dimOutside: 0.9,       // brightness of everything outside the shape while it is shown (1 = no dimming)
    borderR: 1.0015        // border height above the surface (1 = surface)
  },

  /* ---------- Country game: shapes, framing and categories ---------- */
  geo: {
    aliases: { 'Cypern': 'Cyprus' },   // 'name in platser.js': 'name in the GeoJSON' for countries that cannot be matched
    matchKm: 60,           // a capital just outside every shape (coast, small islands) is matched to the nearest shape within this distance
    smallKm2: 8000,        // countries with less land than this get a ring (one per group of nearby islands)
    ringGroupDeg: 4,       // islands closer than this (degrees) share one ring
    ringMinDeg: 0.6,       // smallest ring radius
    ringMarginDeg: 0.35,   // gap between the land and the ring
    mainPartShare: 0.25,   // a land mass this large (relative to the biggest) is framed together with it ...
    mainPartDeg: 30,       // ... if it lies within this many degrees
    scatterZoomOut: 1.5,   // room around small countries made of several far-apart island groups
    minZ: 2.05,            // closest zoom for a country question (small countries keep their surroundings)
    zoomOut: 1.65,         // room around a country (1 = the country fills the view)
    regionZoom: 1.4,       // camera distance for a Finnish region (smaller = closer, at least view.minZ)
    statesCategory: 'USA:s delstater',
    fiCategory: 'Finlands landskap',
    seaCategory: 'Vattenområden',
    seas: false            // false = the sea category is not loaded (the file is not even fetched); set true when seas are added
  }
};

})();

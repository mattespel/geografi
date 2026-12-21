/* Jordglobsquiz debug logging
   Everything the game prints to the console for diagnosis lives here. game.js calls window.JGQ_DEBUG when it exists and does
   nothing when it does not, so deleting the <script src="js/debug.js"> line from index.html switches all of it off.
   Real error messages (a file that could not be loaded) stay in game.js: they are not debug output.
   It is a plain script (no import/export). Load it after settings.js and before game.js. */
(function(){
'use strict';

var SRS = window.JGQ_SETTINGS.spacing;
var LOADED_AT = {};   // label -> time (ms since page start) when the file had arrived

function fullUrl(p){ try{ return new URL(p, location.href).href; }catch(e){ return p; } }
function kb(n){ return Math.round(n/1024).toLocaleString('sv') + ' kB'; }
function sizeNote(url, isText){
  var e = performance.getEntriesByName(fullUrl(url)).pop();
  if(!e) return '';
  var note = ' · ' + (e.transferSize ? kb(e.transferSize) + ' över nätet' : 'från cache');
  if(e.decodedBodySize) note += ', ' + kb(e.decodedBodySize) + ' uppackad';
  if(isText && e.decodedBodySize) note += e.encodedBodySize < e.decodedBodySize*0.9 ? ' (komprimerad)' : ' (OKOMPRIMERAD)';
  return note;
}

window.JGQ_DEBUG = {

  /* ---------- Load timing ---------- */
  // One console line per file: time since page start, size, and whether the server compresses it.
  // Returns a function to call when the file has arrived.
  loadLog: function(label, url){
    var t0 = performance.now();
    return function(){
      var t1 = performance.now();
      LOADED_AT[label] = t1;
      console.info('[laddning] ' + label + ': ' + Math.round(t1 - t0) + ' ms (start ' + Math.round(t0) + ', klar ' + Math.round(t1) +
        ' ms efter sidstart)' + sizeNote(url, /\.(json|geojson|js)$/.test(url)));
    };
  },
  // Processing of a file starts now (not when it arrived)
  processingStart: function(label){ LOADED_AT[label] = performance.now(); },
  processed: function(label){
    console.info('[laddning] ' + label + ' bearbetade: ' + Math.round(performance.now() - LOADED_AT[label]) + ' ms');
  },
  // Table of every file the page has fetched so far. Printed when the page has loaded; type jgqResurser() in the console to see it again.
  resources: function(){
    console.table(performance.getEntriesByType('resource').map(function(e){
      return { fil: e.name.replace(location.origin + '/', ''), start_ms: Math.round(e.startTime), tid_ms: Math.round(e.duration),
               nät_kB: Math.round(e.transferSize/1024), uppackad_kB: Math.round(e.decodedBodySize/1024) };
    }).sort(function(a, b){ return a.start_ms - b.start_ms; }));
  },
  texture: function(url, width, max){
    console.log('Globe texture ' + url + ': ' + width + ' px wide, this device\'s max is ' + max + 'px' +
      (width > max ? ' (it will be scaled down)' : ''));
  },

  /* ---------- Data checks ---------- */
  // Result of matching capitals to country shapes
  countries: function(matched, total, byCoord, missing, file){
    console.info('Länder: ' + matched + ' av ' + total + ' huvudstäder fick en landsform.');
    if(byCoord.length) console.info('Matchade via huvudstadens position (kontrollera gärna): ' + byCoord.join(', '));
    if(missing.length) console.info('Ingen landsform i ' + file + ', visas som en ring runt huvudstaden: ' + missing.join(', '));
  },
  noParentShape: function(catName, parentNames){
    console.info('Hittade ingen landsform att tona fram runt ' + catName + ' (' + parentNames.join(', ') + ')');
  },
  missingFlag: function(name){
    console.info('Ingen flaggkod för "' + name + '", lägg till den i FLAG_CODES.');
  },
  // Saved entries that no item matches any more (an item that was renamed or removed). They are NOT deleted: they cost nothing, because
  // every total and every draw goes through the item lists and so never looks at them, while deleting could wipe real progress when a list
  // is missing or broken, or when a category (the seas) is only switched off for now. So this only prints them.
  // lists: arrays of items (each with .key); ignoreSeas: saved 'hav:' entries are expected while the sea category is off.
  orphans: function(progress, lists, ignoreSeas){
    var known = {};
    lists.forEach(function(list){ list.forEach(function(c){ known[c.key] = 1; }); });
    var orphans = Object.keys(progress).filter(function(k){ return !known[k] && !(ignoreSeas && /^hav:/.test(k)); });
    if(orphans.length) console.info('[framsteg] ' + orphans.length + ' sparade poster matchar inget objekt (omdöpt eller borttaget?). De ignoreras och raderas inte:', orphans);
  },

  /* ---------- Spaced repetition ---------- */
  // One console line per answer showing how the model reacted. r: chance of remembering at the moment of the answer (null = new item)
  answer: function(key, points, lapse, scale, r, oldStab, newStab){
    var nf = function(x){ return x.toLocaleString('sv', { maximumFractionDigits:2 }); };
    console.log([
      key,
      points === 1 ? (scale != null && scale < 1 ? 'Rätt (' + Math.round(scale*100) + ' % av vinsten)' : 'Rätt') : lapse != null && lapse > SRS.lapseFactor ? 'Gult' : 'Fel',
      'sannolikhet att minnas ' + (r === null ? '– (ny)' : Math.round(r*100) + ' %'),
      'stabilitet ' + (oldStab === null ? '–' : nf(oldStab)) + ' → ' + nf(newStab) + ' dagar' +
        (oldStab === null ? ' (ny)' : ' (×' + nf(newStab/oldStab) + ')')
    ].join(' · '));
  }
};

window.jgqResurser = window.JGQ_DEBUG.resources;
window.addEventListener('load', function(){ setTimeout(window.jgqResurser, 0); });

})();

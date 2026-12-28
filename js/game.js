(function(){
'use strict';

/* ---------- 1. SETTINGS ---------- */
// Every tunable constant lives in settings.js (window.JGQ_SETTINGS). Each group gets a short alias here,
// so the code reads e.g. SRS.gain or FLY.msBase.
var CFG = window.JGQ_SETTINGS;
if(!CFG) throw new Error('settings.js is missing: load it before game.js');
var VIEW = CFG.view, SUN = CFG.sun, STAR = CFG.stars, ATMO = CFG.atmosphere, TEX = CFG.textures,
  FILES = CFG.files, MARK = CFG.markers, PLAY = CFG.play, UI = CFG.ui, SRS = CFG.spacing,
  DIFF = CFG.difficulty, FIELD = CFG.fields, KEYS = CFG.keys, AUDIO = CFG.audio, FLY = CFG.flight,
  HILITE = CFG.highlight, GEO = CFG.geo, FLAGS = CFG.flags, RENAMES = CFG.renames || {};
var R = Math.PI / 180;
var TANH = Math.tan(VIEW.fov/2 * R);   // tan of half the camera's field of view, used to size things on screen

// ---- Category registry (country game) ----
// Everything the country game needs to know about a kind of item is described here, once. The loader, the
// question text, the answer alternatives, the highlight colour, the flag and the unit words all read these objects,
// so a new category is ONE new entry in REGION_CATEGORIES (plus its GeoJSON file). Fields:
//   name      menu name; also the value of each item's FIELD.continent and the key in OTHER_CATEGORIES
//   typ       value of item.typ and the first part of the progress key ('stat:US-CA')
//   label     name in the console loading log
//   src       GeoJSON file
//   parse     function(geojson) -> [{ id, name, geom, difficulty, question? }]; id is the second part of the progress key
//   one, many unit words;  question, hint  texts on the question screen (hint null = show the item's continent)
//   color     highlight colour (null = HILITE.color);  zoom  fixed camera distance (null = fit to the shape)
//   flags     show a flag next to the name after answering
//   list      the loaded items (filled by loadRegionCategory);  state  'loading' | 'ok' | 'error'
// The countries themselves (grouped by continent, shapes from FILES.countries) are the one category without its own file.
var COUNTRY_CAT = { typ: 'land', one: 'land', many: 'länder', question: 'Vilket land?', hint: null, color: null, zoom: null, flags: true, list: [] };

// Difficulty from the file's own 'svårighet' property, otherwise 0.2 / 0.5 / 0.9 from two lists of codes
function tieredDifficulty(p, code, easy, medium){
  return p[FIELD.difficulty] != null ? p[FIELD.difficulty] : easy.indexOf(code) >= 0 ? 0.2 : medium.indexOf(code) >= 0 ? 0.5 : 0.9;
}

var REGION_CATEGORIES = [
  { name: GEO.statesCategory, typ: 'stat', label: 'Delstater', src: FILES.usStates,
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
  { name: GEO.fiCategory, typ: 'landskap', label: 'Landskap', src: FILES.fiRegions,
    one: 'landskap', many: 'landskap', question: 'Vilket landskap?', hint: 'Finland', color: null, zoom: GEO.regionZoom, parent: ['Finland'], parentAlso: ['Åland', 'Aland'],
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
  { name: GEO.seaCategory, typ: 'hav', label: 'Hav', src: FILES.marine,
    one: 'hav', many: 'hav', question: 'Vilket hav?', hint: '', color: HILITE.seaColor, zoom: null,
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
                   difficulty: p[FIELD.difficulty],
                   question: kind === 'ocean' || kind === 'sea' ? 'Vilket hav?' : 'Vilket vattenområde?' });
      });
      return out;
    } }
];
// The sea category stays in the registry but is only used when geo.seas is on
REGION_CATEGORIES = REGION_CATEGORIES.filter(function(c){ return c.typ !== 'hav' || GEO.seas; });
REGION_CATEGORIES.forEach(function(c){ c.list = []; c.state = 'loading'; c.flags = false; });
// Every category shown under "Övrig", by menu name (the pin game adds its own just below)
var OTHER_CATEGORIES = {};
REGION_CATEGORIES.forEach(function(c){ OTHER_CATEGORIES[c.name] = c; });

// Categories for the pin game (Städer), shown under "Övrig" like the sea and region categories of the country game.
// An item in platser.js belongs to a category when its  typ  equals the category's typ. The place name goes in  stad,
// the country or area in  land,  and  svårighet  works as for the capitals. Capitals (no typ) stay in the continents.
// To add a new kind of place: add a line here, then add the places to platser.js with that typ.
var PIN_CATEGORIES = [
  { name: 'Större städer', typ: 'stad', one: 'stad', many: 'städer' }
  // , { name: 'Berg', typ: 'berg', one: 'berg', many: 'berg' }
];
PIN_CATEGORIES.forEach(function(p){ OTHER_CATEGORIES[p.name] = p; });
function pinCategoryOf(c){
  var t = c[FIELD.type];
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
/* ---------- 2. QUESTIONS: edit platser.js, not this file ---------- */
var CITIES = window.PLATSER || [];
// Every item carries ONE progress key, set once when the item is created: 'Stockholm|Sverige' for places,
// 'land:Sverige' for countries (makeCountryItem), 'stat:US-CA' for regions (loadRegionCategory).
// A country and its capital are separate items with separate progress.
CITIES.forEach(function(c){ c.key = c.stad + '|' + c.land; });

/* ---------- 3. HELPERS ---------- */
function $(id){ return document.getElementById(id); }
function clamp(x, lo, hi){ return Math.max(lo, Math.min(hi, x)); }
function clampZ(z){ return clamp(z, VIEW.minZ, VIEW.maxZ); }
function clampTilt(x){ return clamp(x, -VIEW.maxTilt, VIEW.maxTilt); }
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
// Flight easing: quick quadratic start up to FLY.accel, then a long braking curve of power FLY.soft.
// The two parts meet with the same speed, so there is no jolt where they join.
function smooth01(x){ x = clamp(x, 0, 1); return x*x*(3 - 2*x); }
function flyEase(t){
  var a = FLY.accel, k = FLY.soft, B = 1/(1 + k*a/(2*(1 - a))), A = 1 - B;
  return t < a ? A*(t/a)*(t/a) : 1 - B*Math.pow((1 - t)/(1 - a), k);
}
function fitZ(th){ th = Math.max(th, 0.04); return clampZ(Math.cos(th) + Math.sin(th)/(VIEW.fit*TANH)); }
function subsolar(){
  var now = new Date(), N = (now - Date.UTC(now.getUTCFullYear(),0,1))/864e5 + 1,
      lat = -23.44*Math.cos(2*Math.PI/365*(N+10)), B = 2*Math.PI*(N-81)/364,
      eot = 9.87*Math.sin(2*B) - 7.53*Math.cos(B) - 1.5*Math.sin(B),
      h = now.getUTCHours() + now.getUTCMinutes()/60 + now.getUTCSeconds()/3600,
      lon = SUN.lon !== null ? SUN.lon : 15*(12 - h - eot/60);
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
        pos.push(prev.x*HILITE.borderR, prev.y*HILITE.borderR, prev.z*HILITE.borderR, q.x*HILITE.borderR, q.y*HILITE.borderR, q.z*HILITE.borderR);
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
  if(geom && geom.type === 'Point') return [{ ctr: vec(geom.coordinates[1], geom.coordinates[0]), rad: 1.5*GEO.ringMinDeg*R }];
  var polys = polygonsOf(geom),
      km2 = polys.reduce(function(sum, p){ return sum + ringArea(p[0]); }, 0)*111.32*111.32;
  if(!polys.length || geom.noRings || km2 > GEO.smallKm2) return [];
  var groups = [];
  polys.forEach(function(p){
    var sum = new THREE.Vector3();
    p[0].forEach(function(q){ sum.add(vec(q[1], q[0])); });
    var c = sum.normalize(), pts = p[0].map(function(q){ return vec(q[1], q[0]); }),
        g = groups.filter(function(g){ return angleBetween(g.ctr, c) < GEO.ringGroupDeg*R; })[0];
    if(g) g.pts = g.pts.concat(pts);
    else groups.push({ ctr: c, pts: pts });
  });
  return groups.map(function(g){
    var circle = enclosingCircle(g.pts);
    return { ctr: circle.ctr, rad: Math.max(circle.rad + GEO.ringMarginDeg*R, GEO.ringMinDeg*R) };
  });
}
// Smallest circle around a set of unit vectors (close approximation): the centre takes ever smaller steps towards the farthest point
function enclosingCircle(pts){
  var ctr = pts[0].clone(), rad = 0;
  function farthest(){
    var best = pts[0];
    rad = 0;
    pts.forEach(function(v){ var d = angleBetween(ctr, v); if(d > rad){ rad = d; best = v; } });
    return best;
  }
  for(var i = 1; i <= 200; i++) ctr.lerp(farthest(), 1/(i + 1)).normalize();
  farthest();   // the radius for the final centre
  return { ctr: ctr, rad: rad };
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
             .add(v.clone().multiplyScalar(Math.sin(g.rad)*Math.sin(t))).multiplyScalar(HILITE.borderR);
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
// always sits in the right constellation (also when SUN.lon is fixed).
function skyTurn(){ return subsolar().lon - sunRA(); }

// Colour from the B-V index: approximate blackbody temperature -> RGB, then blended toward white by STAR.color
function starColor(bv){
  var T = 4600*(1/(0.92*bv + 1.7) + 1/(0.92*bv + 0.62)),
      t = clamp(T, 1000, 40000)/100,
      r = t <= 66 ? 255 : 329.698727446*Math.pow(t - 60, -0.1332047592),
      g = t <= 66 ? 99.4708025861*Math.log(t) - 161.1195681661 : 288.1221695283*Math.pow(t - 60, -0.0755148492),
      b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231*Math.log(t - 10) - 305.0447927307;
  return [r, g, b].map(function(x){ return 1 + (clamp(x, 0, 255)/255 - 1)*STAR.color; });
}


function buildConstellations(){
  var segs = [], name, i;
  for(name in window.CONSTELLATIONS) for(i = 0; i < window.CONSTELLATIONS[name].length; i++) segs.push(window.CONSTELLATIONS[name][i]);
  var pos = new Float32Array(segs.length*6);
  segs.forEach(function(s, k){
    var a = vec(s[1], s[0], STAR.radius), b = vec(s[3], s[2], STAR.radius);
    pos.set([a.x, a.y, a.z, b.x, b.y, b.z], k*6);
  });
  var geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  var lines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({
    color: 0x9bb8d6, transparent: true, opacity: STAR.lineOpacity, depthWrite: false
  }));
  lines.frustumCulled = false;
  return lines;
}

// One Points object with every star (a single draw call). Returns null if stars.js is missing or empty.
function buildStars(pxRatio){
  var S = window.STARS, i, k = 0, n = 0;
  if(!S || S.length < 4) return null;
  for(i = 0; i < S.length; i += 4) if(S[i+2]/10 <= STAR.magLimit) n++;
  if(!n) return null;
  var pos = new Float32Array(n*3), col = new Float32Array(n*3), size = new Float32Array(n), alpha = new Float32Array(n);
  for(i = 0; i < S.length; i += 4){
    var m = S[i+2]/10; if(m > STAR.magLimit) continue;
    var v = vec(S[i+1]/100, S[i]/100, STAR.radius), c = starColor(S[i+3]/10);
    pos[3*k] = v.x; pos[3*k+1] = v.y; pos[3*k+2] = v.z;
    col[3*k] = c[0]; col[3*k+1] = c[1]; col[3*k+2] = c[2];
    size[k]  = clamp(STAR.minPx + (6 - m)*STAR.grow, STAR.minPx, STAR.maxPx);
    alpha[k] = clamp((STAR.faint + (6 - m)*STAR.step)*STAR.bright, 0, 1);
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
  var cur = ('0' + (new Date().getMonth() + 1)).slice(-2), last = null;
  try{ last = localStorage.getItem(KEYS.textureMonth); }catch(e){}
  return last && /^\d\d$/.test(last) && last !== cur ? FILES.textureDir + 'earth_' + last + '.avif' : null;
}
function textureUrl(){
  return FILES.textureDir + 'earth_' + ('0' + (new Date().getMonth() + 1)).slice(-2) + '.avif';
}
function fullUrl(p){ try{ return new URL(p, location.href).href; }catch(e){ return p; } }

// --- Debug logging lives in debug.js. Without that file every call below does nothing. ---
var DBG = window.JGQ_DEBUG || {};
['processingStart', 'processed', 'texture', 'countries', 'noParentShape', 'missingFlag', 'orphans', 'answer'].forEach(function(n){
  if(!DBG[n]) DBG[n] = function(){};
});
if(!DBG.loadLog) DBG.loadLog = function(){ return function(){}; };
var loadLog = DBG.loadLog;
// fetch + JSON.parse with timing
function timedJson(label, url, opts){
  var done = loadLog(label, url);
  return fetch(url, opts).then(function(r){ if(!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).then(function(gj){
    done();
    return gj;
  });
}

// Start the downloads that the first screen depends on right away, in parallel with Three.js
var PREFETCH = {};
PREFETCH.countries = timedJson('Länder', FILES.countries, { priority: 'high' });
PREFETCH.countries.catch(function(){});   // the error is reported by loadCountries
try{ var pre = new Image(); pre.crossOrigin = 'anonymous'; pre.src = FILES.texturePreview; }catch(e){}
function shuffle(a){
  a = a.slice();
  for(var i=a.length-1; i>0; i--){ var j = Math.floor(Math.random()*(i+1)), t=a[i]; a[i]=a[j]; a[j]=t; }
  return a;
}
function fmt(n){ return Math.round(n).toLocaleString('sv'); }
function esc(s){ return String(s).replace(/[&<>"]/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); }

/* ---------- 4. GLOBE ENGINE ---------- */
function createGlobe(host, onPlace){
  var G = { keep:0, raf:0, target:null, camZ:VIEW.defZ, pts:{}, down:null, pinch:null, moved:false,
            guess:null, ans:null, locked:false, sunOn:true, pinOff:false };
  G.dragRot = null;
  G.keys = { left:0, right:0, up:0, down:0 }; G.keyT = 0;   // arrow keys / WASD
  var _sunPos = new THREE.Vector3(), _sunView = new THREE.Vector3();

  var ren = new THREE.WebGLRenderer({ antialias:true, alpha:true });
  ren.setPixelRatio(Math.min(window.devicePixelRatio || 1, VIEW.maxDpr));
  var cv = ren.domElement; cv.style.opacity = 0; host.appendChild(cv);

  var sc = new THREE.Scene(), cam = new THREE.PerspectiveCamera(VIEW.fov, 1, 0.05, VIEW.far);
  cam.position.z = VIEW.defZ;

  // Country highlight: a transparent equirectangular canvas, blended over the globe in its shader
  var hiCv = document.createElement('canvas'), hiW = Math.min(HILITE.res, ren.capabilities.maxTextureSize);
  hiCv.width = hiW; hiCv.height = hiW/2;
  var hiCtx = hiCv.getContext('2d'), hiTex = new THREE.CanvasTexture(hiCv);
  hiTex.generateMipmaps = false; hiTex.minFilter = THREE.LinearFilter;
  var hiU = { value: hiTex }, hiOnU = { value: 0 }, hiColU = { value: new THREE.Color(HILITE.color) };

  var sunLocal = vec(subsolar().lat, subsolar().lon);
  var sunU = { value: sunLocal.clone() }, nightU = { value: SUN.nightBrightness };
  var lightsU = { value: blackTex() }, lightStrU = { value: TEX.lights };
  var mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  mat.onBeforeCompile = function(sh){
    sh.uniforms.sunDir = sunU; sh.uniforms.night = nightU;
    sh.uniforms.lightsMap = lightsU; sh.uniforms.lightStr = lightStrU;
    sh.uniforms.hiMap = hiU; sh.uniforms.hiOn = hiOnU; sh.uniforms.hiCol = hiColU;
    sh.uniforms.hiStr = { value: HILITE.fill }; sh.uniforms.parStr = { value: HILITE.parentFill }; sh.uniforms.parLit = { value: HILITE.parentLit }; sh.uniforms.dimOut = { value: HILITE.dimOutside };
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
        'vec3 lit = max(texture2D(lightsMap,luv).rgb - vec3(' + TEX.nightBlack.toFixed(4) + '), 0.0) / (1.0 - ' + TEX.nightBlack.toFixed(4) + ');\n' +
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
      nightGlowU = { value: ATMO.nightGlow }, sunAmtU = { value: 1 };                                     // both change with the sun toggle
  var glow = new THREE.Mesh(
    new THREE.SphereGeometry(ATMO.radius, 64, 48),
    new THREE.ShaderMaterial({
      uniforms: {
        sunDir: glowSunDir, sunPos: glowSunPos, vis: glowVis,
        colLine: { value: new THREE.Color(ATMO.colLine) },
        colSky:  { value: new THREE.Color(ATMO.colSky) },
        colSun:  { value: new THREE.Color(ATMO.colSun) },
        lineW: { value: ATMO.lineWidth },   skyW:  { value: ATMO.skyWidth },
        lineStr: { value: ATMO.lineStrength }, skyStr: { value: ATMO.skyStrength },
        sunStr: { value: ATMO.sunStrength }, sunReach: { value: ATMO.sunReach },
        nightGlow: nightGlowU, sunAmt: sunAmtU,
        outer: { value: ATMO.radius - 1.0 }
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
  sun.scale.set(SUN.size, SUN.size, 1); sc.add(sun);

  var unitSphere = new THREE.SphereGeometry(1,16,12), ray = new THREE.Raycaster();

  G.home = function(){
    // Initial view when the page loads: centred roughly on Europe
    var europe = { lat: 50, lon: 15 };

    globe.rotation.x = europe.lat * R;
    globe.rotation.y = -Math.PI/2 - europe.lon * R;
    globe.rotation.z = 0;

    G.camZ = VIEW.defZ;
    cam.position.z = VIEW.defZ;
    G.target = null;
  };
  G.home();

  // Between questions: a region game glides to its region; a global game stays where it is and just zooms out
  G.resetView = function(view, smooth){
    if(smooth){ G.target = null; if(view) G.flyTo(view); else G.zoomOut(); return; }   // the pin game: a gentle flight
    G.target = null;
    if(view){ G.target = rotationFor(view); G.camZ = view.z; }
    else G.camZ = VIEW.defZ;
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
      t0: performance.now(), dur: clamp(FLY.msBase + FLY.msPerRad*ang, FLY.msMin, FLY.msMax),
      y0: y0, x0: x0, dy: wrap(to.y - y0), dx: to.x - x0, z0: z0, z1: z1,
      h: Math.min(ang*FLY.arc*smooth01((ang - FLY.arcFrom)/(FLY.arcFull - FLY.arcFrom)), Math.max(0, VIEW.defZ + 0.8 - Math.max(z0, z1)))
    };
    kick();
  };
  // Zoom out (to VIEW.pinZoom at most) without moving the view; the player steers to the next place.
  // A zoom-only flight does not touch the rotation and does not stop when the player starts dragging.
  G.zoomOut = function(){
    var z0 = cam.position.z, z1 = Math.max(z0, VIEW.pinZoom);
    G.target = null;
    if(z1 - z0 < .01){ G.flight = null; G.camZ = z0; kick(); return; }
    G.flight = { t0: performance.now(), dur: FLY.msBase, y0: globe.rotation.y, x0: globe.rotation.x, dy: 0, dx: 0,
                 z0: z0, z1: z1, h: 0, zoomOnly: true };
    kick();
  };
  G.worldOf = function(v){ return v.clone().applyQuaternion(globe.quaternion); };   // globe frame -> world
  G.setKey = function(dir, on){
    var any = G.keys.left || G.keys.right || G.keys.up || G.keys.down;
    G.keys[dir] = on ? 1 : 0;
    if(on && !any) G.keyT = performance.now();
    if(on) kick();
  };
  G.releaseKeys = function(){ G.keys.left = G.keys.right = G.keys.up = G.keys.down = 0; };

  function frame(){
    G.raf = 0;
    var busy = G.keep > 0; if(busy) G.keep--;
    var kx = G.keys.right - G.keys.left, ky = G.keys.up - G.keys.down, nowT = performance.now();
    if(kx || ky){   // arrow keys / WASD steer the camera around the globe
      var len = Math.hypot(kx, ky), dt = Math.min(0.05, (nowT - G.keyT)/1000),
          step = VIEW.keySpeed*clamp((cam.position.z - 1)/3.2, .05, 1.2)*dt;   // slower when zoomed in, like dragging
      if(G.flight && !G.flight.zoomOnly){ G.flight = null; land(); }
      G.target = null; G.dragRot = null;
      globe.rotation.y -= kx/len*step;                                       // east = the globe turns the other way
      globe.rotation.x = clampTilt(globe.rotation.x + ky/len*step);
      busy = true;
    }
    G.keyT = nowT;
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

    var s = clamp((cam.position.z-1)/3.2, .08, 1)*VIEW.markerScale, c = mk.children;
    for(var n=0; n<c.length; n++) if(c[n].isMesh) c[n].scale.setScalar(c[n].userData.size*s);
    if(pinFx){ if(animatePin(nowT, s)) busy = true; }

    _sunPos.copy(sunLocal).applyQuaternion(globe.quaternion).multiplyScalar(SUN.dist);
    sun.position.copy(_sunPos);
    glowSunDir.value.copy(sunLocal).applyQuaternion(globe.quaternion);
    glowSunPos.value.copy(sun.position);
    glowVis.value = clamp((cam.position.z - ATMO.radius) / 0.5, 0, 1);   // fade out as the camera nears the glow
    glow.visible = glowVis.value > 0;
    cam.updateMatrixWorld();
    _sunView.copy(_sunPos).applyMatrix4(cam.matrixWorldInverse);
    var fade = 0;
    if(_sunView.z < 0){                          // in front of the camera
      // Half the glow's size in screen units (NDC, where the frame edge is at ±1)
      var hy = (SUN.size * SUN.visible / 2) / (-_sunView.z * TANH),
          hx = hy / cam.aspect;
      _sunPos.project(cam);
      // 1 while well inside the frame, 0 once the whole glow has left it
      var fx = (1 + hx - Math.abs(_sunPos.x)) / (SUN.fade + hx),
          fy = (1 + hy - Math.abs(_sunPos.y)) / (SUN.fade + hy);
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
  // The flag game only shows the globe as a soft background behind its board, so it makes do with the small preview: the large
  // textures (day, night lights) are not fetched until a game that needs them is chosen. G.loadDetail() starts them (once).
  var detailWanted = !game.board, detailStarted = false, previewSettled = false;
  function startDetail(){ if(detailStarted) return; detailStarted = true; loadTex(); }
  G.loadDetail = function(){ detailWanted = true; if(previewSettled) startDetail(); };
  // Full texture arrived (or everything failed): drop the note and remember which month's file is now cached
  function fullTexDone(url){
    texFull = true; hideDetailNote();
    try{ var m = /earth_(\d\d)\.avif$/.exec(url); if(m) localStorage.setItem(KEYS.textureMonth, m[1]); }catch(e){}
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
  var detailDue = false;   // the delay has passed and the full texture is still loading
  // The note belongs to the globe: never behind the start page or the results screen (body.ov), only during a game
  function syncDetailNote(){
    if(!detailDue || texFull || document.body.classList.contains('ov')){ hideDetailNote(); return; }
    if(detailNote) return;
    {
      detailNote = document.createElement('div');
      detailNote.textContent = 'Laddar mer detalj...';
      detailNote.setAttribute('role', 'status');
      detailNote.style.cssText = 'position:fixed;left:50%;bottom:max(6px,env(safe-area-inset-bottom));transform:translateX(-50%);' +
        'z-index:1000;padding:4px 12px;border-radius:12px;background:rgba(0,0,0,.55);color:#fff;' +
        'font:12px/1.3 system-ui,sans-serif;pointer-events:none;transition:opacity .4s;opacity:0';
      document.body.appendChild(detailNote);
      requestAnimationFrame(function(){ if(detailNote) detailNote.style.opacity = 1; });
    }
  }
  function showDetailNote(){ setTimeout(function(){ detailDue = true; syncDetailNote(); }, UI.detailNoteDelay); }
  G.syncDetailNote = syncDetailNote;
  function hideDetailNote(){
    if(!detailNote) return;
    var n = detailNote; detailNote = null; n.style.opacity = 0;
    setTimeout(function(){ n.remove(); }, 450);
  }
  // The preview goes first and alone; the large textures start when it has loaded (or failed)
  function loadPreview(){
    var done = loadLog('Förhandsbild', FILES.texturePreview);
    new THREE.TextureLoader().load(FILES.texturePreview, function(t){
      done();
      t.generateMipmaps = false; t.minFilter = THREE.LinearFilter;
      preview = t; mat.map = t; mat.needsUpdate = true;
      cv.style.transition = 'opacity .25s'; cv.style.opacity = 1; kick();
      previewSettled = true;
      if(detailWanted) startDetail(); else warmSounds();   // preview only: the sounds still get fetched (loadTex normally does that)
    }, undefined, function(){
      console.warn('Kunde inte ladda ' + fullUrl(FILES.texturePreview));
      previewSettled = true;
      startDetail();   // no preview to show: the full texture is the only picture there will be
    });
  }
  function loadTex(){
    var url = textureUrl();
    showDetailNote(); startInterim();
    var done = loadLog('Jordtextur', url);
    new THREE.TextureLoader().load(url, function(t){
      done();
      warmSounds(); fullTexDone(url);
      t.generateMipmaps = true; t.minFilter = THREE.LinearFilter;
      t.anisotropy = ren.capabilities.getMaxAnisotropy();
      mat.map = t; mat.needsUpdate = true;
      if(preview){ preview.dispose(); preview = null; }
      var max = ren.capabilities.maxTextureSize, im = t.image;
      DBG.texture(url, im.width, max);
      cv.style.transition = 'opacity .25s'; cv.style.opacity = 1; kick();
      loadNight();   // the lights come last
    }, undefined, function(){
      texFull = true; hideDetailNote();
      if(!preview) mat.color.set(0x9fc3d6);   // with a preview on screen, keep it untinted
      cv.style.opacity = 1; kick();
      loadNight();   // the day texture failed: the lights are still loaded
      $('msg').textContent = 'Kunde inte ladda ' + fullUrl(url) + ' (filen saknas, har fel namn eller kan inte öppnas av webbläsaren).';
    });
  }
  // Night-side lights: loaded in the background
  function loadNight(){
    var done = loadLog('Nattljus', FILES.textureNight);
    new THREE.TextureLoader().load(FILES.textureNight, function(t){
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
    mk.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color:MARK.arc })));
  }
  // A pin drops into place and a ring spreads out from it: the guess when it is placed or moved (so a tap that did
  // not register is noticed before checking), the right place when the answer is shown. With reduced motion the ring
  // only fades, in place.
  var PIN_MS = 1200, pinFx = null, ringGeo = new THREE.RingGeometry(.76, 1, 48),
      calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion:reduce)').matches;
  // dots = the meshes of one pin, the solid dot last.
  function startPinFx(dots, color){
    var dot = dots[dots.length-1];
    var ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color:color, transparent:true, opacity:0, depthTest:false, depthWrite:false }));
    ring.position.copy(dot.position).multiplyScalar(1.004);
    ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dot.position.clone().normalize());   // flat against the ground
    ring.userData.size = dot.userData.size;
    mk.add(ring);
    pinFx = { dots:dots, ring:ring, t0:performance.now() };
    kick();
  }
  // One frame of the animation (s = the current marker scale); false when it is over
  function animatePin(now, s){
    var fx = pinFx;
    var t = clamp((now - fx.t0)/PIN_MS, 0, 1),
        drop = Math.pow(1 - Math.min(1, t*2.2), 3), spread = 1 - Math.pow(1 - t, 3);
    fx.dots.forEach(function(d){ d.scale.setScalar(d.userData.size*s*(calm ? 1 : 1 + 1.2*drop)); });
    fx.ring.scale.setScalar(fx.ring.userData.size*s*(calm ? 2.6 : 1.5 + 2.7*spread));
    fx.ring.material.opacity = .65*(1 - t*t);
    if(t < 1) return true;
    mk.remove(fx.ring); fx.ring.material.dispose(); pinFx = null;
    return false;
  }
  function marks(){
    pinFx = null;
    while(mk.children.length){
      var m = mk.children[mk.children.length-1]; mk.remove(m);
      if(!m.isMesh) m.geometry.dispose(); m.material.dispose();
    }
    if(G.ans){
      dot(G.ans.lat, G.ans.lon, MARK.truth, .045, .35);
      dot(G.ans.lat, G.ans.lon, MARK.truth, .022, 1);
      if(G.guess) arc(G.guess, G.ans);
    }
    if(G.guess) dot(G.guess.lat, G.guess.lon, MARK.guess, .024, 1);
    kick();
  }

  // Show the answer and frame both pins
  G.reveal = function(ans){
    G.ans = ans; G.locked = true; marks();
    startPinFx(mk.children.slice(0, 2), MARK.truth);   // marks() adds the two dots of the right place first
    var guess = G.guess, p = vec(guess.lat,guess.lon), q = vec(ans.lat,ans.lon),
        ang = angleBetween(p,q), z = fitZ(ang/2), centre = p.clone().add(q);
    if(ang/2 > Math.acos(1/z)*.92){
      z = VIEW.maxZ;
      if(ang > 3.1) centre = q.clone();
      else { var s = Math.min(Math.acos(1/z)*.8, ang/2); centre = slerp(p,q,ang,(ang-s)/ang); }
    }
    var mid = centre.length() > .05 ? latlon(centre) : ans;
    G.flyTo({ lat: mid.lat, lon: mid.lon, z: Math.max(z, VIEW.revealZ) });   // the same gentle flight as in the country game
  };

  // Highlight one country (a GeoJSON geometry), or none with null
  var border = null, parentBorder = null;
  G.highlight = function(geom, color, parent){
    hiColU.value.set(color || HILITE.color);
    if(border){ globe.remove(border); border.geometry.dispose(); border.material.dispose(); border = null; }
    if(geom){
      border = new THREE.LineSegments(borderGeometry(geom), new THREE.LineBasicMaterial({ color: color || HILITE.color }));
      globe.add(border);   // child of the globe, so it turns with it; the globe hides the part on the far side
    }
    if(parentBorder){ globe.remove(parentBorder); parentBorder.geometry.dispose(); parentBorder.material.dispose(); parentBorder = null; }
    if(geom && parent){
      parentBorder = new THREE.LineSegments(borderGeometry(parent), new THREE.LineBasicMaterial({ color: color || HILITE.color, transparent: true, opacity: HILITE.parentBorder }));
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
    nightU.value = on ? SUN.nightBrightness : 1;           // night shading
    lightStrU.value = on ? TEX.lights : 0;       // city lights
    nightGlowU.value = on ? ATMO.nightGlow : 1;   // atmosphere: even all round when the sun is off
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
    marks(); startPinFx(mk.children.slice(-1), MARK.guess); onPlace(G.guess);   // marks() adds the guess last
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
var G, order, idx, results, t0, timerId, currentMode, advanceId, roundRecall = [];

function clock(ms){ var s = Math.floor(ms/1000); return Math.floor(s/60) + ':' + ('0' + (s%60)).slice(-2); }
function tick(){ $('timer').textContent = clock(Date.now() - t0); }

/* --- Game type (Länder / Städer / Flaggor), saved in localStorage --- */
var gameType = (function(){
  try{ var v = localStorage.getItem(KEYS.gameType); if(UI.gameTypes.some(function(t){ return t.id === v; })) return v; }catch(e){}
  return UI.defaultType;
})();
/* --- Game types as strategy objects ---
   The rest of the file asks `game` what to do instead of checking which game is being played.
   Every game provides the same members:
     id, bodyClass, smoothReset, othersSwitch, modesTitle, progressLabel, scoreLabel, colName, colValue
     lead()                text under the menu title           emptyText()          text on an empty category card
     groupLabel(k)         menu label of a continent           unitWord(n)          'land' / 'länder', 'stad' / 'städer'
     poolUnit(pool)        unit word for the results note      items()              every item of the game
     trackedItems()        the items the progress bar counts   isLoading()          item lists still downloading
     categoryOf(c)         menu group of an item               inPlay(c)            filter besides the difficulty level
     difficultyRaw(c)      the item's difficulty value         startView(mode, c)   camera for the first question
     beforeNext()          camera between questions            present(c)           put question c on the screen
     check()               main button, a guess is waiting     resultCell(r)        cell in the results table
   A new game = another object with these members, an entry in UI.gameTypes and one in GAMES.
   A game that is one board instead of one question at a time (FlagGame) also sets  board: true  (startGame then calls startFlags)
   and  rounds  (how many items one round draws, instead of PLAY.rounds). */
var CountryGame = {
  id: 'land', bodyClass: true, smoothReset: false, othersSwitch: false,
  modesTitle: 'Länder', progressLabel: 'Framsteg', masteredText: 'Grattis! Du kan alla länder.', scoreLabel: 'rätt svar', colName: 'Land', colValue: 'Svar',
  lead: function(){ return 'Lär dig känna igen världens länder, tio länder per omgång.'; },
  emptyText: function(){
    return countriesState === 'loading' ? 'Laddar länder…'
         : countriesState === 'error' ? 'Kunde inte ladda ' + FILES.countries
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
  categoryOf: function(c){ return c[FIELD.continent]; },
  inPlay: function(){ return true; },
  difficultyRaw: function(c){ return c[FIELD.countryDifficulty] != null ? c[FIELD.countryDifficulty] : c[FIELD.difficulty]; },
  startView: function(mode){ return mode.view; },
  beforeNext: function(){ G.next(currentMode.view); },
  present: function(c){
    var cat = c.cat, info = infoOf(c), hiColor = colorOf(cat);
    $('city').textContent = c.question || cat.question;
    $('hint').textContent = cat.hint != null ? cat.hint : (c[FIELD.continent] || '');
    $('msg').textContent = '';
    $('btn').hidden = true;   // the country game moves on by itself
    G.pinOff = true;
    G.highlight(info.geom, hiColor, info.parent);
    $('arrow').style.color = hiColor;
    G.flyTo(info.view);
    arrowView = info.view;
    var fc = cat.flags ? flagCode(c.land) : null;
    if(fc) new Image().src = FILES.flags + fc + '.svg';
    $('choices').classList.add('waiting');   // before the new names go in, so they never flash
    $('choices').innerHTML = choicesFor(c).map(function(n, k){
      return '<button type="button" data-n="' + esc(n) + '"><span class="k">' + (k+1) + '</span>' + esc(n) + '</button>';
    }).join('');
    $('choices').hidden = false;
    G.setLift(choicesLift());
    // Hidden (but keeping their place) while the camera flies, so the player can try to recognise the country first
    clearTimeout(revealId);
    G.onLand = function(){ revealId = setTimeout(function(){ $('choices').classList.remove('waiting'); }, PLAY.choicesDelay); };
  },
  check: function(){},   // answers come from the buttons (answerCountry), not from the main button
  resultCell: function(r){ return '<span role="img" aria-label="' + (r.ok ? 'Rätt' : 'Fel') + '">' + (r.ok ? '✓' : '✗') + '</span>'; }
};

var PinGame = {
  id: 'stad', bodyClass: false, smoothReset: true, othersSwitch: true,
  modesTitle: 'Huvudstäder', progressLabel: 'Framsteg', masteredText: 'Grattis! Du kan alla städer.', scoreLabel: 'rätt', colName: 'Plats', colValue: 'Avstånd',
  lead: function(){
    return othersActive() ? 'Lär dig var världens städer ligger, tio städer per omgång.'
                          : 'Lär dig var världens huvudstäder och andra platser ligger, tio per omgång.';
  },
  emptyText: function(){ return 'Inga städer med de här inställningarna'; },
  groupLabel: function(k){ return genitive(k) + (othersActive() ? ' städer' : ' huvudstäder'); },
  unitWord: function(n){ return n === 1 ? 'stad' : 'städer'; },
  poolUnit: pinUnit,
  items: function(){ return CITIES; },
  trackedItems: function(){ return CITIES.filter(function(c){ return UI.showOthersSwitch || isCapital(c) || !!pinCategoryOf(c); }); },
  isLoading: function(){ return false; },
  // The menu category of a place: its own category (PIN_CATEGORIES), otherwise its continent
  categoryOf: function(c){ var p = pinCategoryOf(c); return p ? p.name : c[FIELD.continent]; },
  inPlay: function(c){ return othersOn || isCapital(c) || !!pinCategoryOf(c); },
  difficultyRaw: function(c){ return c[FIELD.difficulty]; },
  startView: function(mode, first){ return firstPinView(first) || mode.view; },
  beforeNext: function(){ $('tags').textContent = ''; G.next(undefined, true); },   // no distance text left over from the last place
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

/* Flag game: not a question-by-question game but one board. The five flags of the round are picked exactly like the
   questions of the other games (pickWeighted over the checked continents and the level), and the player pairs them with
   five country names until every pair is right. `board: true` makes startGame hand over to startFlags() (see "Flag game: the board").
   Each flag is its own item (key 'flagga:Sverige'), so flags have their own progress, separate from the country and the capital. */
var FLAG_LIST = [];   // filled by loadCountries: a copy of every country item that has a flag
var FlagGame = {
  id: 'flagga', bodyClass: false, smoothReset: false, othersSwitch: false, board: true, rounds: FLAGS.count,
  modesTitle: 'Flaggor', progressLabel: 'Framsteg', masteredText: 'Grattis! Du kan alla flaggor.', scoreLabel: '', colName: 'Land', colValue: 'Första försöket',
  lead: function(){ return 'Para ihop flaggor med länder, fem flaggor per omgång.'; },
  emptyText: function(){
    return countriesState === 'loading' ? 'Laddar flaggor…'
         : countriesState === 'error' ? 'Kunde inte ladda ' + FILES.countries
         : 'Inga flaggor med de här inställningarna';
  },
  groupLabel: function(k){ return genitive(k) + ' flaggor'; },
  unitWord: function(n){ return n === 1 ? 'flagga' : 'flaggor'; },
  poolUnit: function(){ return 'flaggor'; },
  items: function(){ return FLAG_LIST; },
  trackedItems: function(){ return FLAG_LIST; },
  isLoading: function(){ return countriesState === 'loading'; },
  categoryOf: function(c){ return c[FIELD.continent]; },
  inPlay: function(){ return true; },
  difficultyRaw: function(c){ return c[FIELD.countryDifficulty] != null ? c[FIELD.countryDifficulty] : c[FIELD.difficulty]; },
  startView: function(mode){ return mode.view; },   // the globe turns to the continent behind the board
  beforeNext: function(){}, present: function(){}, check: function(){},   // unused: the board handles its own answers
  resultCell: function(r){
    return '<span role="img" aria-label="' + (r.ok ? 'Rätt' : 'Fel') + '">' + (r.ok ? '✓' : '✗') + '</span>';
  }
};

var GAMES = { land: CountryGame, stad: PinGame, flagga: FlagGame };   // keyed by the ids in UI.gameTypes
var game = GAMES[gameType];

/* --- Countries from ne_50m_admin_0_countries.json. A country is represented by its capital's entry in platser.js,
       so it gets the capital's difficulty and continent. --- */
var COUNTRY = {}, COUNTRY_LIST = COUNTRY_CAT.list, countriesState = 'loading';   // COUNTRY[item.key] = { geom, view }
function regionItems(){ return [].concat.apply([], REGION_CATEGORIES.map(function(c){ return c.list; })); }
function regionsLoading(){ return REGION_CATEGORIES.some(function(c){ return c.state === 'loading'; }); }
function colorOf(cat){ return cat.color || HILITE.color; }
function items(){ return game.items(); }
function infoOf(c){ return COUNTRY[c.key]; }   // { geom, view } of a country or a region
function isOtherCat(id){ return !!OTHER_CATEGORIES[id]; }
// A country is its own item (a copy of its capital's entry, so it keeps the capital's continent and difficulty)
function countryKey(c){ return 'land:' + c.land; }
function makeCountryItem(c){ var it = Object.assign({}, c); it.key = countryKey(c); it.cat = COUNTRY_CAT; return it; }

// Centre and zoom for a country: framed on its largest land mass (so France is not zoomed out to fit French Guiana)
// Centre and zoom for a country. Framed on its largest land mass plus other large parts nearby
// (both halves of Malaysia, the big islands of Indonesia), but not on far-away ones (Alaska, French Guiana).
function countryView(geom){
  if(geom.type === 'Point'){
    var pc = vec(geom.coordinates[1], geom.coordinates[0]);
    return { lat: geom.coordinates[1], lon: geom.coordinates[0], z: GEO.minZ, ctr: pc, north: pc, ew: 0 };
  }
  var parts = polygonsOf(geom).map(function(p){
    var sum = new THREE.Vector3();
    p[0].forEach(function(q){ sum.add(vec(q[1], q[0])); });
    return { ring: p[0], area: ringArea(p[0]), mid: sum.normalize() };
  }).sort(function(a, b){ return b.area - a.area; });
  var scattered = smallRings(geom).length > 1,   // small country with more than one island group: frame them all
      main = scattered ? parts : parts.filter(function(p){
        return p.area >= parts[0].area*GEO.mainPartShare && angleBetween(p.mid, parts[0].mid) <= GEO.mainPartDeg*R;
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
  return { lat: ll.lat, lon: ll.lon, z: clamp(fitZ(Math.min(1.4, th*(scattered ? GEO.scatterZoomOut : main.length > 1 ? 1.3 : GEO.zoomOut))), GEO.minZ, VIEW.defZ),
           ctr: ctr, north: vec(north[1], north[0]), ew: ew };
}
// Narrow (portrait) screens: zoom out further if the country would not fit sideways
function fitWidth(view, aspect){
  if(!view.ew || aspect >= 1) return view.z;
  var needed = Math.cos(view.ew) + Math.sin(view.ew)/(0.85*TANH*aspect);
  return Math.max(view.z, Math.min(needed, VIEW.defZ));
}

function loadCountries(){
  var norm = function(s){ return String(s == null ? '' : s).trim().toLowerCase(); };
  return PREFETCH.countries.then(function(gj){
    DBG.processingStart('Länder');   // processing starts now, not when the file arrived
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
      var ft = byName[norm(GEO.aliases[c.land] || c.land)];
      if(ft && used.indexOf(ft) < 0) claim(c, ft);
    });
    // 2. By the capital's position: the shape that contains it, or else the nearest shape within GEO.matchKm
    var bbox = feats.map(function(ft){
      var b = [180, 90, -180, -90];
      polygonsOf(ft.geometry).forEach(function(p){ p[0].forEach(function(q){
        b[0] = Math.min(b[0], q[0]); b[1] = Math.min(b[1], q[1]); b[2] = Math.max(b[2], q[0]); b[3] = Math.max(b[3], q[1]);
      }); });
      return b;
    });
    capitals.forEach(function(c){
      if(COUNTRY[countryKey(c)]) return;
      var best = null, bestKm = GEO.matchKm, pad = GEO.matchKm/111 + 0.5;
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
    COUNTRY_LIST.forEach(function(c){   // one flag item per country that has a flag (own progress key)
      var code = flagCode(c.land);
      if(!code) return;
      var f = Object.assign({}, c); f.key = 'flagga:' + c.land; f.flag = code; FLAG_LIST.push(f);
    });
    DBG.countries(COUNTRY_LIST.length, capitals.length, byCoord, missing, FILES.countries);
    DBG.processed('Länder');
    countriesState = 'ok';
  }).catch(function(e){
    countriesState = 'error';
    console.warn('Kunde inte ladda ' + fullUrl(FILES.countries) + ': ' + e);
  }).then(function(){ reportOrphans(); if($('menu').classList.contains('on')) renderMenu(); });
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
  if(!add(cat.parent)){ DBG.noParentShape(cat.name, cat.parent); return null; }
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
      it[FIELD.continent] = cat.name; it[FIELD.difficulty] = r.difficulty;
      if(r.question) it.question = r.question;
      cat.list.push(it);
    });
    DBG.processed(cat.label);
    cat.state = 'ok';
  }).catch(function(e){
    cat.state = 'error';
    console.warn('Kunde inte ladda ' + fullUrl(cat.src) + ': ' + e);
  }).then(function(){ reportOrphans(); if($('menu').classList.contains('on')) renderMenu(); });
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
// The right answer plus PLAY.choices-1 neighbours, picked at random among the PLAY.distractorPool nearest countries.
// Neighbours that were the answer to an earlier question in this round are only used when there are not enough others,
// so the player can never rule an alternative out with "that was the last answer".
function choicesFor(c){
  var group = c.cat.list,   // alternatives come from the same category: states with states, countries with countries
      me = infoOf(c).view.ctr, used = {}, need = PLAY.choices - 1;
  order.slice(0, idx).forEach(function(o){ used[o.land] = true; });
  var near = group.filter(function(o){ return o.land !== c.land; })
        .map(function(o){ return { land: o.land, d: angleBetween(me, infoOf(o).view.ctr) }; })
        .sort(function(a, b){ return a.d - b.d; }),
      fresh = near.filter(function(o){ return !used[o.land]; }),
      picked = shuffle(fresh.slice(0, PLAY.distractorPool)).slice(0, need);
  if(picked.length < need) picked = picked.concat(near.filter(function(o){ return used[o.land]; }).slice(0, need - picked.length));
  return shuffle([c.land].concat(picked.map(function(x){ return x.land; })));
}

/* --- Sun on/off, saved in localStorage --- */
var sunOn = (function(){ try{ return localStorage.getItem(KEYS.sun) !== '0'; }catch(e){ return true; } })();
function renderSun(){
  var b = $('sunBtn');
  b.setAttribute('aria-pressed', sunOn);
  var t = sunOn ? 'Sol på (klicka för att lysa upp nattsidan)' : 'Sol av (klicka för att visa dag och natt)';
  b.title = t; b.setAttribute('aria-label', t);
  if(G) G.setSun(sunOn);
}
$('sunBtn').addEventListener('click', function(){
  sunOn = !sunOn;
  try{ localStorage.setItem(KEYS.sun, sunOn ? '1' : '0'); }catch(e){}
  renderSun();
  this.blur();   // so Space/Enter keeps meaning "check answer", not "toggle the sun"
});

/* --- Sounds --- */
var soundOn = (function(){ try{ return localStorage.getItem(KEYS.sound) !== '0'; }catch(e){ return true; } })();
function renderSound(){
  var b = $('muteBtn');
  b.setAttribute('aria-pressed', soundOn);
  var t = soundOn ? 'Ljud på (klicka för att stänga av)' : 'Ljud av (klicka för att slå på)';
  b.title = t; b.setAttribute('aria-label', t);
}
var SOUNDS = {};
Object.keys(AUDIO.files).forEach(function(n){
  var a = new Audio(FILES.sounds + AUDIO.files[n]); a.preload = 'none'; SOUNDS[n] = a;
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
  try{ localStorage.setItem(KEYS.sound, soundOn ? '1' : '0'); }catch(e){}
  renderSound();
  if(!soundOn) Object.keys(SOUNDS).forEach(function(n){ SOUNDS[n].pause(); });   // cut off anything still playing
  this.blur();
});

/* --- Difficulty level, saved in localStorage --- */
var level = (function(){
  try{ var v = parseInt(localStorage.getItem(KEYS.level), 10); if(v >= 0 && v < DIFF.levels.length) return v; }catch(e){}
  return DIFF.defaultLevel;
})();
function difficultyOf(c){
  var v = game.difficultyRaw(c),
      d = parseFloat(v);
  return isNaN(d) ? DIFF.fallback : d;
}
function inLevel(c){ return difficultyOf(c) <= DIFF.levels[curLevel()].max + 1e-9; }

/* --- Locked levels ---
   Level i opens when the progress on the start page reaches DIFF.levels[i].unlockAt percent (5 % for Medel, 10 % for Svårt).
   The highest open level is saved per game type and never goes back down, so adding items later does not lock it again. */
var unlockedMax = (function(){
  try{ var v = JSON.parse(localStorage.getItem(KEYS.unlocked)); if(v && typeof v === 'object' && !Array.isArray(v)) return v; }catch(e){}
  return {};
})();
function maxUnlocked(){ return Math.min(DIFF.levels.length - 1, Math.max(0, unlockedMax[gameType] | 0)); }
function curLevel(){ return Math.min(level, maxUnlocked()); }   // a saved level that is still locked plays as the highest open one
function unlockStatus(i){   // where the player stands against the progress needed for level i (i >= 1)
  var pct = totalMastery(game), need = DIFF.levels[i].unlockAt;
  // compared as shown, so a level opens exactly when the bar reaches the number in the message
  return { open: pct !== null && tenth(pct) >= need, need: need, pct: pct };
}
function refreshUnlocks(announce){
  if(game.isLoading()) return;   // the lists are still downloading: keep what was saved
  var before = maxUnlocked(), now = before;
  while(now + 1 < DIFF.levels.length && unlockStatus(now + 1).open) now++;
  if(now === before) return;
  unlockedMax[gameType] = now;
  try{ localStorage.setItem(KEYS.unlocked, JSON.stringify(unlockedMax)); }catch(e){}
  if(announce) toast('Ny nivå upplåst: ' + DIFF.levels[now].name);
}
var toastId = 0;
function toast(text){
  var t = $('toast'); t.textContent = text; t.classList.add('on');
  clearTimeout(toastId); toastId = setTimeout(function(){ t.classList.remove('on'); }, 4500);
}

/* --- Capitals / other places, saved in localStorage --- */
function isCapital(c){ var t = c[FIELD.type]; return !t || t === FIELD.capital; }
var othersOn = UI.showOthersSwitch && (function(){ try{ return localStorage.getItem(KEYS.others) === '1'; }catch(e){ return false; } })();
function othersActive(){ return othersOn && CITIES.some(function(c){ return !isCapital(c); }); }   // on AND there is something to play
function inPlay(c){ return inLevel(c) && game.inPlay(c); }
function renderOthers(){
  var others = CITIES.filter(function(c){ return !isCapital(c); }), atLevel = others.filter(inLevel).length, t = $('othersToggle');
  $('othersSwitch').hidden = !UI.showOthersSwitch || !game.othersSwitch;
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
  var seg = $('levelSeg'), top = maxUnlocked();
  if(!seg.children.length){   // built once; every button carries a lock icon that CSS shows on .locked
    seg.innerHTML = DIFF.levels.map(function(l, i){
      return '<button type="button" data-l="' + i + '">' + esc(l.name) +
        '<svg class="m-lock" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg></button>';
    }).join('');
  }
  renderSeg(seg, DIFF.levels, 'data-l', function(i){ return i === curLevel(); });
  Array.prototype.forEach.call(seg.children, function(b, i){
    var locked = i > top;
    b.classList.toggle('locked', locked);
    b.setAttribute('aria-disabled', String(locked));
    if(locked) b.setAttribute('aria-label', DIFF.levels[i].name + ', låst'); else b.removeAttribute('aria-label');
  });
}
function renderType(){
  renderSeg($('typeSeg'), UI.gameTypes, 'data-t', function(i){ return UI.gameTypes[i].id === gameType; });
  Array.prototype.forEach.call($('typeSeg').children, function(b, i){   // a trophy after the name at 100 %
    var type = UI.gameTypes[i], won = trophies[type.id];
    b.innerHTML = esc(type.name) + (won ? ' <span class="m-trophy">🏆</span>' : '');
    if(won) b.setAttribute('aria-label', type.name + ', pokal');
  });
}

/* --- Spaced repetition, saved in localStorage --- */
var progress = (function(){
  try{
    var data = JSON.parse(localStorage.getItem(KEYS.progress)), ok = {};
    if(data && typeof data === 'object' && !Array.isArray(data)){
      Object.keys(data).forEach(function(k){
        var e = data[k];
        if(e && Number.isFinite(e.stability) && e.stability > 0 && Number.isFinite(e.lastSeen)) ok[k] = e;
      });
    }
    return ok;
  }catch(e){ return {}; }
})();
function saveProgress(){ try{ localStorage.setItem(KEYS.progress, JSON.stringify(progress)); }catch(e){} }

// Moves saved progress to the new names listed in settings (renames). Pure string work on the keys, so it needs no item lists and can run
// at once. A country name only counts as a whole name: 'land:X', 'flagga:X' or a capital's key ending in '|X', so renaming
// 'Guinea' leaves 'Papua Nya Guinea' alone. Returns true if anything moved.
function migrateProgress(p, renames){
  var moves = [];   // [from, to]
  Object.keys(renames.countries || {}).forEach(function(o){
    var n = renames.countries[o];
    moves.push(['land:' + o, 'land:' + n], ['flagga:' + o, 'flagga:' + n]);
    Object.keys(p).forEach(function(k){ if(k.slice(-(o.length + 1)) === '|' + o) moves.push([k, k.slice(0, -o.length) + n]); });
  });
  Object.keys(renames.keys || {}).forEach(function(o){ moves.push([o, renames.keys[o]]); });
  var changed = false;
  moves.forEach(function(m){
    var from = m[0], to = m[1];
    if(from === to || !p[from]) return;
    if(!p[to] || p[from].lastSeen > p[to].lastSeen) p[to] = p[from];   // both exist: the most recently answered wins
    delete p[from]; changed = true;
  });
  return changed;
}
if(migrateProgress(progress, RENAMES)) saveProgress();

// Prints saved entries that no item matches any more (see debug.js), once every list has loaded properly.
function reportOrphans(){
  if(countriesState !== 'ok' || REGION_CATEGORIES.some(function(c){ return c.state !== 'ok'; })) return;
  DBG.orphans(progress, [CITIES, COUNTRY_LIST, FLAG_LIST].concat(REGION_CATEGORIES.map(function(c){ return c.list; })), !GEO.seas);
}
// Progress is stored under item.key (see CITIES above, makeCountryItem and loadRegionCategory).
function entryOf(c){ return progress[c.key]; }

// Chance of remembering right now. Nothing is stored for forgetting: it is computed when needed.
function recallProbability(e, now){
  var days = Math.max(0, (now - e.lastSeen)/SRS.msPerDay);
  return Math.pow(0.5, days / e.stability);
}

// Chance of remembering right now, for selection. An item last answered wrongly is held down until answered
// correctly again (time alone would give nearly 100 % straight after the answer).
function recallNow(e, now){
  var r = recallProbability(e, now);
  return e.failed ? Math.min(r, SRS.recallAfterLapse) : r;
}

// Pin game: how a distance is judged. points: 1 = correct, 0 = wrong. A wrong answer carries a stability factor
// (lapse): from PLAY.correctKm to PLAY.nearKm it eases from 1 (no penalty) down to SRS.lapseFactor, and those
// answers are "yellow" (half) on the results page.
function judgePin(km){
  if(km < PLAY.correctKm) return { points: 1, half: false, lapse: null };
  var t = clamp((km - PLAY.correctKm)/(PLAY.nearKm - PLAY.correctKm), 0, 1);
  return { points: 0, half: km < PLAY.nearKm, lapse: 1 - (1 - SRS.lapseFactor)*t };
}

// points: 1 = correct, 0 = wrong; lapse: optional stability factor for a wrong answer (default SRS.lapseFactor);
// scale: optional share (0..1) of the normal gain for a correct answer (default 1; the flag game uses FLAGS.gainSteps)
function updateEntry(e, points, now, lapse, scale){
  var sc = scale == null ? 1 : scale;
  if(!e){   // first meeting: fixed starting stability
    if(points === 1) return { stability: SRS.minStability + (SRS.firstStability - SRS.minStability)*sc, lastSeen: now, reps: 1, lapses: 0 };
    return { stability: SRS.minStability, lastSeen: now, reps: 0, lapses: 1, failed: true };
  }
  if(points === 0){
    e.stability = Math.max(SRS.minStability, e.stability * (lapse == null ? SRS.lapseFactor : lapse));
    e.lapses++; e.failed = true;
  } else {
    // The gain scales with how much had actually been forgotten, so repeating an item
    // right after a correct answer gives little (but never less than SRS.minGain).
    var r = recallProbability(e, now),
        factor = Math.max(1 + (SRS.gain - 1)*(1 - r), 1 + SRS.minGain);
    factor = 1 + (factor - 1)*sc;
    e.stability = Math.min(SRS.maxStability, e.stability * factor);
    e.reps++; delete e.failed;
  }
  e.lastSeen = now;
  return e;
}

// points: 1 = correct, 0 = wrong (lapse and scale: see updateEntry)
function learn(c, points, lapse, scale){
  var k = c.key, now = Date.now(), before = progress[k],
      oldStab = before ? before.stability : null,
      r = before ? recallProbability(before, now) : null;   // chance of remembering at the moment of the answer
  roundRecall.push(before ? recallNow(before, now) : null);   // recallNow: an item answered wrongly last time is not "known"
  progress[k] = updateEntry(before, points, now, lapse, scale);
  saveProgress();
  DBG.answer(k, points, lapse, scale, r, oldStab, progress[k].stability);
}

function seenToday(e, now){ return new Date(e.lastSeen).toDateString() === new Date(now).toDateString(); }

// Selection weight: rises exponentially as the chance of remembering falls, with no thresholds.
// weight = exp(weightSteepness x (1 - recall)): 1 at recall 1, e^weightSteepness at recall 0.
// A never-seen item weighs the same as an item whose recall is SRS.newRecall.
function weightFromRecall(r){ return Math.exp(SRS.weightSteepness*(1 - r)); }
function weightOf(c, now){
  var e = entryOf(c);
  if(!e) return weightFromRecall(SRS.newRecall);
  var w = weightFromRecall(recallNow(e, now));
  if(e.stability > SRS.masteryTargetDays) w *= SRS.masteredWeightFactor;   // already mastered: drawn less often
  return !e.failed && seenToday(e, now) ? w * SRS.seenTodayFactor : w;   // answered right today: rarely drawn again
}

// Draw n items without replacement, weighted (Efraimidis–Spirakis), then shuffle the order
function pickWeighted(pool, n){
  var now = Date.now();
  var chosen = pool
    .map(function(c){ return { c:c, key: Math.pow(Math.random(), 1/weightOf(c, now)) }; })
    .sort(function(a, b){ return b.key - a.key; })
    .slice(0, Math.min(n, pool.length))
    .map(function(x){ return x.c; });
  return shuffle(chosen);
}

// 0 (never seen, or 1 day of stability) to 1 (stability of SRS.masteryTargetDays or more), multiplied by
// min(1, SRS.masteryRecallBase + chance of remembering right now): fades with time, but only after a while.
function itemMastery(e, now){
  if(!e) return 0;
  var base = clamp(Math.log(e.stability)/Math.log(SRS.masteryTargetDays), 0, 1);
  return base * Math.min(1, SRS.masteryRecallBase + recallNow(e, now || Date.now()));
}


// Pool already well known: its average mastery is at least SRS.tipHideAvg and no item is below SRS.tipHideMin.
// Only used to decide whether the results screen shows the "you know these well right now" note (see finish)
function poolWellKnown(pool){
  if(!pool.length) return false;
  var now = Date.now(), m = pool.map(function(c){ return itemMastery(entryOf(c), now); }),
      avg = m.reduce(function(s, x){ return s + x; }, 0) / m.length;
  return avg >= SRS.tipHideAvg && m.every(function(x){ return x >= SRS.tipHideMin; });
}

/* --- Menu: the list of game modes is built from the data in platser.js --- */
function genitive(w){ return /s$/.test(w) ? w : w + 's'; }   // Europa -> Europas, Asien -> Asiens

// Centre and zoom that frame a list of places: average direction, zoom fitted to the spread (ignoring the ~10% most distant outliers)
function viewFor(list){
  if(!window.THREE) return null;   // the menu is drawn before Three.js has loaded
  var sum = new THREE.Vector3();
  list.forEach(function(c){ sum.add(vec(c.lat, c.lon)); });
  if(sum.length() < .05) return null;
  var ctr = sum.clone().normalize(),
      ang = list.map(function(c){ return angleBetween(ctr, vec(c.lat, c.lon)); }).sort(function(a, b){ return a - b; }),
      th = ang[Math.floor(.9*(ang.length-1))], ll = latlon(ctr);
  return { lat: ll.lat, lon: ll.lon, z: Math.min(fitZ(th), VIEW.defZ) };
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
      view: viewFor(by[k])   // uses all places of the continent, so it stays the same on every level
    });
  });
  return modes;
}

/* --- Which continents are checked, saved in localStorage --- */
var selected = (function(){
  try{ var v = JSON.parse(localStorage.getItem(KEYS.continents)); if(Array.isArray(v)) return v; }catch(e){}
  return UI.defaultContinents.slice();
})();
// "Övrig" categories (US states) start unchecked, so their checked ones are stored in their own list
var extras = (function(){
  try{ var v = JSON.parse(localStorage.getItem(KEYS.extras)); if(Array.isArray(v)) return v.map(function(x){ return x === 'USA:s stater' ? 'USA:s delstater' : x; }); }catch(e){}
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
    cats: ids(sel),
    label: sel.length === 1 ? sel[0].label
         : conts.length && selC.length === conts.length ? 'Hela världen' + (selO.length ? ' och ' + joinNames(ids(selO)) : '')
         : joinNames(ids(sel)),
    pool: pool, rounds: Math.min(game.rounds || PLAY.rounds, pool.length),
    view: sel.length === 1 ? sel[0].view : viewFor([].concat.apply([], sel.map(function(m){ return m.all; })))
  };
}

var MODES = [], QUIZ = null;

function showMenu(){
  clearInterval(timerId); clearTimeout(advanceId);
  $('btn').hidden = false;
  $('tags').innerHTML = ''; document.body.classList.remove('country'); stopFlags();
  arrowView = null; $('arrow').hidden = true;
  clearTimeout(revealId);
  if(G){ G.setLift(0); G.onLand = null; G.releaseKeys(); }
  $('end').classList.remove('on');
  $('city').textContent = 'Jordglobsquiz'; $('hint').textContent = '';
  $('count').textContent = ''; $('timer').textContent = '';
  $('choices').hidden = true;
  if(G){ G.highlight(null); G.pinOff = false; }
  flashPending = true;
  $('trophy').close();
  factOpenedAt = 0; $('funfact').close();
  renderMenu();   // refresh mastery after every game
  $('menu').classList.add('on'); document.body.classList.add('ov');
  if(G) G.syncDetailNote();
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
      n = UI.recallBars.filter(function(limit){ return avg >= limit; }).length,
      label = 'Minns just nu: ' + n + ' av ' + UI.recallBars.length + ' staplar';
  return '<span class="m-bars" role="img" aria-label="' + label + '">' +
    UI.recallBars.map(function(limit, i){ return '<i' + (i < n ? ' class="on"' : '') + '></i>'; }).join('') + '</span>';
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
// Mean mastery in percent over the best SRS.masteredShare of a game's items (95 %): the weakest remainder is ignored, so 100 % is reachable
// even when a few items lag behind. It uses itemMastery, the same formula as the menu cards and the results screen.
// Never-seen items count as 0 (they are the first to fall in the ignored part). null while the item lists are still downloading.
var totalBefore = null;
function totalMastery(g){
  if(g.isLoading()) return null;
  var now = Date.now(), list = g.trackedItems();
  if(!list.length) return null;
  var m = list.map(function(c){ return itemMastery(progress[c.key], now); }).sort(function(a, b){ return b - a; }),
      k = Math.max(1, Math.min(m.length, Math.ceil(m.length*SRS.masteredShare - 1e-9)));
  return m.slice(0, k).reduce(function(s, x){ return s + x; }, 0)/k*100;
}
function oneDecimal(x){ return x.toLocaleString('sv', { minimumFractionDigits:1, maximumFractionDigits:1 }); }
/* --- "Idag": progress gained since the first reading today, per game type, saved in localStorage --- */
var todayBase = (function(){
  try{ var v = JSON.parse(localStorage.getItem(KEYS.today)); if(v && typeof v === 'object' && !Array.isArray(v)) return v; }catch(e){}
  return {};
})();
function dayStamp(){
  var d = new Date();
  return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
}
// The first reading of the day becomes that day's starting point; a new day starts over
function todayBaseline(pct){
  var day = dayStamp();
  if(todayBase.date !== day) todayBase = { date: day };
  if(typeof todayBase[gameType] !== 'number'){
    todayBase[gameType] = pct;
    try{ localStorage.setItem(KEYS.today, JSON.stringify(todayBase)); }catch(e){}
  }
  return todayBase[gameType];
}
/* --- Trophy: a game type has one while its total progress is 100 % --- */
var trophies = (function(){
  try{ var v = JSON.parse(localStorage.getItem(KEYS.trophies)); if(v && typeof v === 'object') return v; }catch(e){}
  return {};
})();
// Updates the trophies of every game type; true if the chosen type has just got one
function refreshTrophies(){
  var won = false;
  Object.keys(GAMES).forEach(function(id){
    var pct = totalMastery(GAMES[id]);
    if(pct === null) return;
    var full = pct >= 100 - 1e-6;
    if(full === !!trophies[id]) return;
    trophies[id] = full;
    if(full && id === gameType) won = true;
    try{ localStorage.setItem(KEYS.trophies, JSON.stringify(trophies)); }catch(e){}
  });
  return won;
}

// The congratulation box
function showTrophy(){
  var type = UI.gameTypes.filter(function(t){ return t.id === gameType; })[0];
  $('trophyText').textContent = 'Du har nått 100 % i ' + type.name + '!';
  $('trophyConfetti').innerHTML = Array.apply(null, Array(28)).map(function(x, i){
    return '<i style="left:' + Math.random()*100 + '%;background:hsl(' + i*47 + ',90%,62%);animation-delay:' + Math.random()*1.2 + 's"></i>';
  }).join('');
  if(!$('trophy').open) $('trophy').showModal();
  play('levelup');
}

var flashPending = true;   // the full bar flashes once per visit to the start page (showMenu sets this again)
$('masteryBar').addEventListener('animationend', function(e){ if(e.target === this) this.classList.remove('flash'); });
function pctText(x){ return x === 100 ? '100' : oneDecimal(x); }   // x is already floored with tenth()
function tenth(x){ return Math.floor(x*10 + 1e-9)/10; }   // floored to one decimal, as shown (the epsilon keeps 8.5 from becoming 8.4)
function renderMastery(){   // one bar, for the chosen game type: total progress
  var pct = totalMastery(game), full = pct !== null && pct >= 100 - 1e-6, shown = pct === null ? 0 : tenth(pct);
  $('masteryLabel').textContent = full ? game.masteredText : game.progressLabel;
  $('masteryPct').textContent = pct === null ? '…' : pctText(full ? 100 : shown) + ' %';
  $('masteryFill').style.width = shown + '%';
  $('masteryBar').setAttribute('aria-valuenow', shown);
  $('masteryBar').classList.toggle('full', full);
  if(!full) $('masteryBar').classList.remove('flash');
  else if(flashPending){
    flashPending = false;
    var bar = $('masteryBar'); bar.classList.remove('flash'); void bar.offsetWidth; bar.classList.add('flash');   // restarts the animation
  }
  // "(+3,1 idag)": shown only when today's change is positive
  var gain = pct === null ? 0 : Math.round((shown - tenth(todayBaseline(pct)))*10)/10, t = $('masteryToday');   // from the displayed (floored) values, so the numbers add up
  t.hidden = !(gain >= 0.1);
  if(!t.hidden) t.textContent = '(+' + pctText(gain) + ' idag)';
}
// Results screen: only the change during the round, next to the time
function renderEndMastery(){
  var pct = totalMastery(game);
  $('rGain').hidden = pct === null || totalBefore === null;
  if($('rGain').hidden) return;
  var d = Math.round((tenth(pct) - tenth(totalBefore))*10)/10;   // the difference between the numbers as shown
  $('rGainValue').textContent = (d > 0 ? '+' : d < 0 ? '−' : '±') + pctText(Math.abs(d)) + ' %';
}

function renderMenu(){
  refreshUnlocks();
  if(refreshTrophies() && totalBefore !== null) showTrophy();   // only after playing, e.g. a round left half-way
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
  var newType = UI.gameTypes[+b.getAttribute('data-t')].id;
  if(newType !== gameType) flashPending = true;   // blinka igen när man byter till ett läge
  gameType = UI.gameTypes[+b.getAttribute('data-t')].id;
  game = GAMES[gameType];
  if(G && !game.board) G.loadDetail();   // start fetching the full globe while the player is still in the menu
  try{ localStorage.setItem(KEYS.gameType, gameType); }catch(err){}
  renderMenu();
});

$('levelSeg').addEventListener('click', function(e){
  var b = e.target.closest('button[data-l]'); if(!b) return;
  var i = +b.getAttribute('data-l');
  if(i > maxUnlocked()){   // locked: explain what is needed for the next level (levels open one at a time)
    var next = maxUnlocked() + 1, st = unlockStatus(next);
    toast(DIFF.levels[next].name + ' låses upp vid ' + st.need + ' % framsteg' + (st.pct === null ? '.' : ' (nu ' + pctText(tenth(st.pct)) + ' %).'));
    return;
  }
  level = i;
  try{ localStorage.setItem(KEYS.level, String(level)); }catch(err){}
  renderMenu();   // the level buttons are only updated, not rebuilt, so the focus stays on the one you clicked
});

$('othersToggle').addEventListener('change', function(){
  othersOn = this.checked;
  try{ localStorage.setItem(KEYS.others, othersOn ? '1' : '0'); }catch(err){}
  renderMenu();
});

// A category checkbox: save, redraw, and give the focus back to the same checkbox (the cards are rebuilt)
$('groups').addEventListener('change', function(e){
  var id = e.target.getAttribute && e.target.getAttribute('data-c'); if(id == null) return;
  if(isOtherCat(id)){
    extras = extras.filter(function(x){ return x !== id; });
    if(e.target.checked) extras.push(id);
    try{ localStorage.setItem(KEYS.extras, JSON.stringify(extras)); }catch(err){}
  } else {
    selected = selected.filter(function(x){ return x !== id; });
    if(e.target.checked) selected.push(id);
    try{ localStorage.setItem(KEYS.continents, JSON.stringify(selected)); }catch(err){}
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
  var m = MODES.filter(function(m){ return m.id === c[FIELD.continent] && m.view; })[0];
  return m ? m.view : null;
}

function startGame(mode){
  if(!mode.pool.length) return;
  if(game.board && mode.pool.length < 2){ toast('Det behövs minst två flaggor för att spela.'); return; }
  stopFlags();
  if(!game.board) G.loadDetail();   // normally already done by the game type buttons; this covers a saved game type
  clearTimeout(advanceId);
  currentMode = mode;
  totalBefore = totalMastery(game);
  roundRecall = [];   // chance of remembering each item at the moment it was answered (null = new)
  order = pickWeighted(mode.pool, mode.rounds);
  idx = 0;
  results = [];
  factUsed = false;

  t0 = Date.now();
  tick();
  clearInterval(timerId);
  timerId = setInterval(tick, 500);

  $('menu').classList.remove('on');
  $('end').classList.remove('on'); document.body.classList.remove('ov');
  G.syncDetailNote();   // the globe is on screen now
  // One history entry for the whole game (results included), so the browser's back button returns to the menu
  if(!history.state || history.state.jgq !== 'game'){ try{ history.pushState({ jgq:'game' }, ''); }catch(e){} }
  G.next(game.startView(mode, order[0]), game.smoothReset);
  if(game.board) startFlags(); else show(0);
}

function checkPin(){
  var c = order[idx], g = G.guess, d = hav(g.lat, g.lon, c.lat, c.lon), j = judgePin(d), ok = j.points === 1;
  learn(c, j.points, j.lapse);
  results.push({ name:c.stad, km:d, ok:ok, half:j.half });
  play(ok ? 'correct' : 'wrong');
  G.reveal(c);
  flyDistance(c, d, j);   // at once; it follows the right place while the camera flies
  $('msg').innerHTML = '<b>' + fmt(d) + ' km ifrån</b><br>' + (ok ? 'Rätt!' : j.half ? 'Nästan rätt!' : 'Inte inom ' + PLAY.correctKm + ' km') +
    '<br><span class="g">●</span> din gissning &nbsp; <span class="t">●</span> rätt plats';
  $('btn').textContent = idx === order.length-1 ? 'Visa resultat' : 'Nästa plats';
}

/* --- Fun fact box (country game): at most one per round, and per country at most once per cooldown --- */
var FACT = CFG.funFacts, FACTS = window.JGQ_FUN_FACTS || {};   // works without fun_facts.js too
var factUsed = false, factOpenedAt = 0;   // factOpenedAt > 0 while the box is open

function factSeen(){ try{ return JSON.parse(localStorage.getItem(KEYS.funFacts)) || {}; }catch(e){ return {}; } }

// Decides whether this answer gets a box. Returns { land, text, img } or null.
function pickFact(c){
  if(idx < 2 || idx === order.length-1) return null;   // never on the first, second or last question
  if(factUsed || c.cat !== COUNTRY_CAT || !FACTS[c.land]) return null;
  if(Date.now() - (factSeen()[c.land] || 0) < FACT.cooldownDays*SRS.msPerDay) return null;
  if(Math.random() >= FACT.chance) return null;
  factUsed = true;
  var fact = FACTS[c.land], img = new Image();   // starts loading now, while the right answer is still on screen
  if(fact.bild) img.src = FILES.factImages + fact.bild + FACT.imageExt;
  return { land: c.land, text: fact.text, img: img.src };
}

function showFact(fact){
  var pic = $('factImg'), seen = factSeen();
  pic.hidden = !fact.img;
  pic.onerror = function(){ pic.hidden = true; };   // a missing file just gives a box without a picture
  if(fact.img) pic.src = fact.img;
  $('factTitle').textContent = fact.land;
  $('factText').textContent = fact.text;
  seen[fact.land] = Date.now();   // saved when the box is actually shown
  try{ localStorage.setItem(KEYS.funFacts, JSON.stringify(seen)); }catch(e){}
  factOpenedAt = Date.now();
  clearInterval(timerId);   // reading time does not count
  $('funfact').showModal();
}

// "Fortsätt" (or Escape) closes the box
$('funfact').addEventListener('close', function(){
  if(!factOpenedAt) return;   // closed by showMenu: there is no game to continue
  t0 += Date.now() - factOpenedAt;
  factOpenedAt = 0;
  timerId = setInterval(tick, 500);
  advance();
});

// Country game: the player picked one of the alternatives
function answerCountry(pick){
  if(G.locked) return;
  var c = order[idx], ok = pick === c.land;
  G.locked = true;
  learn(c, ok ? 1 : 0);
  results.push({ name:c.land, ok:ok });
  play(ok ? 'correct' : 'wrong');
  Array.prototype.forEach.call($('choices').children, function(b){
    var n = b.getAttribute('data-n');
    b.disabled = true;
    if(n === c.land) b.classList.add('right'); else if(n === pick) b.classList.add('wrong');
  });
  flyTag(c.land, ok, infoOf(c).view, c.cat.flags ? flagCode(c.land) : null);
  clearTimeout(advanceId);
  var fact = pickFact(c);
  advanceId = setTimeout(fact ? function(){ showFact(fact); } : advance, ok ? PLAY.nextDelayOk : PLAY.nextDelayWrong);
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
// Names that differ from the browser's: 'name in platser.js': 'code'. Missing ones are listed in the console.
var FLAG_CODES = {
  'Vitryssland':'by', 'Burma':'mm', 'Myanmar':'mm', 'Elfenbenskusten':'ci', 'Republiken Kongo':'cg', 'Demokratiska republiken Kongo':'cd',
  'Kongo-Kinshasa':'cd', 'Kongo-Brazzaville':'cg', 'Förenta staterna':'us', 'Palestina':'ps', 'Vatikanstaten':'va',
  'Östtimor':'tl', 'Swaziland':'sz', 'Eswatini':'sz', 'Kap Verde':'cv', 'Nordmakedonien':'mk', 'Kosovo':'xk',
  'Tonga':'to', 'Bhutan':'bt', 'Mikronesiska federationen':'fm', 'Bosnien-Hercegovina':'ba'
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
  if(!found) DBG.missingFlag(name);
  return found || null;
}
function addFlag(el, code){
  var img = document.createElement('img');
  img.className = 'flag'; img.alt = ''; img.src = FILES.flags + code + '.svg';
  img.onerror = function(){ img.remove(); };
  el.insertBefore(img, el.firstChild);
}

// Makes the floating name and its flag TAG_SCALE times the size given by the stylesheet
function enlargeTag(el){
  var TAG_SCALE = window.innerWidth < UI.tagMobilePx ? UI.tagScaleMobile : UI.tagScaleDesktop;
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

// Lets a tag rise from the screen point (x, y) and removes it after ms milliseconds
function floatTag(el, x, y, ms){
  el.style.left = clamp(x, 80, window.innerWidth - 80) + 'px';
  el.style.animationDuration = ms + 'ms';
  el.addEventListener('animationend', function(){ el.remove(); });
  // With reduced motion there is no animation and so no animationend: remove it when its time is up
  setTimeout(function(){ el.remove(); }, ms);
  $('tags').appendChild(el);
  enlargeTag(el); fitTag(el, x);
  el.style.top = tagTop(el, y) + 'px';
}
// The tag sits above its point and rises 60 px: leave room for its whole height, also when it has wrapped
function tagTop(el, y){ return Math.max(el.offsetHeight + 70, y); }

// Pin game: the distance rises from the right place: green = right, yellow = almost, red = too far
var distanceTag = null;   // { el, v }: the tag and the point on the globe it belongs to
function followDistance(){   // every frame
  var t = distanceTag;
  if(!t || !t.el.isConnected) return;
  var w = G.worldOf(t.v), p = G.screenOf(t.v), half = t.el.offsetWidth/2 + 10;
  t.el.style.visibility = w.z > 1/G.cam.position.z ? '' : 'hidden';   // hidden while the place is behind the globe
  t.el.style.left = clamp(p.x, half, window.innerWidth - half) + 'px';
  t.el.style.top = tagTop(t.el, p.y - 14) + 'px';
}
function flyDistance(c, km, j){
  var p = G.screenOf(vec(c.lat, c.lon)), el = document.createElement('div');
  el.className = 'tag ' + (j.points === 1 ? 'tag-ok' : j.half ? 'tag-half' : 'tag-no');
  el.textContent = fmt(km) + ' km ifrån';
  floatTag(el, p.x, p.y - 14, PLAY.distanceTagMs);
  distanceTag = { el: el, v: vec(c.lat, c.lon) };
  followDistance();
}

function flyTag(text, ok, view, code){
  var a = G.screenOf(view.ctr), b = G.screenOf(view.north), el = document.createElement('div');
  el.className = 'tag ' + (ok ? 'tag-ok' : 'tag-no');
  el.textContent = text;
  if(code) addFlag(el, code);
  floatTag(el, a.x, Math.min(a.y, b.y) - 10, (ok ? PLAY.nextDelayOk : PLAY.nextDelayWrong) - 150);
}

$('choices').addEventListener('click', function(e){
  var b = e.target.closest('button[data-n]'); if(!b || b.disabled) return;
  answerCountry(b.getAttribute('data-n'));
  b.blur();   // so Space/Enter means "next"
});

/* ---------- Flag game: the board ----------
   FB holds the state of the round on the screen (null when there is none):
     items   one per flag, in the order of the left column: { c: the item, solved, lapsed (missed at least once), tried (its first attempt has been counted) }
     fEl/nEl the flag button and the name button of item i
     sel     what the player has picked so far: { side: 'f' | 'n', i, el }
     solved  pairs solved so far;  byPlayer  pairs solved so far, in order (sets the size of the gain)
   An item's index i is its identity: a flag and a name match when they have the same i. */
var FB = null;
var SVGNS = 'http://www.w3.org/2000/svg';

function fbLater(fn, ms){   // a timer that dies with the round (stopFlags clears them all)
  var round = FB;
  FB.timers.push(setTimeout(function(){ if(FB === round) fn(); }, ms));
}
// A plain random order for the names. A name may well end up in the same row as its flag: that is information the player can use
function fbShuffled(n){
  var ids = [];
  for(var i = 0; i < n; i++) ids.push(i);
  return shuffle(ids);
}

function startFlags(){
  stopFlags();
  var n = order.length, right = fbShuffled(n);
  FB = { n: n, items: order.map(function(c){ return { c: c, solved: false, lapsed: false, tried: false }; }),
         fEl: [], nEl: [], sel: null, solved: 0, byPlayer: 0, locked: false, lines: [], timers: [], t1: 0 };
  $('fb').style.setProperty('--n', n);
  $('fb').className = 'fb enter';
  $('fbFlags').innerHTML = FB.items.map(function(it, i){
    return '<button type="button" class="fb-item fb-flag" data-s="f" data-i="' + i + '" style="--i:' + i + '" aria-label="Flagga ' + (i + 1) + '">' +
           '<img alt="" draggable="false" src="' + FILES.flags + it.c.flag + '.svg"></button>';
  }).join('');
  $('fbNames').innerHTML = right.map(function(i, k){
    return '<button type="button" class="fb-item fb-name" data-s="n" data-i="' + i + '" style="--i:' + k + '">' + esc(FB.items[i].c.land) + '</button>';
  }).join('');
  Array.prototype.forEach.call($('fbFlags').children, function(b){ FB.fEl[+b.getAttribute('data-i')] = b; });
  Array.prototype.forEach.call($('fbNames').children, function(b){ FB.nEl[+b.getAttribute('data-i')] = b; });
  fbLater(function(){ $('fb').classList.remove('enter'); }, 900 + n*70);
  document.body.classList.add('flags');
  $('btn').hidden = true; $('choices').hidden = true; $('arrow').hidden = true; arrowView = null;
  G.pinOff = true; G.highlight(null); G.setLift(0);
  $('city').textContent = 'Para ihop flaggorna';
  $('hint').textContent = 'Tryck på en flagga och sedan på ett land';
  fbCount();
}

// Keys 1-5: the first press marks a flag, the second picks the country (numbered from the top)
function fbPressKey(k){
  if(!FB) return;
  var col = FB.sel && FB.sel.side === 'f' ? $('fbNames') : $('fbFlags'), el = col.children[k];
  if(el && !el.classList.contains('miss')) fbClick(el);   // fbClick ignores solved cards
}

function stopFlags(){
  if(FB) FB.timers.forEach(clearTimeout);
  FB = null;
  $('fbFlags').innerHTML = ''; $('fbNames').innerHTML = ''; $('fbLines').innerHTML = '';
  $('fb').className = 'fb';
  document.body.classList.remove('flags');
}

function fbCount(){ $('count').textContent = FB.solved + ' / ' + FB.n; }

function fbClearSel(){
  if(FB.sel) FB.sel.el.classList.remove('sel');
  FB.sel = null;
}

// A click on a flag or a name: pick it, or (if the other side was already picked) make the pair
function fbClick(el){
  if(!FB || FB.locked || el.disabled) return;
  var side = el.getAttribute('data-s'), i = +el.getAttribute('data-i'), sel = FB.sel;
  if(sel && sel.side !== side){
    fbClearSel();
    fbPair(side === 'f' ? i : sel.i, side === 'n' ? i : sel.i, sel.side === 'n');   // rev: the country was picked first
    return;
  }
  fbClearSel();
  if(sel && sel.el === el) return;   // the same one again: picked off
  FB.sel = { side: side, i: i, el: el };
  el.classList.add('sel');
}

function fbPair(f, nm, rev){
  var it = FB.items[f];
  if(f === nm){
    // Right. A flag teaches the model only on its FIRST attempt of the round: if it was already tried (and missed) nothing more is learned.
    // FLAGS.gainSteps says how much each flag solved right away teaches the model; past the end of the list (the last flag, found by
    // elimination) nothing is learned
    var w = FLAGS.gainSteps[FB.byPlayer++];
    if(!it.tried){ it.tried = true; if(w != null) learn(it.c, 1, null, w); }
    fbSolve(f, rev);
    play('correct');
    if(FB.solved === FB.n) fbComplete();
  } else {
    // Wrong. Only the first attempt counts, so a flag gets one lapse per round at most and only if it was missed first
    it.lapsed = true;
    if(!it.tried){ it.tried = true; learn(it.c, 0); }
    play('wrong');
    fbMiss(f, nm, rev);
  }
}

function fbSolve(i, rev){
  var it = FB.items[i];
  it.solved = true; FB.solved++;
  [FB.fEl[i], FB.nEl[i]].forEach(function(b){ b.classList.add('solved'); b.disabled = true; });
  fbLine(i, i, 'ok', rev);
  fbCount();
}

function fbMiss(f, nm, rev){
  var a = FB.fEl[f], b = FB.nEl[nm], L = fbLine(f, nm, 'bad', rev);
  a.classList.add('miss'); b.classList.add('miss');
  fbLater(function(){ L.g.classList.add('fade'); }, Math.max(0, FLAGS.missMs - 280));
  fbLater(function(){
    a.classList.remove('miss'); b.classList.remove('miss');
    if(L.g.parentNode) L.g.parentNode.removeChild(L.g);
    FB.lines.splice(FB.lines.indexOf(L), 1);
  }, FLAGS.missMs);
}

function fbComplete(){
  FB.locked = true; FB.t1 = Date.now();
  clearInterval(timerId); tick();
  results = FB.items.map(function(it){ return { name: it.c.land, ok: !it.lapsed, code: it.c.flag }; });
  $('fb').classList.add('done');   // the results sound plays with the results screen (finish)
  fbLater(finish, FLAGS.doneMs);
}

// A line from the right edge of the flag to the left edge of the name. Positions come from layout (offsetLeft and so on),
// not from getBoundingClientRect, so a card that is mid-animation (scaled or shaking) does not bend the line.
// rev: the player picked the country first, so the line is drawn from the country to the flag
function fbLine(f, nm, kind, rev){
  var g = document.createElementNS(SVGNS, 'g'), p = document.createElementNS(SVGNS, 'path'),
      a = document.createElementNS(SVGNS, 'circle'), b = document.createElementNS(SVGNS, 'circle');
  g.setAttribute('class', 'ln ln-' + kind);
  p.setAttribute('pathLength', '1');   // so the draw-in animation does not depend on the real length
  a.setAttribute('r', '5'); b.setAttribute('r', '5');
  g.appendChild(p); g.appendChild(a); g.appendChild(b);
  $('fbLines').appendChild(g);
  var L = { g: g, p: p, a: a, b: b, f: f, n: nm, rev: !!rev };
  fbPlace(L);
  FB.lines.push(L);
  return L;
}
function fbPlace(L){
  var fe = FB.fEl[L.f], ne = FB.nEl[L.n],
      x1 = fe.offsetLeft + fe.offsetWidth, y1 = fe.offsetTop + fe.offsetHeight/2,
      x2 = ne.offsetLeft, y2 = ne.offsetTop + ne.offsetHeight/2, dx = Math.max(24, (x2 - x1)*0.5);
  if(L.rev){ var tx = x1, ty = y1; x1 = x2; y1 = y2; x2 = tx; y2 = ty; dx = -dx; }   // start at the name, end at the flag
  L.p.setAttribute('d', 'M' + x1 + ' ' + y1 + ' C' + (x1 + dx) + ' ' + y1 + ' ' + (x2 - dx) + ' ' + y2 + ' ' + x2 + ' ' + y2);
  L.a.setAttribute('cx', x1); L.a.setAttribute('cy', y1);   // a: where the line starts (pops at once)
  L.b.setAttribute('cx', x2); L.b.setAttribute('cy', y2);   // b: where it ends (pops when the line arrives)
}

$('fb').addEventListener('click', function(e){
  var b = e.target.closest('.fb-item'); if(!b) return;
  fbClick(b);
  if(e.detail > 0) b.blur();   // a mouse or touch click: Space/Enter must not repeat it (a keyboard click, detail 0, keeps its focus)
});
window.addEventListener('resize', function(){ if(FB) FB.lines.forEach(fbPlace); });

/* --- Results screen note: shown when the round only had items the player knows well right now --- */
function setupInfo(show){
  var box = $('rInfoBox');
  box.hidden = !show;
  if(!show) box.innerHTML = '';
  // the pulsing exclamation mark restarts every time, because the content is rebuilt
  if(show) box.innerHTML = '<span class="info-ico" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M12 7v6M12 17h.01"/></svg></span>' +
    '<span>Du kan dessa ' + game.poolUnit(currentMode.pool) + ' bra <b>just nu</b>, ' +
    'och därför ökar framstegen långsamt. Kom tillbaka en annan dag så får du en större boost.</span>';
}

function finish(){
  clearInterval(timerId); clearTimeout(advanceId); tick();
  var score = results.reduce(function(s, r){ return s + (r.ok ? 1 : r.half ? 0.5 : 0); }, 0),   // yellow (half) answers count 0.5
      allRight = results.every(function(r){ return r.ok; });
  var won = refreshTrophies();
  if(!won) play(allRight && !game.board ? 'success' : 'verycorrect');   // the trophy has its own sound   // the flag game often has every answer right: no success sound there
  $('count').textContent = '';   // no stale question counter behind the results
  $('choices').hidden = true;
  $('rTitle').textContent = currentMode.label;
  $('rScore').textContent = score.toLocaleString('sv', { maximumFractionDigits: 1 }) + ' / ' + results.length;
  $('rScoreLabel').textContent = game.scoreLabel;
  $('rScore').parentNode.hidden = !!game.board;   // flags: you play until everything is right, so there is no "4 / 5"
  $('rTime').textContent = clock((game.board && FB ? FB.t1 : Date.now()) - t0);
  // The note: only when every answer was right and every item was already well known when it was answered
  setupInfo(!poolWellKnown(currentMode.pool) && allRight && roundRecall.length > 0 &&
            roundRecall.every(function(r){ return r !== null && r >= SRS.tipRecall; }));
  $('rH1').textContent = game.colName;
  $('rH2').textContent = game.colValue;
  $('rRows').innerHTML = results.map(function(r){
    var cls = r.ok ? 'ok' : r.half ? 'half' : 'no';
    return '<tr><td class="' + cls + '">' + (r.code ? '<img class="r-flag" alt="" src="' + FILES.flags + r.code + '.svg">' : '') + esc(r.name) + '</td><td class="n ' + cls + '">' + game.resultCell(r) + '</td></tr>';
  }).join('');
  $('end').classList.add('on'); document.body.classList.add('ov');
  G.syncDetailNote();
  renderEndMastery();
  refreshUnlocks(true);   // "Ny nivå upplåst"
  if(won) showTrophy();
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

// Arrow keys and WASD steer the camera around the globe while they are held.
var KEY_DIRS = { ArrowLeft:'left', a:'left', ArrowRight:'right', d:'right', ArrowUp:'up', w:'up', ArrowDown:'down', s:'down' };
function keyDir(e){ return KEY_DIRS[e.key.length === 1 ? e.key.toLowerCase() : e.key]; }
// Space or Enter does the same as the main button (the end screen's button when it is open).
// While the menu is open the keys are left alone, so Tab + Enter works on the menu buttons.
// In the country game, the number keys pick an alternative.
document.addEventListener('keydown', function(e){
  if($('menu').classList.contains('on') || $('trophy').open || $('funfact').open || e.repeat) return;
  var dir = keyDir(e);
  if(dir && G && !game.board && !e.ctrlKey && !e.metaKey && !e.altKey && !$('end').classList.contains('on')){
    e.preventDefault(); G.setKey(dir, true); return;
  }
  if(/^[1-9]$/.test(e.key) && !$('choices').hidden && !$('choices').classList.contains('waiting') && !$('end').classList.contains('on')){
    var c = $('choices').children[+e.key - 1];
    if(c && !c.disabled) c.click();
    return;
  }
  if(game.board && !e.ctrlKey && !e.metaKey && !e.altKey && !$('end').classList.contains('on')){
    if(/^[1-9]$/.test(e.key)){ fbPressKey(+e.key - 1); return; }
    if(e.key === 'Escape' && FB){ fbClearSel(); return; }
  }
  if(e.key !== 'Enter' && e.key !== ' ') return;
  if(e.target.tagName === 'BUTTON') return;      // a focused button already handles these keys itself
  e.preventDefault();
  ($('end').classList.contains('on') ? $('again') : $('btn')).click();
});
document.addEventListener('keyup', function(e){ var dir = keyDir(e); if(dir && G) G.setKey(dir, false); });
window.addEventListener('blur', function(){ if(G) G.releaseKeys(); });   // a key released outside the window

function fail(title, detail){ $('menu').classList.remove('on'); document.body.classList.remove('ov'); $('city').textContent = title; $('msg').textContent = detail; }

function boot(){
  if(!window.THREE) return fail('Three.js hittades inte', FILES.three + ' laddades men definierar inte THREE. Använd den klassiska versionen (t.ex. r128).');
  if(!CITIES.length) return fail('Fil saknas', 'Kunde inte läsa platser från platser.js. Kontrollera att filen ligger i samma mapp.');
  try{
    G = createGlobe($('geo'), function(){
      $('btn').disabled = false;
      $('msg').textContent = 'Tryck igen för att flytta nålen, eller kontrollera svaret.';
    });
    G.onFrame = function(){ updateArrow(); followDistance(); };
    $('arrow').style.color = HILITE.color;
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
  var done = loadLog('Three.js', FILES.three);
  s.src = FILES.three; s.onload = function(){ done(); requestAnimationFrame(function(){ setTimeout(boot, 0); }); };   // let the menu paint first
  s.onerror = function(){ fail('Fil saknas', 'Kunde inte ladda ' + FILES.three + ' från den här mappen.'); };
  document.head.appendChild(s);
})();
})();(function(){
'use strict';

/* ---------- 1. SETTINGS ---------- */
// Every tunable constant lives in settings.js (window.JGQ_SETTINGS). Each group gets a short alias here,
// so the code reads e.g. SRS.gain or FLY.msBase.
var CFG = window.JGQ_SETTINGS;
if(!CFG) throw new Error('settings.js is missing: load it before game.js');
var VIEW = CFG.view, SUN = CFG.sun, STAR = CFG.stars, ATMO = CFG.atmosphere, TEX = CFG.textures,
  FILES = CFG.files, MARK = CFG.markers, PLAY = CFG.play, UI = CFG.ui, SRS = CFG.spacing,
  DIFF = CFG.difficulty, FIELD = CFG.fields, KEYS = CFG.keys, AUDIO = CFG.audio, FLY = CFG.flight,
  HILITE = CFG.highlight, GEO = CFG.geo, FLAGS = CFG.flags, RENAMES = CFG.renames || {};
var R = Math.PI / 180;
var TANH = Math.tan(VIEW.fov/2 * R);   // tan of half the camera's field of view, used to size things on screen

// ---- Category registry (country game) ----
// Everything the country game needs to know about a kind of item is described here, once. The loader, the
// question text, the answer alternatives, the highlight colour, the flag and the unit words all read these objects,
// so a new category is ONE new entry in REGION_CATEGORIES (plus its GeoJSON file). Fields:
//   name      menu name; also the value of each item's FIELD.continent and the key in OTHER_CATEGORIES
//   typ       value of item.typ and the first part of the progress key ('stat:US-CA')
//   label     name in the console loading log
//   src       GeoJSON file
//   parse     function(geojson) -> [{ id, name, geom, difficulty, question? }]; id is the second part of the progress key
//   one, many unit words;  question, hint  texts on the question screen (hint null = show the item's continent)
//   color     highlight colour (null = HILITE.color);  zoom  fixed camera distance (null = fit to the shape)
//   flags     show a flag next to the name after answering
//   list      the loaded items (filled by loadRegionCategory);  state  'loading' | 'ok' | 'error'
// The countries themselves (grouped by continent, shapes from FILES.countries) are the one category without its own file.
var COUNTRY_CAT = { typ: 'land', one: 'land', many: 'länder', question: 'Vilket land?', hint: null, color: null, zoom: null, flags: true, list: [] };

// Difficulty from the file's own 'svårighet' property, otherwise 0.2 / 0.5 / 0.9 from two lists of codes
function tieredDifficulty(p, code, easy, medium){
  return p[FIELD.difficulty] != null ? p[FIELD.difficulty] : easy.indexOf(code) >= 0 ? 0.2 : medium.indexOf(code) >= 0 ? 0.5 : 0.9;
}

var REGION_CATEGORIES = [
  { name: GEO.statesCategory, typ: 'stat', label: 'Delstater', src: FILES.usStates,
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
  { name: GEO.fiCategory, typ: 'landskap', label: 'Landskap', src: FILES.fiRegions,
    one: 'landskap', many: 'landskap', question: 'Vilket landskap?', hint: 'Finland', color: null, zoom: GEO.regionZoom, parent: ['Finland'], parentAlso: ['Åland', 'Aland'],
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
  { name: GEO.seaCategory, typ: 'hav', label: 'Hav', src: FILES.marine,
    one: 'hav', many: 'hav', question: 'Vilket hav?', hint: '', color: HILITE.seaColor, zoom: null,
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
                   difficulty: p[FIELD.difficulty],
                   question: kind === 'ocean' || kind === 'sea' ? 'Vilket hav?' : 'Vilket vattenområde?' });
      });
      return out;
    } }
];
// The sea category stays in the registry but is only used when geo.seas is on
REGION_CATEGORIES = REGION_CATEGORIES.filter(function(c){ return c.typ !== 'hav' || GEO.seas; });
REGION_CATEGORIES.forEach(function(c){ c.list = []; c.state = 'loading'; c.flags = false; });
// Every category shown under "Övrig", by menu name (the pin game adds its own just below)
var OTHER_CATEGORIES = {};
REGION_CATEGORIES.forEach(function(c){ OTHER_CATEGORIES[c.name] = c; });

// Categories for the pin game (Städer), shown under "Övrig" like the sea and region categories of the country game.
// An item in platser.js belongs to a category when its  typ  equals the category's typ. The place name goes in  stad,
// the country or area in  land,  and  svårighet  works as for the capitals. Capitals (no typ) stay in the continents.
// To add a new kind of place: add a line here, then add the places to platser.js with that typ.
var PIN_CATEGORIES = [
  { name: 'Större städer', typ: 'stad', one: 'stad', many: 'städer' }
  // , { name: 'Berg', typ: 'berg', one: 'berg', many: 'berg' }
];
PIN_CATEGORIES.forEach(function(p){ OTHER_CATEGORIES[p.name] = p; });
function pinCategoryOf(c){
  var t = c[FIELD.type];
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
/* ---------- 2. QUESTIONS: edit platser.js, not this file ---------- */
var CITIES = window.PLATSER || [];
// Every item carries ONE progress key, set once when the item is created: 'Stockholm|Sverige' for places,
// 'land:Sverige' for countries (makeCountryItem), 'stat:US-CA' for regions (loadRegionCategory).
// A country and its capital are separate items with separate progress.
CITIES.forEach(function(c){ c.key = c.stad + '|' + c.land; });

/* ---------- 3. HELPERS ---------- */
function $(id){ return document.getElementById(id); }
function clamp(x, lo, hi){ return Math.max(lo, Math.min(hi, x)); }
function clampZ(z){ return clamp(z, VIEW.minZ, VIEW.maxZ); }
function clampTilt(x){ return clamp(x, -VIEW.maxTilt, VIEW.maxTilt); }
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
// Flight easing: quick quadratic start up to FLY.accel, then a long braking curve of power FLY.soft.
// The two parts meet with the same speed, so there is no jolt where they join.
function smooth01(x){ x = clamp(x, 0, 1); return x*x*(3 - 2*x); }
function flyEase(t){
  var a = FLY.accel, k = FLY.soft, B = 1/(1 + k*a/(2*(1 - a))), A = 1 - B;
  return t < a ? A*(t/a)*(t/a) : 1 - B*Math.pow((1 - t)/(1 - a), k);
}
function fitZ(th){ th = Math.max(th, 0.04); return clampZ(Math.cos(th) + Math.sin(th)/(VIEW.fit*TANH)); }
function subsolar(){
  var now = new Date(), N = (now - Date.UTC(now.getUTCFullYear(),0,1))/864e5 + 1,
      lat = -23.44*Math.cos(2*Math.PI/365*(N+10)), B = 2*Math.PI*(N-81)/364,
      eot = 9.87*Math.sin(2*B) - 7.53*Math.cos(B) - 1.5*Math.sin(B),
      h = now.getUTCHours() + now.getUTCMinutes()/60 + now.getUTCSeconds()/3600,
      lon = SUN.lon !== null ? SUN.lon : 15*(12 - h - eot/60);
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
        pos.push(prev.x*HILITE.borderR, prev.y*HILITE.borderR, prev.z*HILITE.borderR, q.x*HILITE.borderR, q.y*HILITE.borderR, q.z*HILITE.borderR);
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
  if(geom && geom.type === 'Point') return [{ ctr: vec(geom.coordinates[1], geom.coordinates[0]), rad: 1.5*GEO.ringMinDeg*R }];
  var polys = polygonsOf(geom),
      km2 = polys.reduce(function(sum, p){ return sum + ringArea(p[0]); }, 0)*111.32*111.32;
  if(!polys.length || geom.noRings || km2 > GEO.smallKm2) return [];
  var groups = [];
  polys.forEach(function(p){
    var sum = new THREE.Vector3();
    p[0].forEach(function(q){ sum.add(vec(q[1], q[0])); });
    var c = sum.normalize(), r = p[0].reduce(function(m, q){ return Math.max(m, angleBetween(c, vec(q[1], q[0]))); }, 0),
        g = groups.filter(function(g){ return angleBetween(g.ctr, c) < GEO.ringGroupDeg*R; })[0];
    if(g) g.rad = Math.max(g.rad, angleBetween(g.ctr, c) + r);
    else groups.push({ ctr: c, rad: r });
  });
  groups.forEach(function(g){ g.rad = Math.max(g.rad + GEO.ringMarginDeg*R, GEO.ringMinDeg*R); });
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
             .add(v.clone().multiplyScalar(Math.sin(g.rad)*Math.sin(t))).multiplyScalar(HILITE.borderR);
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
// always sits in the right constellation (also when SUN.lon is fixed).
function skyTurn(){ return subsolar().lon - sunRA(); }

// Colour from the B-V index: approximate blackbody temperature -> RGB, then blended toward white by STAR.color
function starColor(bv){
  var T = 4600*(1/(0.92*bv + 1.7) + 1/(0.92*bv + 0.62)),
      t = clamp(T, 1000, 40000)/100,
      r = t <= 66 ? 255 : 329.698727446*Math.pow(t - 60, -0.1332047592),
      g = t <= 66 ? 99.4708025861*Math.log(t) - 161.1195681661 : 288.1221695283*Math.pow(t - 60, -0.0755148492),
      b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231*Math.log(t - 10) - 305.0447927307;
  return [r, g, b].map(function(x){ return 1 + (clamp(x, 0, 255)/255 - 1)*STAR.color; });
}


function buildConstellations(){
  var segs = [], name, i;
  for(name in window.CONSTELLATIONS) for(i = 0; i < window.CONSTELLATIONS[name].length; i++) segs.push(window.CONSTELLATIONS[name][i]);
  var pos = new Float32Array(segs.length*6);
  segs.forEach(function(s, k){
    var a = vec(s[1], s[0], STAR.radius), b = vec(s[3], s[2], STAR.radius);
    pos.set([a.x, a.y, a.z, b.x, b.y, b.z], k*6);
  });
  var geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  var lines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({
    color: 0x9bb8d6, transparent: true, opacity: STAR.lineOpacity, depthWrite: false
  }));
  lines.frustumCulled = false;
  return lines;
}

// One Points object with every star (a single draw call). Returns null if stars.js is missing or empty.
function buildStars(pxRatio){
  var S = window.STARS, i, k = 0, n = 0;
  if(!S || S.length < 4) return null;
  for(i = 0; i < S.length; i += 4) if(S[i+2]/10 <= STAR.magLimit) n++;
  if(!n) return null;
  var pos = new Float32Array(n*3), col = new Float32Array(n*3), size = new Float32Array(n), alpha = new Float32Array(n);
  for(i = 0; i < S.length; i += 4){
    var m = S[i+2]/10; if(m > STAR.magLimit) continue;
    var v = vec(S[i+1]/100, S[i]/100, STAR.radius), c = starColor(S[i+3]/10);
    pos[3*k] = v.x; pos[3*k+1] = v.y; pos[3*k+2] = v.z;
    col[3*k] = c[0]; col[3*k+1] = c[1]; col[3*k+2] = c[2];
    size[k]  = clamp(STAR.minPx + (6 - m)*STAR.grow, STAR.minPx, STAR.maxPx);
    alpha[k] = clamp((STAR.faint + (6 - m)*STAR.step)*STAR.bright, 0, 1);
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
  var cur = ('0' + (new Date().getMonth() + 1)).slice(-2), last = null;
  try{ last = localStorage.getItem(KEYS.textureMonth); }catch(e){}
  return last && /^\d\d$/.test(last) && last !== cur ? FILES.textureDir + 'earth_' + last + '.avif' : null;
}
function textureUrl(){
  return FILES.textureDir + 'earth_' + ('0' + (new Date().getMonth() + 1)).slice(-2) + '.avif';
}
function fullUrl(p){ try{ return new URL(p, location.href).href; }catch(e){ return p; } }

// --- Debug logging lives in debug.js. Without that file every call below does nothing. ---
var DBG = window.JGQ_DEBUG || {};
['processingStart', 'processed', 'texture', 'countries', 'noParentShape', 'missingFlag', 'orphans', 'answer'].forEach(function(n){
  if(!DBG[n]) DBG[n] = function(){};
});
if(!DBG.loadLog) DBG.loadLog = function(){ return function(){}; };
var loadLog = DBG.loadLog;
// fetch + JSON.parse with timing
function timedJson(label, url, opts){
  var done = loadLog(label, url);
  return fetch(url, opts).then(function(r){ if(!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).then(function(gj){
    done();
    return gj;
  });
}

// Start the downloads that the first screen depends on right away, in parallel with Three.js
var PREFETCH = {};
PREFETCH.countries = timedJson('Länder', FILES.countries, { priority: 'high' });
PREFETCH.countries.catch(function(){});   // the error is reported by loadCountries
try{ var pre = new Image(); pre.crossOrigin = 'anonymous'; pre.src = FILES.texturePreview; }catch(e){}
function shuffle(a){
  a = a.slice();
  for(var i=a.length-1; i>0; i--){ var j = Math.floor(Math.random()*(i+1)), t=a[i]; a[i]=a[j]; a[j]=t; }
  return a;
}
function fmt(n){ return Math.round(n).toLocaleString('sv'); }
function esc(s){ return String(s).replace(/[&<>"]/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); }

/* ---------- 4. GLOBE ENGINE ---------- */
function createGlobe(host, onPlace){
  var G = { keep:0, raf:0, target:null, camZ:VIEW.defZ, pts:{}, down:null, pinch:null, moved:false,
            guess:null, ans:null, locked:false, sunOn:true, pinOff:false };
  G.dragRot = null;
  G.keys = { left:0, right:0, up:0, down:0 }; G.keyT = 0;   // arrow keys / WASD
  var _sunPos = new THREE.Vector3(), _sunView = new THREE.Vector3();

  var ren = new THREE.WebGLRenderer({ antialias:true, alpha:true });
  ren.setPixelRatio(Math.min(window.devicePixelRatio || 1, VIEW.maxDpr));
  var cv = ren.domElement; cv.style.opacity = 0; host.appendChild(cv);

  var sc = new THREE.Scene(), cam = new THREE.PerspectiveCamera(VIEW.fov, 1, 0.05, VIEW.far);
  cam.position.z = VIEW.defZ;

  // Country highlight: a transparent equirectangular canvas, blended over the globe in its shader
  var hiCv = document.createElement('canvas'), hiW = Math.min(HILITE.res, ren.capabilities.maxTextureSize);
  hiCv.width = hiW; hiCv.height = hiW/2;
  var hiCtx = hiCv.getContext('2d'), hiTex = new THREE.CanvasTexture(hiCv);
  hiTex.generateMipmaps = false; hiTex.minFilter = THREE.LinearFilter;
  var hiU = { value: hiTex }, hiOnU = { value: 0 }, hiColU = { value: new THREE.Color(HILITE.color) };

  var sunLocal = vec(subsolar().lat, subsolar().lon);
  var sunU = { value: sunLocal.clone() }, nightU = { value: SUN.nightBrightness };
  var lightsU = { value: blackTex() }, lightStrU = { value: TEX.lights };
  var mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  mat.onBeforeCompile = function(sh){
    sh.uniforms.sunDir = sunU; sh.uniforms.night = nightU;
    sh.uniforms.lightsMap = lightsU; sh.uniforms.lightStr = lightStrU;
    sh.uniforms.hiMap = hiU; sh.uniforms.hiOn = hiOnU; sh.uniforms.hiCol = hiColU;
    sh.uniforms.hiStr = { value: HILITE.fill }; sh.uniforms.parStr = { value: HILITE.parentFill }; sh.uniforms.parLit = { value: HILITE.parentLit }; sh.uniforms.dimOut = { value: HILITE.dimOutside };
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
        'vec3 lit = max(texture2D(lightsMap,luv).rgb - vec3(' + TEX.nightBlack.toFixed(4) + '), 0.0) / (1.0 - ' + TEX.nightBlack.toFixed(4) + ');\n' +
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
      nightGlowU = { value: ATMO.nightGlow }, sunAmtU = { value: 1 };                                     // both change with the sun toggle
  var glow = new THREE.Mesh(
    new THREE.SphereGeometry(ATMO.radius, 64, 48),
    new THREE.ShaderMaterial({
      uniforms: {
        sunDir: glowSunDir, sunPos: glowSunPos, vis: glowVis,
        colLine: { value: new THREE.Color(ATMO.colLine) },
        colSky:  { value: new THREE.Color(ATMO.colSky) },
        colSun:  { value: new THREE.Color(ATMO.colSun) },
        lineW: { value: ATMO.lineWidth },   skyW:  { value: ATMO.skyWidth },
        lineStr: { value: ATMO.lineStrength }, skyStr: { value: ATMO.skyStrength },
        sunStr: { value: ATMO.sunStrength }, sunReach: { value: ATMO.sunReach },
        nightGlow: nightGlowU, sunAmt: sunAmtU,
        outer: { value: ATMO.radius - 1.0 }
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
  sun.scale.set(SUN.size, SUN.size, 1); sc.add(sun);

  var unitSphere = new THREE.SphereGeometry(1,16,12), ray = new THREE.Raycaster();

  G.home = function(){
    // Initial view when the page loads: centred roughly on Europe
    var europe = { lat: 50, lon: 15 };

    globe.rotation.x = europe.lat * R;
    globe.rotation.y = -Math.PI/2 - europe.lon * R;
    globe.rotation.z = 0;

    G.camZ = VIEW.defZ;
    cam.position.z = VIEW.defZ;
    G.target = null;
  };
  G.home();

  // Between questions: a region game glides to its region; a global game stays where it is and just zooms out
  G.resetView = function(view, smooth){
    if(smooth){ G.target = null; if(view) G.flyTo(view); else G.zoomOut(); return; }   // the pin game: a gentle flight
    G.target = null;
    if(view){ G.target = rotationFor(view); G.camZ = view.z; }
    else G.camZ = VIEW.defZ;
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
      t0: performance.now(), dur: clamp(FLY.msBase + FLY.msPerRad*ang, FLY.msMin, FLY.msMax),
      y0: y0, x0: x0, dy: wrap(to.y - y0), dx: to.x - x0, z0: z0, z1: z1,
      h: Math.min(ang*FLY.arc*smooth01((ang - FLY.arcFrom)/(FLY.arcFull - FLY.arcFrom)), Math.max(0, VIEW.defZ + 0.8 - Math.max(z0, z1)))
    };
    kick();
  };
  // Zoom out (to VIEW.pinZoom at most) without moving the view; the player steers to the next place.
  // A zoom-only flight does not touch the rotation and does not stop when the player starts dragging.
  G.zoomOut = function(){
    var z0 = cam.position.z, z1 = Math.max(z0, VIEW.pinZoom);
    G.target = null;
    if(z1 - z0 < .01){ G.flight = null; G.camZ = z0; kick(); return; }
    G.flight = { t0: performance.now(), dur: FLY.msBase, y0: globe.rotation.y, x0: globe.rotation.x, dy: 0, dx: 0,
                 z0: z0, z1: z1, h: 0, zoomOnly: true };
    kick();
  };
  G.worldOf = function(v){ return v.clone().applyQuaternion(globe.quaternion); };   // globe frame -> world
  G.setKey = function(dir, on){
    var any = G.keys.left || G.keys.right || G.keys.up || G.keys.down;
    G.keys[dir] = on ? 1 : 0;
    if(on && !any) G.keyT = performance.now();
    if(on) kick();
  };
  G.releaseKeys = function(){ G.keys.left = G.keys.right = G.keys.up = G.keys.down = 0; };

  function frame(){
    G.raf = 0;
    var busy = G.keep > 0; if(busy) G.keep--;
    var kx = G.keys.right - G.keys.left, ky = G.keys.up - G.keys.down, nowT = performance.now();
    if(kx || ky){   // arrow keys / WASD steer the camera around the globe
      var len = Math.hypot(kx, ky), dt = Math.min(0.05, (nowT - G.keyT)/1000),
          step = VIEW.keySpeed*clamp((cam.position.z - 1)/3.2, .05, 1.2)*dt;   // slower when zoomed in, like dragging
      if(G.flight && !G.flight.zoomOnly){ G.flight = null; land(); }
      G.target = null; G.dragRot = null;
      globe.rotation.y -= kx/len*step;                                       // east = the globe turns the other way
      globe.rotation.x = clampTilt(globe.rotation.x + ky/len*step);
      busy = true;
    }
    G.keyT = nowT;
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

    var s = clamp((cam.position.z-1)/3.2, .08, 1)*VIEW.markerScale, c = mk.children;
    for(var n=0; n<c.length; n++) if(c[n].isMesh) c[n].scale.setScalar(c[n].userData.size*s);
    if(pinFx){ if(animatePin(nowT, s)) busy = true; }

    _sunPos.copy(sunLocal).applyQuaternion(globe.quaternion).multiplyScalar(SUN.dist);
    sun.position.copy(_sunPos);
    glowSunDir.value.copy(sunLocal).applyQuaternion(globe.quaternion);
    glowSunPos.value.copy(sun.position);
    glowVis.value = clamp((cam.position.z - ATMO.radius) / 0.5, 0, 1);   // fade out as the camera nears the glow
    glow.visible = glowVis.value > 0;
    cam.updateMatrixWorld();
    _sunView.copy(_sunPos).applyMatrix4(cam.matrixWorldInverse);
    var fade = 0;
    if(_sunView.z < 0){                          // in front of the camera
      // Half the glow's size in screen units (NDC, where the frame edge is at ±1)
      var hy = (SUN.size * SUN.visible / 2) / (-_sunView.z * TANH),
          hx = hy / cam.aspect;
      _sunPos.project(cam);
      // 1 while well inside the frame, 0 once the whole glow has left it
      var fx = (1 + hx - Math.abs(_sunPos.x)) / (SUN.fade + hx),
          fy = (1 + hy - Math.abs(_sunPos.y)) / (SUN.fade + hy);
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
  // The flag game only shows the globe as a soft background behind its board, so it makes do with the small preview: the large
  // textures (day, night lights) are not fetched until a game that needs them is chosen. G.loadDetail() starts them (once).
  var detailWanted = !game.board, detailStarted = false, previewSettled = false;
  function startDetail(){ if(detailStarted) return; detailStarted = true; loadTex(); }
  G.loadDetail = function(){ detailWanted = true; if(previewSettled) startDetail(); };
  // Full texture arrived (or everything failed): drop the note and remember which month's file is now cached
  function fullTexDone(url){
    texFull = true; hideDetailNote();
    try{ var m = /earth_(\d\d)\.avif$/.exec(url); if(m) localStorage.setItem(KEYS.textureMonth, m[1]); }catch(e){}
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
  var detailDue = false;   // the delay has passed and the full texture is still loading
  // The note belongs to the globe: never behind the start page or the results screen (body.ov), only during a game
  function syncDetailNote(){
    if(!detailDue || texFull || document.body.classList.contains('ov')){ hideDetailNote(); return; }
    if(detailNote) return;
    {
      detailNote = document.createElement('div');
      detailNote.textContent = 'Laddar mer detalj...';
      detailNote.setAttribute('role', 'status');
      detailNote.style.cssText = 'position:fixed;left:50%;bottom:max(6px,env(safe-area-inset-bottom));transform:translateX(-50%);' +
        'z-index:1000;padding:4px 12px;border-radius:12px;background:rgba(0,0,0,.55);color:#fff;' +
        'font:12px/1.3 system-ui,sans-serif;pointer-events:none;transition:opacity .4s;opacity:0';
      document.body.appendChild(detailNote);
      requestAnimationFrame(function(){ if(detailNote) detailNote.style.opacity = 1; });
    }
  }
  function showDetailNote(){ setTimeout(function(){ detailDue = true; syncDetailNote(); }, UI.detailNoteDelay); }
  G.syncDetailNote = syncDetailNote;
  function hideDetailNote(){
    if(!detailNote) return;
    var n = detailNote; detailNote = null; n.style.opacity = 0;
    setTimeout(function(){ n.remove(); }, 450);
  }
  // The preview goes first and alone; the large textures start when it has loaded (or failed)
  function loadPreview(){
    var done = loadLog('Förhandsbild', FILES.texturePreview);
    new THREE.TextureLoader().load(FILES.texturePreview, function(t){
      done();
      t.generateMipmaps = false; t.minFilter = THREE.LinearFilter;
      preview = t; mat.map = t; mat.needsUpdate = true;
      cv.style.transition = 'opacity .25s'; cv.style.opacity = 1; kick();
      previewSettled = true;
      if(detailWanted) startDetail(); else warmSounds();   // preview only: the sounds still get fetched (loadTex normally does that)
    }, undefined, function(){
      console.warn('Kunde inte ladda ' + fullUrl(FILES.texturePreview));
      previewSettled = true;
      startDetail();   // no preview to show: the full texture is the only picture there will be
    });
  }
  function loadTex(){
    var url = textureUrl();
    showDetailNote(); startInterim();
    var done = loadLog('Jordtextur', url);
    new THREE.TextureLoader().load(url, function(t){
      done();
      warmSounds(); fullTexDone(url);
      t.generateMipmaps = true; t.minFilter = THREE.LinearFilter;
      t.anisotropy = ren.capabilities.getMaxAnisotropy();
      mat.map = t; mat.needsUpdate = true;
      if(preview){ preview.dispose(); preview = null; }
      var max = ren.capabilities.maxTextureSize, im = t.image;
      DBG.texture(url, im.width, max);
      cv.style.transition = 'opacity .25s'; cv.style.opacity = 1; kick();
      loadNight();   // the lights come last
    }, undefined, function(){
      texFull = true; hideDetailNote();
      if(!preview) mat.color.set(0x9fc3d6);   // with a preview on screen, keep it untinted
      cv.style.opacity = 1; kick();
      loadNight();   // the day texture failed: the lights are still loaded
      $('msg').textContent = 'Kunde inte ladda ' + fullUrl(url) + ' (filen saknas, har fel namn eller kan inte öppnas av webbläsaren).';
    });
  }
  // Night-side lights: loaded in the background
  function loadNight(){
    var done = loadLog('Nattljus', FILES.textureNight);
    new THREE.TextureLoader().load(FILES.textureNight, function(t){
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
    mk.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color:MARK.arc })));
  }
  // A pin drops into place and a ring spreads out from it: the guess when it is placed or moved (so a tap that did
  // not register is noticed before checking), the right place when the answer is shown. With reduced motion the ring
  // only fades, in place.
  var PIN_MS = 1200, pinFx = null, ringGeo = new THREE.RingGeometry(.76, 1, 48),
      calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion:reduce)').matches;
  // dots = the meshes of one pin, the solid dot last.
  function startPinFx(dots, color){
    var dot = dots[dots.length-1];
    var ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color:color, transparent:true, opacity:0, depthTest:false, depthWrite:false }));
    ring.position.copy(dot.position).multiplyScalar(1.004);
    ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dot.position.clone().normalize());   // flat against the ground
    ring.userData.size = dot.userData.size;
    mk.add(ring);
    pinFx = { dots:dots, ring:ring, t0:performance.now() };
    kick();
  }
  // One frame of the animation (s = the current marker scale); false when it is over
  function animatePin(now, s){
    var fx = pinFx;
    var t = clamp((now - fx.t0)/PIN_MS, 0, 1),
        drop = Math.pow(1 - Math.min(1, t*2.2), 3), spread = 1 - Math.pow(1 - t, 3);
    fx.dots.forEach(function(d){ d.scale.setScalar(d.userData.size*s*(calm ? 1 : 1 + 1.2*drop)); });
    fx.ring.scale.setScalar(fx.ring.userData.size*s*(calm ? 2.6 : 1.5 + 2.7*spread));
    fx.ring.material.opacity = .65*(1 - t*t);
    if(t < 1) return true;
    mk.remove(fx.ring); fx.ring.material.dispose(); pinFx = null;
    return false;
  }
  function marks(){
    pinFx = null;
    while(mk.children.length){
      var m = mk.children[mk.children.length-1]; mk.remove(m);
      if(!m.isMesh) m.geometry.dispose(); m.material.dispose();
    }
    if(G.ans){
      dot(G.ans.lat, G.ans.lon, MARK.truth, .045, .35);
      dot(G.ans.lat, G.ans.lon, MARK.truth, .022, 1);
      if(G.guess) arc(G.guess, G.ans);
    }
    if(G.guess) dot(G.guess.lat, G.guess.lon, MARK.guess, .024, 1);
    kick();
  }

  // Show the answer and frame both pins
  G.reveal = function(ans){
    G.ans = ans; G.locked = true; marks();
    startPinFx(mk.children.slice(0, 2), MARK.truth);   // marks() adds the two dots of the right place first
    var guess = G.guess, p = vec(guess.lat,guess.lon), q = vec(ans.lat,ans.lon),
        ang = angleBetween(p,q), z = fitZ(ang/2), centre = p.clone().add(q);
    if(ang/2 > Math.acos(1/z)*.92){
      z = VIEW.maxZ;
      if(ang > 3.1) centre = q.clone();
      else { var s = Math.min(Math.acos(1/z)*.8, ang/2); centre = slerp(p,q,ang,(ang-s)/ang); }
    }
    var mid = centre.length() > .05 ? latlon(centre) : ans;
    G.flyTo({ lat: mid.lat, lon: mid.lon, z: Math.max(z, VIEW.revealZ) });   // the same gentle flight as in the country game
  };

  // Highlight one country (a GeoJSON geometry), or none with null
  var border = null, parentBorder = null;
  G.highlight = function(geom, color, parent){
    hiColU.value.set(color || HILITE.color);
    if(border){ globe.remove(border); border.geometry.dispose(); border.material.dispose(); border = null; }
    if(geom){
      border = new THREE.LineSegments(borderGeometry(geom), new THREE.LineBasicMaterial({ color: color || HILITE.color }));
      globe.add(border);   // child of the globe, so it turns with it; the globe hides the part on the far side
    }
    if(parentBorder){ globe.remove(parentBorder); parentBorder.geometry.dispose(); parentBorder.material.dispose(); parentBorder = null; }
    if(geom && parent){
      parentBorder = new THREE.LineSegments(borderGeometry(parent), new THREE.LineBasicMaterial({ color: color || HILITE.color, transparent: true, opacity: HILITE.parentBorder }));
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
    nightU.value = on ? SUN.nightBrightness : 1;           // night shading
    lightStrU.value = on ? TEX.lights : 0;       // city lights
    nightGlowU.value = on ? ATMO.nightGlow : 1;   // atmosphere: even all round when the sun is off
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
    marks(); startPinFx(mk.children.slice(-1), MARK.guess); onPlace(G.guess);   // marks() adds the guess last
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
var G, order, idx, results, t0, timerId, currentMode, advanceId, roundRecall = [];

function clock(ms){ var s = Math.floor(ms/1000); return Math.floor(s/60) + ':' + ('0' + (s%60)).slice(-2); }
function tick(){ $('timer').textContent = clock(Date.now() - t0); }

/* --- Game type (Länder / Städer / Flaggor), saved in localStorage --- */
var gameType = (function(){
  try{ var v = localStorage.getItem(KEYS.gameType); if(UI.gameTypes.some(function(t){ return t.id === v; })) return v; }catch(e){}
  return UI.defaultType;
})();
/* --- Game types as strategy objects ---
   The rest of the file asks `game` what to do instead of checking which game is being played.
   Every game provides the same members:
     id, bodyClass, smoothReset, othersSwitch, modesTitle, progressLabel, scoreLabel, colName, colValue
     lead()                text under the menu title           emptyText()          text on an empty category card
     groupLabel(k)         menu label of a continent           unitWord(n)          'land' / 'länder', 'stad' / 'städer'
     poolUnit(pool)        unit word for the results note      items()              every item of the game
     trackedItems()        the items the progress bar counts   isLoading()          item lists still downloading
     categoryOf(c)         menu group of an item               inPlay(c)            filter besides the difficulty level
     difficultyRaw(c)      the item's difficulty value         startView(mode, c)   camera for the first question
     beforeNext()          camera between questions            present(c)           put question c on the screen
     check()               main button, a guess is waiting     resultCell(r)        cell in the results table
   A new game = another object with these members, an entry in UI.gameTypes and one in GAMES.
   A game that is one board instead of one question at a time (FlagGame) also sets  board: true  (startGame then calls startFlags)
   and  rounds  (how many items one round draws, instead of PLAY.rounds). */
var CountryGame = {
  id: 'land', bodyClass: true, smoothReset: false, othersSwitch: false,
  modesTitle: 'Länder', progressLabel: 'Framsteg', masteredText: 'Grattis! Du kan alla länder.', scoreLabel: 'rätt svar', colName: 'Land', colValue: 'Svar',
  lead: function(){ return 'Lär dig känna igen världens länder, tio länder per omgång.'; },
  emptyText: function(){
    return countriesState === 'loading' ? 'Laddar länder…'
         : countriesState === 'error' ? 'Kunde inte ladda ' + FILES.countries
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
  categoryOf: function(c){ return c[FIELD.continent]; },
  inPlay: function(){ return true; },
  difficultyRaw: function(c){ return c[FIELD.countryDifficulty] != null ? c[FIELD.countryDifficulty] : c[FIELD.difficulty]; },
  startView: function(mode){ return mode.view; },
  beforeNext: function(){ G.next(currentMode.view); },
  present: function(c){
    var cat = c.cat, info = infoOf(c), hiColor = colorOf(cat);
    $('city').textContent = c.question || cat.question;
    $('hint').textContent = cat.hint != null ? cat.hint : (c[FIELD.continent] || '');
    $('msg').textContent = '';
    $('btn').hidden = true;   // the country game moves on by itself
    G.pinOff = true;
    G.highlight(info.geom, hiColor, info.parent);
    $('arrow').style.color = hiColor;
    G.flyTo(info.view);
    arrowView = info.view;
    var fc = cat.flags ? flagCode(c.land) : null;
    if(fc) new Image().src = FILES.flags + fc + '.svg';
    $('choices').classList.add('waiting');   // before the new names go in, so they never flash
    $('choices').innerHTML = choicesFor(c).map(function(n, k){
      return '<button type="button" data-n="' + esc(n) + '"><span class="k">' + (k+1) + '</span>' + esc(n) + '</button>';
    }).join('');
    $('choices').hidden = false;
    G.setLift(choicesLift());
    // Hidden (but keeping their place) while the camera flies, so the player can try to recognise the country first
    clearTimeout(revealId);
    G.onLand = function(){ revealId = setTimeout(function(){ $('choices').classList.remove('waiting'); }, PLAY.choicesDelay); };
  },
  check: function(){},   // answers come from the buttons (answerCountry), not from the main button
  resultCell: function(r){ return '<span role="img" aria-label="' + (r.ok ? 'Rätt' : 'Fel') + '">' + (r.ok ? '✓' : '✗') + '</span>'; }
};

var PinGame = {
  id: 'stad', bodyClass: false, smoothReset: true, othersSwitch: true,
  modesTitle: 'Huvudstäder', progressLabel: 'Framsteg', masteredText: 'Grattis! Du kan alla städer.', scoreLabel: 'rätt', colName: 'Plats', colValue: 'Avstånd',
  lead: function(){
    return othersActive() ? 'Lär dig var världens städer ligger, tio städer per omgång.'
                          : 'Lär dig var världens huvudstäder och andra platser ligger, tio per omgång.';
  },
  emptyText: function(){ return 'Inga städer med de här inställningarna'; },
  groupLabel: function(k){ return genitive(k) + (othersActive() ? ' städer' : ' huvudstäder'); },
  unitWord: function(n){ return n === 1 ? 'stad' : 'städer'; },
  poolUnit: pinUnit,
  items: function(){ return CITIES; },
  trackedItems: function(){ return CITIES.filter(function(c){ return UI.showOthersSwitch || isCapital(c) || !!pinCategoryOf(c); }); },
  isLoading: function(){ return false; },
  // The menu category of a place: its own category (PIN_CATEGORIES), otherwise its continent
  categoryOf: function(c){ var p = pinCategoryOf(c); return p ? p.name : c[FIELD.continent]; },
  inPlay: function(c){ return othersOn || isCapital(c) || !!pinCategoryOf(c); },
  difficultyRaw: function(c){ return c[FIELD.difficulty]; },
  startView: function(mode, first){ return firstPinView(first) || mode.view; },
  beforeNext: function(){ $('tags').textContent = ''; G.next(undefined, true); },   // no distance text left over from the last place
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

/* Flag game: not a question-by-question game but one board. The five flags of the round are picked exactly like the
   questions of the other games (pickWeighted over the checked continents and the level), and the player pairs them with
   five country names until every pair is right. `board: true` makes startGame hand over to startFlags() (see "Flag game: the board").
   Each flag is its own item (key 'flagga:Sverige'), so flags have their own progress, separate from the country and the capital. */
var FLAG_LIST = [];   // filled by loadCountries: a copy of every country item that has a flag
var FlagGame = {
  id: 'flagga', bodyClass: false, smoothReset: false, othersSwitch: false, board: true, rounds: FLAGS.count,
  modesTitle: 'Flaggor', progressLabel: 'Framsteg', masteredText: 'Grattis! Du kan alla flaggor.', scoreLabel: '', colName: 'Land', colValue: 'Första försöket',
  lead: function(){ return 'Para ihop flaggor med länder, fem flaggor per omgång.'; },
  emptyText: function(){
    return countriesState === 'loading' ? 'Laddar flaggor…'
         : countriesState === 'error' ? 'Kunde inte ladda ' + FILES.countries
         : 'Inga flaggor med de här inställningarna';
  },
  groupLabel: function(k){ return genitive(k) + ' flaggor'; },
  unitWord: function(n){ return n === 1 ? 'flagga' : 'flaggor'; },
  poolUnit: function(){ return 'flaggor'; },
  items: function(){ return FLAG_LIST; },
  trackedItems: function(){ return FLAG_LIST; },
  isLoading: function(){ return countriesState === 'loading'; },
  categoryOf: function(c){ return c[FIELD.continent]; },
  inPlay: function(){ return true; },
  difficultyRaw: function(c){ return c[FIELD.countryDifficulty] != null ? c[FIELD.countryDifficulty] : c[FIELD.difficulty]; },
  startView: function(mode){ return mode.view; },   // the globe turns to the continent behind the board
  beforeNext: function(){}, present: function(){}, check: function(){},   // unused: the board handles its own answers
  resultCell: function(r){
    return '<span role="img" aria-label="' + (r.ok ? 'Rätt' : 'Fel') + '">' + (r.ok ? '✓' : '✗') + '</span>';
  }
};

var GAMES = { land: CountryGame, stad: PinGame, flagga: FlagGame };   // keyed by the ids in UI.gameTypes
var game = GAMES[gameType];

/* --- Countries from ne_50m_admin_0_countries.json. A country is represented by its capital's entry in platser.js,
       so it gets the capital's difficulty and continent. --- */
var COUNTRY = {}, COUNTRY_LIST = COUNTRY_CAT.list, countriesState = 'loading';   // COUNTRY[item.key] = { geom, view }
function regionItems(){ return [].concat.apply([], REGION_CATEGORIES.map(function(c){ return c.list; })); }
function regionsLoading(){ return REGION_CATEGORIES.some(function(c){ return c.state === 'loading'; }); }
function colorOf(cat){ return cat.color || HILITE.color; }
function items(){ return game.items(); }
function infoOf(c){ return COUNTRY[c.key]; }   // { geom, view } of a country or a region
function isOtherCat(id){ return !!OTHER_CATEGORIES[id]; }
// A country is its own item (a copy of its capital's entry, so it keeps the capital's continent and difficulty)
function countryKey(c){ return 'land:' + c.land; }
function makeCountryItem(c){ var it = Object.assign({}, c); it.key = countryKey(c); it.cat = COUNTRY_CAT; return it; }

// Centre and zoom for a country: framed on its largest land mass (so France is not zoomed out to fit French Guiana)
// Centre and zoom for a country. Framed on its largest land mass plus other large parts nearby
// (both halves of Malaysia, the big islands of Indonesia), but not on far-away ones (Alaska, French Guiana).
function countryView(geom){
  if(geom.type === 'Point'){
    var pc = vec(geom.coordinates[1], geom.coordinates[0]);
    return { lat: geom.coordinates[1], lon: geom.coordinates[0], z: GEO.minZ, ctr: pc, north: pc, ew: 0 };
  }
  var parts = polygonsOf(geom).map(function(p){
    var sum = new THREE.Vector3();
    p[0].forEach(function(q){ sum.add(vec(q[1], q[0])); });
    return { ring: p[0], area: ringArea(p[0]), mid: sum.normalize() };
  }).sort(function(a, b){ return b.area - a.area; });
  var scattered = smallRings(geom).length > 1,   // small country with more than one island group: frame them all
      main = scattered ? parts : parts.filter(function(p){
        return p.area >= parts[0].area*GEO.mainPartShare && angleBetween(p.mid, parts[0].mid) <= GEO.mainPartDeg*R;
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
  return { lat: ll.lat, lon: ll.lon, z: clamp(fitZ(Math.min(1.4, th*(scattered ? GEO.scatterZoomOut : main.length > 1 ? 1.3 : GEO.zoomOut))), GEO.minZ, VIEW.defZ),
           ctr: ctr, north: vec(north[1], north[0]), ew: ew };
}
// Narrow (portrait) screens: zoom out further if the country would not fit sideways
function fitWidth(view, aspect){
  if(!view.ew || aspect >= 1) return view.z;
  var needed = Math.cos(view.ew) + Math.sin(view.ew)/(0.85*TANH*aspect);
  return Math.max(view.z, Math.min(needed, VIEW.defZ));
}

function loadCountries(){
  var norm = function(s){ return String(s == null ? '' : s).trim().toLowerCase(); };
  return PREFETCH.countries.then(function(gj){
    DBG.processingStart('Länder');   // processing starts now, not when the file arrived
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
      var ft = byName[norm(GEO.aliases[c.land] || c.land)];
      if(ft && used.indexOf(ft) < 0) claim(c, ft);
    });
    // 2. By the capital's position: the shape that contains it, or else the nearest shape within GEO.matchKm
    var bbox = feats.map(function(ft){
      var b = [180, 90, -180, -90];
      polygonsOf(ft.geometry).forEach(function(p){ p[0].forEach(function(q){
        b[0] = Math.min(b[0], q[0]); b[1] = Math.min(b[1], q[1]); b[2] = Math.max(b[2], q[0]); b[3] = Math.max(b[3], q[1]);
      }); });
      return b;
    });
    capitals.forEach(function(c){
      if(COUNTRY[countryKey(c)]) return;
      var best = null, bestKm = GEO.matchKm, pad = GEO.matchKm/111 + 0.5;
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
    COUNTRY_LIST.forEach(function(c){   // one flag item per country that has a flag (own progress key)
      var code = flagCode(c.land);
      if(!code) return;
      var f = Object.assign({}, c); f.key = 'flagga:' + c.land; f.flag = code; FLAG_LIST.push(f);
    });
    DBG.countries(COUNTRY_LIST.length, capitals.length, byCoord, missing, FILES.countries);
    DBG.processed('Länder');
    countriesState = 'ok';
  }).catch(function(e){
    countriesState = 'error';
    console.warn('Kunde inte ladda ' + fullUrl(FILES.countries) + ': ' + e);
  }).then(function(){ reportOrphans(); if($('menu').classList.contains('on')) renderMenu(); });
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
  if(!add(cat.parent)){ DBG.noParentShape(cat.name, cat.parent); return null; }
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
      it[FIELD.continent] = cat.name; it[FIELD.difficulty] = r.difficulty;
      if(r.question) it.question = r.question;
      cat.list.push(it);
    });
    DBG.processed(cat.label);
    cat.state = 'ok';
  }).catch(function(e){
    cat.state = 'error';
    console.warn('Kunde inte ladda ' + fullUrl(cat.src) + ': ' + e);
  }).then(function(){ reportOrphans(); if($('menu').classList.contains('on')) renderMenu(); });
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
// The right answer plus PLAY.choices-1 neighbours, picked at random among the PLAY.distractorPool nearest countries.
// Neighbours that were the answer to an earlier question in this round are only used when there are not enough others,
// so the player can never rule an alternative out with "that was the last answer".
function choicesFor(c){
  var group = c.cat.list,   // alternatives come from the same category: states with states, countries with countries
      me = infoOf(c).view.ctr, used = {}, need = PLAY.choices - 1;
  order.slice(0, idx).forEach(function(o){ used[o.land] = true; });
  var near = group.filter(function(o){ return o.land !== c.land; })
        .map(function(o){ return { land: o.land, d: angleBetween(me, infoOf(o).view.ctr) }; })
        .sort(function(a, b){ return a.d - b.d; }),
      fresh = near.filter(function(o){ return !used[o.land]; }),
      picked = shuffle(fresh.slice(0, PLAY.distractorPool)).slice(0, need);
  if(picked.length < need) picked = picked.concat(near.filter(function(o){ return used[o.land]; }).slice(0, need - picked.length));
  return shuffle([c.land].concat(picked.map(function(x){ return x.land; })));
}

/* --- Sun on/off, saved in localStorage --- */
var sunOn = (function(){ try{ return localStorage.getItem(KEYS.sun) !== '0'; }catch(e){ return true; } })();
function renderSun(){
  var b = $('sunBtn');
  b.setAttribute('aria-pressed', sunOn);
  var t = sunOn ? 'Sol på (klicka för att lysa upp nattsidan)' : 'Sol av (klicka för att visa dag och natt)';
  b.title = t; b.setAttribute('aria-label', t);
  if(G) G.setSun(sunOn);
}
$('sunBtn').addEventListener('click', function(){
  sunOn = !sunOn;
  try{ localStorage.setItem(KEYS.sun, sunOn ? '1' : '0'); }catch(e){}
  renderSun();
  this.blur();   // so Space/Enter keeps meaning "check answer", not "toggle the sun"
});

/* --- Sounds --- */
var soundOn = (function(){ try{ return localStorage.getItem(KEYS.sound) !== '0'; }catch(e){ return true; } })();
function renderSound(){
  var b = $('muteBtn');
  b.setAttribute('aria-pressed', soundOn);
  var t = soundOn ? 'Ljud på (klicka för att stänga av)' : 'Ljud av (klicka för att slå på)';
  b.title = t; b.setAttribute('aria-label', t);
}
var SOUNDS = {};
Object.keys(AUDIO.files).forEach(function(n){
  var a = new Audio(FILES.sounds + AUDIO.files[n]); a.preload = 'none'; SOUNDS[n] = a;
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
  try{ localStorage.setItem(KEYS.sound, soundOn ? '1' : '0'); }catch(e){}
  renderSound();
  if(!soundOn) Object.keys(SOUNDS).forEach(function(n){ SOUNDS[n].pause(); });   // cut off anything still playing
  this.blur();
});

/* --- Difficulty level, saved in localStorage --- */
var level = (function(){
  try{ var v = parseInt(localStorage.getItem(KEYS.level), 10); if(v >= 0 && v < DIFF.levels.length) return v; }catch(e){}
  return DIFF.defaultLevel;
})();
function difficultyOf(c){
  var v = game.difficultyRaw(c),
      d = parseFloat(v);
  return isNaN(d) ? DIFF.fallback : d;
}
function inLevel(c){ return difficultyOf(c) <= DIFF.levels[curLevel()].max + 1e-9; }

/* --- Locked levels ---
   Level i opens when the progress on the start page reaches DIFF.levels[i].unlockAt percent (5 % for Medel, 10 % for Svårt).
   The highest open level is saved per game type and never goes back down, so adding items later does not lock it again. */
var unlockedMax = (function(){
  try{ var v = JSON.parse(localStorage.getItem(KEYS.unlocked)); if(v && typeof v === 'object' && !Array.isArray(v)) return v; }catch(e){}
  return {};
})();
function maxUnlocked(){ return Math.min(DIFF.levels.length - 1, Math.max(0, unlockedMax[gameType] | 0)); }
function curLevel(){ return Math.min(level, maxUnlocked()); }   // a saved level that is still locked plays as the highest open one
function unlockStatus(i){   // where the player stands against the progress needed for level i (i >= 1)
  var pct = totalMastery(game), need = DIFF.levels[i].unlockAt;
  // compared as shown, so a level opens exactly when the bar reaches the number in the message
  return { open: pct !== null && tenth(pct) >= need, need: need, pct: pct };
}
function refreshUnlocks(announce){
  if(game.isLoading()) return;   // the lists are still downloading: keep what was saved
  var before = maxUnlocked(), now = before;
  while(now + 1 < DIFF.levels.length && unlockStatus(now + 1).open) now++;
  if(now === before) return;
  unlockedMax[gameType] = now;
  try{ localStorage.setItem(KEYS.unlocked, JSON.stringify(unlockedMax)); }catch(e){}
  if(announce) toast('Ny nivå upplåst: ' + DIFF.levels[now].name);
}
var toastId = 0;
function toast(text){
  var t = $('toast'); t.textContent = text; t.classList.add('on');
  clearTimeout(toastId); toastId = setTimeout(function(){ t.classList.remove('on'); }, 4500);
}

/* --- Capitals / other places, saved in localStorage --- */
function isCapital(c){ var t = c[FIELD.type]; return !t || t === FIELD.capital; }
var othersOn = UI.showOthersSwitch && (function(){ try{ return localStorage.getItem(KEYS.others) === '1'; }catch(e){ return false; } })();
function othersActive(){ return othersOn && CITIES.some(function(c){ return !isCapital(c); }); }   // on AND there is something to play
function inPlay(c){ return inLevel(c) && game.inPlay(c); }
function renderOthers(){
  var others = CITIES.filter(function(c){ return !isCapital(c); }), atLevel = others.filter(inLevel).length, t = $('othersToggle');
  $('othersSwitch').hidden = !UI.showOthersSwitch || !game.othersSwitch;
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
  var seg = $('levelSeg'), top = maxUnlocked();
  if(!seg.children.length){   // built once; every button carries a lock icon that CSS shows on .locked
    seg.innerHTML = DIFF.levels.map(function(l, i){
      return '<button type="button" data-l="' + i + '">' + esc(l.name) +
        '<svg class="m-lock" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg></button>';
    }).join('');
  }
  renderSeg(seg, DIFF.levels, 'data-l', function(i){ return i === curLevel(); });
  Array.prototype.forEach.call(seg.children, function(b, i){
    var locked = i > top;
    b.classList.toggle('locked', locked);
    b.setAttribute('aria-disabled', String(locked));
    if(locked) b.setAttribute('aria-label', DIFF.levels[i].name + ', låst'); else b.removeAttribute('aria-label');
  });
}
function renderType(){
  renderSeg($('typeSeg'), UI.gameTypes, 'data-t', function(i){ return UI.gameTypes[i].id === gameType; });
  Array.prototype.forEach.call($('typeSeg').children, function(b, i){   // a trophy after the name at 100 %
    var type = UI.gameTypes[i], won = trophies[type.id];
    b.innerHTML = esc(type.name) + (won ? ' <span class="m-trophy">🏆</span>' : '');
    if(won) b.setAttribute('aria-label', type.name + ', pokal');
  });
}

/* --- Spaced repetition, saved in localStorage --- */
var progress = (function(){
  try{
    var data = JSON.parse(localStorage.getItem(KEYS.progress)), ok = {};
    if(data && typeof data === 'object' && !Array.isArray(data)){
      Object.keys(data).forEach(function(k){
        var e = data[k];
        if(e && Number.isFinite(e.stability) && e.stability > 0 && Number.isFinite(e.lastSeen)) ok[k] = e;
      });
    }
    return ok;
  }catch(e){ return {}; }
})();
function saveProgress(){ try{ localStorage.setItem(KEYS.progress, JSON.stringify(progress)); }catch(e){} }

// Moves saved progress to the new names listed in settings (renames). Pure string work on the keys, so it needs no item lists and can run
// at once. A country name only counts as a whole name: 'land:X', 'flagga:X' or a capital's key ending in '|X', so renaming
// 'Guinea' leaves 'Papua Nya Guinea' alone. Returns true if anything moved.
function migrateProgress(p, renames){
  var moves = [];   // [from, to]
  Object.keys(renames.countries || {}).forEach(function(o){
    var n = renames.countries[o];
    moves.push(['land:' + o, 'land:' + n], ['flagga:' + o, 'flagga:' + n]);
    Object.keys(p).forEach(function(k){ if(k.slice(-(o.length + 1)) === '|' + o) moves.push([k, k.slice(0, -o.length) + n]); });
  });
  Object.keys(renames.keys || {}).forEach(function(o){ moves.push([o, renames.keys[o]]); });
  var changed = false;
  moves.forEach(function(m){
    var from = m[0], to = m[1];
    if(from === to || !p[from]) return;
    if(!p[to] || p[from].lastSeen > p[to].lastSeen) p[to] = p[from];   // both exist: the most recently answered wins
    delete p[from]; changed = true;
  });
  return changed;
}
if(migrateProgress(progress, RENAMES)) saveProgress();

// Prints saved entries that no item matches any more (see debug.js), once every list has loaded properly.
function reportOrphans(){
  if(countriesState !== 'ok' || REGION_CATEGORIES.some(function(c){ return c.state !== 'ok'; })) return;
  DBG.orphans(progress, [CITIES, COUNTRY_LIST, FLAG_LIST].concat(REGION_CATEGORIES.map(function(c){ return c.list; })), !GEO.seas);
}
// Progress is stored under item.key (see CITIES above, makeCountryItem and loadRegionCategory).
function entryOf(c){ return progress[c.key]; }

// Chance of remembering right now. Nothing is stored for forgetting: it is computed when needed.
function recallProbability(e, now){
  var days = Math.max(0, (now - e.lastSeen)/SRS.msPerDay);
  return Math.pow(0.5, days / e.stability);
}

// Chance of remembering right now, for selection. An item last answered wrongly is held down until answered
// correctly again (time alone would give nearly 100 % straight after the answer).
function recallNow(e, now){
  var r = recallProbability(e, now);
  return e.failed ? Math.min(r, SRS.recallAfterLapse) : r;
}

// Pin game: how a distance is judged. points: 1 = correct, 0 = wrong. A wrong answer carries a stability factor
// (lapse): from PLAY.correctKm to PLAY.nearKm it eases from 1 (no penalty) down to SRS.lapseFactor, and those
// answers are "yellow" (half) on the results page.
function judgePin(km){
  if(km < PLAY.correctKm) return { points: 1, half: false, lapse: null };
  var t = clamp((km - PLAY.correctKm)/(PLAY.nearKm - PLAY.correctKm), 0, 1);
  return { points: 0, half: km < PLAY.nearKm, lapse: 1 - (1 - SRS.lapseFactor)*t };
}

// points: 1 = correct, 0 = wrong; lapse: optional stability factor for a wrong answer (default SRS.lapseFactor);
// scale: optional share (0..1) of the normal gain for a correct answer (default 1; the flag game uses FLAGS.gainSteps)
function updateEntry(e, points, now, lapse, scale){
  var sc = scale == null ? 1 : scale;
  if(!e){   // first meeting: fixed starting stability
    if(points === 1) return { stability: SRS.minStability + (SRS.firstStability - SRS.minStability)*sc, lastSeen: now, reps: 1, lapses: 0 };
    return { stability: SRS.minStability, lastSeen: now, reps: 0, lapses: 1, failed: true };
  }
  if(points === 0){
    e.stability = Math.max(SRS.minStability, e.stability * (lapse == null ? SRS.lapseFactor : lapse));
    e.lapses++; e.failed = true;
  } else {
    // The gain scales with how much had actually been forgotten, so repeating an item
    // right after a correct answer gives little (but never less than SRS.minGain).
    var r = recallProbability(e, now),
        factor = Math.max(1 + (SRS.gain - 1)*(1 - r), 1 + SRS.minGain);
    factor = 1 + (factor - 1)*sc;
    e.stability = Math.min(SRS.maxStability, e.stability * factor);
    e.reps++; delete e.failed;
  }
  e.lastSeen = now;
  return e;
}

// points: 1 = correct, 0 = wrong (lapse and scale: see updateEntry)
function learn(c, points, lapse, scale){
  var k = c.key, now = Date.now(), before = progress[k],
      oldStab = before ? before.stability : null,
      r = before ? recallProbability(before, now) : null;   // chance of remembering at the moment of the answer
  roundRecall.push(before ? recallNow(before, now) : null);   // recallNow: an item answered wrongly last time is not "known"
  progress[k] = updateEntry(before, points, now, lapse, scale);
  saveProgress();
  DBG.answer(k, points, lapse, scale, r, oldStab, progress[k].stability);
}

function seenToday(e, now){ return new Date(e.lastSeen).toDateString() === new Date(now).toDateString(); }

// Selection weight: rises exponentially as the chance of remembering falls, with no thresholds.
// weight = exp(weightSteepness x (1 - recall)): 1 at recall 1, e^weightSteepness at recall 0.
// A never-seen item weighs the same as an item whose recall is SRS.newRecall.
function weightFromRecall(r){ return Math.exp(SRS.weightSteepness*(1 - r)); }
function weightOf(c, now){
  var e = entryOf(c);
  if(!e) return weightFromRecall(SRS.newRecall);
  var w = weightFromRecall(recallNow(e, now));
  if(e.stability > SRS.masteryTargetDays) w *= SRS.masteredWeightFactor;   // already mastered: drawn less often
  return !e.failed && seenToday(e, now) ? w * SRS.seenTodayFactor : w;   // answered right today: rarely drawn again
}

// Draw n items without replacement, weighted (Efraimidis–Spirakis), then shuffle the order
function pickWeighted(pool, n){
  var now = Date.now();
  var chosen = pool
    .map(function(c){ return { c:c, key: Math.pow(Math.random(), 1/weightOf(c, now)) }; })
    .sort(function(a, b){ return b.key - a.key; })
    .slice(0, Math.min(n, pool.length))
    .map(function(x){ return x.c; });
  return shuffle(chosen);
}

// 0 (never seen, or 1 day of stability) to 1 (stability of SRS.masteryTargetDays or more), multiplied by
// min(1, SRS.masteryRecallBase + chance of remembering right now): fades with time, but only after a while.
function itemMastery(e, now){
  if(!e) return 0;
  var base = clamp(Math.log(e.stability)/Math.log(SRS.masteryTargetDays), 0, 1);
  return base * Math.min(1, SRS.masteryRecallBase + recallNow(e, now || Date.now()));
}


// Pool already well known: its average mastery is at least SRS.tipHideAvg and no item is below SRS.tipHideMin.
// Only used to decide whether the results screen shows the "you know these well right now" note (see finish)
function poolWellKnown(pool){
  if(!pool.length) return false;
  var now = Date.now(), m = pool.map(function(c){ return itemMastery(entryOf(c), now); }),
      avg = m.reduce(function(s, x){ return s + x; }, 0) / m.length;
  return avg >= SRS.tipHideAvg && m.every(function(x){ return x >= SRS.tipHideMin; });
}

/* --- Menu: the list of game modes is built from the data in platser.js --- */
function genitive(w){ return /s$/.test(w) ? w : w + 's'; }   // Europa -> Europas, Asien -> Asiens

// Centre and zoom that frame a list of places: average direction, zoom fitted to the spread (ignoring the ~10% most distant outliers)
function viewFor(list){
  if(!window.THREE) return null;   // the menu is drawn before Three.js has loaded
  var sum = new THREE.Vector3();
  list.forEach(function(c){ sum.add(vec(c.lat, c.lon)); });
  if(sum.length() < .05) return null;
  var ctr = sum.clone().normalize(),
      ang = list.map(function(c){ return angleBetween(ctr, vec(c.lat, c.lon)); }).sort(function(a, b){ return a - b; }),
      th = ang[Math.floor(.9*(ang.length-1))], ll = latlon(ctr);
  return { lat: ll.lat, lon: ll.lon, z: Math.min(fitZ(th), VIEW.defZ) };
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
      view: viewFor(by[k])   // uses all places of the continent, so it stays the same on every level
    });
  });
  return modes;
}

/* --- Which continents are checked, saved in localStorage --- */
var selected = (function(){
  try{ var v = JSON.parse(localStorage.getItem(KEYS.continents)); if(Array.isArray(v)) return v; }catch(e){}
  return UI.defaultContinents.slice();
})();
// "Övrig" categories (US states) start unchecked, so their checked ones are stored in their own list
var extras = (function(){
  try{ var v = JSON.parse(localStorage.getItem(KEYS.extras)); if(Array.isArray(v)) return v.map(function(x){ return x === 'USA:s stater' ? 'USA:s delstater' : x; }); }catch(e){}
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
    cats: ids(sel),
    label: sel.length === 1 ? sel[0].label
         : conts.length && selC.length === conts.length ? 'Hela världen' + (selO.length ? ' och ' + joinNames(ids(selO)) : '')
         : joinNames(ids(sel)),
    pool: pool, rounds: Math.min(game.rounds || PLAY.rounds, pool.length),
    view: sel.length === 1 ? sel[0].view : viewFor([].concat.apply([], sel.map(function(m){ return m.all; })))
  };
}

var MODES = [], QUIZ = null;

function showMenu(){
  clearInterval(timerId); clearTimeout(advanceId);
  $('btn').hidden = false;
  $('tags').innerHTML = ''; document.body.classList.remove('country'); stopFlags();
  arrowView = null; $('arrow').hidden = true;
  clearTimeout(revealId);
  if(G){ G.setLift(0); G.onLand = null; G.releaseKeys(); }
  $('end').classList.remove('on');
  $('city').textContent = 'Jordglobsquiz'; $('hint').textContent = '';
  $('count').textContent = ''; $('timer').textContent = '';
  $('choices').hidden = true;
  if(G){ G.highlight(null); G.pinOff = false; }
  flashPending = true;
  $('trophy').close();
  renderMenu();   // refresh mastery after every game
  $('menu').classList.add('on'); document.body.classList.add('ov');
  if(G) G.syncDetailNote();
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
      n = UI.recallBars.filter(function(limit){ return avg >= limit; }).length,
      label = 'Minns just nu: ' + n + ' av ' + UI.recallBars.length + ' staplar';
  return '<span class="m-bars" role="img" aria-label="' + label + '">' +
    UI.recallBars.map(function(limit, i){ return '<i' + (i < n ? ' class="on"' : '') + '></i>'; }).join('') + '</span>';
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
// Mean mastery in percent over the best SRS.masteredShare of a game's items (95 %): the weakest remainder is ignored, so 100 % is reachable
// even when a few items lag behind. It uses itemMastery, the same formula as the menu cards and the results screen.
// Never-seen items count as 0 (they are the first to fall in the ignored part). null while the item lists are still downloading.
var totalBefore = null;
function totalMastery(g){
  if(g.isLoading()) return null;
  var now = Date.now(), list = g.trackedItems();
  if(!list.length) return null;
  var m = list.map(function(c){ return itemMastery(progress[c.key], now); }).sort(function(a, b){ return b - a; }),
      k = Math.max(1, Math.min(m.length, Math.ceil(m.length*SRS.masteredShare - 1e-9)));
  return m.slice(0, k).reduce(function(s, x){ return s + x; }, 0)/k*100;
}
function oneDecimal(x){ return x.toLocaleString('sv', { minimumFractionDigits:1, maximumFractionDigits:1 }); }
/* --- "Idag": progress gained since the first reading today, per game type, saved in localStorage --- */
var todayBase = (function(){
  try{ var v = JSON.parse(localStorage.getItem(KEYS.today)); if(v && typeof v === 'object' && !Array.isArray(v)) return v; }catch(e){}
  return {};
})();
function dayStamp(){
  var d = new Date();
  return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
}
// The first reading of the day becomes that day's starting point; a new day starts over
function todayBaseline(pct){
  var day = dayStamp();
  if(todayBase.date !== day) todayBase = { date: day };
  if(typeof todayBase[gameType] !== 'number'){
    todayBase[gameType] = pct;
    try{ localStorage.setItem(KEYS.today, JSON.stringify(todayBase)); }catch(e){}
  }
  return todayBase[gameType];
}
/* --- Trophy: a game type has one while its total progress is 100 % --- */
var trophies = (function(){
  try{ var v = JSON.parse(localStorage.getItem(KEYS.trophies)); if(v && typeof v === 'object') return v; }catch(e){}
  return {};
})();
// Updates the trophies of every game type; true if the chosen type has just got one
function refreshTrophies(){
  var won = false;
  Object.keys(GAMES).forEach(function(id){
    var pct = totalMastery(GAMES[id]);
    if(pct === null) return;
    var full = pct >= 100 - 1e-6;
    if(full === !!trophies[id]) return;
    trophies[id] = full;
    if(full && id === gameType) won = true;
    try{ localStorage.setItem(KEYS.trophies, JSON.stringify(trophies)); }catch(e){}
  });
  return won;
}

// The congratulation box
function showTrophy(){
  var type = UI.gameTypes.filter(function(t){ return t.id === gameType; })[0];
  $('trophyText').textContent = 'Du har nått 100 % i ' + type.name + '!';
  $('trophyConfetti').innerHTML = Array.apply(null, Array(28)).map(function(x, i){
    return '<i style="left:' + Math.random()*100 + '%;background:hsl(' + i*47 + ',90%,62%);animation-delay:' + Math.random()*1.2 + 's"></i>';
  }).join('');
  if(!$('trophy').open) $('trophy').showModal();
  play('levelup');
}

var flashPending = true;   // the full bar flashes once per visit to the start page (showMenu sets this again)
$('masteryBar').addEventListener('animationend', function(e){ if(e.target === this) this.classList.remove('flash'); });
function pctText(x){ return x === 100 ? '100' : oneDecimal(x); }   // x is already floored with tenth()
function tenth(x){ return Math.floor(x*10 + 1e-9)/10; }   // floored to one decimal, as shown (the epsilon keeps 8.5 from becoming 8.4)
function renderMastery(){   // one bar, for the chosen game type: total progress
  var pct = totalMastery(game), full = pct !== null && pct >= 100 - 1e-6, shown = pct === null ? 0 : tenth(pct);
  $('masteryLabel').textContent = full ? game.masteredText : game.progressLabel;
  $('masteryPct').textContent = pct === null ? '…' : pctText(full ? 100 : shown) + ' %';
  $('masteryFill').style.width = shown + '%';
  $('masteryBar').setAttribute('aria-valuenow', shown);
  $('masteryBar').classList.toggle('full', full);
  if(!full) $('masteryBar').classList.remove('flash');
  else if(flashPending){
    flashPending = false;
    var bar = $('masteryBar'); bar.classList.remove('flash'); void bar.offsetWidth; bar.classList.add('flash');   // restarts the animation
  }
  // "(+3,1 idag)": shown only when today's change is positive
  var gain = pct === null ? 0 : Math.round((shown - tenth(todayBaseline(pct)))*10)/10, t = $('masteryToday');   // from the displayed (floored) values, so the numbers add up
  t.hidden = !(gain >= 0.1);
  if(!t.hidden) t.textContent = '(+' + pctText(gain) + ' idag)';
}
// Results screen: only the change during the round, next to the time
function renderEndMastery(){
  var pct = totalMastery(game);
  $('rGain').hidden = pct === null || totalBefore === null;
  if($('rGain').hidden) return;
  var d = Math.round((tenth(pct) - tenth(totalBefore))*10)/10;   // the difference between the numbers as shown
  $('rGainValue').textContent = (d > 0 ? '+' : d < 0 ? '−' : '±') + pctText(Math.abs(d)) + ' %';
}

function renderMenu(){
  refreshUnlocks();
  if(refreshTrophies() && totalBefore !== null) showTrophy();   // only after playing, e.g. a round left half-way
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
  var newType = UI.gameTypes[+b.getAttribute('data-t')].id;
  if(newType !== gameType) flashPending = true;   // blinka igen när man byter till ett läge
  gameType = UI.gameTypes[+b.getAttribute('data-t')].id;
  game = GAMES[gameType];
  if(G && !game.board) G.loadDetail();   // start fetching the full globe while the player is still in the menu
  try{ localStorage.setItem(KEYS.gameType, gameType); }catch(err){}
  renderMenu();
});

$('levelSeg').addEventListener('click', function(e){
  var b = e.target.closest('button[data-l]'); if(!b) return;
  var i = +b.getAttribute('data-l');
  if(i > maxUnlocked()){   // locked: explain what is needed for the next level (levels open one at a time)
    var next = maxUnlocked() + 1, st = unlockStatus(next);
    toast(DIFF.levels[next].name + ' låses upp vid ' + st.need + ' % framsteg' + (st.pct === null ? '.' : ' (nu ' + pctText(tenth(st.pct)) + ' %).'));
    return;
  }
  level = i;
  try{ localStorage.setItem(KEYS.level, String(level)); }catch(err){}
  renderMenu();   // the level buttons are only updated, not rebuilt, so the focus stays on the one you clicked
});

$('othersToggle').addEventListener('change', function(){
  othersOn = this.checked;
  try{ localStorage.setItem(KEYS.others, othersOn ? '1' : '0'); }catch(err){}
  renderMenu();
});

// A category checkbox: save, redraw, and give the focus back to the same checkbox (the cards are rebuilt)
$('groups').addEventListener('change', function(e){
  var id = e.target.getAttribute && e.target.getAttribute('data-c'); if(id == null) return;
  if(isOtherCat(id)){
    extras = extras.filter(function(x){ return x !== id; });
    if(e.target.checked) extras.push(id);
    try{ localStorage.setItem(KEYS.extras, JSON.stringify(extras)); }catch(err){}
  } else {
    selected = selected.filter(function(x){ return x !== id; });
    if(e.target.checked) selected.push(id);
    try{ localStorage.setItem(KEYS.continents, JSON.stringify(selected)); }catch(err){}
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
  var m = MODES.filter(function(m){ return m.id === c[FIELD.continent] && m.view; })[0];
  return m ? m.view : null;
}

function startGame(mode){
  if(!mode.pool.length) return;
  if(game.board && mode.pool.length < 2){ toast('Det behövs minst två flaggor för att spela.'); return; }
  stopFlags();
  if(!game.board) G.loadDetail();   // normally already done by the game type buttons; this covers a saved game type
  clearTimeout(advanceId);
  currentMode = mode;
  totalBefore = totalMastery(game);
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
  G.syncDetailNote();   // the globe is on screen now
  // One history entry for the whole game (results included), so the browser's back button returns to the menu
  if(!history.state || history.state.jgq !== 'game'){ try{ history.pushState({ jgq:'game' }, ''); }catch(e){} }
  G.next(game.startView(mode, order[0]), game.smoothReset);
  if(game.board) startFlags(); else show(0);
}

function checkPin(){
  var c = order[idx], g = G.guess, d = hav(g.lat, g.lon, c.lat, c.lon), j = judgePin(d), ok = j.points === 1;
  learn(c, j.points, j.lapse);
  results.push({ name:c.stad, km:d, ok:ok, half:j.half });
  play(ok ? 'correct' : 'wrong');
  G.reveal(c);
  flyDistance(c, d, j);   // at once; it follows the right place while the camera flies
  $('msg').innerHTML = '<b>' + fmt(d) + ' km ifrån</b><br>' + (ok ? 'Rätt!' : j.half ? 'Nästan rätt!' : 'Inte inom ' + PLAY.correctKm + ' km') +
    '<br><span class="g">●</span> din gissning &nbsp; <span class="t">●</span> rätt plats';
  $('btn').textContent = idx === order.length-1 ? 'Visa resultat' : 'Nästa plats';
}

// Country game: the player picked one of the alternatives
function answerCountry(pick){
  if(G.locked) return;
  var c = order[idx], ok = pick === c.land;
  G.locked = true;
  learn(c, ok ? 1 : 0);
  results.push({ name:c.land, ok:ok });
  play(ok ? 'correct' : 'wrong');
  Array.prototype.forEach.call($('choices').children, function(b){
    var n = b.getAttribute('data-n');
    b.disabled = true;
    if(n === c.land) b.classList.add('right'); else if(n === pick) b.classList.add('wrong');
  });
  flyTag(c.land, ok, infoOf(c).view, c.cat.flags ? flagCode(c.land) : null);
  clearTimeout(advanceId);
  advanceId = setTimeout(advance, ok ? PLAY.nextDelayOk : PLAY.nextDelayWrong);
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
// Names that differ from the browser's: 'name in platser.js': 'code'. Missing ones are listed in the console.
var FLAG_CODES = {
  'Vitryssland':'by', 'Burma':'mm', 'Myanmar':'mm', 'Elfenbenskusten':'ci', 'Republiken Kongo':'cg', 'Demokratiska republiken Kongo':'cd',
  'Kongo-Kinshasa':'cd', 'Kongo-Brazzaville':'cg', 'Förenta staterna':'us', 'Palestina':'ps', 'Vatikanstaten':'va',
  'Östtimor':'tl', 'Swaziland':'sz', 'Eswatini':'sz', 'Kap Verde':'cv', 'Nordmakedonien':'mk', 'Kosovo':'xk',
  'Tonga':'to', 'Bhutan':'bt', 'Mikronesiska federationen':'fm', 'Bosnien-Hercegovina':'ba'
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
  if(!found) DBG.missingFlag(name);
  return found || null;
}
function addFlag(el, code){
  var img = document.createElement('img');
  img.className = 'flag'; img.alt = ''; img.src = FILES.flags + code + '.svg';
  img.onerror = function(){ img.remove(); };
  el.insertBefore(img, el.firstChild);
}

// Makes the floating name and its flag TAG_SCALE times the size given by the stylesheet
function enlargeTag(el){
  var TAG_SCALE = window.innerWidth < UI.tagMobilePx ? UI.tagScaleMobile : UI.tagScaleDesktop;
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

// Lets a tag rise from the screen point (x, y) and removes it after ms milliseconds
function floatTag(el, x, y, ms){
  el.style.left = clamp(x, 80, window.innerWidth - 80) + 'px';
  el.style.animationDuration = ms + 'ms';
  el.addEventListener('animationend', function(){ el.remove(); });
  // With reduced motion there is no animation and so no animationend: remove it when its time is up
  setTimeout(function(){ el.remove(); }, ms);
  $('tags').appendChild(el);
  enlargeTag(el); fitTag(el, x);
  el.style.top = tagTop(el, y) + 'px';
}
// The tag sits above its point and rises 60 px: leave room for its whole height, also when it has wrapped
function tagTop(el, y){ return Math.max(el.offsetHeight + 70, y); }

// Pin game: the distance rises from the right place: green = right, yellow = almost, red = too far
var distanceTag = null;   // { el, v }: the tag and the point on the globe it belongs to
function followDistance(){   // every frame
  var t = distanceTag;
  if(!t || !t.el.isConnected) return;
  var w = G.worldOf(t.v), p = G.screenOf(t.v), half = t.el.offsetWidth/2 + 10;
  t.el.style.visibility = w.z > 1/G.cam.position.z ? '' : 'hidden';   // hidden while the place is behind the globe
  t.el.style.left = clamp(p.x, half, window.innerWidth - half) + 'px';
  t.el.style.top = tagTop(t.el, p.y - 14) + 'px';
}
function flyDistance(c, km, j){
  var p = G.screenOf(vec(c.lat, c.lon)), el = document.createElement('div');
  el.className = 'tag ' + (j.points === 1 ? 'tag-ok' : j.half ? 'tag-half' : 'tag-no');
  el.textContent = fmt(km) + ' km ifrån';
  floatTag(el, p.x, p.y - 14, PLAY.distanceTagMs);
  distanceTag = { el: el, v: vec(c.lat, c.lon) };
  followDistance();
}

function flyTag(text, ok, view, code){
  var a = G.screenOf(view.ctr), b = G.screenOf(view.north), el = document.createElement('div');
  el.className = 'tag ' + (ok ? 'tag-ok' : 'tag-no');
  el.textContent = text;
  if(code) addFlag(el, code);
  floatTag(el, a.x, Math.min(a.y, b.y) - 10, (ok ? PLAY.nextDelayOk : PLAY.nextDelayWrong) - 150);
}

$('choices').addEventListener('click', function(e){
  var b = e.target.closest('button[data-n]'); if(!b || b.disabled) return;
  answerCountry(b.getAttribute('data-n'));
  b.blur();   // so Space/Enter means "next"
});

/* ---------- Flag game: the board ----------
   FB holds the state of the round on the screen (null when there is none):
     items   one per flag, in the order of the left column: { c: the item, solved, lapsed (missed at least once), tried (its first attempt has been counted) }
     fEl/nEl the flag button and the name button of item i
     sel     what the player has picked so far: { side: 'f' | 'n', i, el }
     solved  pairs solved so far;  byPlayer  pairs solved so far, in order (sets the size of the gain)
   An item's index i is its identity: a flag and a name match when they have the same i. */
var FB = null;
var SVGNS = 'http://www.w3.org/2000/svg';

function fbLater(fn, ms){   // a timer that dies with the round (stopFlags clears them all)
  var round = FB;
  FB.timers.push(setTimeout(function(){ if(FB === round) fn(); }, ms));
}
// A plain random order for the names. A name may well end up in the same row as its flag: that is information the player can use
function fbShuffled(n){
  var ids = [];
  for(var i = 0; i < n; i++) ids.push(i);
  return shuffle(ids);
}

function startFlags(){
  stopFlags();
  var n = order.length, right = fbShuffled(n);
  FB = { n: n, items: order.map(function(c){ return { c: c, solved: false, lapsed: false, tried: false }; }),
         fEl: [], nEl: [], sel: null, solved: 0, byPlayer: 0, locked: false, lines: [], timers: [], t1: 0 };
  $('fb').style.setProperty('--n', n);
  $('fb').className = 'fb enter';
  $('fbFlags').innerHTML = FB.items.map(function(it, i){
    return '<button type="button" class="fb-item fb-flag" data-s="f" data-i="' + i + '" style="--i:' + i + '" aria-label="Flagga ' + (i + 1) + '">' +
           '<img alt="" draggable="false" src="' + FILES.flags + it.c.flag + '.svg"></button>';
  }).join('');
  $('fbNames').innerHTML = right.map(function(i, k){
    return '<button type="button" class="fb-item fb-name" data-s="n" data-i="' + i + '" style="--i:' + k + '">' + esc(FB.items[i].c.land) + '</button>';
  }).join('');
  Array.prototype.forEach.call($('fbFlags').children, function(b){ FB.fEl[+b.getAttribute('data-i')] = b; });
  Array.prototype.forEach.call($('fbNames').children, function(b){ FB.nEl[+b.getAttribute('data-i')] = b; });
  fbLater(function(){ $('fb').classList.remove('enter'); }, 900 + n*70);
  document.body.classList.add('flags');
  $('btn').hidden = true; $('choices').hidden = true; $('arrow').hidden = true; arrowView = null;
  G.pinOff = true; G.highlight(null); G.setLift(0);
  $('city').textContent = 'Para ihop flaggorna';
  $('hint').textContent = 'Tryck på en flagga och sedan på ett land';
  fbCount();
}

// Keys 1-5: the first press marks a flag, the second picks the country (numbered from the top)
function fbPressKey(k){
  if(!FB) return;
  var col = FB.sel && FB.sel.side === 'f' ? $('fbNames') : $('fbFlags'), el = col.children[k];
  if(el && !el.classList.contains('miss')) fbClick(el);   // fbClick ignores solved cards
}

function stopFlags(){
  if(FB) FB.timers.forEach(clearTimeout);
  FB = null;
  $('fbFlags').innerHTML = ''; $('fbNames').innerHTML = ''; $('fbLines').innerHTML = '';
  $('fb').className = 'fb';
  document.body.classList.remove('flags');
}

function fbCount(){ $('count').textContent = FB.solved + ' / ' + FB.n; }

function fbClearSel(){
  if(FB.sel) FB.sel.el.classList.remove('sel');
  FB.sel = null;
}

// A click on a flag or a name: pick it, or (if the other side was already picked) make the pair
function fbClick(el){
  if(!FB || FB.locked || el.disabled) return;
  var side = el.getAttribute('data-s'), i = +el.getAttribute('data-i'), sel = FB.sel;
  if(sel && sel.side !== side){
    fbClearSel();
    fbPair(side === 'f' ? i : sel.i, side === 'n' ? i : sel.i, sel.side === 'n');   // rev: the country was picked first
    return;
  }
  fbClearSel();
  if(sel && sel.el === el) return;   // the same one again: picked off
  FB.sel = { side: side, i: i, el: el };
  el.classList.add('sel');
}

function fbPair(f, nm, rev){
  var it = FB.items[f];
  if(f === nm){
    // Right. A flag teaches the model only on its FIRST attempt of the round: if it was already tried (and missed) nothing more is learned.
    // FLAGS.gainSteps says how much each flag solved right away teaches the model; past the end of the list (the last flag, found by
    // elimination) nothing is learned
    var w = FLAGS.gainSteps[FB.byPlayer++];
    if(!it.tried){ it.tried = true; if(w != null) learn(it.c, 1, null, w); }
    fbSolve(f, rev);
    play('correct');
    if(FB.solved === FB.n) fbComplete();
  } else {
    // Wrong. Only the first attempt counts, so a flag gets one lapse per round at most and only if it was missed first
    it.lapsed = true;
    if(!it.tried){ it.tried = true; learn(it.c, 0); }
    play('wrong');
    fbMiss(f, nm, rev);
  }
}

function fbSolve(i, rev){
  var it = FB.items[i];
  it.solved = true; FB.solved++;
  [FB.fEl[i], FB.nEl[i]].forEach(function(b){ b.classList.add('solved'); b.disabled = true; });
  fbLine(i, i, 'ok', rev);
  fbCount();
}

function fbMiss(f, nm, rev){
  var a = FB.fEl[f], b = FB.nEl[nm], L = fbLine(f, nm, 'bad', rev);
  a.classList.add('miss'); b.classList.add('miss');
  fbLater(function(){ L.g.classList.add('fade'); }, Math.max(0, FLAGS.missMs - 280));
  fbLater(function(){
    a.classList.remove('miss'); b.classList.remove('miss');
    if(L.g.parentNode) L.g.parentNode.removeChild(L.g);
    FB.lines.splice(FB.lines.indexOf(L), 1);
  }, FLAGS.missMs);
}

function fbComplete(){
  FB.locked = true; FB.t1 = Date.now();
  clearInterval(timerId); tick();
  results = FB.items.map(function(it){ return { name: it.c.land, ok: !it.lapsed, code: it.c.flag }; });
  $('fb').classList.add('done');   // the results sound plays with the results screen (finish)
  fbLater(finish, FLAGS.doneMs);
}

// A line from the right edge of the flag to the left edge of the name. Positions come from layout (offsetLeft and so on),
// not from getBoundingClientRect, so a card that is mid-animation (scaled or shaking) does not bend the line.
// rev: the player picked the country first, so the line is drawn from the country to the flag
function fbLine(f, nm, kind, rev){
  var g = document.createElementNS(SVGNS, 'g'), p = document.createElementNS(SVGNS, 'path'),
      a = document.createElementNS(SVGNS, 'circle'), b = document.createElementNS(SVGNS, 'circle');
  g.setAttribute('class', 'ln ln-' + kind);
  p.setAttribute('pathLength', '1');   // so the draw-in animation does not depend on the real length
  a.setAttribute('r', '5'); b.setAttribute('r', '5');
  g.appendChild(p); g.appendChild(a); g.appendChild(b);
  $('fbLines').appendChild(g);
  var L = { g: g, p: p, a: a, b: b, f: f, n: nm, rev: !!rev };
  fbPlace(L);
  FB.lines.push(L);
  return L;
}
function fbPlace(L){
  var fe = FB.fEl[L.f], ne = FB.nEl[L.n],
      x1 = fe.offsetLeft + fe.offsetWidth, y1 = fe.offsetTop + fe.offsetHeight/2,
      x2 = ne.offsetLeft, y2 = ne.offsetTop + ne.offsetHeight/2, dx = Math.max(24, (x2 - x1)*0.5);
  if(L.rev){ var tx = x1, ty = y1; x1 = x2; y1 = y2; x2 = tx; y2 = ty; dx = -dx; }   // start at the name, end at the flag
  L.p.setAttribute('d', 'M' + x1 + ' ' + y1 + ' C' + (x1 + dx) + ' ' + y1 + ' ' + (x2 - dx) + ' ' + y2 + ' ' + x2 + ' ' + y2);
  L.a.setAttribute('cx', x1); L.a.setAttribute('cy', y1);   // a: where the line starts (pops at once)
  L.b.setAttribute('cx', x2); L.b.setAttribute('cy', y2);   // b: where it ends (pops when the line arrives)
}

$('fb').addEventListener('click', function(e){
  var b = e.target.closest('.fb-item'); if(!b) return;
  fbClick(b);
  if(e.detail > 0) b.blur();   // a mouse or touch click: Space/Enter must not repeat it (a keyboard click, detail 0, keeps its focus)
});
window.addEventListener('resize', function(){ if(FB) FB.lines.forEach(fbPlace); });

/* --- Results screen note: shown when the round only had items the player knows well right now --- */
function setupInfo(show){
  var box = $('rInfoBox');
  box.hidden = !show;
  if(!show) box.innerHTML = '';
  // the pulsing exclamation mark restarts every time, because the content is rebuilt
  if(show) box.innerHTML = '<span class="info-ico" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M12 7v6M12 17h.01"/></svg></span>' +
    '<span>Du kan dessa ' + game.poolUnit(currentMode.pool) + ' bra <b>just nu</b>, ' +
    'och därför ökar framstegen långsamt. Kom tillbaka en annan dag så får du en större boost.</span>';
}

function finish(){
  clearInterval(timerId); clearTimeout(advanceId); tick();
  var score = results.reduce(function(s, r){ return s + (r.ok ? 1 : r.half ? 0.5 : 0); }, 0),   // yellow (half) answers count 0.5
      allRight = results.every(function(r){ return r.ok; });
  var won = refreshTrophies();
  if(!won) play(allRight && !game.board ? 'success' : 'verycorrect');   // the trophy has its own sound   // the flag game often has every answer right: no success sound there
  $('count').textContent = '';   // no stale question counter behind the results
  $('choices').hidden = true;
  $('rTitle').textContent = currentMode.label;
  $('rScore').textContent = score.toLocaleString('sv', { maximumFractionDigits: 1 }) + ' / ' + results.length;
  $('rScoreLabel').textContent = game.scoreLabel;
  $('rScore').parentNode.hidden = !!game.board;   // flags: you play until everything is right, so there is no "4 / 5"
  $('rTime').textContent = clock((game.board && FB ? FB.t1 : Date.now()) - t0);
  // The note: only when every answer was right and every item was already well known when it was answered
  setupInfo(!poolWellKnown(currentMode.pool) && allRight && roundRecall.length > 0 &&
            roundRecall.every(function(r){ return r !== null && r >= SRS.tipRecall; }));
  $('rH1').textContent = game.colName;
  $('rH2').textContent = game.colValue;
  $('rRows').innerHTML = results.map(function(r){
    var cls = r.ok ? 'ok' : r.half ? 'half' : 'no';
    return '<tr><td class="' + cls + '">' + (r.code ? '<img class="r-flag" alt="" src="' + FILES.flags + r.code + '.svg">' : '') + esc(r.name) + '</td><td class="n ' + cls + '">' + game.resultCell(r) + '</td></tr>';
  }).join('');
  $('end').classList.add('on'); document.body.classList.add('ov');
  G.syncDetailNote();
  renderEndMastery();
  refreshUnlocks(true);   // "Ny nivå upplåst"
  if(won) showTrophy();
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

// Arrow keys and WASD steer the camera around the globe while they are held.
var KEY_DIRS = { ArrowLeft:'left', a:'left', ArrowRight:'right', d:'right', ArrowUp:'up', w:'up', ArrowDown:'down', s:'down' };
function keyDir(e){ return KEY_DIRS[e.key.length === 1 ? e.key.toLowerCase() : e.key]; }
// Space or Enter does the same as the main button (the end screen's button when it is open).
// While the menu is open the keys are left alone, so Tab + Enter works on the menu buttons.
// In the country game, the number keys pick an alternative.
document.addEventListener('keydown', function(e){
  if($('menu').classList.contains('on') || $('trophy').open || e.repeat) return;
  var dir = keyDir(e);
  if(dir && G && !game.board && !e.ctrlKey && !e.metaKey && !e.altKey && !$('end').classList.contains('on')){
    e.preventDefault(); G.setKey(dir, true); return;
  }
  if(/^[1-9]$/.test(e.key) && !$('choices').hidden && !$('choices').classList.contains('waiting') && !$('end').classList.contains('on')){
    var c = $('choices').children[+e.key - 1];
    if(c && !c.disabled) c.click();
    return;
  }
  if(game.board && !e.ctrlKey && !e.metaKey && !e.altKey && !$('end').classList.contains('on')){
    if(/^[1-9]$/.test(e.key)){ fbPressKey(+e.key - 1); return; }
    if(e.key === 'Escape' && FB){ fbClearSel(); return; }
  }
  if(e.key !== 'Enter' && e.key !== ' ') return;
  if(e.target.tagName === 'BUTTON') return;      // a focused button already handles these keys itself
  e.preventDefault();
  ($('end').classList.contains('on') ? $('again') : $('btn')).click();
});
document.addEventListener('keyup', function(e){ var dir = keyDir(e); if(dir && G) G.setKey(dir, false); });
window.addEventListener('blur', function(){ if(G) G.releaseKeys(); });   // a key released outside the window

function fail(title, detail){ $('menu').classList.remove('on'); document.body.classList.remove('ov'); $('city').textContent = title; $('msg').textContent = detail; }

function boot(){
  if(!window.THREE) return fail('Three.js hittades inte', FILES.three + ' laddades men definierar inte THREE. Använd den klassiska versionen (t.ex. r128).');
  if(!CITIES.length) return fail('Fil saknas', 'Kunde inte läsa platser från platser.js. Kontrollera att filen ligger i samma mapp.');
  try{
    G = createGlobe($('geo'), function(){
      $('btn').disabled = false;
      $('msg').textContent = 'Tryck igen för att flytta nålen, eller kontrollera svaret.';
    });
    G.onFrame = function(){ updateArrow(); followDistance(); };
    $('arrow').style.color = HILITE.color;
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
  var done = loadLog('Three.js', FILES.three);
  s.src = FILES.three; s.onload = function(){ done(); requestAnimationFrame(function(){ setTimeout(boot, 0); }); };   // let the menu paint first
  s.onerror = function(){ fail('Fil saknas', 'Kunde inte ladda ' + FILES.three + ' från den här mappen.'); };
  document.head.appendChild(s);
})();
})();

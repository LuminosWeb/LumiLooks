"use strict";
/* LumiLooks, site de présentation.
   L’essai utilise lumi-engine.js, le moteur de couleur de l’application ; les effets, lumi-optics.js, son moteur
   d’effets, chargé seulement à l’approche de la section. Le haut de page et le mur de looks lisent
   assets/looks.webp : les tables de couleurs de sept looks, calculées une fois pour toutes par ce moteur. */

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const root = document.documentElement;
const engine = window.LumiEngine;
const presets = engine?.presets ?? [];
const preset = id => presets.find(p => p.id === id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function setIcon(button, name) {
  const use = $("use", button);
  if (use.getAttribute("href") === `#i-${name}`) return;
  use.setAttribute("href", `#i-${name}`);
  if (!reduced.matches) use.parentElement.animate({ scale: [.25, 1], opacity: [0, 1], filter: ["blur(4px)", "blur(0)"] }, { duration: 300, easing: "cubic-bezier(.2, 0, 0, 1)" });
}
// Dit si la vidéo a une nouvelle image à montrer : inutile de redessiner la même.
function frames(video) {
  let fresh = true;
  if (!video.requestVideoFrameCallback) return () => true;
  (function next() { video.requestVideoFrameCallback(() => { fresh = true; next(); }); })();
  return () => { const was = fresh; fresh = false; return was; };
}

function whenVisible(element, callback, options) {
  if (!("IntersectionObserver" in window)) return callback(true);
  new IntersectionObserver(entries => callback(entries.at(-1).isIntersecting), options).observe(element);
}

/* ---------- Mode clair, mode sombre ---------- */
(function theme() {
  const button = $("[data-theme-toggle]"), meta = $('meta[name="theme-color"]');
  const isDark = () => root.dataset.theme === "dark";
  function sync() {
    button.setAttribute("aria-label", isDark() ? "Passer en mode clair" : "Passer en mode sombre");
    meta.content = isDark() ? "#131313" : "#ffffff";
  }
  button.addEventListener("click", () => {
    const change = () => {
      root.dataset.theme = isDark() ? "light" : "dark";
      try { localStorage.setItem("lumilooks-site-theme", root.dataset.theme); } catch {}
      sync();
      document.dispatchEvent(new Event("themechange"));
    };
    if (!document.startViewTransition || reduced.matches) return change();
    const box = button.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2;
    const far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    document.startViewTransition(change).ready.then(() => root.animate(
      { clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${far}px at ${x}px ${y}px)`] },
      { duration: 650, easing: "cubic-bezier(.6,0,.2,1)", pseudoElement: "::view-transition-new(root)" }), () => {});
  });
  sync();
})();

/* ---------- Navigation : le trait suit la section affichée ---------- */
(function nav() {
  const bar = $("[data-nav]"), mark = $(".nav-mark", bar), dialog = $("[data-menu]"), links = $$("a", bar), ids = links.map(a => a.hash.slice(1));
  const all = $$("main > section[id]");
  let current = null, frame = 0;
  function place() {
    frame = 0;
    const line = innerHeight * .42, on = all.findLast(section => section.getBoundingClientRect().top <= line)?.id;
    if (on === current) return;
    current = on;
    for (const link of [...links, ...$$("nav a", dialog)]) link.hash === `#${on}` ? link.setAttribute("aria-current", "true") : link.removeAttribute("aria-current");
    move();
  }
  function move() {
    const link = links[ids.indexOf(current)];
    mark.style.opacity = link ? 1 : 0;
    if (link) { mark.style.translate = `${link.offsetLeft}px 0`; mark.style.width = `${link.offsetWidth}px`; }
  }
  const wake = () => { if (!frame) frame = requestAnimationFrame(place); };
  addEventListener("scroll", wake, { passive: true });
  addEventListener("resize", () => { wake(); move(); });
  document.fonts?.ready.then(move);
  place();
  $("[data-menu-open]").addEventListener("click", () => dialog.showModal());
  $$("nav a", dialog).forEach(link => link.addEventListener("click", () => dialog.close()));
})();

/* ---------- Moteur : compilé en arrière-plan avant d’être utile ---------- */
let warming;
function warm() {
  return warming ??= new Promise(resolve => {
    let gl, program, status;
    try {
      const canvas = document.createElement("canvas"), get = canvas.getContext.bind(canvas), nothing = () => null;
      // Le moteur attend le résultat de la compilation, ce qui fige la page. Ici, on lance la même compilation
      // sans l’attendre : le navigateur la garde en mémoire, et la vraie création devient rapide.
      canvas.getContext = (type, options) => {
        gl = get(type, options);
        status = gl?.getExtension("KHR_parallel_shader_compile")?.COMPLETION_STATUS_KHR;
        if (!status) throw Error("compilation parallèle absente");
        return new Proxy(gl, {
          get(target, key) {
            if (key === "getShaderParameter" || key === "getProgramParameter") return () => true;
            if (key === "createProgram") return () => program = gl.createProgram();
            if (key === "getAttribLocation") return () => 0;
            if (/^(uniform|draw|use|getUniform)/.test(key)) return nothing;
            const value = target[key];
            return typeof value === "function" ? value.bind(target) : value;
          },
        });
      };
      new engine.ColorRenderer(canvas);
    } catch { return resolve(); }
    const start = performance.now();
    (function wait() {
      if (!gl.isContextLost() && !gl.getProgramParameter(program, status) && performance.now() - start < 8000) return setTimeout(wait, 60);
      resolve();
    })();
  });
}
if (location.protocol !== "file:") setTimeout(() => (window.requestIdleCallback ?? setTimeout)(warm), 4200);

/* ---------- Étalonnage léger : la même image dans plusieurs cadres, un ou deux looks par cadre ---------- */
const bank = { size: 33, ids: ["original", "golden", "midnight", "rose", "noir", "nordic", "cinema"] };
let tables;
// Range l’image des tables (une bande par look) dans l’ordre attendu par une texture 3D.
const loadTables = () => tables ??= (async () => {
  const { size, ids } = bank, image = new Image();
  image.src = "./assets/looks.webp"; await image.decode();
  const c = document.createElement("canvas"); c.width = image.width; c.height = image.height;
  const ctx = c.getContext("2d", { willReadFrequently: true }); ctx.drawImage(image, 0, 0);
  const px = ctx.getImageData(0, 0, c.width, c.height).data, out = new Uint8Array(ids.length * size ** 3 * 4);
  for (let n = 0; n < ids.length; n++) for (let g = 0; g < size; g++) for (let b = 0; b < size; b++) {
    const from = ((n * size + g) * c.width + b * size) * 4;
    out.set(px.subarray(from, from + size * 4), ((n * size + b) * size + g) * size * 4);
  }
  return out;
})();
async function grader(canvas) {
  const { size, ids } = bank, data = await loadTables(), gl = canvas.getContext("webgl2", { antialias: false });
  if (!gl) throw Error("WebGL 2 absent");
  const program = gl.createProgram();
  for (const [type, text] of [[gl.VERTEX_SHADER, "#version 300 es\nin vec2 p;out vec2 uv;uniform vec4 rect;uniform vec2 size;void main(){uv=p;vec2 q=(rect.xy+p*rect.zw)/size;gl_Position=vec4(q.x*2.-1.,1.-q.y*2.,0,1);}"], [gl.FRAGMENT_SHADER, `#version 300 es
precision highp float; precision highp sampler3D;
in vec2 uv; out vec4 color;
uniform sampler2D image; uniform sampler3D bank; uniform vec4 rect; uniform vec2 cover, look; uniform float cut, radius, shade;
vec3 grade(vec3 c, float k){ vec3 s=(c*${size - 1}.+.5)/${size}.; s.z=(k*${size}.+c.b*${size - 1}.+.5)/${size * ids.length}.; return texture(bank,s).rgb; }
void main(){
  vec3 c=grade(texture(image,(uv-.5)*cover+.5,-.4).rgb,uv.x<cut?look.x:look.y);
  // Le bas s’assombrit un peu, pour que le nom reste lisible.
  if(shade>0.){ float s=1.-clamp((1.-uv.y)*rect.w/shade,0.,1.); c*=1.-.66*s*s*(3.-2.*s); }
  vec2 q=abs((uv-.5)*rect.zw)-rect.zw*.5+radius;
  float d=length(max(q,0.))+min(max(q.x,q.y),0.)-radius, a=radius>0.?clamp(.5-d,0.,1.):1.;
  if(radius>0.)c*=1.-.14*smoothstep(-2.,-1.,d);
  color=vec4(c*a,a);
}`]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, text); gl.compileShader(shader); gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  // Laisse la page vivre pendant que la carte graphique compile.
  const done = gl.getExtension("KHR_parallel_shader_compile")?.COMPLETION_STATUS_KHR;
  while (done && !gl.isContextLost() && !gl.getProgramParameter(program, done)) await new Promise(resolve => setTimeout(resolve, 20));
  gl.useProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  const p = gl.getAttribLocation(program, "p"); gl.enableVertexAttribArray(p); gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);
  const at = Object.fromEntries(["image", "bank", "rect", "cover", "size", "look", "cut", "radius", "shade"].map(n => [n, gl.getUniformLocation(program, n)]));
  [[1, gl.TEXTURE_3D], [0, gl.TEXTURE_2D]].forEach(([unit, kind]) => {
    gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(kind, gl.createTexture());
    for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) if (kind === gl.TEXTURE_3D || w !== gl.TEXTURE_WRAP_R) gl.texParameteri(kind, w, gl.CLAMP_TO_EDGE);
    gl.texParameteri(kind, gl.TEXTURE_MIN_FILTER, unit ? gl.LINEAR : gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(kind, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    if (unit) gl.texImage3D(kind, 0, gl.RGBA8, size, size, size * ids.length, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  });
  gl.uniform1i(at.bank, 1); gl.uniform1i(at.image, 0);
  // tiles : les cadres, du dessous au dessus. a et b : rang des looks à gauche et à droite de cut ; shade : hauteur assombrie en bas.
  return (video, { width, height, tiles }) => {
    if (video.readyState < 2 || !width) return false;
    const widest = Math.max(...tiles.map(tile => tile.w)), dpr = Math.min(devicePixelRatio || 1, 1.5, 1.3 * video.videoWidth / widest), w = Math.round(width * dpr), h = Math.round(height * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video); gl.generateMipmap(gl.TEXTURE_2D);
    gl.uniform2f(at.size, w, h);
    for (const { x, y, w: tw, h: th, a, b, cut, radius = 0, shade = 0 } of tiles) {
      const k = Math.max(tw / video.videoWidth, th / video.videoHeight);
      gl.uniform4f(at.rect, x * dpr, y * dpr, tw * dpr, th * dpr);
      gl.uniform2f(at.cover, tw / k / video.videoWidth, th / k / video.videoHeight);
      gl.uniform2f(at.look, a, b); gl.uniform1f(at.cut, cut); gl.uniform1f(at.radius, radius * dpr); gl.uniform1f(at.shade, shade * dpr);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    return true;
  };
}
function demoVideo(file, loop) {
  const video = document.createElement("video");
  video.muted = video.playsInline = true; video.loop = loop; video.preload = "auto"; video.src = `./assets/${file}`;
  return video;
}
const local = location.protocol === "file:"; // le navigateur interdit alors de lire les pixels : les images fixes restent
const inOut = t => t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;

/* ---------- Haut de page : avant, après, dans la fenêtre de l’application ---------- */
(function hero() {
  const app = $("[data-hero]"), viewer = $("[data-viewer]"), canvas = $("canvas", viewer), range = $(".viewer-range", viewer);
  const wide = matchMedia("(min-width: 64rem)");
  let split = 50, target = 50, frame = 0, tween = null, draw = null, video = null, close = false;
  function paint() {
    viewer.style.setProperty("--split", `${split.toFixed(2)}%`);
    // Agrandie par la mise en page, l’image est calculée à sa taille visible.
    const zoom = wide.matches ? (close ? 2.25 : 1) : 2.02;
    const width = canvas.clientWidth * zoom, height = canvas.clientHeight * zoom;
    if (draw?.(video, { width, height, tiles: [{ x: 0, y: 0, w: width, h: height, a: 0, b: 1, cut: split / 100 }] })) viewer.dataset.live = "";
  }
  function tick(now) {
    frame = 0;
    if (tween) {
      const t = clamp((now - tween.start) / tween.time, 0, 1);
      split = target = tween.from + (tween.to - tween.from) * inOut(t);
      if (t >= 1) tween = null;
    } else split = Math.abs(target - split) < .05 ? target : split + (target - split) * .2;
    paint();
    if (tween || split !== target || (video && !video.paused && !video.ended)) wake();
  }
  const wake = () => { if (!frame) frame = requestAnimationFrame(tick); };
  const aim = value => { tween = null; target = clamp(value, 0, 100); range.value = target; if (reduced.matches) split = target; wake(); };
  range.addEventListener("input", () => aim(Number(range.value)));
  // La ligne suit la souris partout sur la fenêtre, sans avoir à viser l’image.
  app.addEventListener("pointermove", event => {
    if (event.pointerType !== "mouse" || event.buttons) return;
    const box = viewer.getBoundingClientRect();
    aim((event.clientX - box.left) / box.width * 100);
  });
  app.addEventListener("pointerleave", event => { if (event.pointerType === "mouse") aim(50); });
  addEventListener("resize", wake);
  // Ouverture : l’original d’abord, puis la correction balaie l’image pendant que l’application apparaît autour.
  if (!reduced.matches && scrollY < 40) {
    split = target = 100; close = true; paint();
    setTimeout(() => { close = false; wake(); }, 2650);
    setTimeout(() => { tween = { from: 100, to: 50, start: performance.now(), time: 1300 }; wake(); }, 500);
  }
  if (local) return;
  // La vidéo joue une fois à l’ouverture, puis à chaque passage de la souris.
  const play = () => { if (video && !reduced.matches) video.play().then(wake, () => {}); };
  (async () => {
    const clip = demoVideo("ordinateur.mp4", false);
    try { draw = await grader(canvas); } catch { return; }
    video = clip;
    const ready = () => { wake(); play(); };
    video.readyState >= 2 ? ready() : video.addEventListener("loadeddata", ready, { once: true });
  })();
  app.addEventListener("pointerenter", play);
})();

/* ---------- Étapes : le défilement déplace la lumière sur la fenêtre ---------- */
(function steps() {
  const box = $("[data-steps]"), list = $$("li", box);
  list.forEach((li, i) => whenVisible(li, on => {
    if (!on) return;
    box.dataset.step = i + 1;
    list.forEach(other => other.classList.toggle("is-on", other === li));
  }, { rootMargin: matchMedia("(min-width: 64rem)").matches ? "-50% 0px -50% 0px" : "-68% 0px -32% 0px" }));
  whenVisible($(".window", box), on => { if (on) box.classList.add("is-open"); }, { threshold: .6 });

  // Sur petit écran, les textes 2, 3 et 4 sortent du flou mot après mot, au rythme du défilement.
  const narrow = matchMedia("(max-width: 63.99rem)");
  if (reduced.matches) return;
  const words = list.map((li, i) => i ? $$("h3, p", li).flatMap(node => {
    const parts = node.textContent.split(" ").map(word => { const span = document.createElement("span"); span.className = "word"; span.textContent = word; return span; });
    node.replaceChildren(...parts.flatMap((part, n) => n ? [" ", part] : [part]));
    return parts;
  }) : []);
  let frame = 0;
  const shown = list.map(() => -1);
  function clear() {
    frame = 0;
    list.forEach((li, i) => {
      if (!i) return;
      const t = narrow.matches ? clamp((innerHeight * .97 - li.getBoundingClientRect().top) / (innerHeight * .33), 0, 1) : 1;
      if (t === shown[i]) return;
      shown[i] = t;
      const count = words[i].length;
      words[i].forEach((word, n) => word.style.setProperty("--blur", (1 - clamp(t * 2 - n / count, 0, 1)).toFixed(3)));
    });
  }
  const wake = () => { if (!frame) frame = requestAnimationFrame(clear); };
  whenVisible(box, on => { on ? addEventListener("scroll", wake, { passive: true }) : removeEventListener("scroll", wake); wake(); }, { rootMargin: "30%" });
  addEventListener("resize", wake);
})();

/* ---------- Looks : une vidéo se partage en sept ; le look choisi prend la grande place ---------- */
(function wall() {
  const box = $("[data-wall]"), canvas = $("canvas", box), group = $("[data-wall-looks]"), pause = $("[data-wall-pause]");
  const N = bank.ids.length, KEYS = ["x", "y", "w", "h"];
  // spot[i] : place occupée par le look i ; la place 0 est la grande.
  const spot = bank.ids.map((_, i) => i), now = bank.ids.map(() => ({ x: 0, y: 0, w: 0, h: 0 })), speed = bank.ids.map(() => ({ x: 0, y: 0, w: 0, h: 0 }));
  let slots = [], size = { w: 0, h: 0 }, draw = null, video = null, fresh = null, started = false, visible = false, paused = reduced.matches;
  let state = reduced.matches ? "open" : "closed", opened = 0, frame = 0, last = 0;

  const buttons = bank.ids.map((id, i) => {
    const button = document.createElement("button"), label = document.createElement("span");
    button.type = "button"; button.className = "wall-look"; label.textContent = preset(id)?.name ?? id;
    button.append(label);
    button.setAttribute("aria-pressed", String(!i));
    button.addEventListener("click", () => enlarge(i));
    group.append(button);
    return button;
  });

  function measure() {
    const W = box.clientWidth, g = W < 640 ? 8 : W < 1400 ? 12 : 16, list = [];
    // Ce qui reste sous la barre de navigation et le titre : le mur tient sur un écran.
    const room = innerHeight - 76 - 44 - (box.offsetTop - box.previousElementSibling.offsetTop);
    if (W >= 900) {
      // La grande et six petites, toutes en 16/9 : trois petites empilées font la hauteur de la grande.
      const w = (W - 2 * g + 64 * g / 27) * .6, h = Math.max(300, Math.min(w * 9 / 16, room)), sw = (W - w - 2 * g) / 2, sh = (h - 2 * g) / 3;
      list.push({ x: 0, y: 0, w, h });
      for (let i = 0; i < 6; i++) list.push({ x: w + g + (i % 2) * (sw + g), y: Math.floor(i / 2) * (sh + g), w: sw, h: sh });
      size = { w: W, h };
    } else {
      const cols = W < 560 ? 2 : 3, h = W * 9 / 16, sw = (W - (cols - 1) * g) / cols, sh = sw * 9 / 16;
      list.push({ x: 0, y: 0, w: W, h });
      for (let i = 0; i < 6; i++) list.push({ x: (i % cols) * (sw + g), y: h + g + Math.floor(i / cols) * (sh + g), w: sw, h: sh });
      size = { w: W, h: h + (6 / cols) * (sh + g) };
    }
    slots = list; box.style.height = `${size.h}px`;
    pause.style.translate = `${list[0].w - 44 - g}px ${list[0].h - 44 - g}px`;
  }
  const round = w => clamp(7 + w * .012, 9, 22);
  // Fermée : la vidéo d’origine couvre tout, les six autres attendent dessous.
  function goal(i) {
    const to = slots[spot[i]], big = slots[0];
    if (state !== "closed") return to;
    if (!i) return { x: 0, y: 0, w: size.w, h: size.h };
    return { ...to, x: clamp(to.x, big.x, big.x + big.w - to.w), y: clamp(to.y, big.y, big.y + big.h - to.h) };
  }
  const settle = () => now.forEach((rect, i) => { Object.assign(rect, goal(i)); KEYS.forEach(key => { speed[i][key] = 0; }); });
  function place() {
    buttons.forEach((button, i) => {
      const { x, y, w, h } = now[i];
      // Un nom recouvert par l’image qui grandit disparaît avec son cadre.
      button.classList.toggle("is-under", now.some((r, n) => layer(n) > layer(i) && r.x < x + w * .6 && r.x + r.w > x && r.y < y + h && r.y + r.h > y + h * .72));
      button.style.cssText = `translate:${x}px ${y}px;width:${w}px;height:${h}px;border-radius:${round(w)}px;z-index:${layer(i)}`;
    });
  }
  // La vignette qui grandit passe devant, celle qui rétrécit juste derrière.
  let leaving = -1;
  const layer = i => state === "opening" || state === "closed" ? (i ? 1 : 3) : !spot[i] ? 3 : i === leaving ? 2 : 1;
  function paint() {
    if (!draw) return;
    const order = buttons.map((_, i) => i).sort((a, b) => layer(a) - layer(b));
    const tiles = order.map(i => ({ ...now[i], a: i, b: i, cut: 1, radius: round(now[i].w), shade: state === "open" ? Math.min(now[i].h * .62, 150) : 0 }));
    if (draw(video, { ...size, width: size.w, height: size.h, tiles })) box.dataset.live = "";
  }
  function enlarge(i) {
    if (!spot[i] || state !== "open") return;
    const old = spot.indexOf(0);
    leaving = old; spot[old] = spot[i]; spot[i] = 0;
    buttons.forEach((button, n) => button.setAttribute("aria-pressed", String(!spot[n])));
    if (reduced.matches || !draw) { settle(); place(); paint(); } else wake();
  }
  function tick(time) {
    frame = 0;
    let left = Math.min(48, time - (last || time)) / 1000, moving = false; last = time;
    // Ressort amorti, sans rebond : on peut changer d’avis en plein mouvement.
    const pull = state === "opening" ? 7.5 : 13;
    while (left > 0) {
      const dt = Math.min(left, .008); left -= dt;
      now.forEach((rect, i) => {
        if (state === "opening" && time < opened + (i ? 120 + i * 70 : 0)) return;
        const to = goal(i);
        for (const key of KEYS) { speed[i][key] += (pull * pull * (to[key] - rect[key]) - 2 * pull * speed[i][key]) * dt; rect[key] += speed[i][key] * dt; }
      });
    }
    now.forEach((rect, i) => { const to = goal(i); for (const key of KEYS) Math.abs(to[key] - rect[key]) + Math.abs(speed[i][key]) > .4 ? moving = true : (rect[key] = to[key], speed[i][key] = 0); });
    if (!moving && state === "opening") { state = "open"; box.dataset.open = ""; }
    box.classList.toggle("is-moving", moving);
    if (moving) place();
    if (moving || fresh?.()) paint();
    if (visible && (moving || !paused)) wake();
  }
  const wake = () => { if (!frame) frame = requestAnimationFrame(tick); };

  function sync() {
    if (!video) return;
    visible && !paused && !document.hidden ? video.play().then(wake, wake) : video.pause();
    setIcon(pause, paused ? "player-play" : "player-pause");
    pause.setAttribute("aria-label", paused ? "Lire la vidéo" : "Mettre la vidéo en pause");
  }
  async function start() {
    started = true;
    const off = () => { box.classList.add("is-still"); box.closest("section").classList.add("looks-still"); box.style.height = ""; };
    if (local) return off();
    const clip = demoVideo("montgolfieres.mp4", true);
    try { draw = await grader(canvas); } catch (error) { console.warn("Looks : image fixe affichée.", error); return off(); }
    video = clip; fresh = frames(video);
    const ready = () => { settle(); place(); paint(); sync(); wake(); show(); };
    video.readyState >= 2 ? ready() : video.addEventListener("loadeddata", ready, { once: true });
  }
  let seen = false;
  function show() {
    if (!seen || !video || video.readyState < 2) return;
    if (state === "open") { box.dataset.open = ""; return paint(); }
    if (state === "closed") { state = "opening"; opened = performance.now() + 250; last = 0; wake(); }
  }
  pause.addEventListener("click", () => { paused = !paused; last = 0; sync(); });
  document.addEventListener("visibilitychange", sync);
  measure(); settle(); place();
  addEventListener("resize", () => { if (box.classList.contains("is-still")) return; measure(); if (state === "opening") { state = "open"; box.dataset.open = ""; } settle(); place(); paint(); });
  whenVisible(box, on => { visible = on; last = 0; if (on && !started) start(); sync(); if (on) wake(); }, { rootMargin: "240px" });
  whenVisible(box, on => { if (on) { seen = true; show(); } }, { threshold: .4 });
})();

/* ---------- Gratuit : l’iris s’ouvre avec le défilement ---------- */
(function iris() {
  const box = $("[data-free]"), svg = $("[data-iris]"), blades = $$("path", svg), items = $$("li", box), R = 194;
  if (reduced.matches) return;
  // Un hexagone, dont chaque côté se prolonge jusqu’au bord : ce sont les six lames du logo.
  function draw(radius, rotation) {
    const v = blades.map((_, i) => { const a = rotation + i * Math.PI / 3; return [Math.cos(a) * radius, Math.sin(a) * radius]; });
    const ends = v.map((p, i) => {
      const q = v[(i + 1) % 6], length = Math.hypot(q[0] - p[0], q[1] - p[1]), d = [(q[0] - p[0]) / length, (q[1] - p[1]) / length];
      const b = p[0] * d[0] + p[1] * d[1], t = -b + Math.sqrt(b * b - p[0] ** 2 - p[1] ** 2 + R * R);
      return [p[0] + d[0] * t, p[1] + d[1] * t];
    });
    const f = p => p.map(n => n.toFixed(2)).join(" ");
    // Même ordre que le dessin d’origine : la première lame est en bas.
    v.forEach((p, i) => blades[(i + 5) % 6].setAttribute("d", `M${f(p)}L${f(ends[i])}A${R} ${R} 0 0 0 ${f(ends[(i + 5) % 6])}Z`));
  }
  let frame = 0, last = -1;
  function place() {
    frame = 0;
    const rect = svg.getBoundingClientRect(), t = clamp((innerHeight * .9 - rect.top) / (innerHeight * .5), 0, 1);
    if (t === last) return;
    last = t;
    const e = t * t * (3 - 2 * t);
    draw(.5 + e * 103.5, .0528 - (1 - e) * 1.9);
    svg.style.setProperty("--price", (.55 + e * .45).toFixed(3));
    items.forEach((li, i) => li.style.setProperty("--in", (1 - (1 - clamp(t * 2 - .55 - (i % 3) * .16, 0, 1)) ** 3).toFixed(3)));
  }
  const wake = () => { if (!frame) frame = requestAnimationFrame(place); };
  whenVisible(box, on => { on ? addEventListener("scroll", wake, { passive: true }) : removeEventListener("scroll", wake); wake(); }, { rootMargin: "20%" });
  addEventListener("resize", wake);
})();

/* ---------- Léger : dix photos se posent une à une, jusqu’à l’équilibre. Ensuite, la balance penche du côté où l’on appuie. ---------- */
(function weigh() {
  const box = $("[data-weigh]"), video = $("video", box), live = $("[data-weigh-live]"), again = $("[data-weigh-again]"), count = $("[data-weigh-count]"), size = $("[data-weigh-size]");
  // Une photo se pose toutes les 0,26 s ; chacune pèse 3,8 Mo.
  const TOTAL = 10, landed = time => clamp(Math.floor((time - .62) / .26 + 1.001), 0, TOTAL);
  const mode = () => root.dataset.theme === "dark" ? "sombre" : "clair";
  let state = "still", shown = TOTAL, seen = false, resting = false;
  function label(n) {
    if (n === shown) return;
    shown = n;
    count.textContent = `${n}\u00a0${n > 1 ? "photos" : "photo"}`;
    size.textContent = `${(n * 3.8).toFixed(1).replace(".", ",").replace(",0", "")}\u00a0Mo`;
  }

  // Les pièces de la balance, à leur place dans une image de 1600 × 1000 : gauche, haut, largeur, hauteur, point d’attache.
  const HOOK = 113.16, ARM = 436.03, parts = Object.fromEntries([
    ["fond", 0, 0, 1600, 1000], ["ombre-gauche", -11, 727, 1147, 273], ["ombre-droite", 804, 727, 996, 273],
    ["pied", 626, 33, 348, 914], ["gauche", 117, 107, 502, 517, 800 - ARM], ["droite", 981, 107, 502, 517, 800 + ARM], ["bras", 347, 75, 906, 277, 800],
  ].map(([name, x, y, w, h, hook = x]) => {
    const image = new Image(w, h);
    image.alt = "";
    image.style.cssText = `left:${x / 16}%;top:${y / 10}%;width:${w / 16}%;transform-origin:${(hook - x) / w * 100}% ${(HOOK - y) / h * 100}%`;
    live.append(image);
    return [name, image];
  }));
  let ready = false, wanted = "";
  function prepare() {
    const now = wanted = mode();
    ready = false; box.classList.remove("is-armed");
    Promise.all(Object.entries(parts).map(([name, image]) => { image.src = `./assets/balance/${now}-${name}.webp`; return image.decode(); }))
      .then(() => { if (now === wanted) { ready = true; arm(); } }, () => {});
  }
  function arm() { if (ready && resting) box.classList.add("is-armed"); }

  // angle > 0 : le plateau de gauche descend. Un ressort ramène le bras à l’équilibre, les anneaux se balancent un peu.
  const PUSH = 7 * Math.PI / 180, STOP = 10 * Math.PI / 180, calm = reduced.matches;
  let angle = 0, speed = 0, swing = 0, swingSpeed = 0, goal = 0, last = 0, release = 0;
  function draw() {
    const up = ARM * Math.sin(angle) / 16, side = ARM * (1 - Math.cos(angle)) / 16;
    const move = (name, x, y, turn) => { parts[name].style.transform = angle || swing ? `translate(${x.toFixed(3)}cqi, ${y.toFixed(3)}cqi) rotate(${turn.toFixed(5)}rad)` : ""; };
    move("bras", 0, 0, -angle); move("gauche", side, up, -swing); move("droite", -side, -up, -swing);
    // Plus un plateau est haut, plus son ombre part vers la droite.
    move("ombre-gauche", side - up * .525, up * .097, 0); move("ombre-droite", up * .525 - side, -up * .097, 0);
  }
  function step(now) {
    if (!last) return;
    let time = Math.min(.05, (now - last) / 1000);
    last = now;
    for (; time > 0; time -= 1 / 240) {
      const dt = Math.min(time, 1 / 240), pull = (goal - angle) * (goal ? 60 : 45) - speed * (calm ? 14 : goal ? 6 : 3);
      speed += pull * dt; angle += speed * dt;
      if (Math.abs(angle) > STOP) { angle = Math.sign(angle) * STOP; speed *= -.3; }
      swingSpeed += ((calm ? 0 : pull * .1) - swing * 70 - swingSpeed * 3.2) * dt; swing += swingSpeed * dt;
    }
    if (!goal && Math.max(Math.abs(angle), Math.abs(swing)) < 4e-4 && Math.max(Math.abs(speed), Math.abs(swingSpeed)) < 3e-3) return level();
    draw();
    requestAnimationFrame(step);
  }
  function move() { if (!last) { last = performance.now(); requestAnimationFrame(step); } }
  function level() { angle = speed = swing = swingSpeed = goal = last = 0; draw(); }
  function push(side) {
    if (!ready) return false;
    // Appui pendant la chute des photos : elles se posent toutes, et la balance part de là où elle est.
    if (!resting) { angle = 9.5 * Math.PI / 180 * (1 - shown / TOTAL); seen = true; state = "end"; video.pause(); label(TOTAL); rest(); }
    clearTimeout(release);
    goal = side * PUSH; move();
    return true;
  }
  const letGo = wait => { clearTimeout(release); release = setTimeout(() => { goal = 0; }, wait); };
  for (const button of $$("[data-weigh-press]")) {
    const side = Number(button.dataset.weighPress);
    let since = 0;
    button.addEventListener("pointerdown", event => { if (event.button === 0 && push(side)) { since = event.timeStamp; button.setPointerCapture(event.pointerId); } });
    // Un appui bref dure au moins un quart de seconde, pour que la balance ait le temps de pencher.
    button.addEventListener("lostpointercapture", event => letGo(Math.max(0, 250 - (event.timeStamp - since))));
    button.addEventListener("click", event => { if (event.detail === 0 && push(side)) letGo(260); });
    // Au survol, elle frémit : on comprend qu’elle réagit.
    button.addEventListener("pointerenter", event => { if (event.pointerType === "mouse" && resting && ready && !last && !calm) { speed = side * .2; move(); } });
  }

  // La vidéo existe pour chaque mode ; l’image fixe montre l’équilibre atteint.
  function busy() { resting = false; box.classList.remove("is-done", "is-armed"); clearTimeout(release); level(); }
  function rest() { resting = true; if (!calm) box.classList.add("is-done"); arm(); }
  function load() { state = "ready"; busy(); video.src = `./assets/balance-${mode()}.mp4`; video.load(); }
  function still() { state = "still"; video.pause(); box.removeAttribute("data-live"); label(TOTAL); rest(); }
  function tick() {
    if (state !== "playing") return;
    label(landed(video.currentTime));
    requestAnimationFrame(tick);
  }
  function play() { state = "playing"; busy(); box.dataset.live = ""; label(0); video.play().then(tick, () => { if (state === "playing") still(); }); }
  video.addEventListener("loadeddata", () => { if (state !== "ready") return; box.dataset.live = ""; label(0); if (seen) play(); });
  video.addEventListener("ended", () => { state = "end"; label(TOTAL); rest(); });
  video.addEventListener("error", still);
  again.addEventListener("click", () => {
    if (state === "end") { video.currentTime = 0; play(); } else if (state === "still") load();
  });
  // Changement de mode : la même scène, avec l’autre éclairage.
  new MutationObserver(() => { if (wanted) prepare(); if (state === "ready") load(); else if (!calm) still(); }).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
  whenVisible(box, on => { if (!on || wanted) return; if (calm) rest(); else load(); prepare(); }, { rootMargin: "900px" });
  if (!calm) whenVisible(box, on => { if (on && !seen) { seen = true; if (box.dataset.live !== undefined && state === "ready") play(); } }, { threshold: .5 });
})();

/* ---------- Capture en grand ---------- */
(function zoom() {
  const dialog = $("[data-zoom-dialog]"), large = $("[data-zoom-image]"), scroller = $(".zoom-scroll", dialog);
  $$("[data-zoom]").forEach(button => button.addEventListener("click", () => {
    const exporting = button.closest("[data-step]").dataset.step === "4";
    const image = $(`.only-${root.dataset.theme === "dark" ? "dark" : "light"}${exporting ? ".step-export" : ":not(.step-export)"}`, button);
    large.src = image.getAttribute("src").replace("-1440.webp", ".webp");
    large.alt = image.alt;
    dialog.showModal();
    scroller.scrollTo({ left: (scroller.scrollWidth - scroller.clientWidth) / 2, top: 0, behavior: "instant" });
  }));
  dialog.addEventListener("click", event => { if (event.target === large || event.target === scroller) dialog.close(); });
})();

/* ---------- Essai : on pose un fichier sur la table, puis on l’étalonne ---------- */
(function lab() {
  const app = $("[data-lab]"), media = $("[data-lab-media]"), canvas = $(".lab-canvas", app), split = $(".lab-split", app), line = $(".lab-line", app);
  const intro = $(".lab-intro", app), message = $("[data-lab-message]"), compareButton = $("[data-lab-compare]"), playButton = $("[data-lab-play]"), seek = $("[data-lab-time]");
  const looksBox = $("[data-lab-looks]"), slidersBox = $("[data-lab-sliders]"), tray = $("[data-lab-tray]"), prints = $$("[data-lab-sample]", app);
  const file = $('input[type="file"]', app), allButton = $("[data-lab-all]"), removeButton = $("[data-lab-remove]"), tabs = $$('[role="tab"]', app);
  const samples = [{ movie: "montgolfieres.mp4", name: "Montgolfières" }, { name: "Place d’Istanbul" }, { movie: "ordinateur.mp4", name: "Ordinateur portable" }];
  const looks = ["original", "golden", "cinema", "midnight", "rose", "nordic", "retro", "noir"];
  const sliders = [
    { key: "intensity", label: "Force du look", min: 0, max: 100, value: 100, unit: " %" },
    { key: "exposure", label: "Lumière", min: -2, max: 2, step: .05, value: 0 },
    { key: "contrast", label: "Contraste", min: -60, max: 60, value: 0 },
    { key: "temperature", label: "Température", min: -60, max: 60, value: 0 },
    { key: "saturation", label: "Saturation", min: -100, max: 100, value: 0 },
  ];
  const fresh = look => ({ look, adjust: Object.fromEntries(sliders.map(s => [s.key, s.value])) });
  const items = [], GLIDE = "cubic-bezier(.2, 0, 0, 1)";
  let item = null, renderer = null, thumbs, comparing = false, shown = false, frame = 0, isNew = null;

  const say = text => { message.textContent = text; };
  function settings({ look, adjust }) {
    const base = preset(look).settings, k = adjust.intensity / 100, out = { ...base, intensity: 100 };
    // La force ne dose que le look : les autres curseurs gardent leur effet, même à 0 %.
    for (const key in base) if (key !== "intensity" && !key.endsWith("Hue")) out[key] = base[key] * k;
    for (const key of ["exposure", "contrast", "temperature", "saturation"]) out[key] = (out[key] ?? 0) + adjust[key];
    return out;
  }
  function draw() {
    if (!renderer || !item) return;
    renderer.update(settings(item.state));
    renderer.render(item.source, item.source.width, item.source.height, { compare: comparing, split: split.value / 100, seed: 1 });
  }
  const playing = () => !!item?.video && !item.video.paused;
  let queued = false;
  const redraw = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; if (!item) return; draw(); placeSplit(); if (!playing()) paintTile(item); }); } };

  // L’image tient en entier sur la table et garde toujours sa forme, quelle que soit celle du fichier.
  function fit() {
    if (!item) return;
    const { width, height } = item.source;
    media.style.setProperty("--ratio", (width / height).toFixed(3));
    const style = getComputedStyle(media), w = media.clientWidth - parseFloat(style.paddingLeft) * 2, h = media.clientHeight - parseFloat(style.paddingTop) * 2;
    const k = Math.min(w / width, h / height);
    for (const node of $$(".lab-canvas, .lab-ghost", media)) { node.style.width = `${Math.round(width * k)}px`; node.style.height = `${Math.round(height * k)}px`; }
    placeSplit();
  }
  if ("ResizeObserver" in window) new ResizeObserver(fit).observe(media); else addEventListener("resize", fit);

  // Avant / Après
  function placeSplit() {
    if (!comparing) return;
    const box = canvas.getBoundingClientRect(), outer = media.getBoundingClientRect(), x = box.left - outer.left, y = box.top - outer.top;
    split.style.cssText = `left:${x}px;top:${y}px;width:${box.width}px;height:${box.height}px`;
    line.style.cssText = `left:${x + box.width * split.value / 100}px;top:${y}px;height:${box.height}px`;
  }
  function compare(on) {
    comparing = on;
    compareButton.setAttribute("aria-pressed", String(on));
    split.hidden = !on; split.value = 50;
    media.toggleAttribute("data-comparing", on);
    draw(); placeSplit();
  }
  compareButton.addEventListener("click", () => compare(!comparing));
  split.addEventListener("input", redraw);

  // Looks ou réglages : un seul volet à la fois
  function tab(next, focus) {
    tabs.forEach(button => {
      const on = button === next;
      button.setAttribute("aria-selected", String(on)); button.tabIndex = on ? 0 : -1;
      document.getElementById(button.getAttribute("aria-controls")).toggleAttribute("data-off", !on);
    });
    next.parentElement.dataset.at = tabs.indexOf(next);
    if (focus) next.focus();
  }
  tabs.forEach((button, i) => {
    button.addEventListener("click", () => tab(button));
    button.addEventListener("keydown", event => {
      const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[event.key];
      if (to === undefined) return;
      event.preventDefault(); tab(tabs[(to + tabs.length) % tabs.length], true);
    });
  });

  const lookButtons = looks.filter(preset).map(id => {
    const button = document.createElement("button");
    button.type = "button"; button.className = "lab-look"; button.dataset.look = id;
    button.innerHTML = '<canvas width="220" height="220"></canvas>';
    button.append(Object.assign(document.createElement("span"), { textContent: preset(id).name }));
    button.addEventListener("click", () => { if (!item || item.state.look === id) return; wipe(() => { item.state.look = id; }); });
    looksBox.append(button);
    return button;
  });
  // Le nouveau look balaie l’ancien, de gauche à droite.
  function wipe(change) {
    $$(".lab-ghost", media).forEach(old => old.remove());
    let ghost = null;
    if (!reduced.matches && !comparing) {
      draw();
      ghost = document.createElement("canvas"); ghost.className = "lab-ghost"; ghost.width = canvas.width; ghost.height = canvas.height;
      ghost.getContext("2d").drawImage(canvas, 0, 0);
      ghost.style.cssText = canvas.style.cssText;
      media.append(ghost);
    }
    change(); syncPanel(); draw(); placeSplit(); paintTile(item);
    ghost?.animate({ clipPath: ["inset(0 0 0 0)", "inset(0 0 0 100%)"] }, { duration: 450, easing: GLIDE, fill: "forwards" }).finished.then(() => ghost.remove(), () => {});
  }
  // Recadre la source au format de la vignette, puis l’étalonne.
  function paintThumb(target, source, values) {
    const crop = document.createElement("canvas"), W = crop.width = target.width, H = crop.height = target.height;
    const k = Math.max(W / source.width, H / source.height), w = W / k, h = H / k;
    crop.getContext("2d").drawImage(source, (source.width - w) / 2, (source.height - h) / 2, w, h, 0, 0, W, H);
    thumbs.update(values);
    thumbs.render(crop, W, H, { seed: 1 });
    target.getContext("2d").drawImage(thumbs.canvas, 0, 0);
  }
  const paintLooks = () => lookButtons.forEach(button => paintThumb($("canvas", button), item.source, preset(button.dataset.look).settings));
  const paintTile = target => { if (target) paintThumb($("canvas", target.tile), target.source, settings(target.state)); };

  const inputs = sliders.map(s => {
    const label = document.createElement("label");
    label.className = "fader";
    label.innerHTML = `<span>${s.label}</span><output></output><input type="range" min="${s.min}" max="${s.max}" step="${s.step ?? 1}" value="${s.value}">`;
    const input = $("input", label), output = $("output", label), part = n => (n - s.min) / (s.max - s.min) * 100, from = s.min < 0 ? 50 : 0;
    const show = value => {
      // Le trait plein part du point neutre : on voit d’un coup d’œil ce qui a bougé.
      input.style.setProperty("--a", `${Math.min(from, part(value))}%`); input.style.setProperty("--b", `${Math.max(from, part(value))}%`);
      output.textContent = (value > 0 && !s.unit ? "+" : "") + String(value).replace(".", ",").replace("-", "−") + (s.unit ?? "");
    };
    input.addEventListener("input", () => { if (!item) return; item.state.adjust[s.key] = Number(input.value); show(Number(input.value)); redraw(); });
    show(s.value);
    slidersBox.append(label);
    return () => { const value = item.state.adjust[s.key]; input.value = value; show(value); };
  });
  // Le panneau reflète toujours le fichier choisi.
  function syncPanel() {
    lookButtons.forEach(button => button.setAttribute("aria-pressed", String(button.dataset.look === item.state.look)));
    inputs.forEach(sync => sync());
  }
  $("[data-lab-reset]").addEventListener("click", () => {
    if (!item) return;
    wipe(() => { item.state = fresh("original"); }); say("");
  });
  allButton.addEventListener("click", () => {
    if (!item) return;
    items.forEach((other, i) => {
      if (other !== item) { other.state = structuredClone(item.state); paintTile(other); }
      if (!reduced.matches) other.tile.animate({ scale: [1, .9, 1] }, { duration: 300, delay: i * 60, easing: "ease-out" });
    });
    say(`Étalonnage appliqué à vos ${items.length} fichiers.`);
  });

  // Fichiers : tout reste dans le navigateur.
  function shrink(width, height, max) {
    const k = Math.min(1, max / Math.max(width, height)), c = document.createElement("canvas");
    c.width = Math.round(width * k); c.height = Math.round(height * k);
    return c;
  }
  function photo(source) {
    const width = source.naturalWidth ?? source.width, height = source.naturalHeight ?? source.height, c = shrink(width, height, 1600);
    c.getContext("2d").drawImage(source, 0, 0, c.width, c.height);
    return { source: c };
  }
  async function clip(url) {
    const video = document.createElement("video");
    video.muted = video.loop = video.playsInline = true; video.preload = "auto"; video.src = url;
    await new Promise((resolve, reject) => { video.onloadeddata = resolve; video.onerror = reject; });
    if (!video.videoWidth) throw Error("vidéo illisible");
    const c = shrink(video.videoWidth, video.videoHeight, 1600);
    c.getContext("2d").drawImage(video, 0, 0, c.width, c.height);
    video.onseeked = () => { if (video.paused && item?.video === video) { grab(); redraw(); } };
    video.onplay = () => { play(); syncPlay(); };
    video.onpause = syncPlay;
    return { source: c, video };
  }
  function add(entry) {
    const tile = document.createElement("button");
    tile.type = "button"; tile.className = "media";
    tile.setAttribute("aria-pressed", "false"); tile.setAttribute("aria-label", `Afficher ${entry.name}`);
    tile.innerHTML = '<canvas width="144" height="144"></canvas>';
    entry.tile = tile;
    tile.addEventListener("click", () => { if (entry !== item) select(entry); });
    items.push(entry); tray.append(tile);
    paintTile(entry);
    return entry;
  }
  function select(entry, from) {
    if (item?.video) item.video.pause();
    const first = !item, before = intro.getBoundingClientRect().top;
    item = entry; isNew = item.video ? frames(item.video) : null;
    app.dataset.state = "ready";
    items.forEach(other => other.tile.setAttribute("aria-pressed", String(other === item)));
    allButton.hidden = items.length < 2;
    fit(); syncPanel(); syncPlay(); draw(); paintLooks(); say("");
    if (!reduced.matches) {
      fly(from);
      if (first) {
        const moved = before - intro.getBoundingClientRect().top;
        if (Math.abs(moved) > 1) intro.animate({ translate: [`0 ${moved}px`, "0 0"] }, { duration: 450, easing: GLIDE });
        $("[data-lab-panel]").animate({ opacity: [0, 1] }, { duration: 300, delay: 150, easing: "ease-out", fill: "backwards" });
      }
    }
    // Le fichier choisi reste visible dans la rangée, même quand elle est longue.
    const row = tray.getBoundingClientRect(), tile = entry.tile.getBoundingClientRect();
    tray.scrollBy({ left: tile.left + tile.width / 2 - row.left - row.width / 2, behavior: reduced.matches ? "instant" : "smooth" });
    roll();
  }
  // L’exemple choisi part de sa place sur la table et devient l’image de travail.
  function fly(from) {
    if (!from) return canvas.animate({ opacity: [0, 1], scale: [.98, 1] }, { duration: 300, easing: "ease-out" });
    const to = canvas.getBoundingClientRect(), x = from.x - to.left - to.width / 2, y = from.y - to.top - to.height / 2;
    canvas.animate([{ translate: `${x}px ${y}px`, scale: from.width / to.width, rotate: from.turn }, { translate: "0 0", scale: 1, rotate: "0deg" }], { duration: 450, easing: GLIDE });
  }
  // Une vidéo se lit dès qu’elle est choisie : on voit le look bouger.
  const roll = () => { if (item?.video && shown && !reduced.matches) item.video.play().catch(syncPlay); };
  function forget(entry) {
    if (!entry.video) return;
    entry.video.onpause = null; entry.video.pause(); entry.video.removeAttribute("src"); entry.video.load();
    if (entry.url) URL.revokeObjectURL(entry.url);
  }
  removeButton.addEventListener("click", () => {
    if (!item) return;
    const at = items.indexOf(item), gone = item;
    forget(gone); items.splice(at, 1); gone.tile.remove(); gone.gone = true; item = null; say("");
    if (items.length) { select(items[Math.max(0, at - 1)]); return item.tile.focus(); }
    // Plus aucun fichier : la table et ses exemples reviennent.
    if (comparing) compare(false);
    app.dataset.state = "empty"; media.style.removeProperty("--ratio"); tab(tabs[0]);
    prints[0].focus();
  });
  // Recopie l’image courante de la vidéo. Si elle change de format en route, la toile change avec elle.
  function grab() {
    const { video, source } = item;
    if (!video?.videoWidth) return;
    if (Math.abs(video.videoWidth / video.videoHeight - source.width / source.height) > .01) { item.source = shrink(video.videoWidth, video.videoHeight, 1600); fit(); }
    item.source.getContext("2d").drawImage(video, 0, 0, item.source.width, item.source.height);
    if (video.duration) { seek.value = video.currentTime / video.duration * 1000; seek.style.setProperty("--b", `${seek.value / 10}%`); }
  }
  seek.addEventListener("input", () => { if (item?.video?.duration) { item.video.pause(); item.video.currentTime = seek.value / 1000 * item.video.duration; seek.style.setProperty("--b", `${seek.value / 10}%`); } });
  function play() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(function tick() {
      if (!playing()) return;
      if (isNew?.() !== false) { grab(); draw(); }
      frame = requestAnimationFrame(tick);
    });
  }
  function syncPlay() {
    playButton.hidden = seek.hidden = !item?.movie;
    playButton.disabled = seek.disabled = !item?.video;
    if (!item?.video) return;
    setIcon(playButton, item.video.paused ? "player-play" : "player-pause");
    playButton.setAttribute("aria-label", item.video.paused ? "Lire la vidéo" : "Mettre la vidéo en pause");
  }
  playButton.addEventListener("click", () => { if (item?.video) item.video.paused ? item.video.play().catch(syncPlay) : item.video.pause(); });

  // Le moteur est préparé à l’approche de la section, une seule fois.
  let preparing;
  const prepare = () => preparing ??= (async () => {
    const off = text => { app.dataset.state = "unsupported"; prints.forEach(button => { button.disabled = true; }); say(text); return false; };
    if (local) return off("Ouverte depuis le disque, la page ne peut pas lire les images. L’essai fonctionne une fois le site en ligne ou sur un serveur local.");
    await warm();
    try {
      renderer = new engine.ColorRenderer(canvas);
      thumbs = new engine.ColorRenderer(document.createElement("canvas"));
      return true;
    } catch { return off("L’essai a besoin de WebGL 2, que votre navigateur n’affiche pas. Téléchargez LumiLooks pour essayer les looks."); }
  })();

  prints.forEach(button => { button.disabled = false; });
  prints.forEach(button => button.addEventListener("click", async () => {
    const { movie, name } = samples[button.dataset.labSample], image = $("img", button);
    if (!(await prepare())) return;
    await image.decode();
    const box = button.getBoundingClientRect(), from = { x: box.left + box.width / 2, y: box.top + box.height / 2, width: image.offsetWidth, turn: getComputedStyle(button).rotate };
    const entry = add({ ...photo(image), movie, name, state: fresh("original") });
    select(entry, from); lookButtons[1].focus({ preventScroll: true });
    // L’image fixe s’affiche tout de suite ; la vidéo la rejoint dès qu’elle est chargée.
    if (movie) clip(`./assets/${movie}`).then(({ video }) => { entry.video = video; if (entry.gone) return forget(entry); if (item === entry) { isNew = frames(video); syncPlay(); roll(); } }, () => {});
  }));

  async function open(files) {
    const list = [...files];
    if (!list.length || !(await prepare())) return;
    say(list.length > 1 ? `Ouverture de ${list.length} fichiers…` : "Ouverture…");
    let last = null; const refused = [];
    for (const blob of list) {
      let url = "";
      try {
        let entry;
        if (blob.type.startsWith("video/")) { url = URL.createObjectURL(blob); entry = { ...await clip(url), movie: true }; }
        else if (blob.type.startsWith("image/")) { const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" }); entry = photo(bitmap); bitmap.close(); }
        else throw Error("format");
        last = add({ ...entry, url, name: blob.name, state: fresh("original") });
      } catch { if (url) URL.revokeObjectURL(url); refused.push(blob.name); }
    }
    if (last) { shown = true; select(last); }
    say(refused.length ? `Impossible de lire ${refused.join(", ")}. Choisissez un JPG, un PNG, un WebP, un MP4 (H.264) ou un WebM, ou ouvrez-le dans l’application.` : "");
  }
  file.addEventListener("change", async () => { await open(file.files); file.value = ""; });
  app.addEventListener("dragover", event => { event.preventDefault(); app.classList.add("is-over"); });
  app.addEventListener("dragleave", event => { if (!app.contains(event.relatedTarget)) app.classList.remove("is-over"); });
  app.addEventListener("drop", event => { event.preventDefault(); app.classList.remove("is-over"); open(event.dataTransfer.files); });

  whenVisible(media, on => { shown = on; if (on) roll(); else item?.video?.pause(); }, { threshold: .3 });
  whenVisible(app, on => { if (on) prepare(); }, { rootMargin: "300px" });
  // Les exemples se posent sur la table la première fois qu’on la voit.
  whenVisible(media, on => { if (!on || app.classList.contains("is-dealt")) return; app.classList.add("is-dealt"); setTimeout(() => app.classList.add("is-settled"), 900); }, { threshold: .35 });
})();

/* ---------- Effets : le moteur d’effets de l’application ; un curseur par effet, et ils se mélangent ---------- */
(function effects() {
  const box = $("[data-fx]"), stage = $("[data-fx-stage]"), canvas = $("canvas", stage), pause = $("[data-fx-pause]");
  const inputs = $$("[data-fx-force]", box), level = Object.fromEntries(inputs.map(input => [input.dataset.fxForce, 0]));
  // Réglages de l’application, dosés de 0 à 1.
  const settings = () => ({
    flareAmount: 100 * level.flare, flareThreshold: 58, flareLength: 84, flareHue: 214,
    hazeAmount: 74 * level.haze, hazeSize: 58, hazeHue: 28, hazeX: 24, hazeY: 22,
    diffusionAmount: 100 * level.diffusion, diffusionSize: 86, diffusionThreshold: 30,
    mblurAmount: 200 * level.motion, mblurMaxDisplacement: 78, mblurQuality: 60, mblurThreshold: 4,
  });
  let optics = null, video = null, fresh = null, started = false, visible = false, seen = false, touched = false, paused = reduced.matches;
  let frame = 0, media = 0, loops = 0, demo = null;

  function show(input, value) {
    const key = input.dataset.fxForce;
    level[key] = value / 100; input.value = value;
    input.style.setProperty("--b", `${value}%`);
    $(`[data-fx-value="${key}"]`, box).textContent = `${Math.round(value)} %`;
  }
  function paint() {
    if (!optics || video.readyState < 2) return;
    // Le temps doit toujours avancer pour que le flou de mouvement compare deux images voisines.
    if (video.currentTime < media - .5) loops++;
    media = video.currentTime;
    const width = innerWidth < 768 ? 1024 : 1600;
    optics.update(settings());
    optics.render(video, width, width * 9 / 16, { seed: 1, frame: { time: media + loops * video.duration, duration: 1 / 30 } });
    stage.dataset.live = "";
  }
  function tick(time) {
    frame = 0;
    if (demo !== null) {
      // Le premier curseur monte tout seul, une seule fois : on voit à quoi il sert.
      const t = clamp((time - demo) / 1100, 0, 1);
      if (time >= demo) show(inputs[0], 80 * (1 - (1 - t) ** 3));
      if (t >= 1) demo = null;
      paint();
    } else if (fresh?.()) paint();
    if (visible && (!paused || demo !== null)) wake();
  }
  const wake = () => { if (optics && !frame) frame = requestAnimationFrame(tick); };
  inputs.forEach(input => input.addEventListener("input", () => { touched = true; demo = null; show(input, Number(input.value)); if (paused || !video || video.paused) paint(); }));

  // L’image s’ouvre comme un diaphragme, puis le premier curseur montre l’exemple.
  function open() {
    if (!seen || !video || video.readyState < 2) return;
    stage.classList.add("is-open");
    if (touched) return;
    if (reduced.matches) { show(inputs[0], 80); return paint(); }
    demo = performance.now() + 900; wake();
  }
  function sync() {
    if (!video) return;
    visible && !paused && !document.hidden ? video.play().then(wake, wake) : video.pause();
    setIcon(pause, paused ? "player-play" : "player-pause");
    pause.setAttribute("aria-label", paused ? "Lire la vidéo" : "Mettre la vidéo en pause");
  }
  async function start() {
    started = true;
    const off = () => { box.classList.add("is-still"); stage.classList.add("is-open"); };
    if (local) return off();
    const clip = demoVideo("neon.mp4", true);
    try {
      if (!window.LumiOptics) await new Promise((resolve, reject) => { const script = document.createElement("script"); script.src = "./lumi-optics.js"; script.onload = resolve; script.onerror = reject; document.head.append(script); });
      optics = await window.LumiOptics.create(canvas);
    } catch (error) { console.warn("Effets : image fixe affichée.", error); return off(); }
    video = clip; fresh = frames(video);
    const ready = () => { paint(); sync(); open(); };
    video.readyState >= 2 ? ready() : video.addEventListener("loadeddata", ready, { once: true });
  }
  pause.addEventListener("click", () => { paused = !paused; sync(); });
  document.addEventListener("visibilitychange", sync);
  whenVisible(box, on => { if (on && !started) start(); }, { rootMargin: "900px" });
  whenVisible(stage, on => { visible = on; sync(); if (on) wake(); });
  whenVisible(stage, on => { if (on && !seen) { seen = true; open(); } }, { threshold: .45 });
})();

/* ---------- Film, système de l’ordinateur ---------- */
(function film() {
  const dialog = $("[data-film]"), video = $("video", dialog), button = $("[data-film-open]");
  // Le bouton n’apparaît que si la vidéo est vraiment accessible.
  let asked = false;
  video.addEventListener("loadedmetadata", () => { button.hidden = false; });
  whenVisible($("#looks"), on => { if (on && !asked) { asked = true; video.preload = "metadata"; video.load(); } }, { rootMargin: "900px" });
  button.addEventListener("click", () => { dialog.showModal(); video.play().catch(() => {}); });
  dialog.addEventListener("close", () => video.pause());
  dialog.addEventListener("click", event => { if (event.target === dialog) dialog.close(); });
})();

(function matchSystem() {
  const ua = navigator.userAgent, platform = navigator.userAgentData?.platform || navigator.platform || "";
  let os = null;
  if (/android|iphone|ipad|ipod/i.test(ua) || navigator.userAgentData?.mobile || (/mac/i.test(platform) && navigator.maxTouchPoints > 1)) os = "mobile";
  else if (/win/i.test(platform) || /windows/i.test(ua)) os = "windows";
  else if (/mac/i.test(platform) || /mac os x/i.test(ua)) os = "mac";
  else if (/linux|x11|cros/i.test(platform + ua)) os = "linux";
  const main = $("[data-os-main]"), tryLink = $("[data-try]");
  if (os === "mac" || os === "linux" || os === "mobile") {
    // Plusieurs fichiers possibles : le bouton mène au choix plutôt qu’à l’installateur Windows.
    main.href = "#telecharger"; main.removeAttribute("download");
    setIcon(main, { mac: "apple", linux: "linux", mobile: "download" }[os]);
    $("span", main).textContent = { mac: "Télécharger pour macOS", linux: "Télécharger pour Linux", mobile: "Télécharger" }[os];
  }
  if (os === "mobile") { main.classList.replace("btn-primary", "btn-quiet"); tryLink.classList.replace("btn-quiet", "btn-primary"); tryLink.after(main); }
  // Tout est affiché ; le système du visiteur passe en premier, en plus grand.
  const grid = $("[data-get]"), mine = $(`.os[data-os="${os}"]`, grid);
  if (!mine) return;
  mine.classList.add("is-mine"); grid.classList.add("has-mine"); grid.prepend(mine);
  const tag = document.createElement("p"); tag.className = "os-tag"; tag.textContent = "Votre ordinateur";
  $(".os-head", mine).append(tag);
})();

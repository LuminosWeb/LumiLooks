"use strict";

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const root = document.documentElement;
const easeInOut = t => t < .5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
const easeOut = t => 1 - (1 - t) ** 3;

/* ---------- Thème ---------- */
const themeButton = document.querySelector(".theme-toggle");
const themeColor = document.querySelector('meta[name="theme-color"]');
function setTheme(light) {
  root.dataset.theme = light ? "light" : "dark";
  themeButton.setAttribute("aria-label", light ? "Passer en mode sombre" : "Passer en mode clair");
  themeColor.content = getComputedStyle(root).getPropertyValue("--site-bg").trim();
}
setTheme(root.dataset.theme === "light");
themeButton.hidden = false;
// Changement de thème : le nouveau thème s’ouvre en cercle depuis le bouton, comme sur luminosweb.com.
themeButton.addEventListener("click", () => {
  const light = root.dataset.theme !== "light";
  const apply = () => {
    setTheme(light);
    try { localStorage.setItem("lumilooks-site-theme", root.dataset.theme); } catch {}
  };
  if (typeof document.startViewTransition !== "function" || reducedMotion.matches) return apply();
  const box = themeButton.getBoundingClientRect();
  const x = box.left + box.width / 2, y = box.top + box.height / 2;
  root.style.setProperty("--theme-reveal-x", `${x}px`);
  root.style.setProperty("--theme-reveal-y", `${y}px`);
  root.style.setProperty("--theme-reveal-radius", `${Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))}px`);
  root.setAttribute("data-theme-transition", "");
  document.startViewTransition(apply).finished.finally(() => root.removeAttribute("data-theme-transition"));
});

/* ---------- Système de l’ordinateur : bouton principal et carte recommandée ---------- */
(function matchDownloadToSystem() {
  const ua = navigator.userAgent;
  const platform = navigator.userAgentData?.platform || navigator.platform || "";
  let os = null;
  if (/android|iphone|ipad|ipod/i.test(ua) || navigator.userAgentData?.mobile || (/mac/i.test(platform) && navigator.maxTouchPoints > 1)) os = "mobile";
  else if (/win/i.test(platform) || /windows/i.test(ua)) os = "windows";
  else if (/mac/i.test(platform) || /mac os x/i.test(ua)) os = "mac";
  else if (/linux|x11|cros/i.test(platform + ua)) os = "linux";
  if (!os) return;
  // Le bouton « Télécharger pour Windows » reste toujours affiché ; macOS et Linux reçoivent en plus leur propre bouton.
  const other = document.querySelector("[data-os-other]");
  const note = document.querySelector("[data-os-note]");
  if (os === "mac" || os === "linux") {
    other.querySelector("[data-os-label]").textContent = os === "mac" ? "Télécharger pour macOS" : "Télécharger pour Linux";
    other.hidden = false;
    note.textContent = os === "mac" ? "macOS 13 ou plus récent : puce Apple ou Intel, à choisir plus bas." : "Paquet .deb ou AppImage, à choisir plus bas.";
  } else if (os === "mobile") {
    note.textContent = "LumiLooks s’installe sur ordinateur : Windows, macOS et Linux.";
  }
  const card = document.querySelector(`.download-group[data-os="${os}"]`);
  if (card) {
    card.setAttribute("data-os-current", "");
    card.querySelector(".os-match").hidden = false;
  }
})();

/* ---------- Hero : la tête de lecture applique un nouveau look à chaque passage ---------- */
(function hero() {
  const stage = document.querySelector("[data-hero]");
  const section = stage.closest(".hero");
  const canvas = stage.querySelector(".hero-canvas");
  const ctx = canvas.getContext("2d");
  const playhead = stage.querySelector(".hero-playhead");
  const nameEl = stage.querySelector("[data-hero-name]");
  const tcEl = stage.querySelector("[data-hero-tc]");
  const title = stage.querySelector("[data-hero-title]");
  const clips = [...document.querySelectorAll("[data-hero-look]")];
  const pauseButton = document.querySelector(".track-pause");
  const phone = matchMedia("(max-width: 710px)");
  // Couleur du titre posé sur la vidéo, pour chaque look : il est étalonné en même temps que l’image.
  const looks = [
    { name: "Original", tint: "#f4f1ec8c" },
    { name: "Golden hour", tint: "#ffe2bd" },
    { name: "Midnight violet", tint: "#e0d4ff" },
    { name: "Anamorphic night", tint: "#d2e5ff" },
  ];
  const ROWS = looks.length, SWEEP = 2600, HOLD = 3600, FPS = 30;
  let base = 0, target = 1, progress = 0, sweepStart = 0, sweeping = false, holdUntil = 0;
  let paused = false, inView = true, ready = false, frame = 0;

  const video = document.createElement("video");
  video.muted = true; video.loop = true; video.playsInline = true; video.preload = "auto";
  video.setAttribute("aria-hidden", "true");
  // Trois tailles : 1600 px pour les grands écrans, 1280 px, 768 px pour les téléphones.
  const screenPx = innerWidth * Math.min(devicePixelRatio || 1, 2);
  video.src = `./assets/hero/hero-stack-${screenPx > 1700 ? 1600 : screenPx > 1000 ? 1280 : 768}.mp4`;

  const pad = n => String(n).padStart(2, "0");
  function timecode(t) {
    const f = Math.floor(t * FPS);
    return `${pad(Math.floor(f / (FPS * 3600)))}:${pad(Math.floor(f / (FPS * 60)) % 60)}:${pad(Math.floor(f / FPS) % 60)}:${pad(f % FPS)}`;
  }
  function size() {
    const dpr = Math.min(devicePixelRatio || 1, 1.5);
    const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    return { w, h, dpr };
  }
  // Une rangée de la vidéo empilée, cadrée comme object-fit: cover.
  function drawRow(row, w, h, width = w) {
    const rw = video.videoWidth, rh = video.videoHeight / ROWS;
    const scale = Math.max(w / rw, h / rh), sw = w / scale, sh = h / scale;
    // Cadrage décalé vers le bas : le pont illuminé reste dans le champ.
    const sx = (rw - sw) * (phone.matches ? .55 : .5), sy = row * rh + (rh - sh) * .78;
    if (width <= 0) return;
    ctx.drawImage(video, sx, sy, width / scale, sh, 0, 0, width, h);
  }
  function render() {
    if (!ready) return;
    const { w, h, dpr } = size();
    const x = sweeping ? progress * w : 0;
    drawRow(base, w, h);
    if (sweeping) drawRow(target, w, h, x);
    const xCss = x / dpr;
    stage.style.setProperty("--x", `${xCss}px`);
    playhead.toggleAttribute("data-flip", xCss > canvas.clientWidth - 230);
    tcEl.textContent = timecode(video.currentTime);
    // Le titre : la couche du nouveau look se dévoile au passage de la tête de lecture.
    const box = title.getBoundingClientRect(), stageBox = canvas.getBoundingClientRect();
    const reveal = phone.matches ? progress * box.width : stageBox.left + xCss - box.left;
    title.style.setProperty("--reveal", `${sweeping ? Math.max(0, Math.min(box.width + 8, reveal)) : 0}px`);
  }
  function syncTrack() {
    const shown = sweeping ? target : base;
    clips.forEach((clip, i) => {
      clip.setAttribute("aria-pressed", String(i === shown));
      clip.style.setProperty("--p", i === target && sweeping ? progress.toFixed(3) : i === base && !sweeping ? "1" : "0");
    });
  }
  function settle() {
    base = target; sweeping = false; progress = 0;
    title.style.setProperty("--title-under", looks[base].tint);
    title.toggleAttribute("data-graded", base !== 0);
    stage.removeAttribute("data-sweeping");
    holdUntil = performance.now() + HOLD;
    syncTrack();
  }
  function sweepTo(index, now = performance.now()) {
    if (sweeping) settle();
    if (index === base) return;
    target = index;
    nameEl.textContent = looks[index].name;
    title.style.setProperty("--title-over", looks[index].tint);
    if (reducedMotion.matches) { settle(); render(); return; }
    sweeping = true; sweepStart = now; progress = 0;
    stage.setAttribute("data-sweeping", "");
    syncTrack();
  }
  function running() { return ready && inView && !document.hidden && !paused && !reducedMotion.matches; }
  function tick(now) {
    frame = 0;
    if (sweeping) {
      progress = easeInOut(Math.min((now - sweepStart) / SWEEP, 1));
      clips[target].style.setProperty("--p", progress.toFixed(3));
      if (now - sweepStart >= SWEEP) settle();
    } else if (running() && now > holdUntil) {
      sweepTo((base + 1) % ROWS, now);
    }
    render();
    if (running() || sweeping) frame = requestAnimationFrame(tick);
  }
  function sync() {
    const go = running();
    if (go && video.paused) video.play().catch(() => {});
    if (!go && !video.paused) video.pause();
    pauseButton.hidden = reducedMotion.matches || !ready;
    pauseButton.setAttribute("aria-label", paused ? "Reprendre la vidéo du hero" : "Mettre en pause la vidéo du hero");
    pauseButton.querySelector("use").setAttribute("href", paused ? "#i-player-play" : "#i-player-pause");
    if (!frame && (go || sweeping)) frame = requestAnimationFrame(tick);
    if (!go && !sweeping) render();
  }

  video.addEventListener("loadeddata", () => {
    ready = true;
    stage.dataset.state = reducedMotion.matches ? "still" : "playing";
    section.classList.add("is-ready");
    title.style.setProperty("--title-under", looks[0].tint);
    if (reducedMotion.matches) sweepTo(1);
    else holdUntil = performance.now() + 900;
    syncTrack();
    sync();
    render();
  }, { once: true });
  video.addEventListener("error", () => section.classList.add("is-ready"));
  setTimeout(() => section.classList.add("is-ready"), 1600);
  video.load();

  clips.forEach((clip, i) => clip.addEventListener("click", () => {
    holdUntil = performance.now() + HOLD;
    sweepTo(i);
    sync();
  }));
  pauseButton.addEventListener("click", () => { paused = !paused; sync(); });
  if ("IntersectionObserver" in window) new IntersectionObserver(([e]) => { inView = e.isIntersecting; sync(); }).observe(stage);
  document.addEventListener("visibilitychange", sync);
  reducedMotion.addEventListener("change", sync);
  addEventListener("resize", () => { if (!frame) render(); });
})();

/* ---------- Vidéos d’illustration : lues quand elles sont visibles ---------- */
const clipWatcher = (() => {
  const visible = new Map();
  function update(video) {
    const wanted = visible.get(video) && !document.hidden && !reducedMotion.matches && video.dataset.wanted !== "off";
    if (wanted && video.paused) { video.preload = "auto"; video.play().catch(() => {}); }
    else if (!wanted && !video.paused) video.pause();
  }
  const io = "IntersectionObserver" in window ? new IntersectionObserver(entries => {
    for (const e of entries) { visible.set(e.target, e.intersectionRatio >= .35); update(e.target); }
  }, { threshold: [0, .35, .6] }) : null;
  const preloader = "IntersectionObserver" in window ? new IntersectionObserver(entries => {
    for (const e of entries) if (e.isIntersecting) { e.target.preload = "auto"; preloader.unobserve(e.target); }
  }, { rootMargin: "600px 0px" }) : null;
  function watch(video) {
    if (reducedMotion.matches) video.controls = true;
    io?.observe(video); preloader?.observe(video);
  }
  document.addEventListener("visibilitychange", () => visible.forEach((_, v) => update(v)));
  reducedMotion.addEventListener("change", () => visible.forEach((_, v) => { v.controls = reducedMotion.matches; update(v); }));
  return { watch, update };
})();
document.querySelectorAll("[data-autoplay-clip]").forEach(v => clipWatcher.watch(v));

/* ---------- En pratique : la liste de montage et son écran ---------- */
(function seance() {
  const list = document.querySelector("[data-edl]");
  const events = [...list.querySelectorAll(".edl-event")];
  const screen = document.querySelector(".screen-frame");
  const videos = new Map([...screen.querySelectorAll("[data-clip-video]")].map(v => [v.dataset.clipVideo, v]));
  const head = document.createElement("li");
  head.className = "edl-head"; head.setAttribute("aria-hidden", "true");
  list.append(head);
  const inline = matchMedia("(max-width: 950px)");
  let active = null, frame = 0, sectionVisible = false;

  // Sur petit écran, chaque démonstration descend dans son étape ; sinon elles partagent l’écran fixe.
  function place() {
    for (const event of events) {
      const video = videos.get(event.dataset.clip);
      if (inline.matches) { event.append(video); video.dataset.wanted = "on"; clipWatcher.watch(video); }
      else { screen.append(video); }
    }
    if (!inline.matches && active) activate(active, true);
  }
  function activate(event, force = false) {
    if (event === active && !force) return;
    active = event;
    events.forEach(e => e.classList.toggle("is-active", e === event));
    if (inline.matches) return;
    for (const [clip, video] of videos) {
      const on = clip === event.dataset.clip;
      video.classList.toggle("is-active", on);
      video.dataset.wanted = on ? "on" : "off";
      if (on) {
        video.preload = "auto";
        if (!reducedMotion.matches) { video.currentTime = 0; video.play().catch(() => {}); }
      } else if (!video.paused) video.pause();
    }
    const next = events[events.indexOf(event) + 1];
    if (next) videos.get(next.dataset.clip).preload = "auto";
  }
  // La tête de lecture verticale suit la démonstration en cours dans son étape.
  function tick() {
    frame = 0;
    if (!active) return;
    const video = videos.get(active.dataset.clip);
    const p = video.duration ? video.currentTime / video.duration : 0;
    list.style.setProperty("--head", `${active.offsetTop + active.offsetHeight * (.12 + .76 * p)}px`);
    if (sectionVisible) frame = requestAnimationFrame(tick);
  }
  if ("IntersectionObserver" in window) {
    const watcher = new IntersectionObserver(entries => {
      for (const e of entries) if (e.isIntersecting) activate(e.target);
    }, { rootMargin: "-45% 0px -45% 0px" });
    events.forEach(e => watcher.observe(e));
    new IntersectionObserver(([e]) => {
      sectionVisible = e.isIntersecting;
      if (!sectionVisible && !inline.matches) videos.forEach(v => v.pause());
      if (sectionVisible && active && !inline.matches) activate(active, true);
      if (sectionVisible && !frame) frame = requestAnimationFrame(tick);
    }).observe(list.closest(".seance"));
  } else {
    activate(events[0]);
  }
  activate(events[0]);
  inline.addEventListener("change", place);
  place();
})();

/* ---------- Effets visuels : chaque effet entre à sa manière ---------- */
(function effects() {
  const stage = document.querySelector("[data-effects-stage]");
  const frame = stage.querySelector(".effects-frame");
  const scan = frame.querySelector(".fx-scan");
  const hold = frame.querySelector(".fx-hold");
  const nameEl = stage.querySelector("[data-fx-name]");
  const valuesEl = stage.querySelector("[data-fx-values]");
  const buttons = [...document.querySelectorAll(".rack-item")];
  const animations = { haze: "fx-haze", flare: "fx-flare", aberration: "fx-wipe", distortion: "fx-bulge", diffusion: "fx-bloom", "anamorphic-night": "fx-diagonal", "dreamy-mist": "fx-bloom", "vintage-lens": "fx-diagonal" };
  let current = stage.dataset.effect, job = 0;
  const src = fx => `./assets/effects/${fx}.webp`;

  // Les rendus se chargent quand la section approche.
  if ("IntersectionObserver" in window) {
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      buttons.forEach(b => { const i = new Image(); i.src = src(b.dataset.fx); });
      io.disconnect();
    }, { rootMargin: "500px 0px" });
    io.observe(stage);
  }

  async function select(button) {
    const fx = button.dataset.fx;
    if (fx === current) return;
    const mine = ++job;
    current = fx;
    buttons.forEach(b => b.setAttribute("aria-pressed", String(b === button)));
    nameEl.textContent = button.querySelector(".rack-name").textContent;
    valuesEl.textContent = button.dataset.values;
    stage.dataset.effect = fx;
    const img = new Image();
    img.className = "fx-layer";
    img.alt = button.dataset.alt;
    img.width = 1600; img.height = 1067;
    img.src = src(fx);
    try { await img.decode(); } catch {}
    if (mine !== job) return;
    const old = [...frame.querySelectorAll(".fx-layer")];
    const finish = () => {
      old.forEach(o => o.remove());
      img.classList.remove("is-entering");
      img.classList.add("is-current");
    };
    if (reducedMotion.matches) { frame.prepend(img); return finish(); }
    img.style.setProperty("--fx-anim", animations[fx] || "fx-wipe");
    img.classList.add("is-entering");
    frame.querySelector(".fx-original").before(img);
    if (fx === "aberration") { scan.classList.remove("is-running"); void scan.offsetWidth; scan.classList.add("is-running"); }
    img.addEventListener("animationend", finish, { once: true });
  }
  buttons.forEach(b => b.addEventListener("click", () => select(b)));

  // Maintenir pour voir l’original ; au clavier, Entrée ou Espace bascule.
  const show = on => { frame.toggleAttribute("data-holding", on); hold.setAttribute("aria-pressed", String(on)); };
  hold.addEventListener("pointerdown", e => { e.preventDefault(); hold.setPointerCapture(e.pointerId); show(true); });
  ["pointerup", "pointercancel", "lostpointercapture"].forEach(t => hold.addEventListener(t, () => show(false)));
  hold.addEventListener("keydown", e => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); if (!e.repeat) show(hold.getAttribute("aria-pressed") !== "true"); } });
  hold.addEventListener("click", e => e.preventDefault());
})();

/* ---------- Espace de travail : les panneaux se replient ---------- */
(function espace() {
  const demo = document.querySelector("[data-espace]");
  const screen = demo.querySelector(".espace-screen");
  const shots = [...screen.querySelectorAll(".layout-shot")];
  const toggles = [...demo.querySelectorAll(".panel-toggle")];
  const status = demo.querySelector("[data-espace-status]");
  const edge = document.createElement("span");
  edge.className = "espace-edge"; edge.setAttribute("aria-hidden", "true");
  screen.append(edge);
  // Largeurs mesurées sur les captures de 1600 px : panneau des looks 420 px, réglages 336 px, rails repliés 46 px.
  const LEFT = 420 / 1600, RIGHT = 336 / 1600, RAIL = 46 / 1600;
  const open = { left: true, right: true };
  let inView = false, edgeFrame = 0;

  const layout = () => open.left && open.right ? "full" : !open.left && open.right ? "no-looks" : open.left ? "no-settings" : "image";
  function show() {
    const name = layout();
    shots.forEach(s => s.classList.toggle("is-shown", s.dataset.layout === name));
    toggles.forEach(t => {
      const on = open[t.dataset.panel];
      t.setAttribute("aria-pressed", String(on));
      t.querySelector("[data-state-text]").textContent = on ? "Affichés" : "Masqués";
    });
    const text = { full: "Les deux panneaux sont affichés.", "no-looks": "Les looks sont masqués, les réglages restent affichés.", "no-settings": "Les réglages sont masqués, les looks restent affichés.", image: "Les deux panneaux sont masqués : l’image occupe tout l’espace." };
    status.textContent = text[name];
  }
  // Le bord du panneau glisse pendant le fondu : un filet violet, comme la tête de lecture.
  function sweepEdge(from, to) {
    cancelAnimationFrame(edgeFrame);
    if (reducedMotion.matches) return;
    const start = performance.now();
    edge.classList.add("is-running");
    (function step(now) {
      const t = Math.min((now - start) / 480, 1);
      edge.style.setProperty("--edge", `${(from + (to - from) * easeInOut(t)) * 100}%`);
      if (t < 1) edgeFrame = requestAnimationFrame(step);
      else edge.classList.remove("is-running");
    })(start);
  }
  function toggle(panel) {
    open[panel] = !open[panel];
    if (panel === "left") sweepEdge(open.left ? RAIL : LEFT, open.left ? LEFT : RAIL);
    else sweepEdge(open.right ? 1 - RAIL : 1 - RIGHT, open.right ? 1 - RIGHT : 1 - RAIL);
    show();
  }
  toggles.forEach(t => t.addEventListener("click", () => toggle(t.dataset.panel)));
  // Les mêmes raccourcis que l’application, tant que la démonstration est à l’écran.
  if ("IntersectionObserver" in window) new IntersectionObserver(([e]) => { inView = e.intersectionRatio > .3; }, { threshold: [0, .3, .6] }).observe(screen);
  document.addEventListener("keydown", e => {
    if (!inView || !(e.ctrlKey || e.metaKey) || (e.key !== "[" && e.key !== "]")) return;
    if (document.activeElement?.closest("input, textarea")) return;
    e.preventDefault();
    toggle(e.key === "[" ? "left" : "right");
  });
  show();
})();

/* ---------- Labo : une fenêtre de LumiLooks dans le navigateur ---------- */
(function lab() {
  const section = document.querySelector("#labo");
  const app = section.querySelector(".lab-app");
  const viewer = app.querySelector(".lab-viewer");
  const media = app.querySelector(".lab-media");
  const canvas = app.querySelector(".lab-canvas");
  const wipeCanvas = app.querySelector(".lab-wipe canvas");
  const message = app.querySelector(".lab-message");
  const fileInput = app.querySelector('input[type="file"]');
  const fileName = app.querySelector(".lab-file-name");
  const fileSize = app.querySelector(".lab-file-size");
  const list = app.querySelector(".lab-look-list");
  const intensityInput = app.querySelector(".lab-intensity input");
  const intensityOutput = app.querySelector(".lab-intensity output");
  const compareButton = app.querySelector(".lab-compare");
  const split = app.querySelector(".lab-split");
  const current = app.querySelector(".lab-current");
  const playButton = app.querySelector(".lab-play");
  const lookIds = ["luminos", "golden", "cinema", "portra", "chrome", "retro", "nordic", "noir"];
  let renderer, thumbs, presets, source;
  let look = "golden", intensity = 100, comparing = false, position = 0, revealed = false;
  let wipeFrame = 0, splitFrame = 0, thumbJob = 0, markSeen;
  const seen = new Promise(resolve => { markSeen = resolve; });
  const animated = () => !reducedMotion.matches;
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

  function say(text) { message.textContent = text; }
  function draw(options = {}) {
    if (!renderer || !source) return;
    renderer.update({ ...presets.find(p => p.id === look).settings, intensity });
    renderer.render(source, source.width, source.height, { compare: comparing && position > 0, split: position / 100, seed: 1, ...options });
  }

  // Changement d’image : l’état précédent est figé sur un calque, puis balayé de gauche à droite.
  function wipe(drawBefore) {
    if (!source) return;
    if (!animated()) return draw();
    drawBefore?.();
    wipeCanvas.width = canvas.width;
    wipeCanvas.height = canvas.height;
    wipeCanvas.getContext("2d").drawImage(canvas, 0, 0);
    draw();
    cancelAnimationFrame(wipeFrame);
    media.dataset.wiping = "";
    const start = performance.now();
    (function step(now) {
      const t = Math.min((now - start) / 760, 1);
      media.style.setProperty("--wipe", `${(easeInOut(t) * 100).toFixed(2)}%`);
      if (t < 1) wipeFrame = requestAnimationFrame(step);
      else delete media.dataset.wiping;
    })(start);
  }
  function reveal() {
    revealed = true;
    wipe(() => draw({ bypass: true }));
  }

  function showCurrent() {
    const preset = presets.find(p => p.id === look);
    current.querySelector("i").style.setProperty("--swatch", preset.color);
    current.querySelector(".lab-current-name").textContent = preset.name;
    current.querySelector(".lab-current-category").textContent = preset.category;
    current.classList.remove("is-changing");
    void current.offsetWidth;
    current.classList.add("is-changing");
  }
  function setLook(id) {
    revealed = true;
    if (id === look) return;
    look = id;
    list.querySelectorAll(".lab-look").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.look === id)));
    showCurrent();
    wipe();
  }

  function setPosition(value) {
    position = value;
    media.style.setProperty("--lab-split", `${value}%`);
    if (split.value !== String(value)) split.value = String(value);
    split.setAttribute("aria-valuetext", `${Math.round(value)} % d’original`);
    draw();
  }
  function slideSplit(to, done) {
    cancelAnimationFrame(splitFrame);
    if (!animated()) { setPosition(to); return done?.(); }
    const from = position, start = performance.now();
    (function step(now) {
      const t = Math.min((now - start) / 560, 1);
      setPosition(from + (to - from) * easeInOut(t));
      if (t < 1) splitFrame = requestAnimationFrame(step);
      else done?.();
    })(start);
  }
  function setComparing(on) {
    comparing = on;
    revealed = true;
    compareButton.setAttribute("aria-pressed", String(on));
    if (on) {
      media.dataset.comparing = "";
      split.hidden = false;
      setPosition(0);
      slideSplit(50);
    } else {
      slideSplit(0, () => {
        if (comparing) return;
        delete media.dataset.comparing;
        split.hidden = true;
      });
    }
  }

  // Miniatures : la photo recadrée en 4:3, rendue avec chaque look, une après l’autre.
  async function paintThumbs() {
    const job = ++thumbJob;
    const tiles = [...list.querySelectorAll(".lab-look")];
    tiles.forEach(tile => tile.classList.remove("is-developed"));
    await seen;
    if (job !== thumbJob) return;
    if (!thumbs) return tiles.forEach(tile => tile.classList.add("is-developed"));
    const w = 320, h = 240, crop = document.createElement("canvas");
    crop.width = w; crop.height = h;
    const scale = Math.max(w / source.width, h / source.height), sw = w / scale, sh = h / scale;
    crop.getContext("2d").drawImage(source, (source.width - sw) / 2, (source.height - sh) / 2, sw, sh, 0, 0, w, h);
    for (const tile of tiles) {
      await wait(animated() ? 85 : 0);
      if (job !== thumbJob) return;
      thumbs.update({ ...presets.find(p => p.id === tile.dataset.look).settings, intensity: 100 });
      thumbs.render(crop, w, h, { seed: 1 });
      tile.querySelector("canvas").getContext("2d").drawImage(thumbs.canvas, 0, 0, w, h);
      tile.classList.add("is-developed");
    }
  }

  // La source est toujours un canevas réduit : une photo y est dessinée une fois, une vidéo à chaque image.
  function setSource(c, name, details) {
    const previous = source;
    source = c;
    try {
      draw({ bypass: true });
    } catch (error) {
      source = previous;
      throw error;
    }
    media.style.setProperty("--ar", (c.width / c.height).toFixed(4));
    fileName.textContent = name;
    fileName.title = name;
    fileSize.textContent = details;
    app.dataset.state = "ready";
    compareButton.disabled = false;
    paintThumbs();
    if (revealed) reveal();
    else seen.then(() => { if (!revealed) reveal(); });
  }
  function frameCanvas(width, height, max) {
    const scale = Math.min(1, max / Math.max(width, height));
    const c = document.createElement("canvas");
    c.width = Math.round(width * scale); c.height = Math.round(height * scale);
    return c;
  }
  function useSource(image, width, height, name) {
    const c = frameCanvas(width, height, 1600);
    c.getContext("2d").drawImage(image, 0, 0, c.width, c.height);
    setSource(c, name, `${width} × ${height}`);
  }

  // Vidéo : lue en boucle et sans son ; chaque image passe par le moteur.
  let video = null, videoUrl = "", videoFrame = 0, pausedByUser = false, pausedByView = false, viewerVisible = true;
  function syncPlayButton() {
    playButton.hidden = !video;
    if (!video) return;
    const playing = !video.paused;
    playButton.querySelector("use").setAttribute("href", playing ? "#i-player-pause" : "#i-player-play");
    playButton.querySelector("span").textContent = playing ? "Pause" : "Lecture";
    playButton.setAttribute("aria-label", playing ? "Mettre la vidéo en pause" : "Lire la vidéo");
  }
  function videoTick() {
    videoFrame = 0;
    if (!video || video.paused) return;
    source.getContext("2d").drawImage(video, 0, 0, source.width, source.height);
    draw();
    videoFrame = requestAnimationFrame(videoTick);
  }
  function stopVideo() {
    cancelAnimationFrame(videoFrame);
    if (!video) return;
    video.pause();
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(videoUrl);
    video = null;
    syncPlayButton();
  }
  const clock = seconds => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;
  async function openVideo(file) {
    const element = document.createElement("video");
    element.muted = true; element.loop = true; element.playsInline = true; element.preload = "auto";
    const url = URL.createObjectURL(file);
    element.src = url;
    try {
      await new Promise((resolve, reject) => {
        element.addEventListener("loadeddata", resolve, { once: true });
        element.addEventListener("error", reject, { once: true });
      });
      if (!element.videoWidth) throw new Error("vidéo sans image");
    } catch {
      URL.revokeObjectURL(url);
      return say("Votre navigateur ne lit pas cette vidéo. Essayez un MP4 (H.264) ou un WebM.");
    }
    stopVideo();
    video = element; videoUrl = url; pausedByUser = false; pausedByView = false;
    const c = frameCanvas(video.videoWidth, video.videoHeight, 1280);
    c.getContext("2d").drawImage(video, 0, 0, c.width, c.height);
    revealed = true;
    setSource(c, file.name, `${video.videoWidth} × ${video.videoHeight} · ${clock(video.duration || 0)}`);
    video.addEventListener("play", () => { cancelAnimationFrame(videoFrame); videoFrame = requestAnimationFrame(videoTick); syncPlayButton(); });
    video.addEventListener("pause", syncPlayButton);
    syncPlayButton();
    if (viewerVisible) video.play().catch(syncPlayButton);
    else pausedByView = true;
  }
  async function openFile(file) {
    if (!file || !/^(image|video)\//.test(file.type)) return say("Choisissez une photo ou une vidéo : JPG, PNG, WebP, MP4 ou WebM.");
    say("");
    if (file.type.startsWith("video/")) return openVideo(file);
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      stopVideo();
      revealed = true;
      useSource(bitmap, bitmap.width, bitmap.height, file.name);
      bitmap.close?.();
    } catch {
      say("Votre navigateur ne lit pas ce format. Essayez un JPG, un PNG ou un WebP.");
    }
  }
  playButton.addEventListener("click", () => {
    if (!video) return;
    if (video.paused) { pausedByUser = false; video.play().catch(() => {}); }
    else { pausedByUser = true; video.pause(); }
  });
  if ("IntersectionObserver" in window) {
    new IntersectionObserver(([entry]) => {
      viewerVisible = entry.isIntersecting;
      if (!video) return;
      if (!viewerVisible && !video.paused) { pausedByView = true; video.pause(); }
      else if (viewerVisible && pausedByView && !pausedByUser) { pausedByView = false; video.play().catch(() => {}); }
    }).observe(viewer);
  }

  function buildList() {
    for (const id of lookIds) {
      const preset = presets.find(p => p.id === id);
      if (!preset) continue;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "lab-look";
      button.dataset.look = id;
      button.title = preset.description;
      button.setAttribute("aria-pressed", String(id === look));
      button.innerHTML = `<span class="lab-thumb" style="--swatch:${preset.color}"><canvas width="320" height="240"></canvas></span><strong></strong><small></small>`;
      button.querySelector("strong").textContent = preset.name;
      button.querySelector("small").textContent = preset.category;
      button.addEventListener("click", () => setLook(id));
      list.append(button);
    }
  }
  function start() {
    if (renderer || !window.LumiEngine) return;
    presets = window.LumiEngine.presets;
    buildList();
    showCurrent();
    current.classList.remove("is-changing");
    try {
      renderer = new window.LumiEngine.ColorRenderer(canvas);
    } catch {
      app.dataset.state = "unsupported";
      app.querySelectorAll("button, input").forEach(el => { el.disabled = true; });
      list.querySelectorAll(".lab-look").forEach(tile => tile.classList.add("is-developed"));
      return say("Votre navigateur n’affiche pas WebGL 2. Téléchargez LumiLooks pour essayer les looks sur votre ordinateur.");
    }
    try { thumbs = new window.LumiEngine.ColorRenderer(document.createElement("canvas")); } catch { thumbs = null; }
    app.dataset.state = "empty";
    const sample = new Image();
    sample.src = "./assets/lab-sample.jpg";
    sample.decode().then(() => {
      if (app.dataset.state === "empty") useSource(sample, sample.naturalWidth, sample.naturalHeight, "lac-de-braies.jpg");
    }).catch(() => {});
  }

  fileInput.addEventListener("change", () => { openFile(fileInput.files[0]); fileInput.value = ""; });
  intensityInput.addEventListener("input", () => {
    intensity = Number(intensityInput.value);
    intensityOutput.textContent = `${intensity} %`;
    intensityInput.style.setProperty("--fill", `${intensity}%`);
    revealed = true;
    draw();
  });
  compareButton.addEventListener("click", () => setComparing(!comparing));
  split.addEventListener("input", () => { cancelAnimationFrame(splitFrame); setPosition(Number(split.value)); });
  app.addEventListener("dragover", event => { event.preventDefault(); app.classList.add("is-dragover"); });
  app.addEventListener("dragleave", event => { if (!app.contains(event.relatedTarget)) app.classList.remove("is-dragover"); });
  app.addEventListener("drop", event => {
    event.preventDefault();
    app.classList.remove("is-dragover");
    openFile(event.dataTransfer.files[0]);
  });
  if ("IntersectionObserver" in window) {
    const loader = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { start(); loader.disconnect(); }
    }, { rootMargin: "400px 0px" });
    loader.observe(section);
    const watcher = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { markSeen(); watcher.disconnect(); }
    }, { threshold: .45 });
    watcher.observe(viewer);
  } else {
    start();
    markSeen();
  }
})();

/* ---------- Pellicule de looks ---------- */
(function filmstrip() {
  const strip = document.querySelector(".filmstrip");
  const track = strip.querySelector(".filmstrip-track");
  const toggle = document.querySelector(".strip-toggle");
  const originals = [...track.children];
  function setup() {
    const animate = !reducedMotion.matches;
    track.querySelectorAll("[data-clone]").forEach(li => li.remove());
    strip.classList.toggle("is-animated", animate);
    toggle.hidden = !animate;
    if (!animate) return;
    for (const li of originals) {
      const clone = li.cloneNode(true);
      clone.dataset.clone = "";
      clone.setAttribute("aria-hidden", "true");
      track.append(clone);
    }
    strip.style.setProperty("--strip-duration", `${originals.length * 6}s`);
  }
  toggle.addEventListener("click", () => {
    const paused = strip.toggleAttribute("data-paused");
    toggle.querySelector("span").textContent = paused ? "Reprendre" : "Pause";
    toggle.querySelector("use").setAttribute("href", paused ? "#i-player-play" : "#i-player-pause");
    toggle.setAttribute("aria-label", paused ? "Reprendre le défilement des looks" : "Mettre en pause le défilement des looks");
  });
  reducedMotion.addEventListener("change", setup);
  setup();
})();

/* ---------- Film : lecture muette quand il est visible ---------- */
(function playFilmInView() {
  if (!("IntersectionObserver" in window)) return;
  const film = document.querySelector(".film-section video");
  film.addEventListener("loadedmetadata", () => {
    if (Number.isFinite(film.duration)) document.querySelector("#film-duration").textContent = `${Math.round(film.duration)} secondes`;
  });
  let inView = false, autoplay = true, startedByPage = false, pausedByPage = false;
  function syncPlayback() {
    if (!autoplay) return;
    if (!inView || document.hidden || reducedMotion.matches) {
      if (startedByPage && !film.paused) { pausedByPage = true; film.pause(); }
    } else if (film.paused && !film.ended && film.muted) {
      startedByPage = true;
      film.play().catch(() => { startedByPage = false; });
    }
  }
  new IntersectionObserver(([entry]) => { inView = entry.intersectionRatio >= .5; syncPlayback(); }, { threshold: .5 }).observe(film);
  film.addEventListener("play", () => { if (!startedByPage) autoplay = false; });
  film.addEventListener("pause", () => { if (!pausedByPage) autoplay = false; pausedByPage = false; });
  film.addEventListener("volumechange", () => { if (!film.muted) autoplay = false; });
  document.addEventListener("visibilitychange", syncPlayback);
  reducedMotion.addEventListener("change", syncPlayback);
})();

/* ---------- Flou de mouvement : Avant / Après ou vecteurs du flou de mouvement ---------- */
(function motionDemo() {
  const demo = document.querySelector("[data-motion-demo]");
  if (!demo) return;
  const buttons = [...demo.querySelectorAll(".new-switch button")];
  const shots = [...demo.querySelectorAll("[data-view-shot]")];
  buttons.forEach(button => button.addEventListener("click", () => {
    const view = button.dataset.view;
    demo.dataset.view = view;
    buttons.forEach(b => b.setAttribute("aria-pressed", String(b === button)));
    shots.forEach(s => s.classList.toggle("is-shown", s.dataset.viewShot === view));
  }));
})();

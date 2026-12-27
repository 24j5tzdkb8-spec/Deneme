export type Phase = "ready" | "playing" | "over";
export type ViewMode = "angled" | "classic";
export type Difficulty = "kolay" | "normal" | "zor";
type Vec3 = [number, number, number];

interface Pipe {
  x: number;
  gapY: number;
  scored: boolean;
}

interface Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  max: number;
  size: number;
  color: string;
}

interface Cloud {
  x: number;
  y: number;
  z: number;
  s: number;
  drift: number;
}

interface Mountain {
  x: number;
  z: number;
  w: number;
  h: number;
  shade: number;
}

interface Cam {
  pos: Vec3;
  f: Vec3;
  r: Vec3;
  u: Vec3;
}

interface Proj {
  x: number;
  y: number;
  z: number;
  s: number;
}

interface Face {
  depth: number;
  draw: (ctx: CanvasRenderingContext2D) => void;
}

export interface SoundClip {
  buffer: AudioBuffer | null;
  url: string | null;
}

export interface Game {
  phase: Phase;
  birdY: number;
  birdV: number;
  pitch: number;
  wing: number;
  flapPulse: number;
  pipes: Pipe[];
  particles: Particle[];
  clouds: Cloud[];
  mountains: Mountain[];
  scroll: number;
  score: number;
  best: number;
  shake: number;
  overAt: number;
  time: number;
  spawnX: number;
  view: ViewMode;
  viewBlend: number;
  difficulty: Difficulty;
  muted: boolean;
  audio: AudioContext | null;
  lastHud: string;
  intro: number;
  settingsOpen: boolean;
  face: HTMLCanvasElement | null;
  flapClip: SoundClip;
  deathClip: SoundClip;
}

const CEILING = 13.2;
const BIRD_X = 0;
const BIRD_R = 0.46;
const PIPE_R = 0.78;
const COLLAR_R = 1.04;
const COLLAR_H = 0.55;
const GRAVITY = -28;
const FLAP_V = 8.4;
const BEST_KEY = "flappy3d-best";

export const DIFF: Record<Difficulty, { speed: number; gap: number; spacing: number }> = {
  kolay: { speed: 3.5, gap: 4.35, spacing: 7.4 },
  normal: { speed: 4.55, gap: 3.55, spacing: 6.5 },
  zor: { speed: 5.7, gap: 2.95, spacing: 5.7 },
};

const SCENIC_POS: Vec3 = [-7.4, 10.0, -19.2];
const SCENIC_TGT: Vec3 = [1.8, 5.4, 0.6];
const ANGLED_POS: Vec3 = [-7.2, 9.2, -15.5];
const ANGLED_TGT: Vec3 = [2.6, 5.4, 0.2];
const CLASSIC_POS: Vec3 = [2.2, 7.2, -20];
const CLASSIC_TGT: Vec3 = [2.2, 6.2, 0];

const LIGHT: Vec3 = norm3([-0.42, 0.78, -0.46]);
const FOG: [number, number, number] = [168, 214, 232];

function norm3(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}
function cross3(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
function clamp(v: number, a: number, b: number): number {
  return Math.max(a, Math.min(b, v));
}
function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function makeCam(pos: Vec3, tgt: Vec3): Cam {
  const f = norm3([tgt[0] - pos[0], tgt[1] - pos[1], tgt[2] - pos[2]]);
  const r = norm3(cross3([0, 1, 0], f));
  const u = cross3(f, r);
  return { pos, f, r, u };
}

function blendCam(blend: number, intro: number): Cam {
  const t = blend * blend * (3 - 2 * blend);
  const k = intro * intro * (3 - 2 * intro);
  const pos: Vec3 = [
    lerp(SCENIC_POS[0], lerp(ANGLED_POS[0], CLASSIC_POS[0], t), k),
    lerp(SCENIC_POS[1], lerp(ANGLED_POS[1], CLASSIC_POS[1], t), k),
    lerp(SCENIC_POS[2], lerp(ANGLED_POS[2], CLASSIC_POS[2], t), k),
  ];
  const tgt: Vec3 = [
    lerp(SCENIC_TGT[0], lerp(ANGLED_TGT[0], CLASSIC_TGT[0], t), k),
    lerp(SCENIC_TGT[1], lerp(ANGLED_TGT[1], CLASSIC_TGT[1], t), k),
    lerp(SCENIC_TGT[2], lerp(ANGLED_TGT[2], CLASSIC_TGT[2], t), k),
  ];
  return makeCam(pos, tgt);
}

function project(cam: Cam, p: Vec3, w: number, h: number, focal: number): Proj | null {
  const rel: Vec3 = [p[0] - cam.pos[0], p[1] - cam.pos[1], p[2] - cam.pos[2]];
  const vx = dot3(rel, cam.r);
  const vy = dot3(rel, cam.u);
  const vz = dot3(rel, cam.f);
  if (vz < 0.35) return null;
  const s = focal / vz;
  return { x: w * 0.5 + vx * s, y: h * 0.5 - vy * s, z: vz, s };
}

function fogAmount(depth: number): number {
  return clamp((depth - 16) / 28, 0, 0.72);
}

function litColor(
  base: [number, number, number],
  normal: Vec3,
  toCam: Vec3,
  depth: number,
  ambient: number,
): string {
  const ndl = Math.max(0, dot3(normal, LIGHT));
  const light = ambient + (1 - ambient) * ndl;
  const half = norm3([LIGHT[0] + toCam[0], LIGHT[1] + toCam[1], LIGHT[2] + toCam[2]]);
  const spec = Math.pow(Math.max(0, dot3(normal, half)), 28) * 0.55;
  const fog = fogAmount(depth);
  const r = mix(base[0] * light + 255 * spec, FOG[0], fog);
  const g = mix(base[1] * light + 255 * spec, FOG[1], fog);
  const b = mix(base[2] * light + 255 * spec, FOG[2], fog);
  return "rgb(" + Math.round(clamp(r, 0, 255)) + "," + Math.round(clamp(g, 0, 255)) + "," + Math.round(clamp(b, 0, 255)) + ")";
}

function poly(ctx: CanvasRenderingContext2D, pts: Proj[], fill: string, stroke?: string): void {
  if (pts.length < 3) return;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

export function loadBest(): number {
  try {
    const raw = localStorage.getItem(BEST_KEY);
    const n = raw ? Number(raw) : 0;
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

export function saveBest(n: number): void {
  try {
    localStorage.setItem(BEST_KEY, String(n));
  } catch {
    /* storage may be blocked */
  }
}

function makeClouds(): Cloud[] {
  const clouds: Cloud[] = [];
  for (let i = 0; i < 7; i++) {
    clouds.push({
      x: -10 + i * 5.2,
      y: 8.2 + (i % 3) * 1.3,
      z: 9 + (i % 4) * 2.2,
      s: 0.8 + (i % 3) * 0.35,
      drift: 0.25 + (i % 3) * 0.08,
    });
  }
  return clouds;
}

function makeMountains(): Mountain[] {
  const mountains: Mountain[] = [];
  for (let i = 0; i < 9; i++) {
    mountains.push({
      x: -16 + i * 5.4,
      z: 18 + (i % 2) * 3,
      w: 4.2 + (i % 3) * 1.1,
      h: 3.4 + (i % 4) * 0.9,
      shade: i % 2,
    });
  }
  return mountains;
}

export function freshGame(best: number, view: ViewMode, difficulty: Difficulty, muted: boolean): Game {
  return {
    phase: "ready",
    birdY: 6.6,
    birdV: 0,
    pitch: 0,
    wing: 0,
    flapPulse: 0,
    pipes: [],
    particles: [],
    clouds: makeClouds(),
    mountains: makeMountains(),
    scroll: 0,
    score: 0,
    best,
    shake: 0,
    overAt: 0,
    time: 0,
    spawnX: 8,
    view,
    viewBlend: view === "classic" ? 1 : 0,
    intro: 0,
    settingsOpen: false,
    face: null,
    flapClip: { buffer: null, url: null },
    deathClip: { buffer: null, url: null },
    difficulty,
    muted,
    audio: null,
    lastHud: "",
  };
}

function burst(g: Game, x: number, y: number, z: number, n: number, color: string, speed: number): void {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2;
    const b = (Math.random() - 0.5) * Math.PI;
    const sp = speed * (0.4 + Math.random());
    g.particles.push({
      x,
      y,
      z,
      vx: Math.cos(a) * Math.cos(b) * sp,
      vy: Math.sin(b) * sp + 1.2,
      vz: Math.sin(a) * Math.cos(b) * sp,
      life: 0.45 + Math.random() * 0.4,
      max: 0.85,
      size: 0.08 + Math.random() * 0.1,
      color,
    });
  }
}

export function ensureAudio(g: Game): void {
  try {
    if (!g.audio) {
      const w = window as unknown as { AudioContext?: new () => AudioContext; webkitAudioContext?: new () => AudioContext };
      const Ctor = w.AudioContext || w.webkitAudioContext;
      if (!Ctor) return;
      g.audio = new Ctor();
    }
    if (g.audio.state === "suspended") void g.audio.resume();
  } catch {
    g.audio = null;
  }
}

function beep(g: Game, freq: number, dur: number, type: OscillatorType, gain: number, slide: number): void {
  if (g.muted) return;
  try {
    ensureAudio(g);
    const ctx = g.audio;
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), ctx.currentTime + dur);
    amp.gain.setValueAtTime(gain, ctx.currentTime);
    amp.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
    osc.connect(amp);
    amp.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + dur + 0.02);
  } catch {
    /* audio unavailable */
  }
}

export function playClip(g: Game, clip: SoundClip): boolean {
  if (!clip.buffer && !clip.url) return false;
  if (g.muted) return true;
  try {
    ensureAudio(g);
    if (clip.buffer && g.audio) {
      const node = g.audio.createBufferSource();
      node.buffer = clip.buffer;
      node.connect(g.audio.destination);
      node.start();
      return true;
    }
  } catch {
    /* fall through to element playback */
  }
  if (clip.url) {
    try {
      const el = new Audio(clip.url);
      void el.play();
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

function sfxFlap(g: Game): void {
  if (playClip(g, g.flapClip)) return;
  beep(g, 420, 0.09, "triangle", 0.08, 220);
}
function sfxScore(g: Game): void {
  beep(g, 660, 0.1, "sine", 0.07, 180);
  beep(g, 880, 0.16, "sine", 0.06, 120);
}
function sfxCrash(g: Game): void {
  if (playClip(g, g.deathClip)) return;
  beep(g, 180, 0.28, "sawtooth", 0.09, -120);
  beep(g, 90, 0.34, "square", 0.05, -40);
}

function spawnPipe(g: Game, x: number): void {
  const gap = DIFF[g.difficulty].gap;
  const margin = 1.7;
  const minC = margin + gap * 0.5;
  const maxC = CEILING - margin - gap * 0.5;
  const gapY = minC + Math.random() * Math.max(0.2, maxC - minC);
  g.pipes.push({ x, gapY, scored: false });
}

export function resetRound(g: Game): void {
  g.phase = "ready";
  g.birdY = 6.6;
  g.birdV = 0;
  g.pitch = 0;
  g.pipes = [];
  g.particles = [];
  g.score = 0;
  g.shake = 0;
  g.scroll = 0;
  g.spawnX = 9;
}

function kill(g: Game): void {
  if (g.phase !== "playing") return;
  g.phase = "over";
  g.overAt = performance.now();
  g.shake = 1;
  if (g.score > g.best) {
    g.best = g.score;
    saveBest(g.best);
  }
  burst(g, BIRD_X, g.birdY, 0, 22, "#ff6b3d", 5.5);
  burst(g, BIRD_X, g.birdY, 0, 12, "#ffe08a", 3.5);
  sfxCrash(g);
}

export function flap(g: Game): void {
  if (g.phase === "over") {
    if (performance.now() - g.overAt < 350) return;
    resetRound(g);
    return;
  }
  if (g.settingsOpen) return;
  if (g.phase === "ready") {
    g.phase = "playing";
    g.pipes = [];
    spawnPipe(g, 11);
    spawnPipe(g, 11 + DIFF[g.difficulty].spacing);
    spawnPipe(g, 11 + DIFF[g.difficulty].spacing * 2);
  }
  if (g.phase !== "playing") return;
  g.birdV = FLAP_V;
  g.flapPulse = 1;
  burst(g, BIRD_X - 0.3, g.birdY - 0.15, -0.1, 6, "#fff4cc", 2.1);
  sfxFlap(g);
}

export function update(g: Game, dt: number): void {
  g.time += dt;
  const targetBlend = g.view === "classic" ? 1 : 0;
  g.viewBlend += (targetBlend - g.viewBlend) * Math.min(1, dt * 6);
  const introTarget = g.phase === "ready" ? 0 : 1;
  g.intro += (introTarget - g.intro) * Math.min(1, dt * 3.2);
  g.flapPulse = Math.max(0, g.flapPulse - dt * 4);
  g.shake = Math.max(0, g.shake - dt * 2.4);
  g.wing += dt * (g.phase === "playing" ? 14 + g.flapPulse * 10 : 9);

  const speed = g.phase === "playing" ? DIFF[g.difficulty].speed : DIFF[g.difficulty].speed * 0.35;
  if (g.phase !== "over") g.scroll += speed * dt;

  for (const c of g.clouds) {
    c.x -= c.drift * dt;
    if (c.x < -18) c.x += 40;
  }
  for (const m of g.mountains) {
    m.x -= speed * 0.18 * dt;
    if (m.x < -22) m.x += 48;
  }

  if (g.phase === "ready") {
    g.birdY = 6.6 + Math.sin(g.time * 2.4) * 0.28;
    g.pitch = Math.sin(g.time * 2.4) * 0.08;
  }

  if (g.phase === "playing") {
    g.birdV += GRAVITY * dt;
    g.birdY += g.birdV * dt;
    const targetPitch = clamp(g.birdV * 0.07, -0.85, 0.55);
    g.pitch += (targetPitch - g.pitch) * Math.min(1, dt * 10);

    if (g.birdY + BIRD_R > CEILING) {
      g.birdY = CEILING - BIRD_R;
      g.birdV = Math.min(g.birdV, 0);
    }

    for (const p of g.pipes) p.x -= speed * dt;
    g.pipes = g.pipes.filter((p: Pipe) => p.x > -9);
    let maxX = -Infinity;
    for (const p of g.pipes) maxX = Math.max(maxX, p.x);
    if (!Number.isFinite(maxX)) maxX = 6;
    const spacing = DIFF[g.difficulty].spacing;
    while (maxX < 16) {
      maxX += spacing;
      spawnPipe(g, maxX);
    }

    const gap = DIFF[g.difficulty].gap;
    for (const p of g.pipes) {
      if (!p.scored && p.x + PIPE_R < BIRD_X - BIRD_R) {
        p.scored = true;
        g.score += 1;
        if (g.score > g.best) {
          g.best = g.score;
          saveBest(g.best);
        }
        burst(g, BIRD_X, g.birdY, 0.2, 10, "#ffe566", 2.8);
        sfxScore(g);
      }
      const dx = Math.abs(p.x - BIRD_X);
      const nearRim =
        Math.abs(g.birdY - (p.gapY - gap * 0.5)) < COLLAR_H + BIRD_R ||
        Math.abs(g.birdY - (p.gapY + gap * 0.5)) < COLLAR_H + BIRD_R;
      const rad = (nearRim ? COLLAR_R : PIPE_R) * 0.92;
      if (dx < rad + BIRD_R * 0.82) {
        const gapBottom = p.gapY - gap * 0.5;
        const gapTop = p.gapY + gap * 0.5;
        if (g.birdY - BIRD_R < gapBottom || g.birdY + BIRD_R > gapTop) kill(g);
      }
    }

    if (g.birdY - BIRD_R <= 0.02) {
      g.birdY = BIRD_R;
      kill(g);
    }
  } else if (g.phase === "over") {
    g.birdV += GRAVITY * dt;
    g.birdY += g.birdV * dt;
    if (g.birdY - BIRD_R < 0.02) {
      g.birdY = BIRD_R;
      g.birdV = 0;
    }
    g.pitch += (-0.9 - g.pitch) * Math.min(1, dt * 6);
  }

  for (const p of g.particles) {
    p.life -= dt;
    p.vy -= 6 * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.z += p.vz * dt;
  }
  g.particles = g.particles.filter((p: Particle) => p.life > 0);
}

function addQuad(
  faces: Face[],
  cam: Cam,
  w: number,
  h: number,
  focal: number,
  a: Vec3,
  b: Vec3,
  c: Vec3,
  d: Vec3,
  color: string,
): void {
  const pa = project(cam, a, w, h, focal);
  const pb = project(cam, b, w, h, focal);
  const pc = project(cam, c, w, h, focal);
  const pd = project(cam, d, w, h, focal);
  if (!pa || !pb || !pc || !pd) return;
  const depth = (pa.z + pb.z + pc.z + pd.z) * 0.25;
  faces.push({
    depth,
    draw: (ctx: CanvasRenderingContext2D) => poly(ctx, [pa, pb, pc, pd], color, color),
  });
}

function addCylinder(
  faces: Face[],
  cam: Cam,
  w: number,
  h: number,
  focal: number,
  cx: number,
  cz: number,
  y0: number,
  y1: number,
  radius: number,
  base: [number, number, number],
  segs: number,
): void {
  if (y1 - y0 < 0.02) return;
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    const am = (a0 + a1) * 0.5;
    const nx = Math.cos(am);
    const nz = Math.sin(am);
    const mx = cx + nx * radius;
    const mz = cz + nz * radius;
    const my = (y0 + y1) * 0.5;
    const toCam = norm3([cam.pos[0] - mx, cam.pos[1] - my, cam.pos[2] - mz]);
    const normal: Vec3 = [nx, 0, nz];
    if (dot3(normal, toCam) <= 0.02) continue;
    const p0 = project(cam, [cx + Math.cos(a0) * radius, y0, cz + Math.sin(a0) * radius], w, h, focal);
    const p1 = project(cam, [cx + Math.cos(a1) * radius, y0, cz + Math.sin(a1) * radius], w, h, focal);
    const p2 = project(cam, [cx + Math.cos(a1) * radius, y1, cz + Math.sin(a1) * radius], w, h, focal);
    const p3 = project(cam, [cx + Math.cos(a0) * radius, y1, cz + Math.sin(a0) * radius], w, h, focal);
    if (!p0 || !p1 || !p2 || !p3) continue;
    const depth = (p0.z + p1.z + p2.z + p3.z) * 0.25;
    const color = litColor(base, normal, toCam, depth, 0.38);
    faces.push({
      depth,
      draw: (ctx: CanvasRenderingContext2D) => poly(ctx, [p0, p1, p2, p3], color, color),
    });
  }
}

function addCap(
  faces: Face[],
  cam: Cam,
  w: number,
  h: number,
  focal: number,
  cx: number,
  cz: number,
  y: number,
  radius: number,
  ny: number,
  base: [number, number, number],
  segs: number,
  hole: number,
): void {
  const toCam = norm3([cam.pos[0] - cx, cam.pos[1] - y, cam.pos[2] - cz]);
  const normal: Vec3 = [0, ny, 0];
  if (dot3(normal, toCam) <= 0.01) return;
  const pts: Proj[] = [];
  let depth = 0;
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const p = project(cam, [cx + Math.cos(a) * radius, y, cz + Math.sin(a) * radius], w, h, focal);
    if (!p) return;
    pts.push(p);
    depth += p.z;
  }
  depth /= segs;
  const color = litColor(base, normal, toCam, depth, 0.5);
  const inner: Proj[] = [];
  if (hole > 0) {
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const p = project(cam, [cx + Math.cos(a) * hole, y, cz + Math.sin(a) * hole], w, h, focal);
      if (!p) return;
      inner.push(p);
    }
  }
  faces.push({
    depth: depth - 0.01,
    draw: (ctx: CanvasRenderingContext2D) => {
      poly(ctx, pts, color, color);
      if (inner.length > 2) {
        poly(ctx, inner, "rgb(18, 62, 36)");
        ctx.beginPath();
        ctx.ellipse(inner[0].x, inner[0].y, 1, 1, 0, 0, Math.PI * 2);
      }
    },
  });
}

function addPipe(
  faces: Face[],
  cam: Cam,
  w: number,
  h: number,
  focal: number,
  pipe: Pipe,
  gap: number,
): void {
  const green: [number, number, number] = [62, 176, 74];
  const dark: [number, number, number] = [46, 148, 62];
  const rim: [number, number, number] = [92, 206, 92];
  const gapBottom = pipe.gapY - gap * 0.5;
  const gapTop = pipe.gapY + gap * 0.5;
  const segs = 16;

  addCylinder(faces, cam, w, h, focal, pipe.x, 0, 0, Math.max(0.05, gapBottom - COLLAR_H), PIPE_R, green, segs);
  addCylinder(faces, cam, w, h, focal, pipe.x, 0, Math.max(0, gapBottom - COLLAR_H), gapBottom, COLLAR_R, rim, segs);
  addCap(faces, cam, w, h, focal, pipe.x, 0, gapBottom, COLLAR_R, 1, rim, segs, PIPE_R * 0.72);
  addCylinder(faces, cam, w, h, focal, pipe.x, 0, gapBottom - COLLAR_H, gapBottom, PIPE_R * 0.72, dark, 12);

  addCylinder(faces, cam, w, h, focal, pipe.x, 0, gapTop, Math.min(CEILING + 1.4, gapTop + COLLAR_H), COLLAR_R, rim, segs);
  addCylinder(faces, cam, w, h, focal, pipe.x, 0, Math.min(CEILING + 1.4, gapTop + COLLAR_H), CEILING + 1.6, PIPE_R, green, segs);
  addCap(faces, cam, w, h, focal, pipe.x, 0, gapTop, COLLAR_R, -1, rim, segs, PIPE_R * 0.72);
}

function rotPitch(p: Vec3, pitch: number): Vec3 {
  const c = Math.cos(pitch);
  const s = Math.sin(pitch);
  return [p[0] * c - p[1] * s, p[0] * s + p[1] * c, p[2]];
}

function addEllipsoid(
  faces: Face[],
  cam: Cam,
  w: number,
  h: number,
  focal: number,
  origin: Vec3,
  radii: Vec3,
  pitch: number,
  base: [number, number, number],
  latN: number,
  lonN: number,
  wingAngle: number,
  wingSide: number,
): void {
  const point = (lat: number, lon: number): Vec3 => {
    const cl = Math.cos(lat);
    let x = Math.cos(lon) * cl * radii[0];
    let y = Math.sin(lat) * radii[1];
    let z = Math.sin(lon) * cl * radii[2];
    if (wingSide !== 0) {
      const ca = Math.cos(wingAngle);
      const sa = Math.sin(wingAngle);
      const y2 = y * ca - z * sa * wingSide;
      const z2 = y * sa * wingSide + z * ca;
      y = y2;
      z = z2;
    }
    const r = rotPitch([x, y, z], pitch);
    return [origin[0] + r[0], origin[1] + r[1], origin[2] + r[2]];
  };
  for (let i = 0; i < latN; i++) {
    const lat0 = -Math.PI / 2 + (i / latN) * Math.PI;
    const lat1 = -Math.PI / 2 + ((i + 1) / latN) * Math.PI;
    for (let j = 0; j < lonN; j++) {
      const lon0 = (j / lonN) * Math.PI * 2;
      const lon1 = ((j + 1) / lonN) * Math.PI * 2;
      const a = point(lat0, lon0);
      const b = point(lat0, lon1);
      const c = point(lat1, lon1);
      const d = point(lat1, lon0);
      const cx = (a[0] + b[0] + c[0] + d[0]) * 0.25;
      const cy = (a[1] + b[1] + c[1] + d[1]) * 0.25;
      const cz = (a[2] + b[2] + c[2] + d[2]) * 0.25;
      const e1: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const e2: Vec3 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
      let n = norm3(cross3(e1, e2));
      const outward: Vec3 = [cx - origin[0], cy - origin[1], cz - origin[2]];
      if (dot3(n, outward) < 0) n = [-n[0], -n[1], -n[2]];
      const toCam = norm3([cam.pos[0] - cx, cam.pos[1] - cy, cam.pos[2] - cz]);
      if (dot3(n, toCam) <= 0.01) continue;
      const pa = project(cam, a, w, h, focal);
      const pb = project(cam, b, w, h, focal);
      const pc = project(cam, c, w, h, focal);
      const pd = project(cam, d, w, h, focal);
      if (!pa || !pb || !pc || !pd) continue;
      const depth = (pa.z + pb.z + pc.z + pd.z) * 0.25;
      const color = litColor(base, n, toCam, depth, 0.42);
      faces.push({
        depth,
        draw: (ctx: CanvasRenderingContext2D) => poly(ctx, [pa, pb, pc, pd], color, color),
      });
    }
  }
}


function addHeadBall(faces: Face[], cam: Cam, w: number, h: number, focal: number, g: Game): void {
  const tex = g.face;
  if (!tex) return;
  const pc = project(cam, [BIRD_X, g.birdY + 0.15, 0], w, h, focal);
  if (!pc) return;
  const R = 0.98 * pc.s;
  const flap = Math.sin(g.wing);
  const pulse = g.flapPulse;
  const pitch = g.pitch;
  faces.push({
    depth: pc.z - 0.45,
    draw: (ctx: CanvasRenderingContext2D) => {
      ctx.save();
      ctx.translate(pc.x, pc.y);
      ctx.rotate(-pitch * 0.85);
      const ink = "#18121e";

      // motion trail behind (to the left)
      const trailBoost = 0.55 + pulse * 0.7 + (g.phase === "playing" ? 0.25 : 0.1);
      for (let i = 0; i < 5; i++) {
        const yy = (-0.55 + i * 0.32) * R;
        const len = (1.6 + (i % 2) * 0.7 + pulse * 1.1) * R;
        const x0 = -0.85 * R;
        const grad = ctx.createLinearGradient(x0 - len, yy, x0, yy);
        grad.addColorStop(0, "rgba(255,255,255,0)");
        grad.addColorStop(1, "rgba(236,242,248," + (0.55 * trailBoost).toFixed(3) + ")");
        ctx.strokeStyle = grad;
        ctx.lineWidth = Math.max(2, R * (0.16 - i * 0.015));
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(x0 - len, yy + R * 0.18);
        ctx.quadraticCurveTo(x0 - len * 0.45, yy - R * 0.05, x0, yy);
        ctx.stroke();
      }

      const drawWing = (side: number): void => {
        const beat = flap * 0.72 + pulse * 0.35;
        ctx.save();
        ctx.translate(side * 0.72 * R, 0.08 * R);
        ctx.rotate(side * (0.15 - beat * 0.85));
        ctx.beginPath();
        ctx.moveTo(0, 0.05 * R);
        ctx.quadraticCurveTo(side * 0.55 * R, -0.55 * R, side * 1.35 * R, -0.72 * R);
        ctx.quadraticCurveTo(side * 1.15 * R, -0.28 * R, side * 1.55 * R, -0.18 * R);
        ctx.quadraticCurveTo(side * 1.22 * R, 0.02 * R, side * 1.48 * R, 0.22 * R);
        ctx.quadraticCurveTo(side * 1.05 * R, 0.28 * R, side * 1.22 * R, 0.52 * R);
        ctx.quadraticCurveTo(side * 0.62 * R, 0.42 * R, 0, 0.28 * R);
        ctx.closePath();
        const wing = ctx.createLinearGradient(0, -0.7 * R, side * 1.2 * R, 0.45 * R);
        wing.addColorStop(0, "#ff6a70");
        wing.addColorStop(0.4, "#e12638");
        wing.addColorStop(1, "#8d1222");
        ctx.fillStyle = wing;
        ctx.fill();
        ctx.strokeStyle = ink;
        ctx.lineWidth = Math.max(2.2, R * 0.09);
        ctx.lineJoin = "round";
        ctx.stroke();
        ctx.strokeStyle = "rgba(255,255,255,0.5)";
        ctx.lineWidth = Math.max(1.2, R * 0.045);
        ctx.beginPath();
        ctx.moveTo(side * 0.22 * R, -0.08 * R);
        ctx.quadraticCurveTo(side * 0.7 * R, -0.42 * R, side * 1.15 * R, -0.48 * R);
        ctx.stroke();
        ctx.strokeStyle = "rgba(24,18,30,0.55)";
        ctx.lineWidth = Math.max(1, R * 0.035);
        ctx.beginPath();
        ctx.moveTo(side * 0.35 * R, 0.02 * R);
        ctx.quadraticCurveTo(side * 0.85 * R, -0.08 * R, side * 1.28 * R, 0.02 * R);
        ctx.stroke();
        ctx.restore();
      };
      drawWing(-1);
      drawWing(1);

      // oversized head
      ctx.save();
      ctx.beginPath();
      ctx.arc(0, 0, R, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(tex, -R, -R, R * 2, R * 2);
      const shade = ctx.createRadialGradient(-0.34 * R, -0.4 * R, R * 0.1, 0.08 * R, 0.12 * R, R * 1.15);
      shade.addColorStop(0, "rgba(255,255,255,0.28)");
      shade.addColorStop(0.45, "rgba(255,255,255,0)");
      shade.addColorStop(0.82, "rgba(24, 18, 30, 0.16)");
      shade.addColorStop(1, "rgba(24, 18, 30, 0.42)");
      ctx.fillStyle = shade;
      ctx.fillRect(-R, -R, R * 2, R * 2);
      ctx.restore();

      ctx.beginPath();
      ctx.arc(0, 0, R, 0, Math.PI * 2);
      ctx.strokeStyle = ink;
      ctx.lineWidth = Math.max(2.5, R * 0.11);
      ctx.stroke();

      // rim highlight
      ctx.beginPath();
      ctx.arc(-0.08 * R, -0.06 * R, R * 0.86, Math.PI * 1.05, Math.PI * 1.55);
      ctx.strokeStyle = "rgba(255,255,255,0.45)";
      ctx.lineWidth = Math.max(1.5, R * 0.06);
      ctx.stroke();

      ctx.restore();
    },
  });
}

function addBird(faces: Face[], cam: Cam, w: number, h: number, focal: number, g: Game): void {
  if (g.face) {
    addHeadBall(faces, cam, w, h, focal, g);
    return;
  }
  const origin: Vec3 = [BIRD_X, g.birdY, 0];
  const flap = Math.sin(g.wing) * (0.55 + g.flapPulse * 0.45);
  addEllipsoid(faces, cam, w, h, focal, origin, [0.74, 0.62, 0.56], g.pitch, [246, 196, 48], 7, 12, 0, 0);
  const wingL = rotPitch([-0.05, 0.02, -0.42], g.pitch);
  const wingR = rotPitch([-0.05, 0.02, 0.42], g.pitch);
  addEllipsoid(
    faces,
    cam,
    w,
    h,
    focal,
    [origin[0] + wingL[0], origin[1] + wingL[1], origin[2] + wingL[2]],
    [0.34, 0.1, 0.42],
    g.pitch,
    [232, 140, 36],
    4,
    8,
    flap,
    -1,
  );
  addEllipsoid(
    faces,
    cam,
    w,
    h,
    focal,
    [origin[0] + wingR[0], origin[1] + wingR[1], origin[2] + wingR[2]],
    [0.34, 0.1, 0.42],
    g.pitch,
    [214, 118, 28],
    4,
    8,
    -flap,
    1,
  );
  const beak = rotPitch([0.62, -0.02, 0], g.pitch);
  addEllipsoid(
    faces,
    cam,
    w,
    h,
    focal,
    [origin[0] + beak[0], origin[1] + beak[1], origin[2] + beak[2]],
    [0.28, 0.12, 0.14],
    g.pitch,
    [232, 92, 42],
    4,
    7,
    0,
    0,
  );
  const tail = rotPitch([-0.58, 0.06, 0], g.pitch);
  addEllipsoid(
    faces,
    cam,
    w,
    h,
    focal,
    [origin[0] + tail[0], origin[1] + tail[1], origin[2] + tail[2]],
    [0.26, 0.16, 0.12],
    g.pitch,
    [214, 122, 32],
    4,
    6,
    0,
    0,
  );
  const eyeN = rotPitch([0.28, 0.16, -0.32], g.pitch);
  const eyeF = rotPitch([0.28, 0.16, 0.32], g.pitch);
  addEllipsoid(faces, cam, w, h, focal, [origin[0] + eyeN[0], origin[1] + eyeN[1], origin[2] + eyeN[2]], [0.16, 0.16, 0.12], g.pitch, [250, 250, 246], 4, 6, 0, 0);
  addEllipsoid(faces, cam, w, h, focal, [origin[0] + eyeF[0], origin[1] + eyeF[1], origin[2] + eyeF[2]], [0.16, 0.16, 0.12], g.pitch, [250, 250, 246], 4, 6, 0, 0);
  const pupN = rotPitch([0.36, 0.16, -0.4], g.pitch);
  const pupF = rotPitch([0.36, 0.16, 0.4], g.pitch);
  addEllipsoid(faces, cam, w, h, focal, [origin[0] + pupN[0], origin[1] + pupN[1], origin[2] + pupN[2]], [0.07, 0.08, 0.06], g.pitch, [28, 28, 32], 3, 5, 0, 0);
  addEllipsoid(faces, cam, w, h, focal, [origin[0] + pupF[0], origin[1] + pupF[1], origin[2] + pupF[2]], [0.07, 0.08, 0.06], g.pitch, [28, 28, 32], 3, 5, 0, 0);
}

function drawGround(ctx: CanvasRenderingContext2D, cam: Cam, w: number, h: number, focal: number, scroll: number): void {
  const faces: Face[] = [];
  const z0 = -6.5;
  const z1 = 8.5;
  const tile = 1.35;
  const xStart = -14;
  const xEnd = 20;
  const off = ((scroll % tile) + tile) % tile;
  for (let x = xStart - tile; x < xEnd; x += tile) {
    const xa = x - off;
    const xb = xa + tile;
    for (let z = z0; z < z1; z += tile) {
      const zb = z + tile;
      const ix = Math.round((xa + scroll) / tile);
      const iz = Math.round(z / tile);
      const alt = (ix + iz) % 2 === 0;
      const base: [number, number, number] = alt ? [92, 176, 72] : [74, 154, 62];
      const n: Vec3 = [0, 1, 0];
      const mid: Vec3 = [(xa + xb) * 0.5, 0, (z + zb) * 0.5];
      const toCam = norm3([cam.pos[0] - mid[0], cam.pos[1] - mid[1], cam.pos[2] - mid[2]]);
      const pm = project(cam, mid, w, h, focal);
      const depth = pm ? pm.z : 20;
      const color = litColor(base, n, toCam, depth, 0.62);
      addQuad(faces, cam, w, h, focal, [xa, 0, z], [xb, 0, z], [xb, 0, zb], [xa, 0, zb], color);
    }
  }
  const dirt: [number, number, number] = [150, 104, 58];
  const front = litColor(dirt, [0, 0, -1], [0, 0.2, -1], 16, 0.55);
  addQuad(faces, cam, w, h, focal, [xStart, -0.7, z0], [xEnd, -0.7, z0], [xEnd, 0, z0], [xStart, 0, z0], front);
  faces.sort((a: Face, b: Face) => b.depth - a.depth);
  for (const f of faces) f.draw(ctx);
}

function drawShadow(ctx: CanvasRenderingContext2D, cam: Cam, w: number, h: number, focal: number, g: Game): void {
  const height = clamp(g.birdY / CEILING, 0, 1);
  const radius = 0.72 * (1.05 - height * 0.55);
  const alpha = 0.34 * (1 - height * 0.7);
  const pts: Proj[] = [];
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2;
    const p = project(cam, [BIRD_X + Math.cos(a) * radius * 1.15, 0.03, Math.sin(a) * radius], w, h, focal);
    if (!p) return;
    pts.push(p);
  }
  ctx.save();
  ctx.globalAlpha = alpha;
  poly(ctx, pts, "#102010");
  ctx.restore();
}

function drawMountains(ctx: CanvasRenderingContext2D, cam: Cam, w: number, h: number, focal: number, mountains: Mountain[]): void {
  const faces: Face[] = [];
  for (const m of mountains) {
    const baseZ = m.z;
    const peak: Vec3 = [m.x, m.h, baseZ];
    const left: Vec3 = [m.x - m.w * 0.5, 0, baseZ - 1.2];
    const right: Vec3 = [m.x + m.w * 0.5, 0, baseZ - 1.2];
    const back: Vec3 = [m.x, 0.1, baseZ + 1.6];
    const colA: [number, number, number] = m.shade ? [78, 122, 108] : [96, 138, 118];
    const colB: [number, number, number] = m.shade ? [62, 104, 96] : [80, 120, 108];
    const tris: Array<[Vec3, Vec3, Vec3, [number, number, number]]> = [
      [left, right, peak, colA],
      [right, back, peak, colB],
      [back, left, peak, colA],
    ];
    for (const tri of tris) {
      const pa = project(cam, tri[0], w, h, focal);
      const pb = project(cam, tri[1], w, h, focal);
      const pc = project(cam, tri[2], w, h, focal);
      if (!pa || !pb || !pc) continue;
      const depth = (pa.z + pb.z + pc.z) / 3;
      const e1: Vec3 = [tri[1][0] - tri[0][0], tri[1][1] - tri[0][1], tri[1][2] - tri[0][2]];
      const e2: Vec3 = [tri[2][0] - tri[0][0], tri[2][1] - tri[0][1], tri[2][2] - tri[0][2]];
      let n = norm3(cross3(e1, e2));
      if (n[1] < 0) n = [-n[0], -n[1], -n[2]];
      const color = litColor(tri[3], n, [0.2, 0.4, -0.8], depth, 0.55);
      faces.push({
        depth,
        draw: (c: CanvasRenderingContext2D) => poly(c, [pa, pb, pc], color, color),
      });
    }
  }
  faces.sort((a: Face, b: Face) => b.depth - a.depth);
  for (const f of faces) f.draw(ctx);
}

function drawClouds(ctx: CanvasRenderingContext2D, cam: Cam, w: number, h: number, focal: number, clouds: Cloud[]): void {
  const sorted = clouds.slice().sort((a: Cloud, b: Cloud) => b.z - a.z);
  for (const c of sorted) {
    const blobs: Array<[number, number, number]> = [
      [0, 0, 1],
      [0.7, 0.12, 0.72],
      [-0.65, 0.08, 0.68],
      [0.15, 0.38, 0.62],
    ];
    for (const b of blobs) {
      const p = project(cam, [c.x + b[0] * c.s, c.y + b[1] * c.s, c.z], w, h, focal);
      if (!p) continue;
      const rx = 0.85 * c.s * b[2] * p.s;
      const ry = 0.48 * c.s * b[2] * p.s;
      const fog = fogAmount(p.z);
      ctx.fillStyle = "rgba(255,255,255," + (0.88 - fog * 0.4).toFixed(3) + ")";
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "rgba(214,232,242," + (0.35 - fog * 0.15).toFixed(3) + ")";
      ctx.beginPath();
      ctx.ellipse(p.x + rx * 0.15, p.y + ry * 0.28, rx * 0.7, ry * 0.45, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function drawParticles(faces: Face[], cam: Cam, w: number, h: number, focal: number, particles: Particle[]): void {
  for (const p of particles) {
    const pr = project(cam, [p.x, p.y, p.z], w, h, focal);
    if (!pr) continue;
    const rad = Math.max(1.2, p.size * pr.s * (p.life / p.max));
    const alpha = clamp(p.life / p.max, 0, 1);
    faces.push({
      depth: pr.z,
      draw: (ctx: CanvasRenderingContext2D) => {
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(pr.x, pr.y, rad, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      },
    });
  }
}

export function render(ctx: CanvasRenderingContext2D, g: Game, w: number, h: number): void {
  const cam = blendCam(g.viewBlend, g.intro);
  const focal = Math.min(h * 1.05, w * 1.7);
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, "#4aa3e0");
  sky.addColorStop(0.45, "#8fd0f0");
  sky.addColorStop(1, "#d7f1c8");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  const sun = project(cam, [-6, 11.2, 16], w, h, focal);
  if (sun) {
    const grd = ctx.createRadialGradient(sun.x, sun.y, 4, sun.x, sun.y, 70);
    grd.addColorStop(0, "rgba(255,244,190,0.95)");
    grd.addColorStop(1, "rgba(255,220,120,0)");
    ctx.fillStyle = grd;
    ctx.beginPath();
    ctx.arc(sun.x, sun.y, 70, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.save();
  if (g.shake > 0) {
    const mag = g.shake * g.shake * 14;
    ctx.translate((Math.random() - 0.5) * mag, (Math.random() - 0.5) * mag);
  }

  drawMountains(ctx, cam, w, h, focal, g.mountains);
  drawClouds(ctx, cam, w, h, focal, g.clouds);
  drawGround(ctx, cam, w, h, focal, g.scroll);
  drawShadow(ctx, cam, w, h, focal, g);

  const faces: Face[] = [];
  const gap = DIFF[g.difficulty].gap;
  for (const p of g.pipes) addPipe(faces, cam, w, h, focal, p, gap);
  addBird(faces, cam, w, h, focal, g);
  drawParticles(faces, cam, w, h, focal, g.particles);
  faces.sort((a: Face, b: Face) => b.depth - a.depth);
  for (const f of faces) f.draw(ctx);
  ctx.restore();
}


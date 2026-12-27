import { useEffect, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent, ChangeEvent, MouseEvent as ReactMouseEvent } from "react";
import {
  ensureAudio,
  flap,
  freshGame,
  loadBest,
  playClip,
  render,
  resetRound,
  update,
  type Difficulty,
  type Game,
  type Phase,
  type SoundClip,
  type ViewMode,
} from "./game";
import {
  blobToDataUrl,
  DEATH_SOUND_KEY,
  deleteBlob,
  FACE_KEY,
  FLAP_SOUND_KEY,
  loadBlob,
  loadSettings,
  saveBlob,
  saveSettings,
} from "./storage";
import { theme } from "./theme";

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const gameRef = useRef<Game | null>(null);
  const selfieSrc = useRef<CanvasImageSource | null>(null);
  const faceRef = useRef<HTMLCanvasElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recTimer = useRef<number | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const settingsRef = useRef(loadSettings());

  const initial = settingsRef.current;
  const [phase, setPhase] = useState<Phase>("ready");
  const [score, setScore] = useState<number>(0);
  const [best, setBest] = useState<number>(0);
  const [view, setView] = useState<ViewMode>(initial.view);
  const [difficulty, setDifficulty] = useState<Difficulty>(initial.difficulty);
  const [muted, setMuted] = useState<boolean>(initial.muted);
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [facePreview, setFacePreview] = useState<string>("");
  const [faceStatus, setFaceStatus] = useState<string>("");
  const [faceZoom, setFaceZoom] = useState<number>(initial.faceZoom);
  const [faceShift, setFaceShift] = useState<number>(initial.faceShift);
  const faceShiftRef = useRef<number>(initial.faceShift);
  const faceZoomRef = useRef<number>(initial.faceZoom);
  const [recording, setRecording] = useState<"flap" | "death" | null>(null);
  const [micError, setMicError] = useState<string>("");
  const [hasFlapSound, setHasFlapSound] = useState<boolean>(false);
  const [hasDeathSound, setHasDeathSound] = useState<boolean>(false);

  const persistSettings = (patch: Partial<typeof initial>): void => {
    settingsRef.current = { ...settingsRef.current, ...patch };
    saveSettings(settingsRef.current);
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const saved = settingsRef.current;
    const g = freshGame(loadBest(), saved.view, saved.difficulty, saved.muted);
    resetRound(g);
    gameRef.current = g;
    setBest(g.best);

    let cancelled = false;
    const restoreAssets = async (): Promise<void> => {
      const faceBlob = await loadBlob(FACE_KEY);
      if (!cancelled && faceBlob) {
        try {
          const dataUrl = await blobToDataUrl(faceBlob);
          await new Promise<void>((resolve, reject) => {
            const img = new Image();
            img.onload = () => {
              selfieSrc.current = img;
              applyFace(faceZoomRef.current, faceShiftRef.current, false);
              setFaceStatus("Yüz yüklendi ✓");
              resolve();
            };
            img.onerror = () => reject(new Error("yüz"));
            img.src = dataUrl;
          });
        } catch {
          /* ignore corrupt selfie */
        }
      }
      const flapBlob = await loadBlob(FLAP_SOUND_KEY);
      if (!cancelled && flapBlob) {
        await applyClip("flap", flapBlob, false);
      }
      const deathBlob = await loadBlob(DEATH_SOUND_KEY);
      if (!cancelled && deathBlob) {
        await applyClip("death", deathBlob, false);
      }
    };
    void restoreAssets();

    let raf = 0;
    let last = performance.now();
    let cssW = 1;
    let cssH = 1;

    const resize = (): void => {
      const rect = wrap.getBoundingClientRect();
      cssW = Math.max(1, rect.width);
      cssH = Math.max(1, rect.height);
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      canvas.width = Math.max(1, Math.floor(cssW * dpr));
      canvas.height = Math.max(1, Math.floor(cssH * dpr));
      canvas.style.width = cssW + "px";
      canvas.style.height = cssH + "px";
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(() => resize());
    ro.observe(wrap);

    const syncHud = (): void => {
      const key = g.phase + "|" + g.score + "|" + g.best;
      if (key === g.lastHud) return;
      g.lastHud = key;
      setPhase(g.phase);
      setScore(g.score);
      setBest(g.best);
    };

    const loop = (now: number): void => {
      const dt = Math.min(0.033, Math.max(0, (now - last) / 1000));
      last = now;
      update(g, dt);
      g.face = faceRef.current;
      render(ctx, g, cssW, cssH);
      syncHud();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    const onKey = (e: KeyboardEvent): void => {
      if (e.code === "Space" || e.code === "ArrowUp" || e.key === "w" || e.key === "W" || e.key === " ") {
        e.preventDefault();
        if (e.repeat) return;
        if (g.settingsOpen) return;
        ensureAudio(g);
        flap(g);
      }
    };
    window.addEventListener("keydown", onKey, { passive: false });

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener("keydown", onKey);
      try {
        if (g.audio) void g.audio.close();
      } catch {
        /* ignore */
      }
    };
  }, []);

  const onPointer = (e: ReactPointerEvent<HTMLCanvasElement>): void => {
    e.preventDefault();
    const g = gameRef.current;
    if (!g || g.settingsOpen) return;
    ensureAudio(g);
    flap(g);
  };

  const openSettings = (e: ReactMouseEvent<HTMLButtonElement>): void => {
    e.stopPropagation();
    e.preventDefault();
    const g = gameRef.current;
    if (g) g.settingsOpen = true;
    setSettingsOpen(true);
  };

  const closeSettings = (): void => {
    const g = gameRef.current;
    if (g) g.settingsOpen = false;
    setSettingsOpen(false);
    stopRecording();
  };

  const stopTracks = (): void => {
    const stream = streamRef.current;
    if (!stream) return;
    stream.getTracks().forEach((t: MediaStreamTrack) => t.stop());
    streamRef.current = null;
  };

  const stopRecording = (): void => {
    if (recTimer.current !== null) {
      window.clearTimeout(recTimer.current);
      recTimer.current = null;
    }
    const rec = recorderRef.current;
    if (rec && rec.state !== "inactive") {
      try {
        rec.stop();
      } catch {
        /* ignore */
      }
    }
  };

  const applyClip = async (kind: "flap" | "death", blob: Blob, persist = true): Promise<void> => {
    const g = gameRef.current;
    if (!g) return;
    const clip: SoundClip = kind === "flap" ? g.flapClip : g.deathClip;
    if (clip.url) {
      try {
        URL.revokeObjectURL(clip.url);
      } catch {
        /* ignore */
      }
    }
    clip.buffer = null;
    clip.url = URL.createObjectURL(blob);
    try {
      ensureAudio(g);
      if (g.audio) {
        const data = await blob.arrayBuffer();
        clip.buffer = await g.audio.decodeAudioData(data.slice(0));
      }
    } catch {
      clip.buffer = null;
    }
    if (kind === "flap") setHasFlapSound(true);
    else setHasDeathSound(true);
    if (persist) {
      void saveBlob(kind === "flap" ? FLAP_SOUND_KEY : DEATH_SOUND_KEY, blob);
    }
  };

  const startRecording = async (kind: "flap" | "death"): Promise<void> => {
    setMicError("");
    if (recording) {
      stopRecording();
      return;
    }
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setMicError("Mikrofon izni alınamadı; ses dosyası yükleyebilirsin.");
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const rec = new MediaRecorder(stream);
      recorderRef.current = rec;
      chunksRef.current = [];
      rec.ondataavailable = (e: BlobEvent) => {
        if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
      };
      rec.onstop = () => {
        const type = rec.mimeType || "audio/webm";
        const blob = new Blob(chunksRef.current, { type });
        stopTracks();
        recorderRef.current = null;
        setRecording(null);
        if (blob.size > 0) void applyClip(kind, blob);
      };
      rec.start();
      setRecording(kind);
      const limit = kind === "flap" ? 3000 : 4000;
      recTimer.current = window.setTimeout(() => stopRecording(), limit);
    } catch {
      stopTracks();
      setRecording(null);
      setMicError("Mikrofon izni alınamadı; ses dosyası yükleyebilirsin.");
    }
  };

  const previewClip = (kind: "flap" | "death"): void => {
    const g = gameRef.current;
    if (!g) return;
    const wasMuted = g.muted;
    g.muted = false;
    playClip(g, kind === "flap" ? g.flapClip : g.deathClip);
    g.muted = wasMuted;
  };

  const resetClip = (kind: "flap" | "death"): void => {
    const g = gameRef.current;
    if (!g) return;
    const clip = kind === "flap" ? g.flapClip : g.deathClip;
    if (clip.url) {
      try {
        URL.revokeObjectURL(clip.url);
      } catch {
        /* ignore */
      }
    }
    clip.buffer = null;
    clip.url = null;
    if (kind === "flap") setHasFlapSound(false);
    else setHasDeathSound(false);
    void deleteBlob(kind === "flap" ? FLAP_SOUND_KEY : DEATH_SOUND_KEY);
  };

  const onAudioFile = (kind: "flap" | "death", e: ChangeEvent<HTMLInputElement>): void => {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!file) return;
    void applyClip(kind, file);
  };

  const cropFace = (img: CanvasImageSource, zoom: number, shift: number): HTMLCanvasElement => {
    const size = 512;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const c = canvas.getContext("2d");
    const sized = img as { naturalWidth?: number; naturalHeight?: number; width?: number; height?: number };
    const iw = sized.naturalWidth || Number(sized.width) || 1;
    const ih = sized.naturalHeight || Number(sized.height) || 1;
    const minSide = Math.min(iw, ih);
    const crop = minSide / Math.max(1, zoom);
    const sx = (iw - crop) / 2;
    const sy = Math.max(0, Math.min(ih - crop, (ih - crop) * (0.16 + shift * 0.5)));
    if (c) {
      c.drawImage(img, sx, sy, crop, crop, 0, 0, size, size);
    }
    return canvas;
  };

  const applyFace = (zoom: number, shift: number, persist = true): void => {
    const img = selfieSrc.current;
    const g = gameRef.current;
    if (!img || !g) return;
    const cropped = cropFace(img, zoom, shift);
    faceRef.current = cropped;
    g.face = cropped;
    setFacePreview(cropped.toDataURL("image/png"));
    persistSettings({ faceZoom: zoom, faceShift: shift });
    if (persist) {
      cropped.toBlob((blob) => {
        if (blob) void saveBlob(FACE_KEY, blob);
      }, "image/png");
    }
  };

  const finishFace = (source: CanvasImageSource, zoom: number): void => {
    selfieSrc.current = source;
    applyFace(zoom, faceShiftRef.current);
    if (!faceRef.current) {
      setFaceStatus("Görüntü işlenemedi.");
      return;
    }
    setFaceStatus("Yüz yüklendi ✓");
  };

  const decodeDataUrl = (dataUrl: string, file: File, zoom: number): void => {
    const img = new Image();
    img.onload = () => {
      try {
        finishFace(img, zoom);
      } catch {
        setFaceStatus("Görüntü işlenemedi.");
      }
    };
    img.onerror = () => {
      const bitmapFn = (globalThis as unknown as { createImageBitmap?: (src: Blob) => Promise<ImageBitmap> }).createImageBitmap;
      if (!bitmapFn) {
        setFaceStatus("Bu görüntü biçimi açılamadı. JPG veya PNG dene.");
        return;
      }
      bitmapFn(file).then(
        (bmp: ImageBitmap) => {
          try {
            finishFace(bmp, zoom);
          } catch {
            setFaceStatus("Görüntü işlenemedi.");
          }
        },
        () => setFaceStatus("Bu görüntü biçimi açılamadı. JPG veya PNG dene."),
      );
    };
    img.src = dataUrl;
  };

  const onSelfie = (e: ChangeEvent<HTMLInputElement>): void => {
    const input = e.currentTarget;
    const file = input.files && input.files[0];
    input.value = "";
    if (!file) return;
    setFaceStatus("Yükleniyor...");
    const reader = new FileReader();
    reader.onerror = () => setFaceStatus("Dosya okunamadı.");
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== "string" || result.length < 32) {
        setFaceStatus("Dosya okunamadı.");
        return;
      }
      decodeDataUrl(result, file, faceZoom);
    };
    try {
      reader.readAsDataURL(file);
    } catch {
      setFaceStatus("Dosya okunamadı.");
    }
  };

  const onZoom = (e: ChangeEvent<HTMLInputElement>): void => {
    const z = Number(e.target.value);
    setFaceZoom(z);
    faceZoomRef.current = z;
    applyFace(z, faceShiftRef.current);
  };

  const onShift = (e: ChangeEvent<HTMLInputElement>): void => {
    const s = Number(e.target.value);
    setFaceShift(s);
    faceShiftRef.current = s;
    applyFace(faceZoomRef.current, s);
  };

  const resetFace = (): void => {
    selfieSrc.current = null;
    faceRef.current = null;
    const g = gameRef.current;
    if (g) g.face = null;
    setFacePreview("");
    setFaceStatus("");
    setFaceZoom(1);
    setFaceShift(0);
    faceShiftRef.current = 0;
    faceZoomRef.current = 1;
    persistSettings({ faceZoom: 1, faceShift: 0 });
    void deleteBlob(FACE_KEY);
  };

  const setViewMode = (mode: ViewMode): void => {
    setView(mode);
    persistSettings({ view: mode });
    const g = gameRef.current;
    if (g) g.view = mode;
  };
  const setDiff = (d: Difficulty): void => {
    setDifficulty(d);
    persistSettings({ difficulty: d });
    const g = gameRef.current;
    if (!g) return;
    g.difficulty = d;
    if (g.phase !== "playing") resetRound(g);
  };
  const toggleMute = (): void => {
    setMuted((m: boolean) => {
      const next = !m;
      persistSettings({ muted: next });
      const g = gameRef.current;
      if (g) g.muted = next;
      return next;
    });
  };
  const restart = (e: ReactMouseEvent<HTMLButtonElement>): void => {
    e.stopPropagation();
    const g = gameRef.current;
    if (!g) return;
    if (g.phase === "over" && performance.now() - g.overAt < 350) return;
    resetRound(g);
  };

  const chip = (active: boolean): CSSProperties => ({
    border: "1px solid " + (active ? theme.border.strong : theme.border.default),
    background: active ? theme.fill.primary : theme.fill.secondary,
    color: active ? theme.text.onPrimary : theme.text.primary,
    borderRadius: 999,
    padding: "7px 12px",
    fontSize: 13,
    fontFamily: theme.font.family,
    cursor: "pointer",
    lineHeight: 1.2,
  });

  const smallBtn: CSSProperties = {
    border: "1px solid " + theme.border.default,
    background: theme.fill.secondary,
    color: theme.text.primary,
    borderRadius: 999,
    padding: "6px 10px",
    fontSize: 13,
    fontFamily: theme.font.family,
    cursor: "pointer",
  };

  const showGear = phase !== "playing" && !settingsOpen;

  const soundBlock = (kind: "flap" | "death", title: string, has: boolean) => (
    <div style={{ marginTop: 14 }}>
      <div style={{ fontWeight: 600, marginBottom: 8 }}>{title}</div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        <button
          type="button"
          style={chip(recording === kind)}
          onClick={(e: ReactMouseEvent<HTMLButtonElement>) => {
            e.stopPropagation();
            if (recording === kind) stopRecording();
            else void startRecording(kind);
          }}
        >
          {recording === kind ? "Durdur" : "Kaydet"}
        </button>
        <button type="button" style={smallBtn} onClick={() => previewClip(kind)} disabled={!has}>
          Dinle
        </button>
        <button type="button" style={smallBtn} onClick={() => resetClip(kind)}>
          Sıfırla
        </button>
        <label style={{ ...smallBtn, display: "inline-block", position: "relative", overflow: "hidden" }}>
          Dosya Seç
          <input
            type="file"
            accept="audio/*"
            onChange={(e: ChangeEvent<HTMLInputElement>) => onAudioFile(kind, e)}
            style={{ position: "absolute", inset: 0, opacity: 0, width: "100%", height: "100%", cursor: "pointer", fontSize: 16 }}
          />
        </label>
        {recording === kind ? (
          <span style={{ color: theme.text.danger, fontSize: 13 }}>● Kayıt</span>
        ) : null}
        {has ? <span style={{ color: theme.text.secondary, fontSize: 12 }}>Kayıtlı</span> : null}
      </div>
    </div>
  );

  return (
    <div
      style={{
        width: "100%",
        height: "100dvh",
        minHeight: "100dvh",
        position: "relative",
        background: theme.bg.base,
        color: theme.text.primary,
        fontFamily: theme.font.family,
        overflow: "hidden",
        paddingTop: "env(safe-area-inset-top)",
        paddingRight: "env(safe-area-inset-right)",
        paddingBottom: "env(safe-area-inset-bottom)",
        paddingLeft: "env(safe-area-inset-left)",
      }}
    >
      <div ref={wrapRef} style={{ position: "absolute", inset: 0 }}>
        <canvas
          ref={canvasRef}
          onPointerDown={onPointer}
          style={{ display: "block", width: "100%", height: "100%", touchAction: "none", cursor: "pointer" }}
        />
      </div>

      {showGear ? (
        <button
          type="button"
          aria-label="Ayarlar"
          onPointerDown={(e: ReactPointerEvent<HTMLButtonElement>) => e.stopPropagation()}
          onClick={openSettings}
          style={{
            position: "absolute",
            top: "calc(14px + env(safe-area-inset-top))",
            right: "calc(14px + env(safe-area-inset-right))",
            width: 46,
            height: 46,
            borderRadius: 999,
            border: "1px solid " + theme.border.default,
            background: theme.bg.elevated,
            color: theme.text.primary,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            cursor: "pointer",
            boxShadow: "0 2px 10px rgba(0,0,0,0.12)",
            zIndex: 4,
          }}
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M12 8.6a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8Z"
              stroke="currentColor"
              strokeWidth="1.7"
            />
            <path
              d="M19.4 13.1c.04-.36.06-.73.06-1.1s-.02-.74-.06-1.1l2.02-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.6-.22l-2.38.96a8.2 8.2 0 0 0-1.9-1.1l-.36-2.54A.5.5 0 0 0 13.9 2h-3.8a.5.5 0 0 0-.5.42l-.36 2.54c-.68.28-1.32.64-1.9 1.1l-2.38-.96a.5.5 0 0 0-.6.22L2.44 8.64a.5.5 0 0 0 .12.64L4.58 10.9c-.04.36-.06.73-.06 1.1s.02.74.06 1.1L2.56 14.68a.5.5 0 0 0-.12.64l1.92 3.32c.13.22.39.31.6.22l2.38-.96c.58.46 1.22.82 1.9 1.1l.36 2.54c.05.24.26.42.5.42h3.8c.24 0 .45-.18.5-.42l.36-2.54c.68-.28 1.32-.64 1.9-1.1l2.38.96c.22.09.47 0 .6-.22l1.92-3.32a.5.5 0 0 0-.12-.64L19.4 13.1Z"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      ) : null}

      {phase === "ready" && !settingsOpen ? (
        <div
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: "calc(12% + env(safe-area-inset-bottom))",
            textAlign: "center",
            pointerEvents: "none",
            color: "#16324a",
            textShadow: "0 1px 0 rgba(255,255,255,0.75)",
            fontFamily: theme.font.family,
            zIndex: 2,
          }}
        >
          <div style={{ fontSize: 28, fontWeight: 700, letterSpacing: 0.2 }}>Başlamak İçin Ekrana Dokun</div>
        </div>
      ) : null}

      {phase === "playing" ? (
        <div
          style={{
            position: "absolute",
            top: "calc(16px + env(safe-area-inset-top))",
            left: 0,
            right: 0,
            textAlign: "center",
            pointerEvents: "none",
            color: "#16324a",
            fontFamily: theme.font.family,
            fontWeight: 700,
            fontSize: 32,
            textShadow: "0 1px 0 rgba(255,255,255,0.75)",
          }}
        >
          {score}
        </div>
      ) : null}

      {phase === "over" && !settingsOpen ? (
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: "rgba(8, 20, 32, 0.28)",
            pointerEvents: "none",
            zIndex: 3,
            paddingTop: "env(safe-area-inset-top)",
            paddingBottom: "env(safe-area-inset-bottom)",
          }}
        >
          <div
            style={{
              pointerEvents: "auto",
              background: theme.bg.elevated,
              color: theme.text.primary,
              border: "1px solid " + theme.border.default,
              borderRadius: 16,
              padding: "18px 22px",
              minWidth: 220,
              textAlign: "center",
              fontFamily: theme.font.family,
            }}
            onPointerDown={(e: ReactPointerEvent<HTMLDivElement>) => e.stopPropagation()}
          >
            <div style={{ fontSize: 26, fontWeight: 700 }}>Oyun Bitti</div>
            <div style={{ marginTop: 8, color: theme.text.secondary }}>Skor {score}</div>
            <div style={{ color: theme.text.secondary }}>En İyi {best}</div>
            <button
              type="button"
              onClick={restart}
              style={{
                marginTop: 14,
                border: "1px solid " + theme.border.strong,
                background: theme.fill.primary,
                color: theme.text.onPrimary,
                borderRadius: 999,
                padding: "8px 16px",
                fontSize: 15,
                cursor: "pointer",
                fontFamily: theme.font.family,
              }}
            >
              Tekrar Oyna
            </button>
          </div>
        </div>
      ) : null}

      {settingsOpen ? (
        <div
          style={{
            position: "absolute",
            inset: 0,
            background: "rgba(8, 16, 24, 0.42)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 6,
            paddingTop: "calc(16px + env(safe-area-inset-top))",
            paddingRight: "calc(16px + env(safe-area-inset-right))",
            paddingBottom: "calc(16px + env(safe-area-inset-bottom))",
            paddingLeft: "calc(16px + env(safe-area-inset-left))",
          }}
          onPointerDown={(e: ReactPointerEvent<HTMLDivElement>) => {
            e.stopPropagation();
            if (e.target === e.currentTarget) closeSettings();
          }}
          onClick={(e: ReactMouseEvent<HTMLDivElement>) => e.stopPropagation()}
        >
          <div
            style={{
              width: "min(440px, 100%)",
              maxHeight: "90%",
              overflow: "auto",
              background: theme.bg.elevated,
              color: theme.text.primary,
              border: "1px solid " + theme.border.default,
              borderRadius: 18,
              padding: "18px 18px 16px",
              fontFamily: theme.font.family,
            }}
            onPointerDown={(e: ReactPointerEvent<HTMLDivElement>) => e.stopPropagation()}
            onClick={(e: ReactMouseEvent<HTMLDivElement>) => e.stopPropagation()}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div style={{ fontSize: 22, fontWeight: 700 }}>Ayarlar</div>
              <button type="button" style={smallBtn} onClick={closeSettings}>
                Kapat
              </button>
            </div>

            <div style={{ marginTop: 16, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
              <div style={{ fontWeight: 600 }}>Ses Açma / Kapama</div>
              <button type="button" style={chip(!muted)} onClick={toggleMute}>
                {muted ? "Ses Kapalı" : "Ses Açık"}
              </button>
            </div>

            <div style={{ marginTop: 16 }}>
              <div style={{ fontWeight: 600, marginBottom: 8 }}>3D Kafa (Selfie Yükle)</div>
              <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
                <div
                  style={{
                    width: 64,
                    height: 64,
                    borderRadius: 999,
                    overflow: "hidden",
                    border: "1px solid " + theme.border.default,
                    background: theme.fill.secondary,
                    flex: "0 0 auto",
                  }}
                >
                  {facePreview ? (
                    <img src={facePreview} alt="Selfie önizleme" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                  ) : null}
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  <label style={{ ...smallBtn, display: "inline-block", position: "relative", overflow: "hidden" }}>
                    Selfie Yükle
                    <input
                      type="file"
                      accept="image/*"
                      onChange={onSelfie}
                      style={{ position: "absolute", inset: 0, opacity: 0, width: "100%", height: "100%", cursor: "pointer", fontSize: 16 }}
                    />
                  </label>
                  <button type="button" style={smallBtn} onClick={resetFace}>
                    Varsayılan Kuş
                  </button>
                </div>
              </div>
              {faceStatus ? (
                <div style={{ marginTop: 8, fontSize: 13, color: theme.text.secondary }}>{faceStatus}</div>
              ) : null}
              <label style={{ display: "block", marginTop: 10, fontSize: 13, color: theme.text.secondary }}>
                Zoom
                <input
                  type="range"
                  min={1}
                  max={2.6}
                  step={0.05}
                  value={faceZoom}
                  onChange={onZoom}
                  style={{ width: "100%", marginTop: 4 }}
                />
              </label>
              <label style={{ display: "block", marginTop: 10, fontSize: 13, color: theme.text.secondary }}>
                Yukarı / Aşağı
                <input
                  type="range"
                  min={-1}
                  max={1}
                  step={0.05}
                  value={faceShift}
                  onChange={onShift}
                  style={{ width: "100%", marginTop: 4 }}
                />
              </label>
            </div>

            {soundBlock("flap", "Tıklama Sesi", hasFlapSound)}
            {soundBlock("death", "Ölüm Sesi", hasDeathSound)}
            {micError ? (
              <div style={{ marginTop: 10, color: theme.text.danger, fontSize: 13 }}>{micError}</div>
            ) : null}

            <div style={{ marginTop: 16 }}>
              <div style={{ fontWeight: 600, marginBottom: 8 }}>Zorluk</div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button type="button" style={chip(difficulty === "kolay")} onClick={() => setDiff("kolay")}>Kolay</button>
                <button type="button" style={chip(difficulty === "normal")} onClick={() => setDiff("normal")}>Normal</button>
                <button type="button" style={chip(difficulty === "zor")} onClick={() => setDiff("zor")}>Zor</button>
              </div>
            </div>

            <div style={{ marginTop: 16 }}>
              <div style={{ fontWeight: 600, marginBottom: 8 }}>Oyun Kamerası</div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button type="button" style={chip(view === "classic")} onClick={() => setViewMode("classic")}>Klasik Açı</button>
                <button type="button" style={chip(view === "angled")} onClick={() => setViewMode("angled")}>3D Açı</button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

"use client";

// Admin › Salón: "Colores" (palettes + own colours with an automatic contrast check and a live preview) and
// "Logo" (pick from the gallery or camera, frame it in the circle, saved as a 512 px square).
import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { ArrowRight, Camera, Check, ImagePlus, RotateCcw, Trash2, Wand2 } from "lucide-react";
import { authHeader, decodeImage } from "./panel-kit";
import { ShopBadge } from "./shop-badge";
import { checkTheme, DEFAULT_ACCENT, DEFAULT_BG, fixAccent, fixBackground, initials, normHex, PALETTES, resolveTheme } from "@/lib/theme";

type Act = (b: Record<string, unknown>, done?: string) => Promise<unknown>;

// ——— Colores ———
export function ThemeSettings({ shopName, logo, saved, act }: { shopName: string; logo: string; saved: { preset: string | null; accent: string | null; bg: string | null }; act: Act }) {
  const start = resolveTheme(saved);
  const [accent, setAccent] = useState(start.accent);
  const [bg, setBg] = useState(start.bg);
  const [accentText, setAccentText] = useState(start.accent);
  const [bgText, setBgText] = useState(start.bg);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { setAccentText(accent); }, [accent]);
  useEffect(() => { setBgText(bg); }, [bg]);
  const check = checkTheme(accent, bg);
  const preview = resolveTheme({ accent, bg });
  const active = PALETTES.find((p) => p.accent === accent && p.bg === bg)?.id ?? "custom";
  const savedTheme = resolveTheme(saved);
  const dirty = savedTheme.accent !== accent || savedTheme.bg !== bg;
  const isOriginal = accent === DEFAULT_ACCENT && bg === DEFAULT_BG;

  async function save(reset = false) {
    setBusy(true); setError("");
    try {
      await act(reset ? { action: "saveTheme", reset: true } : { action: "saveTheme", preset: active === "custom" ? null : active, accent, bg }, reset ? "Colores originales" : "Colores guardados");
      if (reset) { setAccent(DEFAULT_ACCENT); setBg(DEFAULT_BG); }
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudieron guardar."); }
    setBusy(false);
  }

  return (
    <div className="pk-card bs-theme">
      <p className="pk-hint">Elige los colores de tu página de reservas y de tu panel. Revisamos el contraste solos para que todo se lea bien en el celular.</p>
      <div className="bs-palettes" role="radiogroup" aria-label="Paletas">
        {PALETTES.map((p) => {
          const t = resolveTheme({ accent: p.accent, bg: p.bg });
          return (
            <button key={p.id} type="button" role="radio" aria-checked={active === p.id} className={`bs-pal ${active === p.id ? "on" : ""}`} onClick={() => { setAccent(p.accent); setBg(p.bg); setError(""); }}
              style={{ background: `linear-gradient(160deg, ${t.glow} 0%, ${p.bg} 62%)` }}>
              <i style={{ background: p.accent, color: t.onAccent }}>{active === p.id ? <Check size={14} strokeWidth={3} /> : null}</i>
              <span>{p.name}</span>
            </button>
          );
        })}
      </div>
      <div className="bs-custom">
        <label className="bs-color">
          <span>Color principal</span>
          <span className="bs-color-row">
            <input type="color" value={accent} onChange={(e) => setAccent(e.target.value)} aria-label="Color principal" />
            <input value={accentText} maxLength={7} spellCheck={false} onChange={(e) => { setAccentText(e.target.value); const v = /^#?[0-9a-f]{6}$/i.test(e.target.value.trim()) ? normHex(e.target.value) : null; if (v) setAccent(v); }} aria-label="Código del color principal" />
          </span>
        </label>
        <label className="bs-color">
          <span>Fondo</span>
          <span className="bs-color-row">
            <input type="color" value={bg} onChange={(e) => setBg(e.target.value)} aria-label="Color de fondo" />
            <input value={bgText} maxLength={7} spellCheck={false} onChange={(e) => { setBgText(e.target.value); const v = /^#?[0-9a-f]{6}$/i.test(e.target.value.trim()) ? normHex(e.target.value) : null; if (v) setBg(v); }} aria-label="Código del color de fondo" />
          </span>
        </label>
      </div>
      <div className={`bs-check ${check.error ? "bad" : check.warning ? "warn" : "good"}`} role="status" aria-live="polite">
        <span>Textos <b>{check.textRatio}:1</b> {check.textRatio >= 4.5 ? "✓" : "✗"}</span>
        <span>Color principal <b>{check.accentRatio}:1</b> {check.accentRatio >= 4.5 ? "✓" : check.accentRatio >= 3 ? "~" : "✗"}</span>
        <span>Botones <b>{preview.onAccent === "#000000" ? "texto negro" : "texto blanco"}</b> ✓</span>
        {(check.error || check.warning) && <p>{check.error || check.warning}</p>}
        {(check.error || check.warning) && (
          <button type="button" className="pk-btn small ghost" onClick={() => { const b2 = check.textRatio < 4.5 ? fixBackground(bg) : bg; setBg(b2); setAccent(fixAccent(accent, b2)); }}><Wand2 size={15} /> Arreglar contraste</button>
        )}
      </div>
      <ThemePreview shopName={shopName} logo={logo} accent={accent} bg={bg} />
      {error && <p className="pk-error">{error}</p>}
      <div className="bs-actions">
        <button type="button" className="pk-btn wide" disabled={busy || !check.ok || !dirty} onClick={() => void save()}>{dirty ? "Guardar colores" : "Colores guardados"}</button>
        {(!isOriginal || !savedTheme.isDefault) && <button type="button" className="pk-btn ghost" disabled={busy} onClick={() => void save(true)}><RotateCcw size={15} /> Volver al rosa y oro original</button>}
      </div>
    </div>
  );
}

/** A small phone-like preview of the booking page with these colours (inline styles: the panel doesn't load the page's CSS). */
export function ThemePreview({ shopName, logo, accent, bg }: { shopName: string; logo: string; accent: string; bg: string }) {
  const t = accent === DEFAULT_ACCENT && bg === DEFAULT_BG ? { glow: "#e9a1b8", glowHi: "#ffe4ec", onAccent: "#ffffff" } : resolveTheme({ accent, bg });
  const okTheme = checkTheme(accent, bg).ok;
  const glow = okTheme ? t.glow : accent;
  const on = okTheme ? t.onAccent : "#ffffff";
  const style = {
    "--pv-accent": accent, "--pv-on": on, "--pv-bg": bg,
    background: `radial-gradient(130% 48% at 50% -6%, color-mix(in srgb, ${glow} 92%, transparent) 0%, color-mix(in srgb, ${glow} 45%, transparent) 38%, transparent 72%), linear-gradient(180deg, color-mix(in srgb, ${glow} 38%, ${bg}) 0%, ${bg} 46%, color-mix(in srgb, ${bg} 88%, #000) 100%)`,
  } as CSSProperties;
  const words = shopName.trim().split(/\s+/);
  return (
    <div className="bs-preview" aria-label="Vista previa de tu página">
      <div className="bs-phone" style={style}>
        <div className="bs-pv-head"><ShopBadge logo={logo} initials={initials(shopName)} name={shopName} size={26} className="bs-pv-badge" /><b>{shopName}</b><small>Reservar</small></div>
        <p className="bs-pv-kicker">SALÓN</p>
        <p className="bs-pv-title">{(words.length > 1 ? words.slice(0, -1).join(" ") : shopName).toLocaleUpperCase("es-CL")}{words.length > 1 && <em>{words[words.length - 1].toLocaleUpperCase("es-CL")}</em>}</p>
        <p className="bs-pv-soft">Elige tu profesional, tu servicio y tu hora.</p>
        <div className="bs-pv-slots"><span>10:00</span><span className="on">10:30</span><span>11:00</span></div>
        <div className="bs-pv-cta"><span>Agendar cita</span><ArrowRight size={18} /></div>
      </div>
      <small>Vista previa · así se verá tu página</small>
    </div>
  );
}

// ——— Logo ———
const OUT = 512;
type Fill = "none" | "#ffffff" | "#000000";

export function LogoSettings({ shopName, logo, onChanged, say }: { shopName: string; logo: string; onChanged: () => Promise<void> | void; say: (t: string) => void }) {
  const [img, setImg] = useState<ImageBitmap | HTMLImageElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [fill, setFill] = useState<Fill>("none");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const gallery = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const VIEW = 240;

  // The image's size at zoom 1 = it covers the circle (auto-crop); below 1 it fits whole (with the fill colour).
  const base = useMemo(() => (img ? Math.max(VIEW / img.width, VIEW / img.height) : 1), [img]);
  const minZoom = useMemo(() => (img ? Math.min(VIEW / img.width, VIEW / img.height) / base : 1), [img, base]);
  const scale = base * zoom;
  const clamp = (p: { x: number; y: number }, s = scale) => {
    if (!img) return p;
    const w = img.width * s; const h = img.height * s;
    const mx = Math.abs(w - VIEW) / 2; const my = Math.abs(h - VIEW) / 2;
    return { x: Math.max(-mx, Math.min(mx, p.x)), y: Math.max(-my, Math.min(my, p.y)) };
  };

  useEffect(() => {
    const c = canvas.current; if (!c || !img) return;
    const ctx = c.getContext("2d"); if (!ctx) return;
    draw(ctx, VIEW * 2, img, scale * 2, { x: pos.x * 2, y: pos.y * 2 }, fill);
  }, [img, scale, pos, fill]);

  async function pick(file: File | undefined) {
    if (!file) return;
    setError("");
    if (!file.type.startsWith("image/")) { setError("Elige una imagen (JPG, PNG o WEBP)."); return; }
    if (file.size > 25_000_000) { setError("La imagen es muy grande."); return; }
    try {
      const bitmap = await decodeImage(file);
      if (Math.min(bitmap.width, bitmap.height) < 64) { setError("La imagen es muy chica (mínimo 64 × 64 px)."); return; }
      setImg(bitmap); setZoom(1); setPos({ x: 0, y: 0 }); setFill(file.type === "image/png" || file.type === "image/webp" ? "none" : "#ffffff");
    } catch (e) { setError(e instanceof Error ? e.message : "No pudimos leer esa imagen."); }
  }

  async function upload() {
    if (!img) return;
    setBusy(true); setError("");
    try {
      const out = document.createElement("canvas");
      out.width = OUT; out.height = OUT;
      const ctx = out.getContext("2d"); if (!ctx) throw new Error("Tu navegador no pudo preparar la imagen.");
      const k = OUT / VIEW;
      draw(ctx, OUT, img, scale * k, { x: pos.x * k, y: pos.y * k }, fill);
      let blob = await new Promise<Blob | null>((r) => out.toBlob(r, "image/webp", 0.9));
      if (!blob || blob.type !== "image/webp") blob = await new Promise<Blob | null>((r) => out.toBlob(r, "image/png"));
      if (!blob) throw new Error("No pudimos preparar la imagen.");
      const form = new FormData();
      form.append("file", blob, `logo.${blob.type.split("/")[1]}`);
      const response = await fetch("/api/admin/logo", { method: "POST", body: form, headers: authHeader() });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "No pudimos subir el logo.");
      setImg(null);
      say("Logo guardado");
      await onChanged();
    } catch (e) { setError(e instanceof Error ? e.message : "No pudimos subir el logo."); }
    setBusy(false);
  }

  async function remove() {
    if (!confirm("¿Quitar el logo? Se mostrarán las iniciales de tu salón.")) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/admin/logo", { method: "DELETE", headers: authHeader() });
      if (!response.ok) throw new Error("No pudimos quitar el logo.");
      say("Logo quitado");
      await onChanged();
    } catch (e) { setError(e instanceof Error ? e.message : "No pudimos quitar el logo."); }
    setBusy(false);
  }

  const onDown = (e: PointerEvent<HTMLDivElement>) => { (e.target as HTMLElement).setPointerCapture?.(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, px: pos.x, py: pos.y }; };
  const onMove = (e: PointerEvent<HTMLDivElement>) => { const d = drag.current; if (!d) return; setPos(clamp({ x: d.px + e.clientX - d.x, y: d.py + e.clientY - d.y })); };
  const onUp = () => { drag.current = null; };

  return (
    <div className="pk-card bs-logo">
      <input ref={gallery} type="file" accept="image/*" hidden onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
      {!img ? (
        <>
          <div className="bs-logo-now">
            <ShopBadge logo={logo} initials={initials(shopName)} name={shopName} size={84} />
            <div><strong>{shopName}</strong><small>{logo ? "Así aparece tu logo junto al nombre." : "Sin logo: mostramos tus iniciales."}</small></div>
          </div>
          <p className="pk-hint">Sale en un círculo al lado del nombre en tu página, en tu panel y en la tarjeta de sellos de Google Wallet. Mejor si es cuadrado y con fondo.</p>
          <div className="bs-logo-btns">
            <button type="button" className="pk-btn" disabled={busy} onClick={() => gallery.current?.click()}><ImagePlus size={17} /> {logo ? "Cambiar logo" : "Subir logo"}</button>
            <button type="button" className="pk-btn ghost" disabled={busy} onClick={() => camera.current?.click()}><Camera size={17} /> Cámara</button>
            {logo && <button type="button" className="pk-btn ghost danger" disabled={busy} onClick={() => void remove()}><Trash2 size={16} /> Quitar</button>}
          </div>
        </>
      ) : (
        <>
          <p className="pk-hint">Mueve la imagen con el dedo y ajusta el zoom para encuadrarla en el círculo.</p>
          <div className="bs-crop" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} style={{ width: VIEW, height: VIEW }}>
            <canvas ref={canvas} width={VIEW * 2} height={VIEW * 2} style={{ width: VIEW, height: VIEW }} />
            <i aria-hidden="true" />
          </div>
          <label className="bs-zoom">Zoom
            <input type="range" min={Math.min(1, minZoom)} max={4} step={0.01} value={zoom} onChange={(e) => { const z = Number(e.target.value); setZoom(z); setPos((p) => clamp(p, base * z)); }} />
          </label>
          {zoom < 1 && (
            <div className="pk-chips bs-fill" role="radiogroup" aria-label="Fondo del logo">
              <span className="pk-muted">Fondo:</span>
              {([["none", "Transparente"], ["#ffffff", "Blanco"], ["#000000", "Negro"]] as [Fill, string][]).map(([v, l]) => <button key={v} type="button" className={fill === v ? "active" : ""} onClick={() => setFill(v)}>{l}</button>)}
            </div>
          )}
          <div className="bs-logo-btns">
            <button type="button" className="pk-btn" disabled={busy} onClick={() => void upload()}>{busy ? "Guardando…" : "Guardar logo"}</button>
            <button type="button" className="pk-btn ghost" disabled={busy} onClick={() => setImg(null)}>Cancelar</button>
          </div>
        </>
      )}
      {error && <p className="pk-error">{error}</p>}
    </div>
  );
}

function draw(ctx: CanvasRenderingContext2D, size: number, img: ImageBitmap | HTMLImageElement, scale: number, pos: { x: number; y: number }, fill: Fill) {
  ctx.clearRect(0, 0, size, size);
  if (fill !== "none") { ctx.fillStyle = fill; ctx.fillRect(0, 0, size, size); }
  const w = img.width * scale; const h = img.height * scale;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, (size - w) / 2 + pos.x, (size - h) / 2 + pos.y, w, h);
}

// Biblioteca de clips de referencia: short looping videos of each kind of beauty service, shown when a client selects
// a service on the booking page ("ELIGE TU SERVICIO"). Fixed static assets in public/clips/<id>.{mp4,webm,jpg},
// shared by every salon (832x432, 5 s, muted, H.264 + VP9, poster jpg). All from Pexels under the Pexels License
// (free for commercial use, no attribution required); source pages in public/clips/manifest.json.
//
// A service's choice is bm_services.clip: null = automatic (by the service name, see defaultClipFor),
// "none" = no clip (use the service's photo), otherwise a clip id below.

export type ClipInfo = { id: string; name: string; label: string; source: string };

export const CLIPS: ClipInfo[] = [
  { id: "manicura", name: "Manicure", label: "MANICURE", source: "https://www.pexels.com/video/manicure-professional-doing-client-nails-7754408/" },
  { id: "unas-gel", name: "Uñas gel / esmaltado permanente", label: "UÑAS GEL", source: "https://www.pexels.com/video/hands-hand-professional-tools-3997852/" },
  { id: "unas-acrilicas", name: "Uñas acrílicas / limado", label: "UÑAS ACRÍLICAS", source: "https://www.pexels.com/video/woman-getting-her-nails-done-4783386/" },
  { id: "esmaltado", name: "Esmaltado tradicional", label: "ESMALTADO", source: "https://www.pexels.com/video/woman-getting-red-nail-polish-4783403/" },
  { id: "pedicura", name: "Pedicure", label: "PEDICURE SPA", source: "https://www.pexels.com/video/a-woman-having-a-pedicure-4855926/" },
  { id: "extension-pestanas", name: "Extensión de pestañas", label: "EXTENSIÓN DE PESTAÑAS", source: "https://www.pexels.com/video/woman-having-an-eyelash-extension-7133220/" },
  { id: "lifting-pestanas", name: "Lifting de pestañas", label: "LIFTING DE PESTAÑAS", source: "https://www.pexels.com/video/person-holding-fake-eyelashes-7754505/" },
  { id: "cejas", name: "Diseño de cejas", label: "DISEÑO DE CEJAS", source: "https://www.pexels.com/video/model-getting-her-eyebrows-done-5178696/" },
  { id: "tinte-cejas", name: "Laminado / tinte de cejas", label: "LAMINADO DE CEJAS", source: "https://www.pexels.com/video/woman-coloring-the-eyebrows-of-a-girl-7034933/" },
  { id: "maquillaje", name: "Maquillaje", label: "MAQUILLAJE PROFESIONAL", source: "https://www.pexels.com/video/a-makeup-artist-applying-makeup-on-a-woman-7575398/" },
  { id: "facial", name: "Limpieza facial", label: "LIMPIEZA FACIAL", source: "https://www.pexels.com/video/a-person-applying-a-beauty-product-on-a-woman-s-face-7582849/" },
  { id: "mascarilla", name: "Mascarilla / tratamiento facial", label: "TRATAMIENTO FACIAL", source: "https://www.pexels.com/video/a-person-applying-a-face-mask-on-client-s-face-9335918/" },
  { id: "masaje", name: "Masaje / tratamiento corporal", label: "MASAJE CORPORAL", source: "https://www.pexels.com/video/woman-having-a-body-massage-4608532/" },
  { id: "depilacion", name: "Depilación", label: "DEPILACIÓN CON CERA", source: "https://www.pexels.com/video/a-close-up-video-of-a-person-waxing-its-leg-6763105/" },
  { id: "brushing", name: "Brushing / peinado", label: "BRUSHING Y PEINADO", source: "https://www.pexels.com/video/hairdresser-drying-client-s-hair-while-using-hair-dryer-7754897/" },
  { id: "spa-manos", name: "Spa de manos", label: "SPA DE MANOS", source: "https://www.pexels.com/video/a-person-getting-hand-massage-6187884/" },
];

export const CLIP_NONE = "none";
const BY_ID = new Map(CLIPS.map((c) => [c.id, c]));
export const clipById = (id: string | null | undefined) => (id ? BY_ID.get(id) ?? null : null);
export const clipSrc = (id: string) => ({ mp4: `/clips/${id}.mp4`, webm: `/clips/${id}.webm`, poster: `/clips/${id}.jpg` });

const norm = (text: string) => ` ${text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9+]+/g, " ").trim()} `;
const has = (n: string, ...words: string[]) => words.some((w) => n.includes(w));

/** The clip a service gets by default from its name (null = no match: the service shows its photo). */
export function defaultClipFor(name: string): string | null {
  const n = norm(name);
  if (n.trim() === "") return null;
  if (has(n, "spa de manos", "parafina", "masaje de manos")) return "spa-manos";
  if (has(n, "pedicur", "pies", " pie ", "podolog")) return "pedicura";
  if (has(n, "acrilic", "polygel", "esculpid", "soft gel", "tips", "retiro de unas", "press on")) return "unas-acrilicas";
  if (has(n, "permanente", "semipermanente", " gel ", " gel", "kapping", "capping", "rubber")) return "unas-gel";
  if (has(n, "manicur", "manos")) return "manicura";
  if (has(n, "nail art", "diseno de unas", "decoracion", "pedreria", "encapsulad", "esmalt", " unas ", " una ")) return "esmaltado";
  if (has(n, "extension", "volumen ruso", "pelo a pelo", "retoque de pestanas", "mega volumen", "efecto rimel")) return "extension-pestanas";
  if (has(n, "lifting", "pestana", "lash")) return "lifting-pestanas";
  if (has(n, "laminado", "tinte", "henna")) return "tinte-cejas";
  if (has(n, "ceja", "hilo", "perfilado", "brow", "microblading")) return "cejas";
  if (has(n, "maquillaje", "makeup", "make up", "novia")) return "maquillaje";
  if (has(n, "mascarilla", "hidrata", "peeling", "dermaplaning", "radiofrecuencia facial")) return "mascarilla";
  if (has(n, "facial", "rostro", "limpieza", "acne", "skin")) return "facial";
  if (has(n, "masaje", "drenaje", "reductiv", "corporal", "maderoterapia", "cuerpo", "relajante")) return "masaje";
  if (has(n, "depila", "cera", "laser", "bozo", "axila", "rebaje")) return "depilacion";
  if (has(n, "brushing", "peinado", "secado", "alisado", "ondas", "planchado", "cabello", "pelo")) return "brushing";
  return null;
}

/** Normalizes what the owner sent: "" / "auto" / unknown → null (automatic), "none", or a library id. */
export function clipChoice(value: unknown): string | null {
  const v = typeof value === "string" ? value.trim() : "";
  if (v === CLIP_NONE) return CLIP_NONE;
  return BY_ID.has(v) ? v : null;
}

/** The clip a service actually shows (null = its photo, or nothing). */
export function effectiveClip(stored: string | null | undefined, name: string): string | null {
  if (stored === CLIP_NONE) return null;
  if (stored && BY_ID.has(stored)) return stored;
  return defaultClipFor(name);
}

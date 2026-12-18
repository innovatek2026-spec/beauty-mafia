// Kinds of beauty business an owner picks at sign-up (/registro). The choice sets the salon's first services
// (names, durations, CLP prices: the owner edits or deletes them later in Admin › Servicios) and its tagline.
// Safe to import in the browser: no secrets, no imports.

export type BusinessType = "salon" | "nails" | "beauty" | "estetica" | "brows" | "lash_brow";
export type DefaultService = { name: string; description: string; price: number; duration: number };
export type Business = { id: BusinessType; name: string; detail: string; tagline: string; example: string; services: DefaultService[] };

const s = (name: string, description: string, price: number, duration: number): DefaultService => ({ name, description, price, duration });

export const BUSINESSES: Business[] = [
  {
    id: "salon", name: "Salón de belleza", detail: "Uñas, cejas, pestañas, maquillaje y más", tagline: "Uñas, cejas, pestañas y maquillaje", example: "Ej: Salón Glamour",
    services: [
      s("Manicure tradicional", "Limado, cutícula y esmaltado", 10000, 45),
      s("Esmaltado permanente", "Esmalte gel de larga duración", 15000, 60),
      s("Diseño de cejas", "Perfilado con pinza y cera", 8000, 30),
      s("Lifting de pestañas", "Curvatura natural, incluye tinte", 20000, 60),
      s("Maquillaje social", "Para eventos, incluye pestañas en tira", 25000, 60),
      s("Brushing", "Lavado y secado con cepillo", 12000, 45),
      s("Depilación con cera (piernas)", "Piernas completas", 15000, 45),
    ],
  },
  {
    id: "nails", name: "Nail Studio", detail: "Manicure, acrílicas, gel y diseños", tagline: "Manicure, acrílicas, gel y nail art", example: "Ej: Pink Nails Studio",
    services: [
      s("Manicure tradicional", "Limado, cutícula y esmaltado", 9000, 40),
      s("Esmaltado permanente", "Esmalte gel de larga duración", 14000, 60),
      s("Uñas acrílicas (set completo)", "Largo y forma a elección", 25000, 120),
      s("Uñas polygel", "Más livianas, acabado natural", 22000, 100),
      s("Retoque de acrílicas", "Relleno de crecimiento", 18000, 90),
      s("Nail art (por uña)", "Diseños, encapsulados o pedrería", 2000, 15),
      s("Pedicure spa", "Exfoliación, cutícula y esmaltado", 16000, 60),
      s("Retiro de uñas", "Retiro de gel o acrílicas", 5000, 30),
    ],
  },
  {
    id: "beauty", name: "Beauty Studio", detail: "Uñas, pestañas, cejas y maquillaje", tagline: "Tu momento de belleza", example: "Ej: Mafia Beauty Studio",
    services: [
      s("Esmaltado permanente", "Esmalte gel de larga duración", 14000, 60),
      s("Lifting de pestañas", "Curvatura natural, incluye tinte", 20000, 60),
      s("Extensión de pestañas clásicas", "Pelo a pelo", 28000, 120),
      s("Diseño de cejas", "Perfilado con pinza y cera", 9000, 30),
      s("Laminado de cejas", "Cejas peinadas y definidas", 18000, 45),
      s("Maquillaje social", "Para eventos", 25000, 60),
      s("Limpieza facial", "Limpieza profunda e hidratación", 25000, 60),
    ],
  },
  {
    id: "estetica", name: "Centro de estética", detail: "Faciales, corporales y belleza", tagline: "Faciales, corporales y belleza", example: "Ej: Estética Renacer",
    services: [
      s("Limpieza facial profunda", "Extracción, mascarilla e hidratación", 30000, 75),
      s("Tratamiento facial hidratante", "Mascarilla y masaje facial", 25000, 60),
      s("Peeling", "Renovación de la piel", 35000, 60),
      s("Masaje relajante", "Cuerpo completo", 25000, 60),
      s("Masaje reductivo", "Zona abdomen y piernas", 22000, 50),
      s("Drenaje linfático", "Manual, cuerpo completo", 25000, 60),
      s("Depilación con cera (piernas)", "Piernas completas", 18000, 50),
      s("Spa de manos", "Exfoliación, parafina y masaje", 12000, 40),
    ],
  },
  {
    id: "brows", name: "Brow Studio", detail: "Cejas y pestañas", tagline: "Cejas perfectas, mirada de impacto", example: "Ej: Brow Queen",
    services: [
      s("Diseño de cejas", "Visagismo y perfilado", 9000, 30),
      s("Perfilado con hilo", "Técnica de hilo", 7000, 20),
      s("Laminado de cejas", "Cejas peinadas y definidas", 18000, 45),
      s("Tinte de cejas", "Color a tu medida", 7000, 20),
      s("Henna de cejas", "Relleno y color de larga duración", 12000, 40),
      s("Lifting de pestañas", "Curvatura natural, incluye tinte", 20000, 60),
    ],
  },
  {
    id: "lash_brow", name: "Lash & Brow Studio", detail: "Pestañas y cejas", tagline: "Pestañas y cejas de impacto", example: "Ej: Lash Mafia",
    services: [
      s("Extensión de pestañas clásicas", "Pelo a pelo", 28000, 120),
      s("Extensión volumen ruso", "Abanicos para más volumen", 35000, 150),
      s("Retoque de pestañas", "Hasta 3 semanas", 18000, 75),
      s("Lifting de pestañas", "Curvatura natural, incluye tinte", 20000, 60),
      s("Laminado de cejas", "Cejas peinadas y definidas", 18000, 45),
      s("Diseño de cejas", "Visagismo y perfilado", 9000, 30),
      s("Combo lifting + laminado", "Pestañas y cejas en una sesión", 35000, 100),
    ],
  },
];

export const DEFAULT_BUSINESS: BusinessType = "salon";
export const businessById = (id: unknown): Business => BUSINESSES.find((b) => b.id === id) ?? BUSINESSES[0];
export const isBusinessType = (id: unknown): id is BusinessType => BUSINESSES.some((b) => b.id === id);

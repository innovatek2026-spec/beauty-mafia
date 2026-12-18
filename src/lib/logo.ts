import sharp from "sharp";
import { q } from "./db";
import { fail, ok } from "./http";

// Logo del salón: one square image per shop, shown in a circle next to its name (public pages, panels,
// Google Wallet). The panel crops it to a square in the browser; the server never trusts that: it checks the
// type and size, decodes the file with sharp (a file that is not really an image fails here), drops any
// metadata (EXIF/GPS) and stores a fresh 512×512 WEBP (~20–60 KB) in bm_images. Served by /api/img/<id>
// (immutable: a new logo gets a new id, so caches never show an old one).
export const LOGO_SIZE = 512;
export const LOGO_MAX_BYTES = 4_000_000;
const TYPES = ["image/jpeg", "image/png", "image/webp"];

/** Validates and re-encodes an uploaded logo. Throws a user-facing message on a bad file. */
export async function processLogo(data: Buffer, type: string) {
  if (!TYPES.includes(type)) throw new Error("Usa una imagen JPG, PNG o WEBP.");
  if (!data.length) throw new Error("Falta la imagen.");
  if (data.length > LOGO_MAX_BYTES) throw new Error("La imagen es muy grande (máximo 4 MB).");
  let meta: Awaited<ReturnType<ReturnType<typeof sharp>["metadata"]>>;
  try { meta = await sharp(data, { limitInputPixels: 40_000_000 }).metadata(); } catch { throw new Error("No pudimos leer esa imagen. Prueba con una foto JPG o PNG."); }
  if (!meta.width || !meta.height || !["jpeg", "png", "webp"].includes(String(meta.format))) throw new Error("No pudimos leer esa imagen. Prueba con una foto JPG o PNG.");
  if (Math.min(meta.width, meta.height) < 64) throw new Error("La imagen es muy chica (mínimo 64 × 64 px).");
  try {
    return await sharp(data, { limitInputPixels: 40_000_000 }).rotate().resize(LOGO_SIZE, LOGO_SIZE, { fit: "cover", position: "centre" }).webp({ quality: 84, alphaQuality: 90, effort: 4 }).toBuffer();
  } catch {
    throw new Error("No pudimos procesar esa imagen. Prueba con otra.");
  }
}

/** POST /api/admin/logo (multipart "file"): replaces the shop's logo. */
export async function saveLogo(request: Request, shopId: number) {
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof Blob)) return fail("Falta la imagen.");
  if (file.size > LOGO_MAX_BYTES) return fail("La imagen es muy grande (máximo 4 MB).");
  let webp: Buffer;
  try { webp = await processLogo(Buffer.from(await file.arrayBuffer()), file.type); } catch (error) { return fail(error instanceof Error ? error.message : "Imagen no válida."); }
  const [row] = await q<{ id: string }>("insert into bm_images (shop_id, mime, data) values ($1, 'image/webp', $2) returning id", [shopId, webp]);
  const id = Number(row.id);
  const [old] = await q<{ logo_id: string | null }>("select logo_id from bm_shops where id = $1", [shopId]);
  await q("update bm_shops set logo_id = $1, updated_at = now() where id = $2", [id, shopId]);
  await dropImage(shopId, old?.logo_id ? Number(old.logo_id) : null, id);
  return ok({ ok: true, logoId: id, logo: `/api/img/${id}`, bytes: webp.length });
}

/** DELETE /api/admin/logo: back to the initials badge. */
export async function removeLogo(shopId: number) {
  const [old] = await q<{ logo_id: string | null }>("select logo_id from bm_shops where id = $1", [shopId]);
  await q("update bm_shops set logo_id = null, updated_at = now() where id = $1", [shopId]);
  await dropImage(shopId, old?.logo_id ? Number(old.logo_id) : null, 0);
  return ok({ ok: true, logoId: null, logo: "" });
}

/** The previous logo image, only when it belongs to this shop and nothing else (barber/service photo) uses it. */
async function dropImage(shopId: number, id: number | null, keep: number) {
  if (!id || id === keep) return;
  await q(`delete from bm_images i where i.id = $1 and i.shop_id = $2
             and not exists (select 1 from bm_shops s where s.logo_id = i.id)
             and not exists (select 1 from bm_barbers b where b.photo_id = i.id)
             and not exists (select 1 from bm_services v where v.photo_id = i.id)`, [id, shopId]).catch(() => undefined);
}

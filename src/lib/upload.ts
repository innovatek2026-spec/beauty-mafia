import { q } from "./db";
import { fail, ok } from "./http";

const TYPES = ["image/jpeg", "image/png", "image/webp"];

/** A photo uploaded from a panel (resized by the browser to ≤2000 px at high quality), stored for one shop as is: never recompressed here. */
export async function saveUpload(request: Request, shopId: number) {
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof Blob)) return fail("Falta la imagen.");
  if (!TYPES.includes(file.type)) return fail("Usa una imagen JPG, PNG o WEBP.");
  if (file.size > 4_000_000) return fail("La imagen es muy grande (máximo 4 MB).");
  const data = Buffer.from(await file.arrayBuffer());
  const [row] = await q<{ id: string }>("insert into bm_images (shop_id, mime, data) values ($1, $2, $3) returning id", [shopId, file.type, data]);
  return ok({ id: Number(row.id), url: `/api/img/${row.id}` });
}

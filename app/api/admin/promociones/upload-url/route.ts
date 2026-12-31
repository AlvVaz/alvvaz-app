import { NextResponse } from "next/server";

import { getSupabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";

type FileDescriptor = {
  name: string;
  type: string;
};

export async function POST(request: Request) {
  try {
    const payload = await request.json().catch(() => null);
    if (!payload) {
      return NextResponse.json({ ok: false, error: "Datos inválidos" }, { status: 400 });
    }

    const promotionId = String(payload.promotionId ?? "").trim();
    const files = Array.isArray(payload.files) ? (payload.files as FileDescriptor[]) : [];

    if (!promotionId || files.length === 0) {
      return NextResponse.json({ ok: false, error: "Datos incompletos" }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();
    const bucket = process.env.SUPABASE_STORAGE_BUCKET_PROMOTIONS ?? "promotions";

    const uploads = [];

    for (const [index, file] of files.entries()) {
      const name = String(file.name ?? "").trim();
      const mime = String(file.type ?? "").trim();
      if (!name || !mime.startsWith("image/")) {
        return NextResponse.json(
          { ok: false, error: "Solo se permiten imágenes." },
          { status: 400 }
        );
      }

      const safeName = name.replace(/[/\\]/g, "_");
      // Unique per upload: replacing a photo under the same name would keep showing the old
      // one to returning visitors, because public files are cached for 7 days.
      const storagePath = `promotions/${promotionId}/${Date.now()}-${index}-${safeName}`;

      const { data, error } = await supabase.storage
        .from(bucket)
        .createSignedUploadUrl(storagePath);

      if (error || !data?.signedUrl || !data?.token) {
        return NextResponse.json(
          { ok: false, error: error?.message || "No se pudo preparar la subida" },
          { status: 500 }
        );
      }

      uploads.push({
        index,
        storagePath,
        signedUrl: data.signedUrl,
        token: data.token,
        mime,
        originalName: name,
      });
    }

    return NextResponse.json({ ok: true, bucket, uploads });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: (error as Error).message || "No se pudo preparar la subida" },
      { status: 500 }
    );
  }
}

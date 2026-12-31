// Helpers for admin uploads to the public buckets (magazine, promotions).
// Those files are served straight from Supabase to every visitor, so they must be
// small and cacheable or they burn through the egress quota.

// Seconds browsers/CDN may cache a public file. uploadToSignedUrl sends
// "max-age=undefined" when this is not passed, which disables caching.
export const PUBLIC_CACHE_CONTROL = "604800"; // 7 days

// Longest side in px. Magazine pages render at most ~600px wide (x2 for retina).
const MAX_DIMENSION = 2000;
const QUALITY = 0.82;
// Formats that shouldn't be re-encoded: animated GIF, SVG.
const SKIP_TYPES = new Set(["image/gif", "image/svg+xml"]);

// By name too: some browsers report an empty type for HEIC files.
const isHeic = (file: File) => /^image\/hei[cf]/.test(file.type) || /\.hei[cf]$/i.test(file.name);

/**
 * Resizes and re-encodes an image to WebP (JPEG in Safari) in the browser. Returns
 * the original file for PDFs, unsupported formats, decode failures, or when the
 * result wouldn't be smaller.
 */
export async function compressImageForUpload(file: File): Promise<File> {
  if (!file.type.startsWith("image/") || SKIP_TYPES.has(file.type)) return file;

  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_DIMENSION / Math.max(bitmap.width, bitmap.height));
    const width = Math.round(bitmap.width * scale);
    const height = Math.round(bitmap.height * scale);

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) {
      bitmap.close();
      return file;
    }
    context.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();

    const encode = (type: string) =>
      new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, QUALITY));
    let blob = await encode("image/webp");
    if (blob?.type !== "image/webp") {
      // Safari can't write WebP and returns a PNG instead. JPEG has no transparency,
      // so put white behind the image or transparent areas turn black.
      context.globalCompositeOperation = "destination-over";
      context.fillStyle = "#fff";
      context.fillRect(0, 0, width, height);
      blob = await encode("image/jpeg");
    }
    if (!blob || blob.size >= file.size) return file;

    // Keep the original extension in the name, to tell "1.jpg" and "1.png" apart.
    const extMatch = file.name.match(/\.([^/.]+)$/);
    const baseName = (extMatch ? file.name.slice(0, -extMatch[0].length) : file.name) || "imagen";
    const suffix = extMatch ? `-${extMatch[1].toLowerCase()}` : "";
    return new File([blob], `${baseName}${suffix}.${blob.type === "image/webp" ? "webp" : "jpg"}`, {
      type: blob.type,
      lastModified: file.lastModified,
    });
  } catch {
    return file;
  }
}

/**
 * Compresses files one at a time so dozens of phone photos don't exhaust memory.
 * `onProgress` receives how many files are done, for the upload UI.
 * Throws a message for the admin if any file is HEIC: most browsers can't show it.
 */
export async function compressImagesForUpload(
  files: File[],
  onProgress?: (done: number) => void
): Promise<File[]> {
  const heicFile = files.find(isHeic);
  if (heicFile) {
    throw new Error(
      `"${heicFile.name}" es una foto HEIC de iPhone y no se ve en la mayoría de los navegadores. Conviértela a JPG y vuelve a subirla.`
    );
  }

  const result: File[] = [];
  for (const file of files) {
    result.push(await compressImageForUpload(file));
    onProgress?.(result.length);
  }
  return result;
}

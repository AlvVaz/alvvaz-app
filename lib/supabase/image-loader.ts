// next/image loader (images.loaderFile). Images are never processed by Vercel:
// - Supabase Storage public files are resized by Supabase Image Transformations
//   (Pro plan; billed per distinct origin image per month, capped by the org Spend Cap).
// - Local files from /public are already WebP and are served as-is from the CDN.
// If a resized image fails to load (e.g. the monthly transformation quota is used up),
// FallbackImage switches to the original file.

const OBJECT_PATH = "/storage/v1/object/public/";
const RENDER_PATH = "/storage/v1/render/image/public/";

// Uploads are stored at 2000px max (lib/supabase/public-uploads.ts); asking for more
// only upscales. Supabase accepts up to 3000.
const MAX_WIDTH = 2000;

type LoaderParams = { src: string; width: number; quality?: number };

function isSupabasePublicObject(src: string) {
  try {
    const url = new URL(src);
    return url.hostname.endsWith(".supabase.co") && url.pathname.startsWith(OBJECT_PATH);
  } catch {
    return false;
  }
}

export default function imageLoader({ src, width, quality }: LoaderParams) {
  if (isSupabasePublicObject(src)) {
    const url = new URL(src);
    url.pathname = url.pathname.replace(OBJECT_PATH, RENDER_PATH);
    url.searchParams.set("width", String(Math.min(width, MAX_WIDTH)));
    url.searchParams.set("quality", String(quality || 75));
    return url.toString();
  }

  // Local or other files: no resizing. The width param only satisfies next/image's
  // loader check; static files ignore it.
  return `${src}${src.includes("?") ? "&" : "?"}w=${width}`;
}

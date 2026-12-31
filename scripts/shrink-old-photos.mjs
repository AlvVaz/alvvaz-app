#!/usr/bin/env node
// One-time job: give every heavy magazine/promotion photo a small WebP copy and point
// the site at it. Same rule as new uploads (lib/supabase/public-uploads.ts). Originals
// are never changed or deleted.
//
//   node --env-file=.env.local scripts/shrink-old-photos.mjs            preview, writes nothing
//   node --env-file=.env.local scripts/shrink-old-photos.mjs --upload   add the copies to Storage
//   node --env-file=.env.local scripts/shrink-old-photos.mjs --switch   point the database at them
//   node --env-file=.env.local scripts/shrink-old-photos.mjs --undo <backup.json>
//
// Order: --upload, deploy the "unoptimized" change, then --switch. Switching before the
// deploy would make Supabase resize (and count) every copy as a new image.
// Add --limit <n> to preview or upload only the first n photos.
import { mkdir, readFile, writeFile } from "node:fs/promises";

import { PrismaClient } from "@prisma/client";
import { createClient } from "@supabase/supabase-js";
import sharp from "sharp";

const MAX_DIMENSION = 2000;
const WEBP_QUALITY = 82;
const CACHE_CONTROL = "604800"; // 7 days
const HEAVY_BYTES = 500_000;
const CONCURRENCY = 4;
const PUBLIC_PATH = "/storage/v1/object/public/";

const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const mode = ["--upload", "--switch", "--undo"].find((name) => args.includes(name)) ?? "preview";
const limit = args.includes("--limit") ? Number(option("--limit")) : Infinity;
if (Number.isNaN(limit)) throw new Error("--limit needs a number");

const supabaseUrl = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabase = createClient(supabaseUrl, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});
const prisma = new PrismaClient();
const mb = (bytes) => `${(bytes / 1e6).toFixed(1)} MB`;

async function runPool(items, worker) {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (queue.length) await worker(queue.shift());
    })
  );
}

/** Splits a public Storage URL of this project into bucket and path; null for anything else. */
function parseUrl(fileUrl) {
  if (!fileUrl?.startsWith(`${supabaseUrl}${PUBLIC_PATH}`)) return null;
  const [bucket, ...rest] = decodeURIComponent(new URL(fileUrl).pathname.slice(PUBLIC_PATH.length)).split("/");
  return { bucket, path: rest.join("/") };
}

/** issues/<id>/1.jpg -> issues/<id>/web/1-jpg.webp */
function copyPath(path) {
  const slash = path.lastIndexOf("/") + 1;
  const name = path.slice(slash).replace(/\.([^/.]+)$/, (_, ext) => `-${ext.toLowerCase()}`);
  return `${path.slice(0, slash)}web/${name}.webp`;
}

const publicUrl = (bucket, path) => supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl;

/** Size, type and cache header of a public file, without downloading it. */
async function inspect(url) {
  const response = await fetch(url, { headers: { Range: "bytes=0-0" } });
  await response.arrayBuffer();
  if (!response.ok) return null;
  return {
    size: Number(response.headers.get("content-range")?.split("/")[1] ?? response.headers.get("content-length")),
    type: response.headers.get("content-type") ?? "",
    cacheable: /max-age=\d+/.test(response.headers.get("cache-control") ?? ""),
  };
}

/** Every photo the site can show, one entry per file. */
async function findPhotos() {
  const [items, issues, images] = await Promise.all([
    prisma.magazineItem.findMany({ where: { kind: "IMAGE" }, select: { fileUrl: true } }),
    prisma.magazineIssue.findMany({ select: { thumbnailUrl: true } }),
    prisma.promotionImage.findMany({ select: { fileUrl: true } }),
  ]);
  const urls = new Set([...items, ...images].map((row) => row.fileUrl));
  for (const issue of issues) if (issue.thumbnailUrl) urls.add(issue.thumbnailUrl);

  const photos = [];
  for (const oldUrl of urls) {
    const source = parseUrl(oldUrl);
    if (!source || /(^|\/)web\/[^/]+\.webp$/.test(source.path)) continue; // not ours, or already a copy
    const newPath = copyPath(source.path);
    photos.push({ ...source, oldUrl, newPath, newUrl: publicUrl(source.bucket, newPath) });
  }
  return photos;
}

async function findPhotosToShrink() {
  const photos = await findPhotos();
  const found = [];
  await runPool(photos, async (photo) => {
    const info = await inspect(photo.oldUrl);
    if (!info) return console.warn("Missing file, skipped:", photo.path);
    if (/svg|gif/.test(info.type)) return;
    if (info.size > HEAVY_BYTES || !info.cacheable) found.push({ ...photo, size: info.size });
  });
  console.log(`${photos.length} photos in use, ${found.length} need a small copy (${mb(found.reduce((sum, p) => sum + p.size, 0))}).`);
  return found.sort((a, b) => a.path.localeCompare(b.path));
}

async function makeCopies(upload) {
  const photos = (await findPhotosToShrink()).slice(0, limit);
  let before = 0;
  let after = 0;
  let done = 0;
  const failed = [];
  await runPool(photos, async (photo) => {
    try {
      const response = await fetch(photo.oldUrl);
      if (!response.ok) throw new Error(`download ${response.status}`);
      const copy = await sharp(Buffer.from(await response.arrayBuffer()))
        .rotate() // apply the phone's rotation flag, which WebP output drops
        .resize({ width: MAX_DIMENSION, height: MAX_DIMENSION, fit: "inside", withoutEnlargement: true })
        .webp({ quality: WEBP_QUALITY })
        .toBuffer();
      if (upload) {
        const { error } = await supabase.storage
          .from(photo.bucket)
          .upload(photo.newPath, copy, { contentType: "image/webp", cacheControl: CACHE_CONTROL, upsert: true });
        if (error) throw error;
      }
      before += photo.size;
      after += copy.length;
      done += 1;
      if (done % 25 === 0) console.log(`  ${done}/${photos.length}`);
    } catch (error) {
      failed.push(`${photo.path}: ${error.message}`);
    }
  });
  console.log(`${upload ? "Uploaded" : "Previewed"} ${done} copies: ${mb(before)} -> ${mb(after)}, avg ${Math.round(after / Math.max(done, 1) / 1000)} KB.`);
  if (!upload) console.log("Preview only, nothing was written.");
  if (failed.length) throw new Error(`${failed.length} failed, run again:\n${failed.join("\n")}`);
}

async function switchToCopies() {
  const photos = await findPhotosToShrink();
  const missing = [];
  await runPool(photos, async (photo) => {
    const copy = await inspect(photo.newUrl);
    if (!copy || copy.type !== "image/webp" || !copy.size) missing.push(photo.path);
  });
  if (missing.length) {
    throw new Error(`${missing.length} photos have no copy yet, run --upload first. Nothing was changed.\n${missing.join("\n")}`);
  }

  const byUrl = new Map(photos.map((photo) => [photo.oldUrl, photo]));
  const oldUrls = [...byUrl.keys()];
  const [items, issues, images] = await Promise.all([
    prisma.magazineItem.findMany({ where: { fileUrl: { in: oldUrls } }, select: { id: true, fileUrl: true, metadata: true } }),
    prisma.magazineIssue.findMany({ where: { thumbnailUrl: { in: oldUrls } }, select: { id: true, thumbnailUrl: true } }),
    prisma.promotionImage.findMany({ where: { fileUrl: { in: oldUrls } }, select: { id: true, fileUrl: true, storagePath: true } }),
  ]);

  await mkdir("backups", { recursive: true });
  const backupFile = `backups/photo-urls-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  await writeFile(backupFile, JSON.stringify({ items, issues, images }, null, 2));
  console.log("Old links saved to", backupFile);

  // All or nothing, so the site never ends up half switched.
  await prisma.$transaction([
    ...items.map(({ id, fileUrl, metadata }) => {
      const { newUrl, newPath, path } = byUrl.get(fileUrl);
      // storagePath is the file the admin "delete" button removes.
      const data = { fileUrl: newUrl, metadata: { ...metadata, storagePath: newPath, originalStoragePath: path } };
      return prisma.magazineItem.update({ where: { id }, data });
    }),
    ...issues.map(({ id, thumbnailUrl }) =>
      prisma.magazineIssue.update({ where: { id }, data: { thumbnailUrl: byUrl.get(thumbnailUrl).newUrl } })
    ),
    ...images.map(({ id, fileUrl }) => {
      const { newUrl, newPath } = byUrl.get(fileUrl);
      return prisma.promotionImage.update({ where: { id }, data: { fileUrl: newUrl, storagePath: newPath } });
    }),
  ]);
  console.log(`Switched ${items.length} magazine pages, ${issues.length} covers, ${images.length} promotion photos.`);
  console.log(`To go back: --undo ${backupFile}`);
}

async function undo(backupFile) {
  if (!backupFile) throw new Error("--undo needs the backup file");
  const { items, issues, images } = JSON.parse(await readFile(backupFile, "utf8"));
  // updateMany: a row deleted since the switch is skipped instead of failing the undo.
  await prisma.$transaction([
    ...items.map(({ id, ...data }) => prisma.magazineItem.updateMany({ where: { id }, data })),
    ...issues.map(({ id, ...data }) => prisma.magazineIssue.updateMany({ where: { id }, data })),
    ...images.map(({ id, ...data }) => prisma.promotionImage.updateMany({ where: { id }, data })),
  ]);
  console.log("Old links restored.");
}

try {
  if (mode === "--switch") await switchToCopies();
  else if (mode === "--undo") await undo(option("--undo"));
  else await makeCopies(mode === "--upload");
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}

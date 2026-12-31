# TODO

## Security

- [ ] **Contract PDF route has no auth.** `app/contratos/[id]/pdf/route.ts` lives outside `/admin` and `/api/admin`, so `proxy.ts` does not check the session. Anyone with a contract id can download that contract's PDF. Move it under a protected path or add an admin check in the handler.
- [ ] **Contracts bucket may be public.** `app/api/admin/contracts/[id]/pdf/route.ts` calls `getPublicUrl` and stores the result in `fileUrl`. Check in the Supabase dashboard whether the contracts bucket is public. If it is, make it private and serve files only through signed URLs or the authenticated route. (2026-11-15: Supabase `listBuckets` reports `contracts` as private; the stored `fileUrl` from `getPublicUrl` would not work publicly.)

## Trips: completed status late / local vs prod mismatch (2026-12-02)

- **Report:** contract #2479 (trip 2026-11-05 -> 2026-11-08) moved to "Viajes completados" 1-2 days after it ended. Local and prod showed different completed trips.
- **Data:** clean. All trip dates are `YYYY-MM-DD`, none malformed. Issue is in how "today" and months are computed.
- **Causes found:**
  1. "Today" came from the server clock: UTC on Vercel, `America/Edmonton` on the dev Mac. From 17:00 local until midnight, prod was already on tomorrow.
  2. Month grouping (`getTripMonthKey`/`getTripYear` in `lib/trips/admin-list.ts`) parses `"YYYY-MM-01"` as UTC midnight and reads it in local time. On local, 21 completed trips departing on the 1st land in the previous month (e.g. #2223 under October). A Jan 1 departure could vanish from the local list.
  3. `unstable_cache` (30s) on `/admin/viajes` returns the stale entry first and refreshes in the background. First visit of the day shows the list from the last visit, often the day before. The "Completado" label is computed live in the browser, so it was right while the trip still sat under upcoming.
  4. Rule was `returnDate < today`: a trip ending Nov 8 only counted as completed on Nov 9.
- **Decisions:** business timezone is San Luis Potosí (`America/Mexico_City`). A trip counts as completed on its return day, from 12:00 noon (usual hotel checkout). Only the return date is stored, not the flight time, so one cutoff hour applies to every trip. Fixes go one at a time.
- [x] **Fix 1:** `getBusinessToday()` in `lib/trips/admin-list.ts`, used for the completed/upcoming split, `currentYear` on the page, and the client "Completado" label.
- [x] **Fix 2:** `getTripYearMonth()` reads year/month from the `YYYY-MM-DD` text; `createdAt` fallback uses business time. Checked against the DB under UTC, Edmonton and Mexico City: same month counts in all three (Nov 2026 = 35), 0 misgrouped trips.
- [x] **Fix 3:** `app/admin/viajes/page.tsx` passes `today` (business date) into `getCachedTripsPageData`. `unstable_cache` builds its key from the arguments (`${fixedKey}-${JSON.stringify(args)}` in Next 16.1.1), so a new day misses the cache and builds a fresh list instead of serving yesterday's. Same-day 30s cache and tag invalidation on edits unchanged. Only the Viajes page cache is affected.
- [x] **Fix 4:** `getTripsCompletedThrough()` = business date of (now - 12h). Completed `returnDate <= completedThrough`, upcoming `> completedThrough` (or no return date); same rule for the "Completado" label. The Viajes cache key uses `completedThrough`, so it changes at noon. Checked: #2479 (returns Nov 8) is upcoming at 11:59 and completed at 12:00 SLP under UTC and Edmonton; every trip lands in exactly one list (545 + 113 = 658).
- **Status (2026-12-03):** all 4 fixes done, lint and typecheck clean (only the pre-existing `admin/clients` error in generated `.next/dev/types`). Committed on `master` as `de36e0a` together with the quote calendar fix below. Files: `lib/trips/admin-list.ts`, `app/admin/viajes/page.tsx`, `app/admin/viajes/TripsSection.tsx`.
- **DB load:** no change. Same queries; the Viajes cache now also rebuilds once a day at noon. No database load problem was found.
- [x] **Commit:** `de36e0a` on `master` (trips + quotes in one commit).
- [x] **Pushed** to `origin/master` (`de36e0a`).
- [ ] **Check the production deploy** went out on Vercel.
- [ ] **Verify in the browser** (logged in, local and prod after deploy): same upcoming/completed lists and month counts on both. Not done from this workspace.
- [ ] **Cleanup (optional):** `toDateOnly` in `lib/trips/admin-list.ts` is no longer used.

## Cotizaciones: Regreso calendar jumps to next year (2026-12-03)

- **Report (client):** quoting 27-30 May 2027, the Regreso calendar opened on May 2028 and had to be scrolled back by hand. "En ocasiones".
- **Cause:** a new quote copied the previous quote's dates (`createQuoteDataFrom`). Salida/Regreso are stored without a year ("27 may"), and `shortDateOnOrAfter` in `lib/quotes/derived.ts` picks the first year where Regreso is on or after Salida. Moving Salida past the old Regreso (old 20-25 may 2027, new Salida 27 may) made Regreso 25 may 2028, and the calendar opens on that. Reproduced with the real code.
- **Decisions:** no dates suggested from the old quote. Changing Salida by hand always clears Regreso (date and time), even if it still fits. Trips never last more than 2 weeks (agency).
- [x] New quotes start with Fechas de viaje, Salida, Regreso, both flight times and the liquidación date empty ("N días antes" still carries over). `lib/quotes/types.ts`.
- [x] Changing Salida clears Regreso date, Regreso time and Fechas de viaje; they fill again when Regreso is picked. Picking Fechas de viaje still fills both dates. `lib/quotes/derived.ts`.
- [x] Regreso calendar opens on Salida's month when there are no travel dates (`departureToIso` exported). `app/admin/cotizaciones/DateFields.tsx`.
- **Checked:** scripted runs of `applyDerivedFields` / `createQuoteDataFrom`: client's case, small Salida change, fresh quote, Fechas de viaje across New Year (28 dic -> 3 ene), liquidación follows Salida. Lint and typecheck clean. Committed in `de36e0a`.
- **Known limit:** picking a Regreso earlier than Salida in the calendar is still read as next year; kept on purpose so New Year trips work.
- [ ] **Verify in the browser:** new quote from a previous one starts with empty dates; change Salida on a saved quote and check Regreso clears and its calendar opens on Salida's month.

## Cotizaciones: Pago total for trips too close for a deposit (2026-12-24)

- **Report (client):** for trips leaving in a few days, agents typed "PAGO TOTAL" in Mínimo por persona, and the quote read "Con $PAGO TOTAL como mínimo por persona", "$" with no amount and a liquidación date already past.
- [x] Reserva con, Liquidación and the "1" note switch to the Pago total texts, by date or by typing words instead of an amount. Rules in `feat-quoting.md`. Aéreo, terrestre and internacional; Abierta unchanged.
- **Checked:** deposit quotes render exactly as before on all four types, date and typing rules scripted, editor tested in Chrome with a fake API. Lint and typecheck clean.
- [ ] **Verify in the browser** (logged in): new quote with a close Salida, save, open the PDF.

## Storage egress (2026-11-15)

- **Problem:** Supabase Free plan cached egress hit 17.82 / 5 GB in the 18 Oct-18 Nov 2026 cycle (also over in the previous cycle). Supabase warned the org would be restricted from 17 Nov 2026 if still over quota; usage resets 18 Nov. Free plan overages are not billed; restriction lifts at reset or immediately on upgrade to Pro. Owner was considering Pro to avoid downtime.
- **Cause:** public `magazine` bucket is 678 MB / 400 files; pages are 2-5 MB phone photos and recent issues are 40-86 MB each. `FlipBook` loaded them raw with `<img>`, and every page downloads on open. Public files were served with `cache-control: private, no-cache` because `uploadToSignedUrl` without options stores `max-age=undefined` (storage-js 2.78.0). The carousel preloaded raw originals instead of the `next/image` variant.
- **Files:** `lib/supabase/public-uploads.ts` (new), `app/admin/magazine/UploadItemForm.tsx`, `app/admin/promociones/NewPromotionForm.tsx`, `app/admin/promociones/PromotionImagesManager.tsx`, `components/image-carousel.tsx`, `components/magazine/FlipBook.tsx`, `app/magazine/page.tsx`, `next.config.ts`.
- **Changes (PR #27 `fix/storage-egress`, PR #28 `fix/magazine-next-image`, both merged to `master` at `c36ac43`):**
  - Admin uploads (magazine, promotions) compress images in the browser to WebP, max 2000px, quality 0.82, one file at a time. PDF, GIF, SVG, HEIC and decode failures upload unchanged; the original is kept if WebP isn't smaller. Uploads send `cacheControl` 7 days.
  - Upload UI shows "Optimizando imágenes X/Y" during compression. Compressed names keep the original extension (`1.jpg` -> `1-jpg.webp`) to avoid clashes; magazine item titles and `originalName` still use the picked file's name. No new upload limits.
  - Carousel preload uses `getImageProps` with the same `sizes`, so it hits the optimized URL.
  - `FlipBook` pages and `/magazine` covers use `next/image` (Vercel serves resized WebP; Supabase is fetched once per image size).
  - `images.minimumCacheTTL` = 31 days. With the 4h default plus Supabase's `no-cache`, every image would re-optimize every 4h, costing Vercel transformations (Hobby: 5K/month) and re-downloading originals from Supabase.
- **Backend/database:** no schema, data or storage changes. Read-only scripts only (bucket listing, DB URL host check).
- **Decisions:** fix display and new uploads first; leave existing originals untouched (no production data overwrite). 7-day browser cache for new uploads; 31-day optimizer cache is safe because uploads never overwrite (upsert off). Vercel Hobby is acceptable while the project is in development.
- **Validation:** typecheck and lint clean (one pre-existing error in generated `.next/dev/types` also on `master`; lint warnings pre-existing). Playwright on local dev (desktop 1440px, mobile 390px): one full view of "Promociones en Mazatlán 2027" went from 82 MB to 7.6 MB, biggest page 4.95 MB -> 228 KB, 0 direct Supabase requests, 0 broken images after warm cache, prices readable. All 249 magazine image URLs in the DB are on `*.supabase.co` (allowed in `remotePatterns`). Production deploy not verified from this workspace.
- **Concerns:** local dev hit Next's 7s upstream fetch timeout on cold cache (37 blank pages) because all pages request at once; Vercel's optimizer should not, but verify. Re-uploading a file with the same name after deleting it could show the old image for up to 31 days (optimizer) / 7 days (browser).
- **Security:** no credentials, tokens or env vars added or exposed. Service role key only used locally in read-only scratch scripts outside the repo. `listBuckets` reports `contracts`, `quotes` and `transaction-receipts` as private; `magazine` and `promotions` public (intended).
- [x] **Verify after deploy:** replaced by the checks in "No image resizing" (2026-12-31).
- [x] **Supabase plan:** the org is on Pro (cycle 16 Dec-16 Jan).
- [ ] **Orphan files:** `magazine` bucket has 400 files but the DB references 249 images (~150 unused). Clean up to free storage (0.56 / 1 GB used).
- [x] **Shrink existing originals:** done 2026-12-31 with small copies; see "No image resizing".
- [x] **Flipbook loads every page on open:** fixed 2026-12-31; it loads only nearby pages.
- [ ] **Low priority:** admin thumbnails (magazine/promotion managers) still use raw `<img>`; admin-only traffic.
- [ ] **Landing hero preload (speed, not egress):** `ImageCarousel` with `priority` preloads all 16 hero images at 1920w (~5 MB on desktop), competing with `BG1.jpg` (live site: LCP 2.9s / load 5.5s desktop, LCP 0.25s mobile). Preload only current/next/prev slides. `public/roma1.jpg` (13 MB) and `public/Europa/europa-5.jpg` (12 MB) are oversized sources.
- [ ] **Vercel Hobby plan (revisit before launch):** Hobby is for non-commercial use per Vercel's fair use terms, so the live business site may need Pro. Over Hobby image limits, new images fail with 402 (cached ones keep working); no charges.
- [ ] **Merged branches:** `fix/storage-egress` and `fix/magazine-next-image` can be deleted locally and on GitHub.

## No image resizing (2026-12-31, PR #32 `fix/no-image-resizing`)

**Status: live.** Merged to `master` (`559fc4c`), deployed, and the photo links in the DB point at the small copies. Replaces the approach in "Images off Vercel" below.

- **Problem:** Supabase image transformations at 316 / 100 for the 16 Dec-16 Jan cycle. Vercel image cache reads were also over (317K / 300K).
- **Cause:** 278 public photos uploaded before 2026-11-15 were still ~2 MB each, so something had to resize them on the fly. Each earlier fix only moved that work to another service, and its quota broke next (Supabase egress, then Vercel, then Supabase transformations). Supabase counts each different photo once per cycle, and the public site shows exactly 316 (264 magazine, 52 promotions), so it went over every cycle regardless of traffic. The home page uses none.
- **Files:** `next.config.ts`, `components/magazine/FlipBook.tsx`, `components/image-carousel.tsx`, `app/magazine/page.tsx`, `lib/supabase/public-uploads.ts`, `app/api/admin/magazine/upload-url/route.ts`, `app/api/admin/promociones/upload-url/route.ts`, `scripts/shrink-old-photos.mjs` (new), `.gitignore`. Removed `lib/supabase/image-loader.ts` and `components/fallback-image.tsx`.
- **Changes:**
  - `images.unoptimized: true`: files are served as stored. Neither Vercel nor Supabase resizes anything.
  - `FlipBook` loads only the pages around the open one (2 behind, 3 ahead). At normal phone speeds the shared link used to request the whole issue on open; `loading="lazy"` did not prevent it.
  - **Uploads:** stored names are unique (`<timestamp>-<index>-<name>`), so a photo replaced under the same name shows right away. HEIC files are rejected with a message in Spanish. If the browser can't write WebP (Safari), photos are compressed to JPEG instead of going up full size.
- **Storage and database (production data, no schema change):**
  - 299 photos (including unpublished promotions) got a WebP copy in a `web/` subfolder: 594 MB -> 80 MB. Originals were not changed or deleted.
  - Links updated in one transaction: 238 `MagazineItem`, 11 `MagazineIssue` covers, 61 `PromotionImage`. `storagePath` points at the copy; magazine items keep the old path in `metadata.originalStoragePath`.
  - **Undo:** `node --env-file=.env.local scripts/shrink-old-photos.mjs --undo backups/photo-urls-2026-12-31T21-40-09-131Z.json`. That backup is git-ignored and exists only on the dev Mac. Undoing puts the ~2 MB files back on the site.
- **Decisions:** shrink files once instead of resizing on the fly; keep the originals as backup; stay on the current plans with no extra monthly cost. Don't turn resizing back on: every photo would count against a quota again.
- **Checked on production:** all 316 photos load with 7-day caching, average 263 KB, 0 `/render/image/` links. The 38-page issue on a phone loads 4 photos / 0.9 MB on open (was 38 / 8 MB). Build passes; lint and typecheck show only errors that were already on `master`.
- **Assumption:** the Safari path was tested by simulating it in Chrome, not in Safari.
- [ ] **Test the admin forms logged in:** upload one photo to a magazine and one to a promotion, and check they show on the site. Try a HEIC file too.
- [ ] **Until 2027-01-16:** Supabase still shows 316 / 100 because the count can't go down mid-cycle. Spend Cap stays ON (owner's decision), so Supabase could restrict the project; clients, contracts and quotes are in the same database. Watch the billing email. If it happens, turn Spend Cap off (about $5 on the next invoice) and leave it off until the reset.
- [ ] **After 2027-01-16:** Usage > Storage Image Transformations should stay at 0. If it grows, something is requesting `/render/image/` URLs again.
- [ ] **Leftover files in Storage:** deleting a whole magazine or promotion doesn't delete its files, and deleting a switched photo removes only the small copy. Not urgent (about 1 of 100 GB used). The originals can go once the new setup has proven itself.
- [ ] **Merged branch:** `fix/no-image-resizing` can be deleted locally and on GitHub.
- **Security:** no credentials, tokens or env vars added or exposed. The script reads its keys from `.env.local`.

## Images off Vercel (2026-12-18, branch `image-loader`)

**Replaced on 2026-12-31 by "No image resizing" above.** The loader and `FallbackImage` no longer exist. The shrunk `/public` images are still in use.

- **Problem:** Vercel Hobby image optimization over limit (cache writes 209K/100K, reads 351K/300K, transformations 4.8K/5K). Over the limit, new images fail with 402. Owner wants no Vercel image processing and no extra cost.
- **Changes:**
  - `lib/supabase/image-loader.ts` (`images.loader: "custom"`): Supabase Storage public images go through Supabase Image Transformations (`/render/image/public/...`, width capped at 2000). Local `/public` files are served as-is. Vercel never processes images.
  - `components/fallback-image.tsx`: if a resized image fails, it reloads the original file. Used by `FlipBook`, `/magazine` covers and `ImageCarousel`.
  - Site images in `/public` shrunk once (46 of 58 changed; 11 already small kept; 2000px max, same name/format, EXIF rotation applied): 50 MB -> ~12.9 MB (`roma1.jpg` 13 MB -> 350 KB). `logoalvvaz.png` left untouched (embedded in contract/quote PDFs).
  - `next.config.ts`: removed `minimumCacheTTL` and `remotePatterns` (only used by Vercel's optimizer).
- **Supabase cost:** Pro includes 100 distinct origin images/month, then $5 per 1,000. Hard block is the org **Spend Cap ON** (Billing > Cost Control), which disallows over-usage instead of billing it. Past the quota, `FallbackImage` shows originals. `/promociones` alone has ~55 Supabase images, so the quota will likely run out early each month.
- **Validation:** typecheck and lint clean. Loader URL tests pass. One real Supabase transform: 468 KB JPEG -> 81 KB WebP at 828px. Local home page has 0 `/_next/image` URLs. Supabase pages not checked locally (no DB on plane Wi-Fi).
- [x] **Owner:** Supabase Spend Cap is ON (seen 2026-12-31).
- [x] **Verify on preview:** no longer applies; nothing requests `/render/image/` now.
- [x] **Old uploads (before 2026-11-15):** small copies with 7-day caching made 2026-12-31.
- [ ] **Compute:** project is on Nano; Pro's compute credit may cover Micro (check before changing; restart ~1-2 min).

## Contract PDF file name (2026-12-23)

- **Request:** save contracts as `CONTRATO 2443 NOMBRE DEL CLIENTE.pdf` instead of the trip title and number.
- **Changes:** `buildContractPdfName()` in `lib/contracts/file-name.ts`, used by the save, view and send actions and the PDF's internal title. Printed design and storage paths unchanged.
- **Existing contracts:** new file name applies right away; the internal title updates when the PDF is generated again.
- [ ] **Verify in the browser:** save and view a contract PDF, check the name.
- [ ] **Possible bug (not touched):** the send button in `ContractForm.tsx` expects `signedUrl` from `POST /api/admin/contracts/[id]/pdf`, which only returns `fileUrl` and `storagePath`.

## Contract PDF template (2026-10-29)

- **Files:** production HTML/CSS is in `lib/contracts/render-pdf.ts`; `design/contrato-reserva/contrato.html` is the synchronized reference. This close-out is recorded in `todo.md`; no routes, dependencies, environment files, backend logic, storage, schema or database data changed.
- **UI:** typography was enlarged about 10% while retaining one US Letter page. The destination title now matches cotizaciones with uppercase Montserrat 800 from the valid `public/fonts/Montserrat-Variable.ttf`; the logo is 1.22in wide; final header top padding is 0.12in. Vertical whitespace was tightened around the policy block and reassigned to a 42px signing area. "Lee antes de firmar" was removed, and the agency label is now "Firma de la agencia".
- **Bug fixed:** `.pad` had higher specificity than the old `header` rule, so the requested header padding computed to zero. The rule is now `header.pad`, making the configured top padding effective. The contract no longer depends on the invalid legacy Montserrat files.
- **Decisions:** keep production and reference templates in sync; reuse the cotización PDF title font; preserve the current fixed policy copy and one-page layout; make no auth, storage or data-model changes as part of the visual work.
- **Validation/current status:** the reference rendered through local headless Chrome as one 816×1056 page with no overflow or clipped footer. Focused ESLint, TypeScript and diff checks passed. The template changes are on `master` / `origin/master` through PR #26 (`47048dd`); only these documentation close-out edits remain local and uncommitted. Production deployment has not been verified from this workspace.
- **Follow-ups/concerns:** verify a production preview with representative long destinations, multiple description rows and many note chips, since those can add height beyond the reference sample. Existing stored contract PDFs may need regeneration after deployment to receive the new design. The unauthenticated public route and possible public contracts bucket remain separate open security items above.
- **Security:** no credentials, tokens, environment variables or secrets were added, changed, logged or exposed.

## Database migrations

- [ ] **Adopt Supabase CLI without resetting the DB.** Deferred. Decide first:
  - A) CLI handles only the Supabase-side tables (`contract_transactions`, `transaction_attachments`, `payment_plans`, `payment_installments`), and Prisma keeps the rest.
  - B) CLI takes over the whole schema, and Prisma is used only as the client.

  Safe steps:
  1. Back up the database (`supabase db dump` / `pg_dump`).
  2. Install the CLI with `brew install supabase/tap/supabase`.
  3. Run `supabase init`.
  4. Link the project with `supabase login` + `supabase link`, or skip linking and pass `--db-url` (session pooler, port 5432).
  5. Run `supabase migration list` (read-only). Verify the tables, indexes and policies from both SQL files exist on the remote.
  6. Run `supabase migration repair --status applied 20260511120000 20260513120000`.
  7. Before every real push, run `supabase db push --dry-run`.
- [ ] **Never** run `supabase db reset --linked` or `prisma migrate dev` against the remote DB. The Supabase tables look like drift to Prisma, so `migrate dev` may offer a reset.
- [ ] **Keep the Supabase CLI access token out of the repo.** It has access to every project on the account. Store it as a CI secret (`SUPABASE_ACCESS_TOKEN`) if CI is added.
- [ ] **Clean up the Prisma migration history.**
  - `20260203212904_npx_prisma_migrate_deploy` has a command as its name.
  - `MagazineIssue_sortOrder_idx` is dropped in three migrations: `20260203212904`, `20260203220000` and `20260204021057`.
  - Two migrations are both named `add_trip_prep_stage`.

  Don't rewrite applied migrations. Document the history, or squash it into a baseline later.
- [ ] **Migration history drift.** `20260512120000_add_contract_general_notes` was applied by hand but never recorded. If it's still pending, mark it applied with `prisma migrate resolve --applied 20260512120000_add_contract_general_notes` before running `migrate deploy`. Going forward, always ship schema changes as a migration and apply them with `migrate deploy`, never by hand.
- [ ] **Prisma CLI can't run migrations with the current env setup.** It only reads `.env`, and `DATABASE_URL` in `.env.local` points at the transaction pooler (port 6543), which `prisma migrate` doesn't support. Add a `DIRECT_URL` (session pooler, port 5432) and `directUrl = env("DIRECT_URL")` to `schema.prisma`.
- [ ] **Deploys don't run migrations.** `build` only runs `prisma generate`. Apply migrations by hand, or add a `prisma migrate deploy` step to CI.
- [ ] **Decide what to do with `db/schema.sql`.** It's an old draft schema that nothing uses. Remove it or mark it as legacy.

## Cotizaciones (quoting tool)

Merged to master (PRs #12, #13). Setup is done: `quotes` bucket, migration, `CHROME_EXECUTABLE_PATH`, and local save + PDF all work (5 quotes saved, all with PDFs).

- [x] Create the private `quotes` bucket.
- [x] Apply the `20261014120000_add_quotes` migration.
- [x] Add `CHROME_EXECUTABLE_PATH` to `.env.local`.
- [x] Test saving and PDF generation locally.
- [ ] Commit the 2026-10-18 round on `feat/quoting` (quote types, terrestre list, Punto de salida, Menores, phone, file name, footer line, logo), merge master in, open the PR.
- [ ] On a Vercel preview deploy, check PDF generation (Chromium bundle size, cold start, the 60s `maxDuration`).
- [ ] Ask the agency: on terrestre, keep the room type in "# noches de hospedaje", or drop it?
- [ ] Ask the agency for the final aéreo baggage ("1 maleta de 15 kg…") and Traslados wording.
- [ ] Later (deferred): WhatsApp "Enviar" straight to the client's number (`clientPhone`). A wa.me link can't attach the PDF; pick between open chat + download, an expiring PDF link, or the WhatsApp Business API.

## Magazine (branch `feat/magazine-fix`)

Titles in styled text ("𝗦𝗔𝗟𝗜𝗗𝗔𝗦 𝟮𝟬𝟮𝟳") produced `issue-<timestamp>` links, and issue links showed no WhatsApp preview. Fixed in code: `slugify` converts styled text to plain letters, issue pages send Open Graph tags (title, description, AlvVaz logo), and the site has a default preview image.

- [x] After the fix is deployed, rename the 3 old slugs in the DB (the old links then redirect via `RENAMED_MAGAZINE_SLUGS` in `lib/db/store.ts`):
  - `issue-1793122203631` → `salidas-a-cancun-en-enero-2027`
  - `issue-1793156586533` → `experiencias-fuera-de-mexico-2027`
  - `issue-1793162532118` → `salidas-a-cancun-en-febrero-2027`
- [x] Check the WhatsApp preview with a new share (title, description and the AlvVaz logo).
- [x] Slugs stay fixed after creation: editing a title no longer changes the link (`updateMagazineIssue`).
- [x] "Contactar" on a shared magazine opens the WhatsApp of the admin who sent it (Enviar adds `?asesor=<admin id>`; falls back to /contacto). The `whatsapp` column was added in the SQL editor and `20261028120000_add_admin_whatsapp` recorded as applied (2026-10-28). After deploy, each admin adds their WhatsApp in Settings → Mi perfil.

## Code health

- [ ] **Existing lint errors.** `npm run lint` reports 23 errors and 26 warnings, in these files:
  - `app/api/admin/contracts/[id]/pdf/route.ts` (9 errors)
  - `PromotionFields.tsx`, `AddAdminCard.tsx`, `app/page.tsx`
  - `ClientsDashboard.tsx`, `MagazineIssuesManager.tsx`, `MagazineItemsManager.tsx`, `NewIssueForm.tsx`
  - `PromocionesGrid.tsx`, `navbar.tsx`, `themed-select.tsx`
- [ ] **Existing type errors.** `npx tsc --noEmit` fails on the Clients and Settings pages: `searchParams` must be a `Promise` (Next 15+ page props).
- [ ] **Unused broken font files.** `public/fonts/Montserrat-Bold.ttf`, `Montserrat-Regular.ttf` and both `Rubik-*.ttf` are saved GitHub HTML pages, not fonts. Current contract and quote PDFs use the valid `Montserrat-Variable.ttf`, so rendering is unaffected; remove or replace the legacy files when cleaning up assets.

## Dependencies

- [ ] **Upgrade Next.js.** `next@16.1.1` has critical advisories in `npm audit`, including proxy/middleware bypasses, and `proxy.ts` is what protects `/admin`. Also flagged: `xlsx` (prototype pollution, ReDoS), plus dev-only tooling. All were already there before this branch.

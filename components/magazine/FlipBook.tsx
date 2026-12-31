"use client";

import Image from "next/image";
import HTMLFlipBook from "react-pageflip";
import {
  createContext,
  forwardRef,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";

type MagazinePage = {
  id: string;
  pageNumber: number;
  imageUrl: string;
  title?: string;
};

type FlipBookProps = {
  pages: MagazinePage[];
  className?: string;
};

const PORTRAIT_RATIO = 2 / 3;
const MAX_BOOK_WIDTH = 1200;
const BOOK_GUTTER = 24;
const MOBILE_BREAKPOINT = 768;
// One page fills the screen on mobile; on desktop two pages share MAX_BOOK_WIDTH.
const PAGE_SIZES = `(max-width: ${MOBILE_BREAKPOINT}px) 100vw, ${MAX_BOOK_WIDTH / 2}px`;

// Pages loaded around the open one: the previous spread, the open spread and the next.
const PAGES_BEHIND = 2;
const PAGES_AHEAD = 3;

// Index of the open page. A context (not a prop) so turning a page doesn't rebuild the
// children of HTMLFlipBook, which would reload the whole book.
const OpenPageContext = createContext(0);

type FlipPageProps = MagazinePage & { index: number };

const FlipPage = forwardRef<HTMLDivElement, FlipPageProps>(({ imageUrl, title, pageNumber, index }, ref) => {
  const openPage = useContext(OpenPageContext);
  const isNear = index >= openPage - PAGES_BEHIND && index <= openPage + PAGES_AHEAD;
  // Once loaded, a page stays loaded.
  const [shouldLoad, setShouldLoad] = useState(isNear);
  if (isNear && !shouldLoad) setShouldLoad(true);

  return (
    <div ref={ref} className="h-full w-full bg-white">
      <div className="relative h-full w-full overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[0_20px_50px_rgba(15,23,42,0.08)]">
        {/* loading="lazy" is not enough: phones requested every page of the issue on open,
            because the pages are stacked until the flipbook script hides them. */}
        {shouldLoad ? (
          <Image
            src={imageUrl}
            alt={title ? `${title} — Página ${pageNumber}` : `Página ${pageNumber}`}
            fill
            sizes={PAGE_SIZES}
            className="object-contain"
            loading="eager"
          />
        ) : null}
        <span className="absolute bottom-4 right-5 rounded-full bg-white/80 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.2em] text-slate-500 shadow-sm">
          {pageNumber}
        </span>
      </div>
    </div>
  );
});
FlipPage.displayName = "FlipPage";

export function FlipBook({ pages, className }: FlipBookProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  const [openPage, setOpenPage] = useState(0);

  useEffect(() => {
    if (!containerRef.current) return;
    const element = containerRef.current;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) {
        setContainerWidth(entry.contentRect.width);
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const sizing = useMemo(() => {
    const safeWidth = Math.max(containerWidth, 320);
    const isMobile = safeWidth < MOBILE_BREAKPOINT;
    const bookWidth = Math.min(safeWidth, MAX_BOOK_WIDTH);
    const pageWidth = isMobile ? bookWidth : (bookWidth - BOOK_GUTTER) / 2;
    const pageHeight = pageWidth / PORTRAIT_RATIO;

    return {
      isMobile,
      pageWidth,
      pageHeight,
      minWidth: Math.max(260, pageWidth * 0.8),
      minHeight: Math.max(380, pageHeight * 0.8),
      maxWidth: pageWidth,
      maxHeight: pageHeight,
    };
  }, [containerWidth]);

  const wrapperStyle = useMemo<CSSProperties>(
    () => ({
      paddingBottom: sizing.pageHeight ? Math.round(sizing.pageHeight * 0.04) : undefined,
    }),
    [sizing.pageHeight]
  );

  const book = useMemo(
    () => (
      <HTMLFlipBook
        width={Math.round(sizing.pageWidth)}
        height={Math.round(sizing.pageHeight)}
        size="stretch"
        minWidth={Math.round(sizing.minWidth)}
        maxWidth={Math.round(sizing.maxWidth)}
        minHeight={Math.round(sizing.minHeight)}
        maxHeight={Math.round(sizing.maxHeight)}
        startPage={0}
        flippingTime={700}
        startZIndex={0}
        autoSize
        maxShadowOpacity={0.35}
        showCover={false}
        mobileScrollSupport
        drawShadow
        usePortrait={sizing.isMobile}
        useMouseEvents
        swipeDistance={30}
        clickEventForward
        showPageCorners
        disableFlipByClick={false}
        className="mx-auto"
        style={{}}
        onFlip={(event: { data: number }) => {
          // TODO: Analytics tracking for page turns.
          setOpenPage(event.data);
        }}
      >
        {pages.map((page, index) => (
          <FlipPage key={page.id} {...page} index={index} />
        ))}
      </HTMLFlipBook>
    ),
    [pages, sizing]
  );

  return (
    <div ref={containerRef} className={className} style={wrapperStyle}>
      <OpenPageContext.Provider value={openPage}>{book}</OpenPageContext.Provider>
    </div>
  );
}

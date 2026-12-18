"use client";

import Image, { type ImageProps } from "next/image";
import { useState } from "react";

// next/image that falls back to the original file when the resized copy fails
// (e.g. Supabase's monthly image transformation quota is used up), so visitors
// never see a broken image.
export function FallbackImage({ alt, onError, unoptimized, ...props }: ImageProps) {
  const [failed, setFailed] = useState(false);

  return (
    <Image
      {...props}
      alt={alt}
      unoptimized={unoptimized || failed}
      onError={(event) => {
        if (!failed) setFailed(true);
        onError?.(event);
      }}
    />
  );
}

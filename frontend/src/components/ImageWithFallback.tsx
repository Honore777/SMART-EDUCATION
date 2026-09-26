'use client';

import Image from 'next/image';
import { useEffect, useState } from 'react';

interface ImageWithFallbackProps {
  src: string;
  alt: string;
  className?: string;
  priority?: boolean;
}

export function ImageWithFallback({ src, alt, className = '', priority = false }: ImageWithFallbackProps) {
  const [currentSrc, setCurrentSrc] = useState(src);
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setCurrentSrc(src);
    setHasError(false);
  }, [src]);

  if (hasError || !currentSrc) {
    return <div className={`hero-gradient ${className}`} aria-label={alt} />;
  }

  return (
    <div className={`relative overflow-hidden ${className}`}>
      <Image
        src={currentSrc}
        alt={alt}
        fill
        sizes="(max-width: 768px) 100vw, 50vw"
        className="object-cover"
        onError={() => setHasError(true)}
        priority={priority}
        unoptimized
      />
    </div>
  );
}

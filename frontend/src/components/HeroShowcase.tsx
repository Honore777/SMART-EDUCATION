'use client';

import { useCallback, useEffect, useState } from 'react';
import Image from 'next/image';
import { useTranslations } from 'next-intl';
import { publicImage } from '@/lib/images';
import { cn } from '@/lib/cn';
import {
  CalendarCheck,
  Wallet,
  GraduationCap,
  Package,
  Globe,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';

/**
 * Auto-rotating hero showcase: each slide pairs a photo with the feature it
 * belongs to, stays long enough to read, then hands over to the next.
 * Pauses on hover/focus so a visitor reading a slide is never interrupted,
 * and dots/arrows allow manual control.
 */

const SLIDE_MS = 6500;

const SLIDES = [
  { key: 'attendance', img: 'teacher.webp', icon: CalendarCheck },
  { key: 'finance',    img: 'finance.webp', icon: Wallet },
  { key: 'marks',      img: 'student.webp', icon: GraduationCap },
  { key: 'stock',      img: 'stock.webp',   icon: Package },
  { key: 'i18n',       img: 'staff.webp',   icon: Globe },
] as const;

export function HeroShowcase() {
  const t = useTranslations('home');
  const [active, setActive] = useState(0);
  const [paused, setPaused] = useState(false);

  const go = useCallback((i: number) => {
    setActive((i + SLIDES.length) % SLIDES.length);
  }, []);

  useEffect(() => {
    if (paused) return;
    const timer = setInterval(() => setActive((a) => (a + 1) % SLIDES.length), SLIDE_MS);
    return () => clearInterval(timer);
  }, [paused, active]);

  const slide = SLIDES[active];
  const Icon = slide.icon;

  return (
    <div
      className="group/showcase relative"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <div className="relative overflow-hidden rounded-3xl border border-ink-200 bg-white shadow-float">
        {/* Slides */}
        <div className="relative h-64 bg-ink-100 sm:h-80">
          {SLIDES.map((s, i) => (
            <div
              key={s.key}
              aria-hidden={i !== active}
              className={cn(
                'absolute inset-0 transition-all duration-700 ease-out',
                i === active
                  ? 'translate-y-0 scale-100 opacity-100'
                  : 'pointer-events-none translate-y-3 scale-[0.98] opacity-0'
              )}
            >
              <Image
                src={publicImage(s.img)}
                alt={t(`feature_${s.key}`)}
                fill
                unoptimized
                priority={i === 0}
                sizes="(max-width: 1024px) 100vw, 45vw"
                className={cn('object-cover', i === active && 'animate-kenburns')}
              />
            </div>
          ))}

          {/* Arrows — visible on hover/focus only */}
          <button
            type="button"
            onClick={() => go(active - 1)}
            aria-label="Previous"
            className="absolute left-3 top-1/2 -translate-y-1/2 rounded-full bg-white/90 p-2 text-ink-700 shadow-card opacity-0 transition hover:bg-white focus-visible:opacity-100 group-hover/showcase:opacity-100"
          >
            <ChevronLeft size={18} />
          </button>
          <button
            type="button"
            onClick={() => go(active + 1)}
            aria-label="Next"
            className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full bg-white/90 p-2 text-ink-700 shadow-card opacity-0 transition hover:bg-white focus-visible:opacity-100 group-hover/showcase:opacity-100"
          >
            <ChevronRight size={18} />
          </button>
        </div>

        {/* Caption */}
        <div className="px-6 pb-5 pt-5">
          <div key={slide.key} className="animate-slide-up">
            <div className="mb-3 inline-flex items-center gap-2 rounded-full bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-700">
              <Icon size={14} />
              {t(`feature_${slide.key}`)}
            </div>
            <p className="min-h-[2.75rem] text-sm leading-relaxed text-ink-600">
              {t(`slide_${slide.key}_desc`)}
            </p>
          </div>

          {/* Dots + progress */}
          <div className="mt-4 flex items-center gap-2">
            {SLIDES.map((s, i) => (
              <button
                key={s.key}
                type="button"
                onClick={() => go(i)}
                aria-label={t(`feature_${s.key}`)}
                className={cn(
                  'relative h-1.5 overflow-hidden rounded-full bg-ink-200 transition-all duration-300',
                  i === active ? 'w-10' : 'w-4 hover:bg-ink-300'
                )}
              >
                {i === active && (
                  <span
                    key={`fill-${active}`}
                    className={cn(
                      'absolute inset-y-0 left-0 rounded-full bg-brand-600 animate-progress-fill',
                      paused && '[animation-play-state:paused]'
                    )}
                    style={{ animationDuration: `${SLIDE_MS}ms` }}
                  />
                )}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

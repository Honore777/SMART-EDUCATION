'use client';

import { useCallback, useEffect, useState } from 'react';
import Image from 'next/image';
import { useTranslations } from 'next-intl';
import { publicImage } from '@/lib/images';
import { cn } from '@/lib/cn';
import {
  CalendarCheck,
  GraduationCap,
  Wallet,
  Package,
  BookOpen,
  Globe,
} from 'lucide-react';

/**
 * Rotating feature spotlight for the landing page.
 *
 * The six features take turns: the active tab fills over ROTATE_MS while the
 * matching photo card is displayed, then the next feature slides in. Clicking
 * a tab jumps straight to that feature; hovering pauses the rotation.
 */

const ROTATE_MS = 6000;

const FEATURES = [
  { key: 'attendance', img: 'teacher.webp',          icon: CalendarCheck },
  { key: 'marks',      img: 'student.webp',          icon: GraduationCap },
  { key: 'finance',    img: 'finance.webp',          icon: Wallet },
  { key: 'stock',      img: 'stock.webp',            icon: Package },
  { key: 'library',    img: 'staff.webp',            icon: BookOpen },
  { key: 'i18n',       img: 'hero-illustration.webp', icon: Globe },
] as const;

export function FeatureSpotlight() {
  const t = useTranslations('home');
  const [active, setActive] = useState(0);
  const [paused, setPaused] = useState(false);

  const go = useCallback((i: number) => {
    setActive((i + FEATURES.length) % FEATURES.length);
  }, []);

  useEffect(() => {
    if (paused) return;
    const timer = setInterval(
      () => setActive((a) => (a + 1) % FEATURES.length),
      ROTATE_MS
    );
    return () => clearInterval(timer);
  }, [paused, active]);

  const current = FEATURES[active];

  return (
    <div
      className="grid items-center gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      {/* Feature tabs — double as progress indicators */}
      <div className="flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:gap-1.5 lg:overflow-visible lg:pb-0">
        {FEATURES.map((f, i) => {
          const Icon = f.icon;
          const isActive = i === active;
          return (
            <button
              key={f.key}
              type="button"
              onClick={() => go(i)}
              className={cn(
                'relative flex shrink-0 items-center gap-3 overflow-hidden rounded-xl px-4 py-3 text-left transition-colors',
                isActive
                  ? 'bg-white text-ink-900 shadow-card'
                  : 'text-ink-500 hover:bg-white/70 hover:text-ink-800'
              )}
            >
              <span
                className={cn(
                  'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-colors',
                  isActive ? 'bg-brand-600 text-white' : 'bg-ink-100 text-ink-500'
                )}
              >
                <Icon size={17} />
              </span>
              <span className="whitespace-nowrap text-sm font-medium lg:whitespace-normal">
                {t(`feature_${f.key}`)}
              </span>
              {/* Time remaining on this slide */}
              {isActive && (
                <span
                  key={`progress-${active}`}
                  className={cn(
                    'absolute inset-x-0 bottom-0 h-0.5 origin-left bg-brand-500 animate-progress-fill',
                    paused && '[animation-play-state:paused]'
                  )}
                  style={{ animationDuration: `${ROTATE_MS}ms` }}
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Rotating card */}
      <div className="card-elevated overflow-hidden p-0">
        <div className="relative h-56 bg-ink-100 sm:h-72">
          {FEATURES.map((f, i) => (
            <div
              key={f.key}
              aria-hidden={i !== active}
              className={cn(
                'absolute inset-0 transition-all duration-700 ease-out',
                i === active
                  ? 'translate-x-0 opacity-100'
                  : 'pointer-events-none translate-x-6 opacity-0'
              )}
            >
              <Image
                src={publicImage(f.img)}
                alt={t(`feature_${f.key}`)}
                fill
                unoptimized
                sizes="(max-width: 1024px) 100vw, 55vw"
                className="object-cover"
              />
            </div>
          ))}
        </div>

        <div key={current.key} className="animate-slide-up p-6">
          <h3 className="mb-2 font-semibold text-ink-900">
            {t(`feature_${current.key}`)}
          </h3>
          <p className="text-sm leading-relaxed text-ink-600">
            {t(`feature_${current.key}_desc`)}
          </p>
        </div>
      </div>
    </div>
  );
}

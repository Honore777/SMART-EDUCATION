import { cn } from '@/lib/cn';

/**
 * Decorative Imigongo ribbon. Always placed *beside* content, never behind
 * it — the pattern is far too high-contrast to carry text.
 *
 * The strip is sized by height only (`auto 100%`) so each motif keeps its
 * proportions and repeats seamlessly across any screen width. Keep it at
 * least ~3rem tall: below that the geometry collapses into visual noise.
 */
export function ImigongoBand({ className }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={cn('w-full border-y border-ink-900/80 bg-repeat-x bg-center', className)}
      style={{
        backgroundImage: "url('/images/imigongo-band.webp')",
        backgroundSize: 'auto 100%',
      }}
    />
  );
}

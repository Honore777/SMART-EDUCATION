'use client';

import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/routing';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { HeroShowcase } from '@/components/HeroShowcase';
import { FeatureSpotlight } from '@/components/FeatureSpotlight';
import { Reveal } from '@/components/Reveal';
import {
  GraduationCap,
  Wallet,
  BarChart3,
  Bell,
  Clock,
  Check,
  ArrowRight,
  Quote,
  Users,
  Building2,
  ShieldCheck,
  Smartphone,
  Plus,
  Lock,
} from 'lucide-react';

const STEP_ICONS = [Building2, Users, BarChart3] as const;
const ROLE_ICONS = [GraduationCap, Wallet, ShieldCheck] as const;
const PROOF_ICONS = [Clock, Check, Bell] as const;
const FAQ_COUNT = 8;

export default function HomePage() {
  const t = useTranslations('home');

  const stats = [1, 2, 3, 4].map((n) => ({
    value: t(`stat_${n}_value`),
    label: t(`stat_${n}_label`),
  }));

  const faqs = Array.from({ length: FAQ_COUNT }, (_, i) => ({
    q: t(`faq_${i + 1}_q`),
    a: t(`faq_${i + 1}_a`),
  }));

  return (
    <div className="min-h-screen bg-white">
      <Header />

      {/* Hero — light, calm, with the rotating feature showcase */}
      <section className="relative overflow-hidden border-b border-ink-200/70 bg-gradient-to-b from-brand-50/70 to-white">
        <div
          className="pointer-events-none absolute -right-32 -top-32 h-[28rem] w-[28rem] rounded-full bg-brand-100/60 blur-3xl"
          aria-hidden
        />
        <div className="relative mx-auto max-w-7xl px-6 pb-20 pt-12 lg:pb-28 lg:pt-20">
          <div className="grid items-center gap-14 lg:grid-cols-2">
            <div className="max-w-2xl">
              <h1 className="mb-6 font-display text-4xl font-bold leading-[1.1] tracking-tight text-ink-900 md:text-5xl lg:text-[3.4rem]">
                {t('hero_title')}
              </h1>

              <p className="mb-9 max-w-xl text-lg leading-relaxed text-ink-600 md:text-xl">
                {t('hero_subtitle')}
              </p>

              <div className="mb-10 flex flex-wrap items-center gap-4">
                <Link href="/register" className="btn-cta">
                  {t('get_started')}
                  <ArrowRight size={18} />
                </Link>
                <Link
                  href="/login"
                  className="inline-flex items-center justify-center gap-2 rounded-full border border-ink-300 bg-white px-7 py-3.5 font-semibold text-ink-800 transition hover:border-ink-400 hover:bg-ink-50"
                >
                  {t('sign_in')}
                </Link>
              </div>

              <div className="flex flex-wrap gap-x-7 gap-y-2.5 text-sm text-ink-600">
                {PROOF_ICONS.map((Icon, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-brand-50 text-brand-700">
                      <Icon size={13} />
                    </span>
                    <span>{t(`proof_${i + 1}`)}</span>
                  </div>
                ))}
              </div>
            </div>

            <HeroShowcase />
          </div>
        </div>
      </section>

      {/* Stats band */}
      <section className="border-b border-ink-200/70 bg-white">
        <div className="mx-auto max-w-7xl px-6 py-14">
          <Reveal>
            <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-4 lg:gap-0 lg:divide-x lg:divide-ink-200/70">
              {stats.map(({ value, label }) => (
                <div key={label} className="lg:px-10 lg:first:pl-0 lg:last:pr-0">
                  <p className="font-display text-4xl font-bold tracking-tight text-brand-700">
                    {value}
                  </p>
                  <p className="mt-2 text-sm leading-relaxed text-ink-500">{label}</p>
                </div>
              ))}
            </div>
          </Reveal>
        </div>
      </section>

      {/* Features — rotating spotlight */}
      <section id="features" className="bg-ink-50 py-20 lg:py-28">
        <div className="mx-auto max-w-7xl px-6">
          <Reveal className="mb-14 max-w-2xl">
            <p className="mb-3 text-sm font-semibold uppercase tracking-wider text-brand-700">
              {t('features_eyebrow')}
            </p>
            <h2 className="mb-4 font-display text-3xl font-bold tracking-tight text-ink-900 md:text-4xl">
              {t('features_title')}
            </h2>
            <p className="text-lg text-ink-600">{t('features_subtitle')}</p>
          </Reveal>

          <FeatureSpotlight />
        </div>
      </section>

      {/* Built for every desk */}
      <section className="py-20 lg:py-28">
        <div className="mx-auto max-w-7xl px-6">
          <Reveal className="mb-14 max-w-2xl">
            <p className="mb-3 text-sm font-semibold uppercase tracking-wider text-brand-700">
              {t('roles_eyebrow')}
            </p>
            <h2 className="mb-4 font-display text-3xl font-bold tracking-tight text-ink-900 md:text-4xl">
              {t('roles_title')}
            </h2>
            <p className="text-lg text-ink-600">{t('roles_subtitle')}</p>
          </Reveal>

          <div className="grid gap-6 md:grid-cols-3">
            {ROLE_ICONS.map((Icon, i) => {
              const n = i + 1;
              return (
                <Reveal key={n} delay={i * 100} className="h-full">
                  <div className="group h-full rounded-2xl border border-ink-200 bg-white p-7 transition duration-300 hover:-translate-y-1 hover:border-brand-200 hover:shadow-float">
                    <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-xl bg-brand-50 text-brand-700 transition-colors duration-300 group-hover:bg-brand-700 group-hover:text-white">
                      <Icon size={22} />
                    </div>
                    <h3 className="mb-4 text-lg font-semibold text-ink-900">{t(`role_${n}_title`)}</h3>
                    <ul className="space-y-3">
                      {[1, 2, 3].map((p) => (
                        <li key={p} className="flex items-start gap-3 text-sm leading-relaxed text-ink-600">
                          <span className="mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-success-50">
                            <Check size={11} className="text-success-600" />
                          </span>
                          {t(`role_${n}_point_${p}`)}
                        </li>
                      ))}
                    </ul>
                  </div>
                </Reveal>
              );
            })}
          </div>
        </div>
      </section>

      {/* How it works */}
      <section className="bg-ink-50 py-20 lg:py-28">
        <div className="mx-auto max-w-7xl px-6">
          <Reveal className="mb-14 text-center">
            <p className="mb-3 text-sm font-semibold uppercase tracking-wider text-brand-700">
              {t('steps_eyebrow')}
            </p>
            <h2 className="mb-4 font-display text-3xl font-bold tracking-tight text-ink-900 md:text-4xl">
              {t('steps_title')}
            </h2>
            <p className="mx-auto max-w-2xl text-lg text-ink-600">{t('steps_subtitle')}</p>
          </Reveal>

          <div className="grid gap-6 md:grid-cols-3">
            {STEP_ICONS.map((Icon, i) => {
              const n = i + 1;
              return (
                <Reveal key={n} delay={i * 120} className="h-full">
                  <div className="relative h-full overflow-hidden rounded-2xl border border-ink-200 bg-white p-7 transition duration-300 hover:-translate-y-1 hover:border-brand-200 hover:shadow-float">
                    <span className="pointer-events-none absolute -right-1 -top-4 select-none font-display text-8xl font-bold text-brand-50">
                      0{n}
                    </span>
                    <div className="relative mb-5 flex h-12 w-12 items-center justify-center rounded-xl bg-brand-700 text-white">
                      <Icon size={22} />
                    </div>
                    <div className="relative mb-1.5 text-xs font-bold uppercase tracking-wider text-brand-700">
                      {t('step_label', { n })}
                    </div>
                    <h3 className="relative mb-2 text-lg font-semibold text-ink-900">{t(`step_${n}_title`)}</h3>
                    <p className="relative text-sm leading-relaxed text-ink-600">{t(`step_${n}_desc`)}</p>
                  </div>
                </Reveal>
              );
            })}
          </div>
        </div>
      </section>

      {/* Testimonials */}
      <section className="py-20 lg:py-28">
        <div className="mx-auto max-w-7xl px-6">
          <Reveal className="mb-14 max-w-2xl">
            <p className="mb-3 text-sm font-semibold uppercase tracking-wider text-brand-700">
              {t('testimonials_eyebrow')}
            </p>
            <h2 className="mb-4 font-display text-3xl font-bold tracking-tight text-ink-900 md:text-4xl">
              {t('testimonials_title')}
            </h2>
            <p className="text-lg text-ink-600">{t('testimonials_subtitle')}</p>
          </Reveal>

          <div className="grid gap-6 md:grid-cols-2">
            {[1, 2].map((n, i) => (
              <Reveal key={n} delay={i * 100} className="h-full">
                <div className="flex h-full flex-col rounded-2xl border border-ink-200 bg-white p-8 shadow-card">
                  <div className="mb-5 flex h-10 w-10 items-center justify-center rounded-full bg-brand-50 text-brand-700">
                    <Quote size={18} />
                  </div>
                  <p className="mb-7 flex-1 text-[1.05rem] leading-relaxed text-ink-800">
                    {t(`testimonial_${n}_quote`)}
                  </p>
                  <div className="flex items-center gap-3 border-t border-ink-100 pt-5">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-700 text-xs font-semibold text-white">
                      {t(`testimonial_${n}_initials`)}
                    </span>
                    <div>
                      <p className="text-sm font-semibold text-ink-900">{t(`testimonial_${n}_role`)}</p>
                      <p className="text-xs text-ink-500">{t(`testimonial_${n}_school`)}</p>
                    </div>
                  </div>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" className="bg-ink-50 py-20 lg:py-28">
        <div className="mx-auto max-w-7xl px-6">
          <div className="grid gap-12 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <Reveal>
              <p className="mb-3 text-sm font-semibold uppercase tracking-wider text-brand-700">
                {t('faq_eyebrow')}
              </p>
              <h2 className="mb-4 font-display text-3xl font-bold tracking-tight text-ink-900 md:text-4xl">
                {t('faq_title')}
              </h2>
              <p className="mb-8 text-lg text-ink-600">{t('faq_subtitle')}</p>
              <a
                href="https://wa.me/250781290496"
                target="_blank"
                rel="noopener noreferrer"
                className="btn-secondary rounded-full px-6 py-3"
              >
                {t('faq_contact')}
                <ArrowRight size={16} />
              </a>
            </Reveal>

            <Reveal delay={100}>
              <div className="space-y-3">
                {faqs.map(({ q, a }, i) => (
                  <details
                    key={q}
                    open={i === 0}
                    className="group rounded-2xl border border-ink-200 bg-white px-6 py-1 transition hover:border-brand-200 open:border-brand-200 open:shadow-card"
                  >
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-4 font-semibold text-ink-900 [&::-webkit-details-marker]:hidden">
                      {q}
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink-100 text-ink-600 transition group-open:rotate-45 group-open:bg-brand-700 group-open:text-white">
                        <Plus size={16} />
                      </span>
                    </summary>
                    <p className="pb-5 pr-12 text-sm leading-relaxed text-ink-600">{a}</p>
                  </details>
                ))}
              </div>
            </Reveal>
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="relative overflow-hidden bg-brand-900 py-20 lg:py-28">
        <div
          className="pointer-events-none absolute -bottom-24 left-1/2 h-72 w-[42rem] -translate-x-1/2 rounded-full bg-brand-600/30 blur-3xl"
          aria-hidden
        />
        <Reveal className="relative mx-auto max-w-4xl px-6 text-center">
          <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3.5 py-1.5 text-sm font-medium text-white">
            <Smartphone size={15} />
            <span>{t('cta_badge')}</span>
          </div>
          <h2 className="mb-4 font-display text-3xl font-bold tracking-tight text-white md:text-4xl">
            {t('cta_title')}
          </h2>
          <p className="mx-auto mb-9 max-w-2xl text-lg text-brand-100">{t('cta_subtitle')}</p>
          <div className="flex flex-wrap items-center justify-center gap-4">
            <Link
              href="/register"
              className="inline-flex items-center justify-center gap-2 rounded-full bg-white px-7 py-3.5 font-semibold text-brand-800 shadow-sm transition hover:bg-brand-50"
            >
              {t('get_started')}
              <ArrowRight size={18} />
            </Link>
            <Link href="/login" className="btn-cta-ghost">
              {t('sign_in')}
            </Link>
          </div>
          <p className="mt-8 inline-flex items-center gap-2 text-sm text-brand-200">
            <Lock size={14} />
            {t('cta_security')}
          </p>
        </Reveal>
      </section>

      <Footer />
    </div>
  );
}

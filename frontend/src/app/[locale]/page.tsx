'use client';

import { useTranslations } from 'next-intl';
import Image from 'next/image';
import { Link } from '@/i18n/routing';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { publicImage } from '@/lib/images';
import {
  CalendarCheck,
  GraduationCap,
  Wallet,
  Package,
  BookOpen,
  Globe,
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
  Sparkles,
} from 'lucide-react';

export default function HomePage() {
  const t = useTranslations('home');

  const features = [
    {
      key: 'feature_attendance',
      icon: CalendarCheck,
      desc: 'Mark a lesson register in under a minute. Guardians are told which subject their child missed before the day ends.',
    },
    {
      key: 'feature_marks',
      icon: GraduationCap,
      desc: 'Enter scores by subject and term, then generate report sheets and class standings without retyping anything.',
    },
    {
      key: 'feature_finance',
      icon: Wallet,
      desc: 'Record fees as they come in. Every student has a cashbook by year, term, and fee type — balances update instantly.',
    },
    {
      key: 'feature_stock',
      icon: Package,
      desc: 'Track food, supplies, and uniforms. You get a heads-up before anything runs out.',
    },
    {
      key: 'feature_library',
      icon: BookOpen,
      desc: 'Lend and receive books by student name, with due dates and overdue titles visible at a glance.',
    },
    {
      key: 'feature_i18n',
      icon: Globe,
      desc: 'Staff work in English, parents read alerts in Kinyarwanda — or switch the whole interface in one click.',
    },
  ];

  const steps = [
    {
      icon: Building2,
      title: 'Set up your school',
      desc: 'Create the academic year, add classes and subjects, then invite teachers, bursars, and librarians.',
    },
    {
      icon: Users,
      title: 'Add students and parents',
      desc: 'Register pupils into their class and issue parent access codes so guardians self-register.',
    },
    {
      icon: BarChart3,
      title: 'Run the day',
      desc: 'Take attendance, record marks, collect fees, and pull reports from one dashboard.',
    },
  ];

  const stats = [
    { value: '< 2 min', label: 'to mark a full class register' },
    { value: '11', label: 'staff roles with tailored permissions' },
    { value: '2', label: 'guardians notified per child, automatically' },
    { value: '100%', label: 'of records kept when a year rolls over' },
  ];

  const roles = [
    {
      icon: GraduationCap,
      title: 'Teachers & heads of class',
      points: ['Lesson registers per subject', 'Marks and class standings', 'Report what they witnessed'],
    },
    {
      icon: Wallet,
      title: 'Finance officers',
      points: ['Fees per class and fee type', 'Filterable payment register', 'Per-student cashbook history'],
    },
    {
      icon: ShieldCheck,
      title: 'Owners & administrators',
      points: ['Full setup and staff accounts', 'Audit trail of every action', 'Year-end promotion in one pass'],
    },
  ];

  const proofPoints = [
    { icon: Clock, text: 'Attendance in under 2 minutes a class' },
    { icon: Check, text: 'Fee reports in a few clicks' },
    { icon: Bell, text: 'Automatic parent alerts' },
  ];

  const testimonials = [
    {
      quote:
        'We used to lose half a day making fee reports. Now it takes three clicks, and parents can see their balance the same moment.',
      role: 'Bursar, day school',
    },
    {
      quote:
        'Parents used to stop me in the market asking about attendance. Now the message reaches them before the child gets home.',
      role: 'Headteacher, boarding school',
    },
  ];

  const faqs = [
    {
      q: 'Does it work on a phone?',
      a: 'Yes. Teachers mark registers from a handset, and the whole interface adapts down to small screens.',
    },
    {
      q: 'What happens at the end of the year?',
      a: 'One promotion pass moves each class up. Past attendance, marks, and payments stay exactly where they were.',
    },
    {
      q: 'Can two parents follow the same child?',
      a: 'Up to two guardians per student, each with their own login and their own notifications.',
    },
    {
      q: 'Who can see what?',
      a: 'Every role sees only its own work — a teacher cannot open the cashbook, and a bursar cannot edit marks.',
    },
  ];

  return (
    <div className="min-h-screen bg-white">
      <Header />

      {/* Hero */}
      <section className="relative overflow-hidden bg-white">
        <div
          className="pointer-events-none absolute -top-40 right-0 h-[32rem] w-[32rem] rounded-full bg-brand-100/50 blur-3xl"
          aria-hidden
        />
        <div className="relative mx-auto max-w-7xl px-6 pb-20 pt-16 lg:pb-28 lg:pt-24">
          <div className="grid items-center gap-12 lg:grid-cols-2">
            <div className="max-w-2xl">
              <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-brand-100 bg-brand-50 px-3.5 py-1.5 text-sm font-medium text-brand-700">
                <Sparkles size={15} />
                <span>Built for primary &amp; secondary schools in Rwanda</span>
              </div>

              <h1 className="mb-6 font-display text-4xl leading-[1.08] tracking-tight text-ink-900 md:text-5xl lg:text-6xl">
                {t('hero_title')}
              </h1>

              <p className="mb-8 max-w-xl text-lg leading-relaxed text-ink-600 md:text-xl">
                {t('hero_subtitle')}
              </p>

              <div className="mb-10 flex flex-wrap items-center gap-4">
                <Link href="/login" className="btn-cta">
                  {t('get_started')}
                  <ArrowRight size={18} />
                </Link>
                <Link href="#features" className="btn-ghost">
                  {t('learn_more')}
                </Link>
              </div>

              <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-ink-500">
                {proofPoints.map(({ icon: Icon, text }) => (
                  <div key={text} className="flex items-center gap-2">
                    <Icon size={16} className="text-success-600" />
                    <span>{text}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="relative">
              <div className="absolute inset-0 rounded-3xl bg-gradient-to-tr from-brand-100/60 to-transparent blur-2xl" />
              <div className="relative h-[320px] w-full overflow-hidden rounded-3xl border border-ink-200 bg-white p-4 shadow-float sm:h-[420px]">
                <Image
                  src={publicImage('illustration of how system connects parties of organization.jfif')}
                  alt="SmartEducation connects teachers, bursars, parents and administrators"
                  fill
                  unoptimized
                  className="object-contain p-4"
                  sizes="(max-width: 768px) 100vw, 50vw"
                  priority
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Stats band */}
      <section className="border-y border-ink-200 bg-ink-50">
        <div className="mx-auto grid max-w-7xl gap-8 px-6 py-12 sm:grid-cols-2 lg:grid-cols-4">
          {stats.map(({ value, label }) => (
            <div key={label}>
              <p className="font-display text-3xl tracking-tight text-ink-900">{value}</p>
              <p className="mt-1 text-sm leading-relaxed text-ink-600">{label}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Features */}
      <section id="features" className="py-20 lg:py-28">
        <div className="mx-auto max-w-7xl px-6">
          <div className="mb-14 max-w-2xl">
            <p className="mb-3 text-sm font-semibold uppercase tracking-wider text-brand-600">
              Everything in one place
            </p>
            <h2 className="mb-4 font-display text-3xl tracking-tight text-ink-900 md:text-4xl">
              {t('features_title')}
            </h2>
            <p className="text-lg text-ink-600">{t('features_subtitle')}</p>
          </div>

          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {features.map(({ key, icon: Icon, desc }) => (
              <div
                key={key}
                className="card-elevated group transition duration-300 hover:-translate-y-1 hover:border-brand-200"
              >
                <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-brand-50 text-brand-600 transition group-hover:bg-brand-600 group-hover:text-white">
                  <Icon size={22} />
                </div>
                <h3 className="mb-2 font-semibold text-ink-900">{t(key)}</h3>
                <p className="text-sm leading-relaxed text-ink-600">{desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Built for every desk */}
      <section className="bg-ink-50 py-20 lg:py-28">
        <div className="mx-auto max-w-7xl px-6">
          <div className="mb-14 max-w-2xl">
            <p className="mb-3 text-sm font-semibold uppercase tracking-wider text-brand-600">
              Role by role
            </p>
            <h2 className="mb-4 font-display text-3xl tracking-tight text-ink-900 md:text-4xl">
              Built for every desk in the school
            </h2>
            <p className="text-lg text-ink-600">
              Each person signs in and sees only their own work — no training on features they will never touch.
            </p>
          </div>

          <div className="grid gap-6 md:grid-cols-3">
            {roles.map(({ icon: Icon, title, points }) => (
              <div key={title} className="rounded-2xl border border-ink-200 bg-white p-6">
                <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-ink-900 text-white">
                  <Icon size={21} />
                </div>
                <h3 className="mb-3 font-semibold text-ink-900">{title}</h3>
                <ul className="space-y-2">
                  {points.map((point) => (
                    <li key={point} className="flex items-start gap-2 text-sm text-ink-600">
                      <Check size={15} className="mt-0.5 shrink-0 text-success-600" />
                      {point}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* How it works */}
      <section className="py-20 lg:py-28">
        <div className="mx-auto max-w-7xl px-6">
          <div className="mb-14 text-center">
            <h2 className="mb-4 font-display text-3xl tracking-tight text-ink-900 md:text-4xl">
              How it works
            </h2>
            <p className="mx-auto max-w-2xl text-ink-600">
              No day-long training needed. Most schools are recording real data within an hour.
            </p>
          </div>

          <div className="relative grid gap-8 md:grid-cols-3">
            <div className="absolute left-[16.666%] right-[16.666%] top-[2.25rem] -z-10 hidden h-0.5 bg-ink-200 md:block" />
            {steps.map(({ icon: Icon, title, desc }, i) => (
              <div key={title} className="text-center">
                <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-full bg-ink-900 text-white shadow-sm ring-4 ring-white">
                  <Icon size={24} />
                </div>
                <div className="mb-2 text-sm font-bold text-brand-600">Step {i + 1}</div>
                <h3 className="mb-2 font-semibold text-ink-900">{title}</h3>
                <p className="mx-auto max-w-xs text-sm leading-relaxed text-ink-600">{desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Testimonials */}
      <section className="bg-ink-50 py-20 lg:py-28">
        <div className="mx-auto max-w-7xl px-6">
          <div className="mb-14 max-w-2xl">
            <h2 className="mb-4 font-display text-3xl tracking-tight text-ink-900 md:text-4xl">
              What school staff say
            </h2>
            <p className="text-lg text-ink-600">
              Early users run small private schools and large boarding campuses — the pain points are the same.
            </p>
          </div>

          <div className="grid gap-6 md:grid-cols-2">
            {testimonials.map(({ quote, role }) => (
              <div key={role} className="rounded-2xl border border-ink-200 bg-white p-6 shadow-float">
                <Quote size={24} className="mb-4 text-brand-300" />
                <p className="mb-6 leading-relaxed text-ink-800">{quote}</p>
                <p className="text-sm font-medium text-ink-900">{role}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section className="py-20 lg:py-28">
        <div className="mx-auto max-w-4xl px-6">
          <h2 className="mb-10 text-center font-display text-3xl tracking-tight text-ink-900 md:text-4xl">
            Questions schools ask
          </h2>
          <div className="divide-y divide-ink-200 rounded-2xl border border-ink-200">
            {faqs.map(({ q, a }) => (
              <details key={q} className="group px-5 py-4">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium text-ink-900">
                  {q}
                  <ArrowRight
                    size={16}
                    className="shrink-0 text-ink-400 transition group-open:rotate-90"
                  />
                </summary>
                <p className="mt-2.5 text-sm leading-relaxed text-ink-600">{a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="hero-gradient py-20 lg:py-28">
        <div className="mx-auto max-w-4xl px-6 text-center">
          <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3.5 py-1.5 text-sm font-medium text-white backdrop-blur">
            <Smartphone size={15} />
            <span>Works on the phone already in your pocket</span>
          </div>
          <h2 className="mb-4 font-display text-3xl tracking-tight text-white md:text-4xl">
            Try it for your school
          </h2>
          <p className="mx-auto mb-8 max-w-2xl text-lg text-ink-200">
            No setup fees and no credit card. Get your staff marking attendance and recording fees today.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-4">
            <Link href="/register" className="btn-cta">
              {t('get_started')}
              <ArrowRight size={18} />
            </Link>
            <Link href="/login" className="btn-cta-ghost">
              Log in
            </Link>
          </div>
        </div>
      </section>

      <Footer />
    </div>
  );
}

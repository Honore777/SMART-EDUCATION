'use client';

import Image from 'next/image';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/routing';
import { publicImage } from '@/lib/images';
import { Globe, Instagram, Twitter, Linkedin, Video, MessageCircle, Phone, MapPin } from 'lucide-react';
import { ImigongoBand } from './ImigongoBand';

const socials = [
  { icon: Globe, label: 'Website', href: 'https://www.transeffex.com' },
  { icon: Instagram, label: 'Instagram', href: 'https://www.instagram.com/transeffex/' },
  { icon: Twitter, label: 'X', href: 'https://x.com/transeffex' },
  { icon: Video, label: 'TikTok', href: 'https://www.tiktok.com/@transeffexsolution' },
  { icon: Linkedin, label: 'LinkedIn', href: 'https://www.linkedin.com/mynetwork/grow/' },
  { icon: MessageCircle, label: 'WhatsApp', href: 'https://wa.me/250781290496' },
];

export function Footer() {
  const t = useTranslations('home');

  const product = [
    { label: t('nav_features'), href: '#features' },
    { label: t('nav_faq'), href: '#faq' },
    { label: t('footer_login'), href: '/login' },
    { label: t('footer_register'), href: '/register' },
    { label: t('footer_parent_register'), href: '/parent-register' },
  ];

  return (
    <footer className="bg-white">
      <ImigongoBand className="h-12 sm:h-16" />
      <div className="mx-auto max-w-7xl px-6 py-16">
        <div className="grid gap-12 md:grid-cols-12">
          {/* Brand */}
          <div className="md:col-span-5">
            <div className="mb-4 flex items-center gap-3">
              <Image
                src={publicImage('systemlogo.webp')}
                alt="SmartEducation"
                width={40}
                height={40}
                className="h-10 w-10 object-contain"
                unoptimized
              />
              <span className="font-display text-xl font-bold tracking-tight text-ink-900">SmartEducation</span>
            </div>
            <p className="mb-6 max-w-sm text-sm leading-relaxed text-ink-600">{t('footer_tagline')}</p>
            <div className="flex flex-wrap gap-2">
              {socials.map((s) => (
                <a
                  key={s.label}
                  href={s.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={s.label}
                  className="flex h-10 w-10 items-center justify-center rounded-lg border border-ink-200 text-ink-600 transition hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700"
                >
                  <s.icon size={18} />
                </a>
              ))}
            </div>
          </div>

          {/* Product */}
          <div className="md:col-span-3">
            <h4 className="mb-4 text-sm font-semibold uppercase tracking-wider text-ink-900">{t('footer_product')}</h4>
            <ul className="space-y-2.5 text-sm">
              {product.map((l) => (
                <li key={l.label}>
                  <Link href={l.href} className="text-ink-600 transition hover:text-brand-700">
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Contact */}
          <div className="md:col-span-4">
            <h4 className="mb-4 text-sm font-semibold uppercase tracking-wider text-ink-900">{t('footer_contact')}</h4>
            <ul className="space-y-3 text-sm text-ink-600">
              <li className="flex items-start gap-3">
                <MapPin size={16} className="mt-0.5 shrink-0 text-brand-700" />
                <address className="not-italic leading-relaxed">
                  {t('footer_office')}<br />
                  Kibagabaga Street 313 ST, House 10<br />
                  Kigali, Rwanda
                </address>
              </li>
              <li className="flex items-center gap-3">
                <Phone size={16} className="shrink-0 text-brand-700" />
                <a href="tel:+250781290496" className="transition hover:text-brand-700">+250 781 290 496</a>
              </li>
              <li className="flex items-center gap-3">
                <Globe size={16} className="shrink-0 text-brand-700" />
                <a
                  href="https://www.transeffex.com"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="transition hover:text-brand-700"
                >
                  transeffex.com
                </a>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-12 flex flex-col items-center justify-between gap-3 border-t border-ink-200 pt-8 text-sm text-ink-500 sm:flex-row">
          <p>© {new Date().getFullYear()} SmartEducation. {t('footer_rights')}</p>
          <p>
            {t('footer_powered')}{' '}
            <a
              href="https://www.transeffex.com"
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-brand-700 transition hover:text-brand-800"
            >
              Transeffex Solutions
            </a>
          </p>
        </div>
      </div>
    </footer>
  );
}

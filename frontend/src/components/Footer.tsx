'use client';

import { Link } from '@/i18n/routing';
import { Globe, Instagram, Twitter, Linkedin, Video, MessageCircle } from 'lucide-react';

const socials = [
  { icon: Globe, label: 'Website', href: 'https://www.transeffex.com' },
  { icon: Instagram, label: 'Instagram', href: 'https://www.instagram.com/transeffex/' },
  { icon: Twitter, label: 'X', href: 'https://x.com/transeffex' },
  { icon: Video, label: 'TikTok', href: 'https://www.tiktok.com/@transeffexsolution' },
  { icon: Linkedin, label: 'LinkedIn', href: 'https://www.linkedin.com/mynetwork/grow/' },
  { icon: MessageCircle, label: 'WhatsApp', href: 'https://wa.me/250781290496' },
];

export function Footer() {
  return (
    <footer className="bg-slate-900 text-slate-300">
      <div className="max-w-6xl mx-auto px-6 py-16">
        <div className="grid md:grid-cols-3 gap-12">
          {/* Brand */}
          <div>
            <h3 className="text-white text-xl font-bold mb-4">SmartEducation</h3>
            <p className="text-sm text-slate-400 mb-4">
              A complete, secure, and bilingual school management platform built for
              administrators, teachers, and parents.
            </p>
            <p className="text-sm">
              Powered by{' '}
              <a
                href="https://www.transeffex.com"
                target="_blank"
                rel="noopener noreferrer"
                className="text-indigo-400 hover:text-indigo-300 transition"
              >
                Transeffex Solutions
              </a>
            </p>
          </div>

          {/* Quick Links */}
          <div>
            <h4 className="text-white font-semibold mb-4">Quick Links</h4>
            <ul className="space-y-2 text-sm">
              <li>
                <Link href="/" className="hover:text-white transition">
                  Home
                </Link>
              </li>
              <li>
                <Link href="/login" className="hover:text-white transition">
                  Login
                </Link>
              </li>
              <li>
                <a
                  href="https://www.transeffex.com"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-white transition"
                >
                  Business Website
                </a>
              </li>
            </ul>
          </div>

          {/* Connect */}
          <div>
            <h4 className="text-white font-semibold mb-4">Connect</h4>
            <div className="flex flex-wrap gap-3">
              {socials.map((s) => (
                <a
                  key={s.label}
                  href={s.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={s.label}
                  className="p-2.5 bg-slate-800 rounded-lg hover:bg-slate-700 transition"
                >
                  <s.icon size={20} className="text-white" />
                </a>
              ))}
            </div>
            <p className="text-xs text-slate-500 mt-4">
              Replace the WhatsApp link with your number in Footer.tsx.
            </p>
          </div>
        </div>

        <div className="border-t border-slate-800 mt-12 pt-8 text-center text-sm text-slate-500">
          © {new Date().getFullYear()} SmartEducation. All rights reserved.
        </div>
      </div>
    </footer>
  );
}

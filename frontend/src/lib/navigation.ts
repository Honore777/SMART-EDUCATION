import {
  LayoutDashboard,
  Users,
  CalendarCheck,
  FileSpreadsheet,
  Wallet,
  Package,
  BookOpen,
  ShieldAlert,
  BarChart3,
  GraduationCap,
  UserCog,
  ScrollText,
  CalendarRange,
  Baby,
  Building2,
  Settings,
  School,
  Receipt,
  History,
  Trophy,
  FileCheck,
  FileCheck2,
  CalendarDays,
  Landmark,
  NotebookPen,
  CreditCard,
  Boxes,
  Scale,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export type Role =
  | 'platform_owner'
  | 'owner'
  | 'admin'
  | 'head_of_studies'
  | 'head_of_class'
  | 'teacher'
  | 'finance'
  | 'discipline'
  | 'discipline_manager'
  | 'store'
  | 'librarian'
  | 'parent';

export interface NavItem {
  href: string;
  /** Key inside the `nav` translation namespace. */
  key: string;
  /** English fallback so a missing translation never shows a raw key. */
  label: string;
  icon: LucideIcon;
  roles: Role[];
}

export interface NavSection {
  /** Section heading; omit for the top-level group. */
  title?: string;
  /** Key inside the `nav` namespace for the translated heading. */
  titleKey?: string;
  items: NavItem[];
}

const EVERY_STAFF: Role[] = [
  'owner',
  'admin',
  'head_of_studies',
  'head_of_class',
  'teacher',
  'finance',
  'discipline',
  'discipline_manager',
  'store',
  'librarian',
];

export const NAV_SECTIONS: NavSection[] = [
  {
    items: [
      {
        href: '/platform',
        key: 'platform',
        label: 'Platform',
        icon: Building2,
        roles: ['platform_owner'],
      },
      {
        href: '/dashboard',
        key: 'dashboard',
        label: 'Dashboard',
        icon: LayoutDashboard,
        roles: EVERY_STAFF,
      },
    ],
  },
  {
    title: 'Teaching',
    titleKey: 'section_teaching',
    items: [
      {
        href: '/students',
        key: 'students',
        label: 'Students',
        icon: Users,
        roles: ['owner', 'admin', 'head_of_studies', 'head_of_class', 'teacher'],
      },
      {
        href: '/attendance',
        key: 'attendance',
        label: 'Attendance',
        icon: CalendarCheck,
        roles: ['owner', 'admin', 'head_of_class', 'teacher'],
      },
      {
        href: '/marks',
        key: 'marks',
        label: 'Marks',
        icon: FileSpreadsheet,
        roles: ['owner', 'admin', 'head_of_class', 'teacher'],
      },
      {
        href: '/marks/submissions',
        key: 'submissions',
        label: 'Report selections',
        icon: FileCheck2,
        roles: ['owner', 'admin', 'head_of_studies', 'head_of_class', 'teacher'],
      },
      {
        href: '/marks/report-cards',
        key: 'report_cards',
        label: 'Report cards',
        icon: FileCheck,
        roles: ['owner', 'admin', 'head_of_studies', 'head_of_class'],
      },
      {
        href: '/marks/class-report',
        key: 'class_report',
        label: 'Class report',
        icon: Trophy,
        roles: ['owner', 'admin', 'head_of_studies', 'head_of_class'],
      },
      {
        href: '/timetable',
        key: 'timetable',
        label: 'Timetables',
        icon: CalendarDays,
        roles: ['owner', 'admin', 'head_of_studies', 'head_of_class', 'teacher'],
      },
      {
        href: '/discipline',
        key: 'discipline',
        label: 'Discipline',
        icon: ShieldAlert,
        roles: [
          'owner',
          'admin',
          'discipline_manager',
          'discipline',
          'head_of_class',
          'teacher',
        ],
      },
    ],
  },
  {
    title: 'Operations',
    titleKey: 'section_operations',
    items: [
      {
        href: '/finance',
        key: 'finance',
        label: 'Finance',
        icon: Wallet,
        roles: ['owner', 'admin', 'finance'],
      },
      {
        href: '/finance/payments',
        key: 'payments',
        label: 'Payment Register',
        icon: Receipt,
        roles: ['owner', 'admin', 'finance'],
      },
      {
        href: '/stock',
        key: 'stock',
        label: 'Stock',
        icon: Package,
        roles: ['owner', 'admin', 'store'],
      },
      {
        href: '/library',
        key: 'library',
        label: 'Library',
        icon: BookOpen,
        roles: ['owner', 'admin', 'librarian'],
      },
      {
        href: '/library/history',
        key: 'library_history',
        label: 'Lending Log',
        icon: History,
        roles: ['owner', 'admin', 'librarian'],
      },
      {
        href: '/reports',
        key: 'reports',
        label: 'Reports',
        icon: BarChart3,
        roles: [
          'owner',
          'admin',
          'head_of_studies',
          'head_of_class',
          'teacher',
          'finance',
          'discipline_manager',
        ],
      },
    ],
  },
  {
    title: 'Accounting',
    titleKey: 'section_accounting',
    items: [
      {
        href: '/accounting',
        key: 'accounting',
        label: 'Accounting',
        icon: Landmark,
        roles: ['owner', 'admin', 'finance'],
      },
      {
        href: '/accounting/journals',
        key: 'journals',
        label: 'Journal Entries',
        icon: NotebookPen,
        roles: ['owner', 'admin', 'finance'],
      },
      {
        href: '/accounting/expenses',
        key: 'expenses',
        label: 'Expenses',
        icon: CreditCard,
        roles: ['owner', 'admin', 'finance'],
      },
      {
        href: '/accounting/assets',
        key: 'assets',
        label: 'Fixed Assets',
        icon: Boxes,
        roles: ['owner', 'admin', 'finance'],
      },
      {
        href: '/accounting/reports',
        key: 'statements',
        label: 'Financial Statements',
        icon: Scale,
        roles: ['owner', 'admin', 'finance'],
      },
    ],
  },
  {
    title: 'Administration',
    titleKey: 'section_administration',
    items: [
      {
        href: '/promotion',
        key: 'promotion',
        label: 'Promotion',
        icon: GraduationCap,
        roles: ['owner', 'admin', 'head_of_class'],
      },
      {
        href: '/academic-years',
        key: 'academic_years',
        label: 'Academic Years',
        icon: CalendarRange,
        roles: ['owner', 'admin'],
      },
      {
        href: '/classes',
        key: 'classes',
        label: 'Classes & Subjects',
        icon: School,
        roles: ['owner', 'admin'],
      },
      {
        href: '/users',
        key: 'users',
        label: 'Staff Accounts',
        icon: UserCog,
        roles: ['owner', 'admin'],
      },
      {
        href: '/audit',
        key: 'audit',
        label: 'Audit Trail',
        icon: ScrollText,
        roles: ['owner', 'admin'],
      },
      {
        href: '/settings',
        key: 'settings',
        label: 'School Settings',
        icon: Settings,
        roles: ['owner'],
      },
    ],
  },
  {
    title: 'Family',
    titleKey: 'section_family',
    items: [
      {
        href: '/my-children',
        key: 'my_children',
        label: 'My Children',
        icon: Baby,
        roles: ['parent'],
      },
    ],
  },
];

/** Sections filtered down to what this role may actually open. */
export function navigationFor(role: string | undefined): NavSection[] {
  if (!role) return [];

  return NAV_SECTIONS.map((section) => ({
    ...section,
    items: section.items.filter((item) => item.roles.includes(role as Role)),
  })).filter((section) => section.items.length > 0);
}

export const ROLE_LABELS: Record<Role, string> = {
  platform_owner: 'Platform Owner',
  owner: 'School Owner',
  admin: 'Administrator',
  head_of_studies: 'Head of Studies',
  head_of_class: 'Head of Class',
  teacher: 'Teacher',
  finance: 'Finance Officer',
  discipline: 'Discipline Officer',
  discipline_manager: 'Discipline Manager',
  store: 'Store Keeper',
  librarian: 'Librarian',
  parent: 'Parent / Guardian',
};

export function roleLabel(role: string | undefined): string {
  if (!role) return 'Signed in';
  return ROLE_LABELS[role as Role] ?? role.replace(/_/g, ' ');
}

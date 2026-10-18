/** Shared API response types. */

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
  has_next: boolean;
  has_prev: boolean;
}

export interface StudentSuggestion {
  id: number;
  unique_key: string;
  full_name: string;
  gender?: string | null;
  photo_url?: string | null;
  classroom_id?: number | null;
  classroom_name?: string | null;
  level?: string | null;
  academic_year?: string | null;
  enrollment_status?: string | null;
  guardian_count: number;
}

export interface Student {
  id: number;
  unique_key: string;
  first_name: string;
  last_name: string;
  gender?: string | null;
  date_of_birth?: string | null;
  classroom_id: number;
  parent_id?: number | null;
  active: boolean;
  photo_url?: string | null;
  created_at: string;
}

export interface Classroom {
  id: number;
  name: string;
  level: string;
  head_of_class_id?: number | null;
  academic_year: string;
  created_at: string;
}

export interface AcademicYear {
  id: number;
  year: string;
  start_date?: string | null;
  end_date?: string | null;
  is_active: boolean;
  created_at: string;
}

export interface RosterRow {
  enrollment_id: number;
  student_id: number;
  unique_key: string;
  full_name: string;
  gender?: string | null;
  photo_url?: string | null;
  status: string;
  guardian_count: number;
}

export interface ParentCode {
  id: number;
  student_id: number;
  student_name?: string | null;
  code: string;
  max_uses: number;
  used_count: number;
  expires_at: string;
  revoked: boolean;
  created_at: string;
}

export interface Guardian {
  id: number;
  parent_id: number;
  full_name: string;
  email?: string | null;
  phone?: string | null;
  relation_type: string;
  is_primary: boolean;
}

export interface ChildSubjectAttendance {
  subject_name: string;
  absent: number;
  late: number;
}

export interface ChildAttendanceEntry {
  date: string;
  subject_name: string;
  classroom_name?: string | null;
  status: string;
  recorded_at?: string | null;
}

export interface ParentChild {
  student_id: number;
  unique_key: string;
  full_name: string;
  photo_url?: string | null;
  classroom_name?: string | null;
  academic_year?: string | null;
  attendance_rate: number;
  outstanding_balance: string | number;
  open_incidents: number;
  absences_by_subject: ChildSubjectAttendance[];
  recent_attendance: ChildAttendanceEntry[];
}

export interface ChildMarkEntry {
  subject_name: string;
  type: string;
  title?: string | null;
  score: string | number;
  max_score: string | number;
  percentage: number;
  term: string;
  academic_year: string;
  date?: string | null;
}

export interface ChildSubjectReport {
  subject_name: string;
  term: string;
  academic_year: string;
  assessments: number;
  total_score: string | number;
  total_max: string | number;
  percentage: number;
  standing: string;
}

export interface ChildIncidentEntry {
  date?: string | null;
  severity?: string | null;
  description: string;
  action_taken?: string | null;
  classroom_name?: string | null;
  subject_name?: string | null;
  reported_by?: string | null;
}

export interface ChildPaymentEntry {
  payment_date?: string | null;
  amount: string | number;
  method?: string | null;
  reference?: string | null;
  note?: string | null;
  fee_description?: string | null;
  term?: string | null;
  academic_year?: string | null;
  balance_after: string | number;
  received_by?: string | null;
}

export interface ChildFeeLine {
  description?: string | null;
  term: string;
  academic_year: string;
  billed: string | number;
  paid: string | number;
  balance: string | number;
  due_date?: string | null;
}

/** The complete record for one child, as seen by their parent. */
export interface ChildDetail {
  student_id: number;
  unique_key: string;
  full_name: string;
  photo_url?: string | null;
  gender?: string | null;
  date_of_birth?: string | null;
  classroom_name?: string | null;
  academic_year?: string | null;

  attendance_rate: number;
  days_present: number;
  days_absent: number;
  days_late: number;
  days_excused: number;
  absences_by_subject: ChildSubjectAttendance[];
  attendance_log: ChildAttendanceEntry[];

  marks: ChildMarkEntry[];
  subject_reports: ChildSubjectReport[];
  overall_percentage?: number | null;

  total_billed: string | number;
  total_paid: string | number;
  outstanding_balance: string | number;
  fee_lines: ChildFeeLine[];
  payments: ChildPaymentEntry[];

  incidents: ChildIncidentEntry[];
}

export interface AuditLogEntry {
  id: number;
  actor_id?: number | null;
  actor_email?: string | null;
  actor_name?: string | null;
  actor_role?: string | null;
  action: string;
  entity_type?: string | null;
  entity_id?: string | null;
  summary?: string | null;
  ip_address?: string | null;
  created_at: string;
}

export type PromotionAction =
  | 'promote'
  | 'repeat'
  | 'transfer'
  | 'withdraw'
  | 'graduate';

export interface LinkedChild {
  id: number;
  full_name: string;
  unique_key?: string | null;
  classroom_name?: string | null;
  relation?: string | null;
}

export interface StaffUser {
  id: number;
  email: string;
  phone?: string | null;
  full_name: string;
  role: string;
  is_active: boolean;
  /** Still on a temporary password — must set their own at next sign-in. */
  must_change_password: boolean;
  tenant_id?: number | null;
  created_at: string;
  /** Populated only for parent accounts: the children linked to them. */
  children?: LinkedChild[];
}

export interface SchoolSettings {
  id: number;
  name: string;
  slug: string;
  address?: string | null;
  phone?: string | null;
  phone_alt?: string | null;
  email?: string | null;
  district?: string | null;
  motto?: string | null;
  headteacher_name?: string | null;
  logo_url?: string | null;
  active: boolean;
  subscription_expires_at?: string | null;
  created_at: string;
  /** active | suspended | expired | deleted */
  status: string;
  days_left?: number | null;
  user_count: number;
  student_count: number;
}

/** Public, branch-specific daycare evidence. Reads: daycare.json; no household data. */
export interface DaycareSource {
  id: string;
  label: string;
  url: string;
  kind: 'provider' | 'regulator' | 'directory';
  checkedDate: string;
}
export interface DaycareFact { summary: string | null; sources: string[] }
export type HalfDayStatus = 'published' | 'lead' | 'unknown' | 'not-offered' | 'conflicting';
export type CameraStatus = 'parent-live' | 'legacy-live' | 'request-only' | 'staff-only' | 'unknown';
export type DaycareFocus = 'reference' | 'verify-schedule' | 'verify-care' | 'half-day' | 'older' | 'research';
export interface InspectionFinding {
  date: string;
  type: 'complaint' | 'inspection';
  summary: string;
  resolution: string | null;
  sources: string[];
}
export interface Daycare {
  id: string;
  name: string;
  town: string;
  address: string;
  phone: string | null;
  officialUrl: string | null;
  verifiedDate: string;
  focus: DaycareFocus;
  assessment: { reason: string; tradeoff: string; nextStep: string };
  halfDay: DaycareFact & { status: HalfDayStatus; minAgeMonths: number | null; maxAgeMonths: number | null; schedule: string | null };
  camera: DaycareFact & { status: CameraStatus };
  dimensions: Record<'activities' | 'teachers' | 'indoor' | 'outdoor' | 'food' | 'care' | 'screens' | 'cost' | 'availability', DaycareFact>;
  licensing: DaycareFact & {
    id: string | null;
    capacity: number | null;
    status: 'official-listed' | 'unverified';
    inspectionStatus: 'official-history' | 'reports-pending';
    findings: InspectionFinding[];
  };
  questions: string[];
  sources: DaycareSource[];
}

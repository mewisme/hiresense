import type {
  EducationDegree,
  EmploymentType,
  SalaryPeriod,
  SeniorityLevel,
  WorkplaceType,
} from './schema.js';

function fold(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

function lower(value: string): string {
  return value.normalize('NFC').toLowerCase();
}

const EMPLOYMENT_LD: Record<string, EmploymentType> = {
  FULL_TIME: 'FULL_TIME',
  PART_TIME: 'PART_TIME',
  CONTRACTOR: 'CONTRACT',
  TEMPORARY: 'TEMPORARY',
  INTERN: 'INTERNSHIP',
};

export function mapEmploymentType(ld: string | null, label: string | null): EmploymentType | null {
  if (ld) {
    const mapped = EMPLOYMENT_LD[ld.trim().toUpperCase()];
    if (mapped) return mapped;
  }
  if (label) {
    const text = fold(label);
    if (text.includes('toan thoi gian')) return 'FULL_TIME';
    if (text.includes('ban thoi gian')) return 'PART_TIME';
    if (text.includes('thuc tap')) return 'INTERNSHIP';
    if (text.includes('thoi vu')) return 'TEMPORARY';
  }
  return null;
}

export function mapWorkplaceType(
  workplaceLabel: string | null,
  employmentLabel: string | null,
): WorkplaceType | null {
  if (workplaceLabel) {
    const text = lower(workplaceLabel);
    if (/hybrid|kết hợp/.test(text)) return 'HYBRID';
    if (/remote|từ xa|tại nhà/.test(text)) return 'REMOTE';
    if (/onsite|tại văn phòng/.test(text)) return 'ONSITE';
  }
  if (!workplaceLabel && employmentLabel && lower(employmentLabel).trim() === 'làm tại nhà') {
    return 'REMOTE';
  }
  return null;
}

export function mapEducationDegree(label: string | null): EducationDegree | null {
  if (!label) return null;
  const text = fold(label);
  if (text.includes('tien si')) return 'DOCTORATE';
  if (text.includes('thac si')) return 'MASTER';
  if (text.includes('dai hoc')) return 'BACHELOR';
  if (text.includes('cao dang') || text.includes('trung cap')) return 'ASSOCIATE';
  if (text.includes('trung hoc pho thong') || /\bthpt\b/.test(text) || text.includes('cap 3')) {
    return 'HIGH_SCHOOL';
  }
  return null;
}

export function mapSeniority(label: string | null): {
  level: SeniorityLevel | null;
  label: string | null;
} {
  if (!label) return { level: null, label: null };
  const text = lower(label);
  let level: SeniorityLevel | null = null;
  if (/thực tập/.test(text)) level = 'INTERN';
  else if (/mới tốt nghiệp|fresher/.test(text)) level = 'ENTRY';
  else if (/trưởng nhóm|team lead/.test(text)) level = 'TEAM_LEAD';
  else if (/giám đốc|\b(?:ceo|cto|cfo|coo)\b/.test(text)) level = 'DIRECTOR';
  else if (/trưởng|phó phòng|quản lý|giám sát|trưởng chi nhánh/.test(text)) level = 'MANAGER';
  else if (/nhân viên|chuyên viên/.test(text)) level = 'STAFF';
  return { level, label };
}

export function parseExperience(
  ldMonths: number | null,
  headerLabel: string | null,
): { min: number | null; max: number | null } {
  if (ldMonths != null && Number.isFinite(ldMonths) && ldMonths >= 0) {
    return { min: ldMonths, max: null };
  }
  if (!headerLabel) return { min: null, max: null };
  const text = lower(headerLabel).trim();
  if (/không yêu cầu|chưa có kinh nghiệm/.test(text)) return { min: 0, max: null };
  const under = text.match(/^dưới\s+(\d+)\s*năm/);
  if (under) return { min: 0, max: Number(under[1]) * 12 };
  const over = text.match(/^trên\s+(\d+)\s*năm/);
  if (over) return { min: Number(over[1]) * 12, max: null };
  const range = text.match(/^(\d+)\s*-\s*(\d+)\s*năm/);
  if (range) return { min: Number(range[1]) * 12, max: Number(range[2]) * 12 };
  const exact = text.match(/^(\d+)\s*năm/);
  if (exact) return { min: Number(exact[1]) * 12, max: null };
  return { min: null, max: null };
}

export function parseManagementExperience(label: string | null): number | null {
  if (!label) return null;
  const text = lower(label);
  const years = text.match(/(\d+)\s*năm/);
  if (years) return Number(years[1]) * 12;
  const months = text.match(/(\d+)\s*tháng/);
  if (months) return Number(months[1]);
  return null;
}

export function parseOpenings(label: string | null, ldCount: number | null): number | null {
  const fromLabel = label?.match(/\d+/)?.[0];
  const value = fromLabel != null ? Number(fromLabel) : ldCount;
  return value != null && Number.isFinite(value) && value > 0 ? value : null;
}

export function splitRequirementChips(chips: string[]): {
  gender: 'MALE' | 'FEMALE' | null;
  ageMin: number | null;
  ageMax: number | null;
  tags: string[];
} {
  let gender: 'MALE' | 'FEMALE' | null = null;
  let ageMin: number | null = null;
  let ageMax: number | null = null;
  const tags: string[] = [];
  for (const raw of chips) {
    const chip = raw.replace(/\s+/g, ' ').trim();
    if (!chip) continue;
    if (/^Nam$/i.test(chip)) {
      gender = 'MALE';
      continue;
    }
    if (/^Nữ$/i.test(chip)) {
      gender = 'FEMALE';
      continue;
    }
    const age = chip.match(/^Tuổi\s+(\d+)\s*-\s*(\d+)$/i);
    if (age) {
      ageMin = Number(age[1]);
      ageMax = Number(age[2]);
      continue;
    }
    if (/kinh nghiệm/i.test(chip)) continue;
    if (mapEducationDegree(chip) !== null && /trở lên/i.test(chip)) continue;
    if (!tags.includes(chip)) tags.push(chip);
  }
  return { gender, ageMin, ageMax, tags };
}

const SALARY_PERIODS: readonly SalaryPeriod[] = ['HOUR', 'DAY', 'WEEK', 'MONTH', 'YEAR'];

export interface ParsedSalary {
  min: number | null;
  max: number | null;
  currency: string | null;
  period: SalaryPeriod | null;
  negotiable: boolean;
}

function ldPeriod(unit: string | null | undefined): SalaryPeriod | null {
  const upper = unit?.trim().toUpperCase();
  return upper && (SALARY_PERIODS as readonly string[]).includes(upper)
    ? (upper as SalaryPeriod)
    : null;
}

function millions(value: string): number {
  return Math.round(Number(value.replace(',', '.')) * 1_000_000);
}

function dollars(value: string): number {
  return Math.round(Number(value.replace(/,/g, '')));
}

export function parseSalary(
  ld: {
    min: number | null;
    max: number | null;
    currency: string | null;
    period: string | null;
    textValue: string | null;
  } | null,
  text: string | null,
): ParsedSalary {
  const period = ldPeriod(ld?.period);
  const negotiableRe = /thỏa thuận|thoả thuận|negotiable/i;
  if ((ld?.textValue && negotiableRe.test(ld.textValue)) || (text && negotiableRe.test(text))) {
    return { min: null, max: null, currency: ld?.currency ?? null, period, negotiable: true };
  }
  if (ld && (ld.min != null || ld.max != null)) {
    return {
      min: ld.min,
      max: ld.max,
      currency: ld.currency ?? null,
      period,
      negotiable: false,
    };
  }
  const source = (text ?? '').normalize('NFC');
  const num = '(\\d+(?:[.,]\\d+)?)';
  const usdNum = '(\\d[\\d,]*(?:\\.\\d+)?)';
  const vnd = (min: number | null, max: number | null): ParsedSalary => ({
    min,
    max,
    currency: 'VND',
    period,
    negotiable: false,
  });
  const usd = (min: number | null, max: number | null): ParsedSalary => ({
    min,
    max,
    currency: 'USD',
    period,
    negotiable: false,
  });
  let m = source.match(new RegExp(`${num}\\s*-\\s*${num}\\s*triệu`, 'i'));
  if (m) return vnd(millions(m[1]!), millions(m[2]!));
  m = source.match(new RegExp(`(?:tới|đến)\\s*${num}\\s*triệu`, 'i'));
  if (m) return vnd(null, millions(m[1]!));
  m = source.match(new RegExp(`từ\\s*${num}\\s*triệu`, 'i'));
  if (m) return vnd(millions(m[1]!), null);
  m = source.match(new RegExp(`${usdNum}\\s*-\\s*${usdNum}\\s*USD`, 'i'));
  if (m) return usd(dollars(m[1]!), dollars(m[2]!));
  m = source.match(new RegExp(`(?:tới|đến)\\s*${usdNum}\\s*USD`, 'i'));
  if (m) return usd(null, dollars(m[1]!));
  m = source.match(new RegExp(`từ\\s*${usdNum}\\s*USD`, 'i'));
  if (m) return usd(dollars(m[1]!), null);
  return { min: null, max: null, currency: ld?.currency ?? null, period, negotiable: false };
}

export function parseSalaryBasis(benefitsText: string | null): 'GROSS' | 'NET' | null {
  if (!benefitsText) return null;
  const gross = /\bgross\b/i.test(benefitsText);
  const net = /\bnet\b/i.test(benefitsText);
  if (gross && !net) return 'GROSS';
  if (net && !gross) return 'NET';
  return null;
}

export function parseCompanySize(text: string | null): {
  min: number | null;
  max: number | null;
} {
  const numbers = (text?.match(/\d[\d.,]*/g) ?? [])
    .map((n) => Number(n.replace(/[.,]/g, '')))
    .filter((n) => Number.isFinite(n));
  if (numbers.length >= 2) {
    const [a, b] = [numbers[0]!, numbers[1]!];
    return { min: Math.min(a, b), max: Math.max(a, b) };
  }
  if (numbers.length === 1) return { min: numbers[0]!, max: null };
  return { min: null, max: null };
}

export function skillNames(list: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of list.split(/,\s+/)) {
    const name = part.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

export function originalAssetUrl(url: string): string | null {
  const stripped = url.trim().replace(/^https:\/\/cdn-new\.topcv\.vn\/unsafe\/(?:\d+x\/)?/, '');
  return stripped.startsWith('https://') ? stripped : null;
}

export interface WorkingSchedule {
  /** The original line. */
  text: string;
  /** ISO weekdays (1 = Monday … 7 = Sunday) mentioned on the line; null when none. */
  days: number[] | null;
  /** 24-hour "HH:mm" of the first time range on the line; null when none. */
  startTime: string | null;
  endTime: string | null;
}

const DAY_NAMES: Array<[RegExp, number]> = [
  [/\b(?:thứ\s*(?:2|hai)|t2|monday|mon)\b/iu, 1],
  [/\b(?:thứ\s*(?:3|ba)|t3|tuesday|tue)\b/iu, 2],
  [/\b(?:thứ\s*(?:4|tư)|t4|wednesday|wed)\b/iu, 3],
  [/\b(?:thứ\s*(?:5|năm)|t5|thursday|thu)\b/iu, 4],
  [/\b(?:thứ\s*(?:6|sáu)|t6|friday|fri)\b/iu, 5],
  [/\b(?:thứ\s*(?:7|bảy)|t7|saturday|sat)\b/iu, 6],
  [/\b(?:chủ\s*nhật|cn|sunday|sun)\b/iu, 7],
];
const DAY_TOKEN =
  '(?:thứ\\s*(?:2|3|4|5|6|7|hai|ba|tư|năm|sáu|bảy)|t[2-7]|chủ\\s*nhật|cn|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|wed|thu|fri|sat|sun)';
const DAY_RANGE = new RegExp(
  `(?<![\\p{L}\\d])(${DAY_TOKEN})\\s*(?:-|–|đến|tới|to)\\s*(${DAY_TOKEN})(?![\\p{L}\\d])`,
  'iu',
);
const DAY_ANY = new RegExp(`(?<![\\p{L}\\d])${DAY_TOKEN}(?![\\p{L}\\d])`, 'giu');
const TIME_TOKEN = '(\\d{1,2})(?:[:h](\\d{2})|h)\\s*(am|pm)?';
const TIME_RANGE = new RegExp(`${TIME_TOKEN}\\s*(?:-|–|đến|tới|to)\\s*${TIME_TOKEN}`, 'iu');

function dayNumber(token: string): number | null {
  for (const [re, n] of DAY_NAMES) if (re.test(token)) return n;
  return null;
}

function hhmm(
  hour: string,
  minute: string | undefined,
  meridiem: string | undefined,
): string | null {
  let h = Number(hour);
  const m = Number(minute ?? '0');
  const suffix = meridiem?.toLowerCase();
  if (suffix === 'pm' && h < 12) h += 12;
  if (suffix === 'am' && h === 12) h = 0;
  if (!Number.isInteger(h) || h > 24 || m > 59) return null;
  return `${String(h % 24).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** Parse each line of a working-time text into weekdays and a time range (best effort). */
export function parseWorkingTime(lines: readonly string[]): WorkingSchedule[] {
  return lines
    .map((line) => line.trim())
    .filter(Boolean)
    .map((text) => {
      const days = new Set<number>();
      const range = DAY_RANGE.exec(text);
      if (range) {
        const from = dayNumber(range[1]!);
        const to = dayNumber(range[2]!);
        if (from != null && to != null && from <= to) {
          for (let d = from; d <= to; d += 1) days.add(d);
        }
      }
      for (const m of text.matchAll(DAY_ANY)) {
        const n = dayNumber(m[0]);
        if (n != null) days.add(n);
      }
      const time = TIME_RANGE.exec(text);
      return {
        text,
        days: days.size > 0 ? [...days].sort((a, b) => a - b) : null,
        startTime: time ? hhmm(time[1]!, time[2], time[3]) : null,
        endTime: time ? hhmm(time[4]!, time[5], time[6]) : null,
      };
    });
}

import { CANONICAL_STATUSES, isExceptionalStatus } from './canonicalStatus.constants.js';

function parseDate(dStr) {
  if (!dStr) return null;
  const d = new Date(dStr);
  return isNaN(d.getTime()) ? null : d;
}

const formatters = new Map();
export function placementDay(now = new Date(), zone = process.env.PLACEMENT_TIME_ZONE || 'Australia/Sydney') {
  if (!formatters.has(zone)) {
    formatters.set(zone, new Intl.DateTimeFormat('en-CA', {
      timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
    }));
  }
  return formatters.get(zone).format(now);
}

// Placement fields represent calendar dates. Never shift them by the server's UTC offset.
export function validDay(value) {
  const day = String(value || '').split('T')[0];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return '';
  const date = parseDate(day);
  return date?.toISOString().startsWith(day) ? day : '';
}

const norm = (v) => String(v || '').trim().toLowerCase();

/**
 * Parses time string like "09:00 AM" or "5:00 PM" into decimal hours
 */
function parseTimeToHours(timeStr) {
  if (!timeStr || typeof timeStr !== 'string') return null;
  const match = timeStr.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
  if (!match) return null;

  let hours = parseInt(match[1], 10);
  const minutes = parseInt(match[2], 10);
  const period = match[3] ? match[3].toUpperCase() : null;

  if (period === 'PM' && hours < 12) hours += 12;
  if (period === 'AM' && hours === 12) hours = 0;

  return hours + minutes / 60;
}

/**
 * Calculates daily working hours from availabilityFrom and availabilityTo.
 * Defaults to 8 hours/day if not specified or invalid.
 */
export function getDailyWorkingHours(fromStr, toStr) {
  const from = parseTimeToHours(fromStr);
  const to = parseTimeToHours(toStr);
  if (from !== null && to !== null && to > from) {
    const diff = to - from;
    if (diff >= 1 && diff <= 12) return diff;
  }
  return 8;
}

/**
 * Normalizes availability days into an array of JS day numbers (0 = Sun, 1 = Mon, ..., 6 = Sat)
 */
export function getAvailableDayIndices(availabilityDays, requireExplicitDays = false) {
  const DAY_MAP = {
    sun: 0, sunday: 0,
    mon: 1, monday: 1,
    tue: 2, tuesday: 2,
    wed: 3, wednesday: 3,
    thu: 4, thursday: 4,
    fri: 5, friday: 5,
    sat: 6, saturday: 6,
  };

  if (!availabilityDays) {
    return requireExplicitDays ? [] : [1, 2, 3, 4, 5];
  }

  const indices = new Set();

  if (Array.isArray(availabilityDays)) {
    availabilityDays.forEach((d) => {
      const k = String(d).trim().toLowerCase();
      if (DAY_MAP[k] !== undefined) indices.add(DAY_MAP[k]);
    });
  } else if (typeof availabilityDays === 'object') {
    const entries = availabilityDays instanceof Map
      ? Array.from(availabilityDays.entries())
      : Object.entries(availabilityDays);

    entries.forEach(([key, val]) => {
      if (val === true || val === 'true') {
        const k = String(key).trim().toLowerCase();
        if (DAY_MAP[k] !== undefined) indices.add(DAY_MAP[k]);
      }
    });
  }

  return indices.size > 0 ? Array.from(indices).sort() : (requireExplicitDays ? [] : [1, 2, 3, 4, 5]);
}

/**
 * Calculates the exact expected completion Date for a student placement based on
 * commencement date, required placement hours, and weekly availability schedule.
 */
export function calculatePlacementEndDate(
  commencementDate,
  placementHours,
  availabilityDays,
  availabilityFrom = '09:00 AM',
  availabilityTo = '05:00 PM',
  { requireCompleteSchedule = false } = {}
) {
  if (!commencementDate) return '';

  const startDate = parseDate(validDay(commencementDate));
  if (!startDate) return '';

  const totalHours = Number(placementHours);
  if (!totalHours || totalHours <= 0) {
    if (requireCompleteSchedule) return '';
    const defaultEnd = new Date(startDate);
    defaultEnd.setUTCDate(defaultEnd.getUTCDate() + 12 * 7);
    return defaultEnd.toISOString().split('T')[0];
  }

  if (requireCompleteSchedule && (!availabilityDays || !availabilityFrom || !availabilityTo)) return '';

  const hoursPerDay = getDailyWorkingHours(availabilityFrom, availabilityTo);
  const availableDayIndices = getAvailableDayIndices(availabilityDays, requireCompleteSchedule);
  if (requireCompleteSchedule && availableDayIndices.length === 0) return '';

  const current = new Date(startDate);
  let accumulatedHours = 0;
  let safetyLimit = 730;

  while (accumulatedHours < totalHours && safetyLimit > 0) {
    safetyLimit--;
    const dayOfWeek = current.getUTCDay();

    if (availableDayIndices.includes(dayOfWeek)) {
      accumulatedHours += hoursPerDay;
      if (accumulatedHours >= totalHours) {
        break;
      }
    }

    current.setUTCDate(current.getUTCDate() + 1);
  }

  return accumulatedHours >= totalHours ? current.toISOString().slice(0, 10) : '';
}

const outcomes = new Map([
  ['industry_rejected', 'Industry Rejected'], ['Declined', 'Industry Rejected'],
  ['student_withdrawal', 'Student Withdraw'], ['Withdrawn', 'Student Withdraw'],
  ['Student Withdrawn', 'Student Withdraw'], ['student_missed', 'Student Missed Appointment'],
  ['No Show', 'Student Missed Appointment'], ['not_suitable_site', 'Not Suitable Site'],
  ['Completed', 'Placement Completed'],
]);
export const placementLabel = status => outcomes.get(status) || status;
const protectedStatus = status => isExceptionalStatus(status) ||
  ['Cancelled', 'On Hold', 'Placement Completed'].includes(status);

export function linkedInternship(appt, internships, appointments) {
  if (!appt.studentId) return;
  const sameStudent = i => norm(i.studentId) === norm(appt.studentId);
  const sameSite = i => sameStudent(i) && norm(i.company) === norm(appt.company);
  const candidates = internships.filter(sameStudent);
  if (appt.apptId) {
    const key = norm(appt.apptId).replace(/^appt[-_]*/, '');
    const linked = candidates.filter(i => norm(i.intId).replace(/^pl[-_]*/, '') === key);
    if (key && linked.length === 1) return linked[0];
  }
  const matches = candidates.filter(sameSite);
  if (appt.company && matches.length === 1 && appointments.filter(sameSite).length === 1) return matches[0];
}

// Pair only verified records. A historical placement must never complete a later one.
export function currentPlacement({ appointments = [], internships = [] }) {
  const paired = new Set();
  const candidates = appointments.map(appt => {
    const internship = linkedInternship(appt, internships, appointments);
    if (internship) paired.add(internship);
    return { appt, internship };
  });
  for (const internship of internships) {
    if (!paired.has(internship)) candidates.push({ internship });
  }
  const rank = ({ appt, internship }) => parseDate(appt?.date || appt?.createdAt ||
    internship?.createdAt || appt?.commencementDate || internship?.start || appt?.updatedAt || internship?.updatedAt) || 0;
  return candidates.sort((a, b) => rank(b) - rank(a))[0] || {};
}

export function placementDates(student, { appt, internship }) {
  const start = validDay(appt?.commencementDate || internship?.start || appt?.start ||
    (!appt && !internship && student.commencementDate));
  const saved = appt?.expectedCompletionDate || internship?.end || appt?.end ||
    (!appt && !internship && (student.completionDate || student.expectedCompletionDate));
  const end = saved ? validDay(saved) : calculatePlacementEndDate(start, student.placementHours,
    student.availabilityDays, student.availabilityFrom || '', student.availabilityTo || '',
    { requireCompleteSchedule: true });
  return { start, end };
}

/**
 * Filter items that strictly belong to this student using verified primary keys
 * (Student Business ID, Enrollment ID, or Database ObjectId, with fallback to unique name).
 */
export function matchStudentItems(items = [], student = {}, nameCounts = null) {
  const sId = norm(student.studentId);
  const sEnrollmentId = norm(student.enrollmentId);
  const sDbId = norm(student._id || student.id);
  const sName = norm(student.name || `${student.firstName || ''} ${student.lastName || ''}`.trim());
  const isNameUnique = nameCounts?.get(sName) === 1;

  return items.filter((item) => {
    if (!item) return false;
    const itemStuId = norm(item.studentId);
    const itemStuDbId = norm(item.studentDbId);
    const itemStudent = norm(item.student || item.studentName || item.name);

    // Primary: Exact ID match (Business ID, Enrollment ID, or MongoDB ObjectId)
    if (sId && (itemStuId === sId || itemStuDbId === sId)) return true;
    if (sEnrollmentId && (itemStuId === sEnrollmentId || itemStuDbId === sEnrollmentId)) return true;
    if (sDbId && (itemStuDbId === sDbId || itemStuId === sDbId)) return true;

    // Secondary fallback: Only if student name is verified
    if (!itemStuId && !itemStuDbId && isNameUnique && itemStudent === sName) return true;

    return false;
  });
}

/**
 * Pure business rule resolver for a single student's canonical lifecycle status.
 *
 * @param {Object} student - Student document or plain object
 * @param {Object} context - { requests: [], appointments: [], internships: [], attendances: [], nameCounts: Map }
 * @param {Date} [referenceDate] - Current reference date for commencement checks (defaults to now)
 * @returns {Object} { canonicalStatus: string, reason: string, isExceptional: boolean }
 */
export function resolveCanonicalStudentStatus(student, context = {}, referenceDate = new Date()) {
  if (!student) {
    return {
      canonicalStatus: CANONICAL_STATUSES.AWAITING,
      reason: 'No student data provided.',
      isExceptional: false,
    };
  }

  const today = placementDay(referenceDate);
  const rawStatus = student.status || 'Active';
  const rawPriority = student.internshipPriority || 'Normal';
  const isSnoozed = Boolean(student.snoozed || rawPriority === 'Snooze');
  const isInactive = rawStatus === 'Inactive' || rawPriority === 'Inactive';

  // 1. RULE 1: Snooze & Inactive Preservation
  if (isSnoozed) {
    return {
      canonicalStatus: CANONICAL_STATUSES.SNOOZED,
      reason: 'Student profile has active Snooze status.',
      isExceptional: true,
    };
  }
  if (isInactive) {
    return {
      canonicalStatus: CANONICAL_STATUSES.INACTIVE,
      reason: 'Student profile is Inactive.',
      isExceptional: true,
    };
  }

  // 2. Extract verified matching workflow records (Orphaned records are excluded)
  const studentRequests = matchStudentItems(context.requests || [], student, context.nameCounts);
  const studentAppointments = matchStudentItems(context.appointments || [], student, context.nameCounts);
  const studentInternships = matchStudentItems(context.internships || [], student, context.nameCounts);
  const studentAttendances = matchStudentItems(context.attendances || [], student, context.nameCounts);

  const { appt, internship } = currentPlacement({ appointments: studentAppointments, internships: studentInternships });
  const { start, end } = placementDates(student, { appt, internship });
  const result = (canonicalStatus, reason) => ({
    canonicalStatus, reason, isExceptional: isExceptionalStatus(canonicalStatus),
  });
  const profile = placementLabel(student.placementStatus);
  const manual = student.statusHistory?.findLast(h => h.triggeringEvent === 'manual_placement_status' ||
    (h.toStatus === 'Placement Completed' && h.triggeredBy && h.triggeredBy !== 'system'));
  if (manual && manual.toStatus === profile && protectedStatus(profile)) {
    return result(profile, 'Manually confirmed student placement status.');
  }
  const outcome = outcomes.get(appt?.appointmentOutcome) || placementLabel(appt?.status);
  const intStatus = placementLabel(internship?.status);
  if (protectedStatus(outcome)) return result(outcome, 'Explicit appointment outcome.');
  if (protectedStatus(intStatus)) return result(intStatus, 'Explicit internship outcome.');
  if (protectedStatus(profile) && profile !== 'Placement Completed') {
    return result(profile, 'Explicit student outcome.');
  }
  if (['Scheduled', 'Rescheduled'].includes(outcome) && !internship && appt.appointmentOutcome !== 'successful') {
    return result('Appointment Scheduled', 'Interview scheduled.');
  }

  const active = ['Placement Started', 'Joined', 'Active'];
  const confirmed = appt?.appointmentOutcome === 'successful' ||
    [outcome, intStatus].some(s => [...active, 'Confirmed', 'Appointment Successful', 'Waiting to Join'].includes(s)) ||
    (!appt && !internship && (profile === 'Placement Started' || !!start));
  // An explicit workflow completion is protected above. A profile snapshot alone
  // cannot override a dated, still-active workflow (older dashboard/payment sync).
  if (profile === 'Placement Completed' && (!(appt || internship) || !confirmed || !start)) {
    return result(profile, 'Existing completion without contrary workflow evidence.');
  }
  const hours = studentAttendances.reduce((sum, row) =>
    ['Present', 'Completed'].includes(row.status) ? sum + (Number(row.totalHours) || 0) : sum, 0);
  if (Number(student.placementHours) > 0 && hours >= Number(student.placementHours)) {
    return result('Placement Completed', 'Verified attendance hours reached.');
  }
  if (confirmed) {
    if (start ? start > today : ![outcome, intStatus, profile].some(s => active.includes(s))) {
      return result('Appointment Successful', 'Awaiting commencement.');
    }
    if (end && end <= today && (!start || end >= start)) {
      return result('Placement Completed', 'Expected completion date reached.');
    }
    return result('Placement Started', 'Placement underway.');
  }

  // 8. RULE 7: Industry Contacted
  const hasContactedIndustry =
    studentRequests.some((r) => {
      return (Array.isArray(r.contactedIndustries) && r.contactedIndustries.length > 0) || r.status === 'Industry Contacted';
    }) ||
    (Array.isArray(student.contactedIndustries) && student.contactedIndustries.length > 0) ||
    student.placementStatus === 'Industry Contacted';

  if (hasContactedIndustry) {
    return {
      canonicalStatus: CANONICAL_STATUSES.INDUSTRY_CONTACTED,
      reason: 'Industry contacts outreach initiated in Step 2.',
      isExceptional: false,
    };
  }

  // 9. RULE 8: In Progress
  const hasOpenRequest = studentRequests.some((r) => !['Closed', 'Cancelled', 'Rejected'].includes(r.status));
  if (hasOpenRequest || student.placementStatus === 'In Progress') {
    return {
      canonicalStatus: CANONICAL_STATUSES.IN_PROGRESS,
      reason: 'Active placement request in Step 2.',
      isExceptional: false,
    };
  }

  if (['Appointment Successful', 'Appointment Scheduled'].includes(profile)) {
    return result(profile, 'Student appointment status.');
  }
  return {
    canonicalStatus: CANONICAL_STATUSES.AWAITING,
    reason: 'Student registered; awaiting placement request generation.',
    isExceptional: false,
  };
}

/**
 * Batch resolve canonical statuses for a collection of students and workflows.
 * Pure in-memory calculation; executes ZERO database writes.
 */
export function indexStudentWorkflows(students, workflows) {
  const byKey = new Map();
  const groups = new Map();
  for (const s of students) {
    const group = { appointments: [], internships: [], requests: [] };
    groups.set(s, group);
    for (const key of [s._id || s.id, s.studentId, s.enrollmentId].map(norm).filter(Boolean)) {
      byKey.set(key, byKey.has(key) && byKey.get(key) !== group ? null : group);
    }
  }
  for (const wf of workflows) {
    for (const field of ['requests', 'appointments', 'internships']) {
      for (const item of wf[field] || []) {
        const group = byKey.get(norm(item.studentDbId || item.studentId));
        if (group) group[field].push(item);
      }
    }
  }
  return groups;
}

export function buildCanonicalStatusMap(students = [], workflows = [], referenceDate = new Date()) {
  const groups = indexStudentWorkflows(students, workflows);
  const statusMap = new Map();

  students.forEach((s) => {
    const res = resolveCanonicalStudentStatus(s, groups.get(s), referenceDate);
    const sId = s.studentId ? String(s.studentId).trim() : '';
    const sEnrollmentId = s.enrollmentId ? String(s.enrollmentId).trim() : '';
    const sDbId = String(s._id || s.id || '').trim();

    const keys = [
      sId,
      sId.toLowerCase(),
      sEnrollmentId,
      sEnrollmentId.toLowerCase(),
      sDbId,
    ].filter(Boolean);

    keys.forEach((k) => statusMap.set(k, res.canonicalStatus));
  });

  return statusMap;
}

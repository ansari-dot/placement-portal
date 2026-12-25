import { calculateLifecycleStatus } from './studentStatus.service.js';
import WorkflowModel from '../workflow/workflow.model.js';
import StudentModel from './student.model.js';
import { BadRequestError, ConflictError } from '../../core/errors/AppError.js';
import {
  buildCanonicalStatusMap, currentPlacement, indexStudentWorkflows, linkedInternship,
  placementDates, resolveCanonicalStudentStatus, validDay,
} from './canonicalStatus.service.js';

export const statusFields = {
  studentId: 1, enrollmentId: 1, status: 1, placementStatus: 1, snoozed: 1, internshipPriority: 1,
  placementHours: 1, availabilityDays: 1, availabilityFrom: 1, availabilityTo: 1,
  commencementDate: 1, completionDate: 1, 'contactedIndustries.organizationName': 1,
  'statusHistory.triggeredBy': 1, 'statusHistory.triggeringEvent': 1, 'statusHistory.toStatus': 1,
};
export const workflowFields = { appointments: 1, internships: 1, requests: 1 };
export const loadStatusMap = async () => {
  const [students, workflows] = await Promise.all([
    StudentModel.find({}, statusFields).lean(), WorkflowModel.find({}, workflowFields).lean(),
  ]);
  return buildCanonicalStatusMap(students, workflows);
};

export function applyStatus(student, status) {
  student.canonicalStatus = student.canonicalPlacementStatus = student.placementStatus = status;
}

export async function projectStudents(students) {
  if (!students.length) return;
  const ids = students.flatMap(s => [s.studentId, s.enrollmentId, String(s._id || s.id)]).filter(Boolean);
  const filter = students.length > 50 ? {} : {
    $or: Object.keys(workflowFields).map(field => ({ [field + '.studentId']: { $in: ids } })),
  };
  const workflows = await WorkflowModel.find(filter, workflowFields).lean();
  const groups = indexStudentWorkflows(students, workflows);
  const now = new Date();
  for (const student of students) {
    const group = groups.get(student);
    const { canonicalStatus, reason } = resolveCanonicalStudentStatus(student, group, now);
    student.lifecycleStatus = calculateLifecycleStatus(student, group, canonicalStatus);
    applyStatus(student, canonicalStatus);
    student.canonicalReason = reason;
    const current = currentPlacement(group);
    const { start, end } = placementDates(student, current);
    if (current.appt || current.internship) {
      student.commencementDate = start;
      student.completionDate = end;
      student.appointmentDate = current.appt?.date || student.appointmentDate;
      student.appointmentTime = current.appt?.time || student.appointmentTime;
    }
    const contacts = [...(student.contactedIndustries || [])];
    const key = c => (c.organizationName || c.name || '').trim().toLowerCase();
    const seen = new Set(contacts.map(key));
    for (const request of group.requests) {
      for (const contact of request.contactedIndustries || []) {
        if (!seen.has(key(contact))) {
          seen.add(key(contact));
          contacts.push(contact);
        }
      }
    }
    student.contactedIndustries = contacts;
  }
  return groups;
}

export function validatePlacementDates(start, end) {
  if ((start && !validDay(start)) || (end && !validDay(end))) {
    throw new BadRequestError('Invalid placement date.');
  }
  if (start && end && validDay(start) > validDay(end)) {
    throw new BadRequestError('Completion date cannot be before commencement date.');
  }
}

// Both views of a placement are embedded in one workflow. Save only changed
// paths in a single document write, without propagating a calculated status.
export function updatePlacementDates(workflow, { appt, internship }, patch) {
  const start = patch.commencementDate ?? patch.start;
  const end = patch.expectedCompletionDate ?? patch.completionDate ?? patch.end;
  if (start === undefined && end === undefined) return;
  const pair = a => linkedInternship(a, workflow.internships, workflow.appointments);
  if (appt) internship = pair(appt);
  else if (internship) appt = workflow.appointments.find(a => pair(a) === internship);
  validatePlacementDates(start ?? (appt?.commencementDate || internship?.start),
    end ?? (appt?.expectedCompletionDate || internship?.end));
  const guard = { _id: workflow._id };
  const changes = {};
  function target(collection, item, startField, endField) {
    if (!item) return;
    const index = workflow[collection].indexOf(item);
    if (index < 0 || !item._id) throw new ConflictError('Placement changed. Refresh and try again.');
    const path = collection + '.' + index + '.';
    guard[path + '_id'] = item._id;
    for (const field of [startField, endField]) {
      guard[path + field] = item[field] || { $in: ['', null] };
    }
    if ((start === undefined || start === (item[startField] || '')) &&
        (end === undefined || end === (item[endField] || ''))) return;
    if (start !== undefined) changes[path + startField] = start;
    if (end !== undefined) changes[path + endField] = end;
    changes[path + 'updatedAt'] = new Date();
  }
  target('appointments', appt, 'commencementDate', 'expectedCompletionDate');
  target('internships', internship, 'start', 'end');
  if (!Object.keys(changes).length) return;
  if (appt) {
    if (start !== undefined) appt.commencementDate = start;
    if (end !== undefined) appt.expectedCompletionDate = end;
  }
  if (internship) {
    if (start !== undefined) internship.start = start;
    if (end !== undefined) internship.end = end;
  }
  // Avoid save() backfilling timestamps/defaults on unrelated legacy subdocuments.
  return async session => {
    const result = await WorkflowModel.updateOne(guard, { $set: changes }, { session });
    if (!result.matchedCount) throw new ConflictError('Placement changed. Refresh and try again.');
  };
}

// Mutation responses retain historical row.status alongside the current student status.
export async function projectWorkflowItem(item) {
  const row = item.toObject ? item.toObject() : { ...item };
  if (!row.studentId) return row;
  const statuses = await loadStatusMap();
  row.studentCanonicalStatus = statuses.get(String(row.studentId).trim().toLowerCase()) || 'Awaiting';
  return row;
}

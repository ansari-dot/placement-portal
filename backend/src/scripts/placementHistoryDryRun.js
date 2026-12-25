// Read-only by construction. Use a read-only account on a replica or approved snapshot.
// No app bootstrap, model initialisation, writes, mail, logs of contact details or apply mode.
import mongoose from 'mongoose';
import { indexStudentWorkflows, resolveCanonicalStudentStatus } from '../modules/student/canonicalStatus.service.js';

const uri = process.env.PLACEMENT_AUDIT_URI;
if (!uri) throw new Error('Set PLACEMENT_AUDIT_URI to an approved read-only database URI.');
const client = new mongoose.mongo.MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
const onlyStudent = process.argv[2];
const dates = row => Object.fromEntries(['commencementDate', 'expectedCompletionDate', 'completionDate',
  'start', 'end', 'date', 'status', 'placementStatus', 'appointmentOutcome', 'updatedAt']
  .filter(key => row?.[key] !== undefined).map(key => [key, row[key]]));
try {
  const db = client.db();
  const filter = onlyStudent ? { studentId: onlyStudent } : {
    $or: [{ firstName: /^simrandeep$/i, lastName: /^kaur$/i }, { name: /^simrandeep\s+kaur$/i }],
  };
  const projection = { studentId: 1, enrollmentId: 1, status: 1, placementStatus: 1, snoozed: 1,
    internshipPriority: 1, placementHours: 1, availabilityDays: 1, availabilityFrom: 1, availabilityTo: 1,
    commencementDate: 1, completionDate: 1, statusHistory: 1, 'contactedIndustries.organizationName': 1 };
  const students = await db.collection('students').find(filter, { projection, maxTimeMS: 10000 }).limit(2).toArray();
  if (students.length !== 1) throw new Error('No unique match. Verify the student ID before continuing.');
  const [student] = students;
  const ids = [String(student._id), student.studentId, student.enrollmentId].filter(Boolean);
  const workflows = await db.collection('workflows').find({
    $or: ['appointments', 'internships', 'requests'].map(k => ({ [k + '.studentId']: { $in: ids } })),
  }, { projection: { appointments: 1, internships: 1, requests: 1 }, maxTimeMS: 15000 }).toArray();
  const group = indexStudentWorkflows(students, workflows).get(student);
  const resolved = resolveCanonicalStudentStatus(student, group);
  const records = [...group.appointments, ...group.internships];
  const keys = [...ids, ...records.flatMap(row => [String(row._id || ''), row.apptId, row.intId])].filter(Boolean);
  const escaped = keys.map(key => key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const path = new RegExp('/(?:students|appointments|internships)/(?:' + escaped + ')(?:[/?]|$)', 'i');
  const logs = await db.collection('userlogs').find({ path, statusCode: { $gte: 200, $lt: 300 } }, {
    projection: { createdAt: 1, 'changes.submitted.body': 1, isReverted: 1 }, maxTimeMS: 15000,
  }).sort({ createdAt: -1 }).limit(100).toArray();
  console.log(JSON.stringify({
    stored: dates(student), resolved, differs: student.placementStatus !== resolved.canonicalStatus,
    workflow: records.map(dates), history: (student.statusHistory || []).map(({ changedAt, fromStatus, toStatus, triggeringEvent }) =>
      ({ changedAt, fromStatus, toStatus, triggeringEvent })),
    recentEdits: logs.map(log => ({ at: log.createdAt, reverted: log.isReverted, ...dates(log.changes?.submitted?.body) })),
    review: 'Verify completion provenance and workflow linkage before any reconciliation.',
  }, null, 2));
} finally {
  await client.close();
}

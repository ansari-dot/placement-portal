import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCanonicalStatusMap, placementDay, resolveCanonicalStudentStatus } from '../modules/student/canonicalStatus.service.js';

const student = {
  studentId: 'STU-1', placementHours: 8, availabilityDays: ['Mon'],
  availabilityFrom: '09:00 AM', availabilityTo: '05:00 PM',
};
const appointment = {
  studentId: student.studentId, status: 'Confirmed', date: '2026-09-02',
  commencementDate: '2026-09-07', expectedCompletionDate: '2026-10-05',
};
const today = new Date('2026-10-05T02:00:00Z');
const status = (fields = {}, profile = {}, date = today) =>
  resolveCanonicalStudentStatus({ ...student, ...profile }, {
    appointments: [{ ...appointment, ...fields }],
  }, date).canonicalStatus;

test('inclusive Sydney dates across daylight saving, independent of host zone', () => {
  assert.equal(placementDay(new Date('2026-10-04T12:59:59Z'), 'Australia/Sydney'), '2026-10-04');
  assert.equal(placementDay(new Date('2026-10-04T13:00:00Z'), 'Australia/Sydney'), '2026-10-05');
  assert.equal(status(), 'Placement Completed');
  assert.equal(status({ commencementDate: '2026-10-05', expectedCompletionDate: '2026-10-06' }), 'Placement Started');
  assert.equal(status({ commencementDate: '2026-10-07', expectedCompletionDate: '2026-10-08' }), 'Appointment Successful');
});

test('saved extension overrides past schedule and cached completion, including after repeated reads', () => {
  assert.equal(status({ expectedCompletionDate: '' }), 'Placement Completed');
  assert.equal(status({ expectedCompletionDate: '2026-12-31' }, { placementStatus: 'Placement Completed' }), 'Placement Started');
  assert.equal(status({ expectedCompletionDate: '2026-02-30' }), 'Placement Started');
});

test('manual outcomes and historical placements are preserved', () => {
  for (const label of ['Industry Rejected', 'Student Withdraw', 'Student Missed Appointment', 'Not Suitable Site', 'Cancelled', 'On Hold']) {
    assert.equal(status({ status: label }), label);
  }
  assert.equal(status({ status: 'Completed', expectedCompletionDate: '2027-01-01' }), 'Placement Completed');
  assert.equal(status({ expectedCompletionDate: '2027-01-01' }, {
    placementStatus: 'Placement Completed',
    statusHistory: [{ triggeringEvent: 'manual_placement_status', toStatus: 'Placement Completed' }],
  }), 'Placement Completed');
  const workflows = [{ appointments: [
    { ...appointment, date: '2026-02-01', status: 'Completed' },
    { ...appointment, expectedCompletionDate: '2026-12-31' },
  ] }];
  const copy = structuredClone(workflows);
  assert.equal(buildCanonicalStatusMap([student], workflows, today).get(student.studentId), 'Placement Started');
  assert.deepEqual(workflows, copy);
});

test('same name with different identifiers never grants a workflow match', () => {
  const other = { studentId: 'STU-2', name: 'Same Name' };
  assert.equal(buildCanonicalStatusMap([other], [{ appointments: [{ ...appointment, student: other.name }] }], today).get(other.studentId), 'Awaiting');
});

test('batch projection covers 5,000 students and workflows', () => {
  const students = Array.from({ length: 5000 }, (_, i) => ({ studentId: 'S' + i }));
  const appointments = students.map(s => ({ ...appointment, ...s }));
  const statuses = buildCanonicalStatusMap(students, [{ appointments }], today);
  assert.equal(statuses.get('S4999'), 'Placement Completed');
});

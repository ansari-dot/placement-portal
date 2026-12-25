import { updateInternshipController } from '../modules/workflow/workflow.controller.js';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { StudentService } from '../modules/student/student.service.js';
import { validateBody } from '../core/middlewares/validate.middleware.js';
import { studentSchema } from '../modules/student/student.dto.js';
import Student from '../modules/student/student.model.js';
import Workflow from '../modules/workflow/workflow.model.js';
import Rto from '../modules/rto/rto.model.js';
import Payment from '../modules/payment/payment.model.js';
import { getPaymentsService } from '../modules/payment/payment.service.js';
import { getWorkflowById, getAllWorkflows, getWorkflowStudents, getWorkflowDashboardData,
  updateAppointment, updateInternship } from '../modules/workflow/workflow.service.js';
import { filterWorkflowForUser } from '../core/utils/rbacScope.js';
import { globalSearchController } from '../modules/search/search.controller.js';
import { checkAndSendPlacementAlerts } from '../modules/email/email.service.js';

// By default require the isolated placementTest replica set. For --standalone
// verify a separate, disposable local process with a dedicated data directory.
const standalone = process.argv.includes('--standalone');
const host = standalone ? '127.0.0.1:37952' : '127.0.0.1:37951';
// Each run uses a fresh unique database. Never load .env or run application startup.
const db = 'placement_test_' + new mongoose.Types.ObjectId();
await mongoose.connect('mongodb://' + host + '/' + db + '?directConnection=true', {
  serverSelectionTimeoutMS: 4000, autoCreate: false, autoIndex: false,
});
try {
  const hello = await mongoose.connection.db.admin().command({ hello: 1 });
  if (standalone) {
    assert.equal(hello.setName, undefined);
    const options = await mongoose.connection.db.admin().command({ getCmdLineOpts: 1 });
    assert.match(options.parsed.storage.dbPath, /[\\/]placement-standalone-test$/);
  } else {
    assert.equal(hello.setName, 'placementTest');
  }
  const oid = () => new mongoose.Types.ObjectId();
  const rto = { _id: oid(), name: 'Test A+' };
  const other = { _id: oid(), name: 'Test A+ West' };
  await Rto.collection.insertMany([rto, other]);
  const actor = { _id: oid(), role: 'RTO Manager', rtoId: rto._id, rtoName: other.name };
  const admin = { _id: oid(), role: 'Administrator' };
  const own = { _id: oid(), firstName: 'Same', lastName: 'Name', studentId: 'STU1', rtoId: rto._id,
    placementStatus: 'Placement Started', emailAddress: 'one@example.invalid', status: 'Active' };
  const foreign = { ...own, _id: oid(), studentId: 'STU2', rtoId: other._id, assignedRto: rto.name,
    emailAddress: 'two@example.invalid' };
  const legacy = { _id: oid(), studentId: 'OLD', assignedRto: 'Test A+', institute: '' };
  await Student.collection.insertMany([own, foreign, legacy, { studentId: 'PARTIAL', institute: other.name },
    { studentId: 'CONFLICT', assignedRto: other.name, institute: rto.name }]);
  const appt = { _id: oid(), apptId: 'APPT123', studentId: 'STU1', student: 'Same Name', company: 'Test',
    status: 'Confirmed', commencementDate: '2020-05-01', expectedCompletionDate: '2020-06-01', date: '2020-04-20' };
  const int = { _id: oid(), intId: 'PL-123', studentId: 'STU1', student: 'Same Name', company: 'Test',
    title: 'Placement', status: 'Active', start: '2020-05-01', end: '2020-06-01' };
  const past = { ...appt, _id: oid(), apptId: 'APPT122', date: '2020-04-10', status: 'Industry Rejected' };
  const wf = { _id: oid(), name: 'Test', students: [own._id, foreign._id],
    appointments: [past, appt, { ...appt, _id: oid(), apptId: 'APPT124', studentId: 'STU2', status: 'Industry Rejected' }],
    requests: [], internships: [int] };
  await Workflow.collection.insertOne(wf);
  await Payment.collection.insertOne({ student: own._id, studentId: 'STU1', placementStatus: 'Placement Completed' });
  const all = await StudentService.getAllStudents(actor);
  assert.deepEqual(all.map(r => r.studentId).sort(), ['OLD', 'STU1']);
  assert.equal(all.find(r => r.studentId === 'STU1').placementStatus, 'Placement Completed');
  assert.equal((await StudentService.getAllStudents({ role: 'RTO', requestedOrgName: rto.name })).length, 0);
  assert.deepEqual(await Student.collection.findOne({ _id: legacy._id }), legacy);
  const detail = () => StudentService.getStudentById('STU1', actor);
  assert.equal((await detail()).canonicalStatus, 'Placement Completed');
  for (const id of [String(foreign._id), foreign.studentId]) {
    await assert.rejects(StudentService.getStudentById(id, actor), /not found/i);
    await assert.rejects(StudentService.updateStudent(id, { firstName: 'Test' }, actor), /not found/i);
  }
  for (const key of ['placementStatus', 'status', 'rtoId', 'assignedCoordinator', 'emailAddress', '$set', 'statusHistory']) {
    await assert.rejects(StudentService.updateStudent('STU1', { [key]: 'x' }, actor), /personal and contact/);
  }
  const edited = await StudentService.updateStudent(String(own._id), { suburb: 'New suburb' }, actor);
  assert.equal(edited.suburb, 'New suburb');
  assert.equal(edited.placementStatus, 'Placement Completed');
  assert.equal(edited.statusHistory, undefined);
  const wid = String(wf._id);
  let response;
  await updateInternshipController({
    user: admin, params: { id: wid, internshipId: String(int._id) }, body: { expectedCompletionDate: '2099-01-05' },
  }, { status() { return this; }, json(data) { response = data; } }, e => { throw e; });
  assert.equal(response.data.studentCanonicalStatus, 'Placement Started');
  assert.equal((await detail()).placementStatus, 'Placement Started');
  await updateAppointment(wid, String(appt._id), { commencementDate: '2021-01-01' });
  assert.equal((await detail()).completionDate, '2099-01-05');
  await assert.rejects(updateInternship(wid, String(int._id), { end: '2019-01-01' }), /before commencement/);
  if (standalone) {
    const before = await Workflow.collection.findOne({ _id: wf._id });
    const original = await Student.collection.findOne({ _id: own._id });
    await assert.rejects(StudentService.updateStudent('STU1', {
      completionDate: '2099-02-05', suburb: 'Mixed', assignedRto: 'Should not exist',
    }, admin), err => err.statusCode === 409 && err.details.code === 'SEPARATE_PLACEMENT_DATES');
    assert.equal(await Rto.countDocuments({ name: 'Should not exist' }), 0);
    assert.deepEqual(await Workflow.collection.findOne({ _id: wf._id }), before);
    assert.deepEqual(await Student.collection.findOne({ _id: own._id }), original);
    await StudentService.updateStudent('STU1', { completionDate: '2099-02-05' }, admin);
    await StudentService.updateStudent('STU1', { suburb: 'Mixed' }, actor);
  } else {
    await StudentService.updateStudent('STU1', { completionDate: '2099-02-05', suburb: 'Mixed' }, admin);
  }
  assert.equal((await detail()).suburb, 'Mixed');
  const saved = await Workflow.collection.findOne({ _id: wf._id });
  assert.equal(saved.appointments[1].expectedCompletionDate, '2099-02-05');
  assert.equal(saved.internships[0].end, '2099-02-05');
  assert.equal(saved.internships[0].start, '2021-01-01');
  assert.deepEqual(saved.appointments[0], past);
  // A reassignment that happens after the RTO loaded the profile revokes write access.
  await Student.collection.updateOne({ _id: legacy._id }, { $set: { rtoId: other._id } });
  await assert.rejects(StudentService.updateStudent('OLD', { suburb: 'Denied' }, actor), /not found/i);
  const snapshots = await Student.collection.find().toArray();
  const projected = await getWorkflowById(wid);
  const scoped = await filterWorkflowForUser(projected, actor);
  assert.equal(scoped.appointments.length, 2);
  assert.equal(scoped.students.length, 1);
  assert.equal(scoped.appointments[1].studentCanonicalStatus, 'Placement Started');
  assert.equal((await getAllWorkflows())[0].internships[0].studentCanonicalStatus, 'Placement Started');
  assert.equal((await getWorkflowStudents({ studentId: 'STU1' }))[0].placementStatus, 'Placement Started');
  const dashboard = await getWorkflowDashboardData(actor);
  assert.equal(dashboard.requestsStats.placementStarted, 1);
  assert.equal(dashboard.requestsStats.placementCompleted, 0);
  const payments = await getPaymentsService({ skipSync: true, placementStatus: 'Placement Started', page: 1 });
  assert.equal(payments.pagination.total, 1);
  assert.equal(payments.data[0].placementStatus, 'Placement Started');
  let search;
  await globalSearchController({ user: actor, query: { q: 'Same' } },
    { status() { return this; }, json(data) { search = data.data; } }, e => { throw e; });
  assert.deepEqual(search.students.map(s => s.studentId), ['STU1']);
  assert.equal(search.students[0].placementStatus, 'Placement Started');
  assert.equal((await checkAndSendPlacementAlerts()).alertsSent, 0);
  assert.deepEqual(await Student.collection.find().toArray(), snapshots);
  assert.deepEqual(await Student.collection.findOne({ _id: foreign._id }), foreign);
  assert.equal((await Payment.collection.findOne()).placementStatus, 'Placement Completed');
  // Confirm that a failed mixed edit rolls back the date change too.
  await assert.rejects(StudentService.updateStudent('STU1', { completionDate: '2099-03-01', status: 'invalid' }, admin));
  assert.equal((await detail()).completionDate, '2099-02-05');
  process.env.PLACEMENT_AUDIT_URI = 'mongodb://' + host + '/' + db + '?directConnection=true';
  process.argv[2] = 'STU1';
  await import('./placementHistoryDryRun.js');
  assert.deepEqual(await Student.collection.find().toArray(), snapshots);
  assert.deepEqual(await Workflow.collection.findOne({ _id: wf._id }), saved);
  // Legacy explicit completion stays protected even when extending from Step 4.
  await Workflow.collection.updateOne({ _id: wf._id }, { $set: { 'appointments.1.status': 'Completed' } });
  await updateInternship(wid, String(appt._id), { end: '2099-04-01' });
  assert.equal((await detail()).placementStatus, 'Placement Completed');
  const created = await StudentService.createStudent({
    firstName: 'Test', lastName: 'Registration', studentId: 'STU3', courseQualification: 'Test Course',
    emailAddress: 'registration@example.test', phoneNumber: '0412345678', assignedRto: other.name,
    rtoId: other._id, placementStatus: 'Placement Completed',
  }, { silent: true, actingUser: actor });
  const registered = await StudentService.getStudentById(String(created._id), actor);
  assert.equal(String(registered.rtoId), String(rto._id));
  assert.equal(registered.placementStatus, 'Awaiting');
  // Exercise the exact ID exposed in the RTO list and the partial PUT validator.
  const manager = { ...actor, role: 'RTO' };
  const outsider = { ...actor, rtoId: other._id };
  const roster = await StudentService.getAllStudents(manager);
  const entry = roster.find(s => s.studentId === created.studentId);
  assert.equal(entry.id, String(created._id));
  assert.equal(entry.placementStatus, registered.canonicalStatus);
  const req = { body: { phoneNumber: '0412345999', suburb: 'New suburb' } };
  let valid = false;
  validateBody(studentSchema.partial())(req, { status: () => assert.fail('Invalid profile patch') }, () => { valid = true; });
  assert.ok(valid);
  assert.deepEqual(Object.keys(req.body).sort(), ['phoneNumber', 'suburb']);
  await StudentService.updateStudent(entry.id, req.body, manager);
  const reopened = await StudentService.getStudentById(entry.id, actor);
  assert.equal(reopened.phoneNumber, '0412345999');
  assert.equal(reopened.emailAddress, registered.emailAddress);
  assert.equal(reopened.placementStatus, registered.placementStatus);
  const updatedRow = (await StudentService.getAllStudents(actor)).find(s => s.id === entry.id);
  assert.equal(updatedRow.suburb, reopened.suburb);
  assert.equal(updatedRow.canonicalStatus, reopened.placementStatus);
  assert.ok(!(await StudentService.getAllStudents(outsider)).some(s => s.id === entry.id));
  await assert.rejects(StudentService.getStudentById(entry.id, outsider), /not found/i);
  await assert.rejects(StudentService.updateStudent(entry.id, req.body, outsider), /not found/i);
  console.log('Isolated placement, tenant, profile, dashboard, search, payment and integrity checks passed.');
} finally {
  await mongoose.disconnect();
}

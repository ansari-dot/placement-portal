import mongoose from 'mongoose';
import StudentModel from './student.model.js';
import RtoModel from '../rto/rto.model.js';
import IndustryModel from '../industry/industry.model.js';
import WorkflowModel from '../workflow/workflow.model.js';
import NotificationModel from '../notification/notification.model.js';
import { purgeStudentFromWorkflows } from '../workflow/workflow.service.js';
import { sanitizeStudentDataForRole } from '../../core/utils/rbacSanitizer.js';
import { getStudentQueryScope, isRtoUser, resolveRto } from '../../core/utils/rbacScope.js';
import {
  AppError,
  BadRequestError,
  NotFoundError,
  ForbiddenError,
} from '../../core/errors/AppError.js';
import {
  STUDENT_LIFECYCLE_STATUSES,
  calculateLifecycleStatus,
  updateStudentLifecycleStatus,
} from './studentStatus.service.js';
import { currentPlacement, indexStudentWorkflows, placementLabel } from './canonicalStatus.service.js';
import { projectStudents, updatePlacementDates, validatePlacementDates } from './currentPlacement.service.js';

const rtoEditable = new Set([
  'firstName', 'middleName', 'lastName', 'preferredName', 'dateOfBirth', 'gender', 'nationality',
  'language', 'phoneCode', 'phoneNumber', 'altPhoneCode', 'alternatePhone', 'waPhoneCode',
  'whatsappNumber', 'address', 'suburb', 'state', 'postCode', 'country',
]);

const studentKey = id => mongoose.isObjectIdOrHexString(id) ? { _id: id } : { studentId: id };

const STUDENT_ID_PREFIX = 'STU';

export class StudentService {
  static async generateStudentId() {
    const escapedPrefix = STUDENT_ID_PREFIX.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regexPattern = `^${escapedPrefix}\\d+$`;

    const existingStudents = await StudentModel.find(
      { studentId: { $regex: regexPattern, $options: 'i' } },
      { studentId: 1 }
    ).lean();

    let maxNum = 0;
    const prefixRegex = new RegExp(`^${escapedPrefix}`, 'i');

    existingStudents.forEach((stu) => {
      if (stu.studentId) {
        const suffix = stu.studentId.replace(prefixRegex, '');
        const num = parseInt(suffix, 10);
        if (!isNaN(num) && num > maxNum) maxNum = num;
      }
    });

    return `${STUDENT_ID_PREFIX}${maxNum + 1}`;
  }

  static async createStudent(studentData, { silent = false, actingUser } = {}) {
    const role = actingUser?.role;
    const isRto = role === 'RTO Manager' || role === 'RTO';

    if (isRto) {
      const organisation = await resolveRto(actingUser);
      if (!organisation) throw new ForbiddenError('No verified RTO association.');
      const { name: userRtoName, _id: userRtoId } = organisation;
      for (const key of ['status', 'placementStatus', 'lifecycleStatus', 'statusHistory', 'independentFee',
        'snoozed', 'snoozeUntil', 'snoozedAt', 'snoozeReason', 'internshipPriority', 'isOnline',
        'lastActive', 'lastSeen', 'commencementDate', 'completionDate', 'expectedCompletionDate']) {
        delete studentData[key];
      }

      // Automatically bind student to authenticated RTO — never trust client payload for tenant binding!
      studentData.assignedRto = userRtoName;
      studentData.institute = userRtoName;
      studentData.rtoId = userRtoId;
      studentData.studentType = 'RTO Student';

      // Strip coordinator and industry fields to prevent unauthorized assignment
      delete studentData.assignedCoordinator;
      delete studentData.assignedCoordinatorName;
      delete studentData.assignedCoordinatorAt;
      delete studentData.assignedCoordinatorEmail;
      delete studentData.coordinatorHistory;
      delete studentData.contactedIndustries;
      delete studentData.placementSite;
      delete studentData.preferredIndustry;
    } else {
      // Dynamic RTO resolution & registration for non-RTO managers (Admins, Coordinators, Direct Enrollment)
      const rawRtoName = (studentData.assignedRto || studentData.institute || '').trim();

      if (studentData.studentType === 'Independent Student') {
        if (!rawRtoName) {
          studentData.assignedRto = 'Independent Student';
          studentData.institute = studentData.institute || 'Independent Student';
        }
      } else if (studentData.studentType === 'RTO Student' && !rawRtoName) {
        studentData.studentType = 'Awaiting RTO Assignment';
      }

      if (rawRtoName && rawRtoName !== 'Independent Student' && rawRtoName !== 'Unassigned') {
        const escaped = rawRtoName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const matchedRto = await RtoModel.findOne({ name: { $regex: `^${escaped}$`, $options: 'i' } });

        if (matchedRto) {
          studentData.rtoId = matchedRto._id;
          studentData.assignedRto = matchedRto.name;
          studentData.institute = matchedRto.name;
        } else {
          // New RTO entered — dynamically register in RtoModel so suggestions return it in future
          try {
            const newRto = await RtoModel.create({
              name: rawRtoName,
              status: 'Active',
              shortDescription: `Registered via student enrollment (${studentData.studentType || 'Student'})`,
            });
            studentData.rtoId = newRto._id;
            studentData.assignedRto = newRto.name;
            studentData.institute = newRto.name;
          } catch (_) {
            studentData.assignedRto = rawRtoName;
            studentData.institute = rawRtoName;
          }
        }
      }
    }

    const manualId = (studentData.studentId || '').trim();

    if (manualId) {
      const existing = await StudentModel.findOne({ studentId: manualId }).lean();
      if (existing) {
        const err = new BadRequestError(
          `Student ID "${manualId}" is already in use. Please choose a different ID or leave it blank to auto-generate one.`
        );
        err.isDuplicateStudentId = true;
        throw err;
      }
      studentData.studentId = manualId;
    } else {
      studentData.studentId = await this.generateStudentId();
    }

    const student = await StudentModel.create(studentData);

    // Set initial lifecycle status
    try {
      await updateStudentLifecycleStatus(
        student._id,
        STUDENT_LIFECYCLE_STATUSES.REGISTERED,
        {
          reason: 'Student registration completed',
          triggeredBy: 'system',
          triggeringEvent: 'student_created',
        }
      );
    } catch (statusErr) {
      console.error('[StudentService] Failed to set initial lifecycle status:', statusErr.message);
    }

    if (silent) return student;

    try {
      const studentName = student.name || `${student.firstName || ''} ${student.lastName || ''}`.trim() || 'A new student';
      await NotificationModel.create({
        title: 'New Student Added',
        desc: `${studentName} was successfully added to student roster`,
        type: 'student',
        link: '/my-students',
        targetRoles: ['Administrator', 'Admin', 'Coordinator', 'Placement Coordinator', 'Staff', 'RTO', 'RTO Manager'],
        rtoName: student.assignedRto || student.institute || '',
        studentName,
      });
    } catch (nErr) {
      console.error('Failed to create notification on student add:', nErr);
    }

    return student;
  }

  static async buildRbacFilter(user, coordinatorIdQuery) {
    let filter = {};
    const role = user?.role;
    const userEmail = user?.email?.toLowerCase()?.trim();

    const isAdmin = role === 'Administrator' || role === 'Admin';
    const isCoordinator = role === 'Coordinator' || role === 'Placement Coordinator';
    const isRto = role === 'RTO Manager' || role === 'RTO';
    const isIndustry = role === 'Industry' || role === 'Industry/Host';
    const isStudent = role === 'Student';

    if (user && !isAdmin) {
      if (isCoordinator) {
        const coordMatches = [
          { assignedCoordinator: user._id },
          { assignedCoordinator: String(user._id) },
        ];
        if (mongoose.Types.ObjectId.isValid(user._id)) {
          coordMatches.push({ assignedCoordinator: new mongoose.Types.ObjectId(user._id) });
        }
        if (user.name) {
          coordMatches.push({ assignedCoordinatorName: { $regex: `^${user.name.trim()}$`, $options: 'i' } });
        }
        if (user.email) {
          coordMatches.push({ assignedCoordinatorEmail: user.email.toLowerCase().trim() });
        }
        filter = { $or: coordMatches };
      } else if (isRto) {
        filter = await getStudentQueryScope(user);
      } else if (isStudent) {
        const studentMatches = [];
        if (userEmail) {
          const escaped = userEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          studentMatches.push({ emailAddress: { $regex: `^${escaped}$`, $options: 'i' } });
        }
        if (user.studentIdRef && mongoose.Types.ObjectId.isValid(user.studentIdRef)) {
          studentMatches.push({ _id: new mongoose.Types.ObjectId(user.studentIdRef) });
        }
        if (user.requestedStudentId) {
          studentMatches.push({ studentId: user.requestedStudentId.trim() });
        }
        filter = studentMatches.length > 0 ? { $or: studentMatches } : { _id: null };
      } else if (isIndustry) {
        filter = await getStudentQueryScope(user);
      } else {
        filter = { assignedCoordinator: user._id };
      }
    } else if (user && isAdmin) {
      if (coordinatorIdQuery === 'unassigned') {
        filter = { $or: [{ assignedCoordinator: null }, { assignedCoordinator: { $exists: false } }] };
      } else if (coordinatorIdQuery) {
        filter = { assignedCoordinator: coordinatorIdQuery };
      }
    }

    return filter;
  }

  static async getAllStudents(user, coordinatorIdQuery) {
    const filter = await this.buildRbacFilter(user, coordinatorIdQuery);
    const rawStudents = await StudentModel.find(filter).sort({ createdAt: -1 });

    await projectStudents(rawStudents);
    return rawStudents.map((s) => sanitizeStudentDataForRole(s, user?.role));
  }

  static async getAllStudentsUnfiltered(user) {
    return await this.getAllStudents(user);
  }

  static async getStudentById(id, user) {
    const scope = isRtoUser(user) ? await getStudentQueryScope(user) : {};
    const student = await StudentModel.findOne({ $and: [studentKey(id), scope] });
    if (!student) throw new NotFoundError('Student not found');

    const role = user?.role;
    const userEmail = user?.email?.toLowerCase()?.trim();

    if (user && role !== 'Administrator' && role !== 'Admin') {
      if (role === 'Student') {
        const isOwnRecord =
          (student.emailAddress && student.emailAddress.toLowerCase().trim() === userEmail) ||
          (user.studentIdRef && user.studentIdRef.toString() === student._id.toString()) ||
          (user.requestedStudentId && student.studentId && user.requestedStudentId.trim().toLowerCase() === student.studentId.trim().toLowerCase());
        if (!isOwnRecord) {
          throw new NotFoundError('Student not found');
        }
      } else if (role === 'Coordinator' || role === 'Placement Coordinator') {
        const assignedId = student.assignedCoordinator ? student.assignedCoordinator.toString() : '';
        const userId = user._id ? user._id.toString() : '';
        const matchesCoordId = assignedId && userId && assignedId === userId;
        const matchesCoordName =
          user.name &&
          student.assignedCoordinatorName &&
          student.assignedCoordinatorName.trim().toLowerCase() === user.name.trim().toLowerCase();

        if (!matchesCoordId && !matchesCoordName) {
          throw new NotFoundError('Student not found');
        }
      } else if (role === 'Industry' || role === 'Industry/Host') {
        let facilityName = user.facilityName;
        let industryId = user.industryId;

        if (!facilityName && industryId) {
          const matchedInd = await IndustryModel.findById(industryId);
          if (matchedInd) facilityName = matchedInd.name;
        }
        if (!facilityName && userEmail) {
          const matchedInd = await IndustryModel.findOne({ contactEmail: userEmail });
          if (matchedInd) facilityName = matchedInd.name;
        }
        if (!facilityName && user.requestedFacilityName) {
          const matchedInd = await IndustryModel.findOne({
            name: { $regex: `^${user.requestedFacilityName.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' },
          });
          if (matchedInd) facilityName = matchedInd.name;
          else facilityName = user.requestedFacilityName;
        }

        let isAssigned = false;
        if (facilityName) {
          const facLower = facilityName.trim().toLowerCase();
          const escaped = facilityName.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          if (student.placementSite && String(student.placementSite).toLowerCase().includes(facLower)) {
            isAssigned = true;
          } else {
            const hasAppointment = await WorkflowModel.findOne({
              $or: [
                { appointments: { $elemMatch: { studentId: student.studentId, company: { $regex: `^${escaped}$`, $options: 'i' } } } },
                { internships: { $elemMatch: { studentId: student.studentId, company: { $regex: `^${escaped}$`, $options: 'i' } } } },
              ],
            }).lean();
            if (hasAppointment) isAssigned = true;
          }
        }

        if (!isAssigned) {
          throw new NotFoundError('Student not found');
        }
      }
    }

    await projectStudents([student]);
    return sanitizeStudentDataForRole(student, role);
  }

  static async updateStudent(id, studentData, actingUser) {
    const role = actingUser?.role;
    const isAdmin = role === 'Administrator' || role === 'Admin';

    if (isRtoUser(actingUser)) {
      const scope = await getStudentQueryScope(actingUser);
      const fields = Object.keys(studentData);
      if (!fields.length || fields.some(k => !rtoEditable.has(k))) {
        throw new ForbiddenError('Only personal and contact details may be edited.');
      }
      // Check tenant ownership in the write itself, including after reassignment.
      const updated = await StudentModel.findOneAndUpdate(
        { $and: [studentKey(id), scope] }, { $set: studentData },
        { returnDocument: 'after', runValidators: true }
      );
      if (!updated) throw new NotFoundError('Student not found');
      await projectStudents([updated]);
      return sanitizeStudentDataForRole(updated, role);
    }

    if (studentData.expectedCompletionDate !== undefined) {
      studentData.completionDate = studentData.expectedCompletionDate;
      delete studentData.expectedCompletionDate;
    }
    if (actingUser && !isAdmin) {
      // Validates resource ownership for non-admin actors (Coord, RTO, Industry, Student)
      // Throws 404 NotFound if resource is not owned/assigned, preventing cross-tenant enumeration!
      await this.getStudentById(id, actingUser);

      // Student can update their own permitted personal, places, preferences, and compliance document fields
      if (role === 'Student') {
        const allowedStudentFields = [
          'preferredName',
          'firstName',
          'middleName',
          'lastName',
          'dateOfBirth',
          'gender',
          'nationality',
          'language',
          'phoneNumber',
          'phoneCode',
          'alternatePhone',
          'altPhoneCode',
          'whatsappNumber',
          'waPhoneCode',
          'address',
          'suburb',
          'state',
          'postCode',
          'country',
          'emergencyContactName',
          'emergencyContactRelationship',
          'emergencyContactPhone',
          // Placement preferences & places
          'preferredLocation',
          'placementRadius',
          'placementSite',
          'preferredIndustry',
          'availabilityDays',
          'availabilityFrom',
          'availabilityTo',
          'willingToRelocate',
          'transport',
          'licenceNumber',
          'visaStatus',
          'visaSubclass',
          'visaExpiryDate',
          'workRights',
          'workExperience',
          'englishProficiency',
          'placementNotes',
          // Education and course credentials
          'courseQualification',
          'specialisation',
          'courseLevel',
          'studyMode',
          'campus',
          'startDate',
          'expectedEndDate',
          'currentYearSemester',
          'attendanceStatus',
          'academicStatus',
          'gpa',
          'previousQualification',
          'yearOfCompletion',
          'placementHours',
          'courses',
          // Additional info
          'heardAboutUs',
          'hasResume',
          'additionalNotes',
          'cprDoc',
          // Documents / Dox uploads
          'policeCheckDoc',
          'covidCheckDoc',
          'ndisDoc',
          'resumeDoc',
          'resumeFile',
          'wwccDoc',
          'passportDoc',
          'drivingLicenceDoc',
          'infectionControlDoc',
          'handHygieneDoc',
          'cbrDoc',
          'additionalDocuments',
          'documents',
        ];
        const sanitizedUpdate = {};
        for (const key of allowedStudentFields) {
          if (studentData[key] !== undefined) {
            sanitizedUpdate[key] = studentData[key];
          }
        }
        studentData = sanitizedUpdate;
      } else if (role === 'Industry' || role === 'Industry/Host') {
        // Industry users can only update permitted placement lifecycle fields
        const allowedIndustryFields = [
          'placementStatus',
          'appointmentDate',
          'appointmentTime',
          'commencementDate',
          'completionDate',
          'notes',
        ];
        const sanitizedUpdate = {};
        for (const key of allowedIndustryFields) {
          if (studentData[key] !== undefined) {
            sanitizedUpdate[key] = studentData[key];
          }
        }
        studentData = sanitizedUpdate;
      }
    }

    // Enforce placementStatus: Snooze and Inactive students must strictly be 'N/A'
    if (
      studentData.snoozed === true ||
      studentData.internshipPriority === 'Snooze' ||
      studentData.internshipPriority === 'Inactive' ||
      studentData.status === 'Inactive'
    ) {
      studentData.placementStatus = 'N/A';
    } else if (
      studentData.status === 'Active' &&
      ['Normal', 'Urgent'].includes(studentData.internshipPriority)
    ) {
      if (!studentData.placementStatus || studentData.placementStatus === 'N/A') {
        studentData.placementStatus = 'In Progress';
      }
    }

    const hasDates = studentData.commencementDate !== undefined || studentData.completionDate !== undefined;
    const key = studentKey(id);
    delete studentData.statusHistory;
    const patch = { $set: studentData };
    let target;
    let saveDates;
    if (hasDates || studentData.placementStatus) {
      target = await StudentModel.findOne(key);
      if (!target) throw new NotFoundError('Student not found');
      if (studentData.placementStatus) {
        studentData.placementStatus = placementLabel(studentData.placementStatus);
        if (['Placement Completed', 'Industry Rejected', 'Student Withdraw', 'Student Missed Appointment',
          'Not Suitable Site'].includes(studentData.placementStatus)) {
          patch.$push = { statusHistory: {
            fromStatus: target.placementStatus || 'Awaiting', toStatus: studentData.placementStatus,
            triggeringEvent: 'manual_placement_status', triggeredBy: String(actingUser?._id || role || 'user'),
          } };
        }
      }
      if (hasDates) {
        const ids = [String(target._id), target.studentId, target.enrollmentId].filter(Boolean);
        const records = await WorkflowModel.find({ $or: [
          { 'appointments.studentId': { $in: ids } }, { 'internships.studentId': { $in: ids } },
        ] });
        const current = currentPlacement(indexStudentWorkflows([target], records).get(target));
        const workflow = (current.appt || current.internship)?.ownerDocument();
        if (workflow) {
          saveDates = updatePlacementDates(workflow, current, studentData);
          delete studentData.commencementDate;
          delete studentData.completionDate;
        } else {
          validatePlacementDates(studentData.commencementDate ?? target.commencementDate,
            studentData.completionDate ?? target.completionDate);
        }
      }
    }
    // On standalone MongoDB a mixed write cannot be atomic. Refuse before
    // any write (including automatic organisation registration). Never retry
    // a failed transaction as two independent writes.
    const mixedEdit = saveDates && Object.keys(studentData).length > 0;
    if (mixedEdit) {
      const hello = await mongoose.connection.db.admin().command({ hello: 1 });
      if (!hello.setName && hello.msg !== 'isdbgrid') {
        throw new AppError('Save placement dates separately from other changes. Nothing was saved.', 409,
          { code: 'SEPARATE_PLACEMENT_DATES' });
      }
    }

    // If assignedRto or institute is provided, auto-resolve rtoId or dynamically register new RTO
    const cleanRtoName = (studentData.assignedRto || studentData.institute || '').trim();
    if (cleanRtoName && cleanRtoName !== 'Independent Student' && cleanRtoName !== 'Unassigned') {
      try {
        const escaped = cleanRtoName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const matchedRto = await RtoModel.findOne({
          name: { $regex: `^${escaped}$`, $options: 'i' },
        });
        if (matchedRto) {
          studentData.assignedRto = matchedRto.name;
          studentData.institute = matchedRto.name;
          studentData.rtoId = matchedRto._id;
        } else {
          try {
            const newRto = await RtoModel.create({
              name: cleanRtoName,
              status: 'Active',
              shortDescription: `Registered via student profile update (${studentData.studentType || 'Student'})`,
            });
            studentData.assignedRto = newRto.name;
            studentData.institute = newRto.name;
            studentData.rtoId = newRto._id;
          } catch (_) {
            studentData.assignedRto = cleanRtoName;
            studentData.institute = cleanRtoName;
          }
        }
      } catch (_) {}
    }

    const saveProfile = async session => {
      if (saveDates) await saveDates(session);
      if (!Object.keys(studentData).length) return target;
      const updated = await StudentModel.findOneAndUpdate(target ? { _id: target._id } : key, patch, {
        session, returnDocument: 'after', runValidators: true,
      });
      if (!updated) throw new NotFoundError('Student not found');
      return updated;
    };
    // Date-only edits are one atomic workflow update. Mixed profile edits
    // require a transaction so a profile failure cannot commit only the dates.
    const student = mixedEdit
      ? await mongoose.connection.transaction(saveProfile)
      : await saveProfile(null);
    if (hasDates && !Object.keys(studentData).length) {
      await projectStudents([student]);
      return sanitizeStudentDataForRole(student, role);
    }

    // Refresh payment price if RTO, fee or course changed
    if (student && (studentData.assignedRto || studentData.courseQualification || studentData.independentFee != null)) {
      try {
        const { syncChargeableStudents } = await import('../payment/payment.service.js');
        syncChargeableStudents().catch(() => {});
      } catch (_) {}
    }

    if (!student) {
      throw new NotFoundError('Student not found');
    }

    if (hasDates && !studentData.placementStatus) {
      await projectStudents([student]);
      return sanitizeStudentDataForRole(student, role);
    }
    // Immediately sync payment record so RTO/fee changes reflect in payments page
    import('../payment/payment.service.js')
      .then(({ syncSingleStudentPayment }) => {
        syncSingleStudentPayment(student.toObject ? student.toObject() : student).catch((err) =>
          console.error('[StudentService] Payment sync after update failed:', err.message)
        );
      })
      .catch(() => {});

    // Keep request priority behaviour without rewriting historical placement outcomes.
    if (studentData.placementStatus || studentData.status || studentData.snoozed !== undefined || studentData.internshipPriority !== undefined) {
      try {
        const ids = [student.studentId, String(student._id)].filter(Boolean);
        // Update lifecycle status based on workflow data
        try {
          const workflows = await WorkflowModel.find({}, { requests: 1, appointments: 1, internships: 1 }).lean();
          const correctLifecycleStatus = calculateLifecycleStatus(student, {
            requests: workflows.flatMap(wf => wf.requests || []),
            appointments: workflows.flatMap(wf => wf.appointments || []),
            internships: workflows.flatMap(wf => wf.internships || []),
          });
          
          if (student.lifecycleStatus !== correctLifecycleStatus) {
            await updateStudentLifecycleStatus(
              student._id,
              correctLifecycleStatus,
              {
                reason: 'Automated lifecycle status update based on workflow data',
                triggeredBy: 'system',
                triggeringEvent: 'workflow_data_sync',
              }
            );
          }
        } catch (lifecycleErr) {
          console.error('[StudentService] Failed to update lifecycle status:', lifecycleErr.message);
        }

        const workflows = await WorkflowModel.find({ 'requests.studentId': { $in: ids } });
        for (const wf of workflows) {
          let wfModified = false;
          (wf.requests || []).forEach((r) => {
            const matches = ids.includes(r.studentId) && !['Closed', 'Completed', 'Cancelled', 'Rejected',
              'Student Withdraw', 'Industry Rejected', 'Student Missed Appointment', 'Not Suitable Site'].includes(r.status);
            if (matches) {
              if (Array.isArray(studentData.contactedIndustries) && studentData.contactedIndustries.length > 0) {
                if (!r.contactedIndustries) r.contactedIndustries = [];
                const existingOrgNames = new Set(r.contactedIndustries.map(c => (c.organizationName || c.name || '').trim().toLowerCase()));
                studentData.contactedIndustries.forEach(c => {
                  const cOrg = (c.organizationName || c.name || '').trim().toLowerCase();
                  if (cOrg && !existingOrgNames.has(cOrg)) {
                    existingOrgNames.add(cOrg);
                    r.contactedIndustries.push(c);
                    wfModified = true;
                  }
                });
                if (r.status === 'New' || r.status === 'On Hold') {
                  r.status = 'Industry Contacted';
                  wfModified = true;
                }
              }
              if (['Withdrawn', 'Student Withdraw', 'Student Withdrawn', 'Industry Rejected', 'Declined', 'Not Suitable Site', 'Student Missed Appointment'].includes(studentData.placementStatus)) {
                r.status = studentData.placementStatus;
                r.returnedToStep1 = true;
                wfModified = true;
              }
              if (studentData.snoozed === true || studentData.internshipPriority === 'Snooze') {
                r.priority = 'Snooze';
                r.returnedToStep1 = true;
                r.status = 'On Hold';
                wfModified = true;
              } else if (studentData.internshipPriority === 'Inactive' || studentData.status === 'Inactive') {
                r.priority = 'Inactive';
                r.returnedToStep1 = true;
                r.status = 'On Hold';
                wfModified = true;
              } else if (['Normal', 'Urgent'].includes(studentData.internshipPriority)) {
                r.priority = studentData.internshipPriority;
                r.returnedToStep1 = false;
                if (r.status === 'On Hold') r.status = 'New';
                wfModified = true;
              } else if (studentData.snoozed === false && r.priority === 'Snooze') {
                r.priority = 'Normal';
                r.returnedToStep1 = false;
                if (r.status === 'On Hold') r.status = 'New';
                wfModified = true;
              }
            }
          });

          if (wfModified) {
            await wf.save({ validateBeforeSave: false });
          }
        }

      } catch (error) {
        console.warn('[StudentService] Request priority sync failed:', error.message);
      }
    }

    // Sync student name & phone to linked User account
    if (student && (studentData.firstName || studentData.lastName || studentData.phoneNumber)) {
      try {
        const UserModel = (await import('../user/user.model.js')).default;
        const newFullName = `${student.firstName || ''} ${student.lastName || ''}`.trim();
        const userUpdates = {};
        if (newFullName) userUpdates.name = newFullName;
        if (student.phoneNumber) userUpdates.phone = student.phoneNumber;
        await UserModel.updateMany(
          { $or: [{ studentIdRef: student._id }, { email: student.emailAddress?.toLowerCase()?.trim() }] },
          { $set: userUpdates }
        );
      } catch (_) {}
    }

    await projectStudents([student]);
    return sanitizeStudentDataForRole(student, role);
  }

  static async deleteStudent(id, actingUser) {
    const role = actingUser?.role;
    const isAdmin = role === 'Administrator' || role === 'Admin';
    if (actingUser && !isAdmin) {
      throw new ForbiddenError('Only Administrators can delete students.');
    }
    let student = null;
    if (mongoose.Types.ObjectId.isValid(id)) {
      student = await StudentModel.findByIdAndDelete(id);
    }
    if (!student) {
      student = await StudentModel.findOneAndDelete({ studentId: id });
    }

    if (!student) {
      throw new NotFoundError('Student not found');
    }

    try {
      await purgeStudentFromWorkflows(student._id ? student._id.toString() : id, student.studentId || id);
    } catch (purgeErr) {
      console.error('Workflow & payment cascade purge failed:', purgeErr.message);
    }

    return true;
  }

  static async assignCoordinator(id, { coordinatorId, coordinatorName }, actingUser) {
    let currentStudent = null;
    if (mongoose.Types.ObjectId.isValid(id)) {
      currentStudent = await StudentModel.findById(id);
    }
    if (!currentStudent) {
      currentStudent = await StudentModel.findOne({ studentId: id });
    }

    if (!currentStudent) {
      throw new NotFoundError('Student not found');
    }

    const previousCoordinatorId = currentStudent.assignedCoordinator || null;
    const previousCoordinatorName = currentStudent.assignedCoordinatorName || '';

    let action = 'Assigned';
    if (!coordinatorId) {
      action = 'Removed';
    } else if (previousCoordinatorId) {
      action = 'Changed';
    }

    const historyEntry = {
      coordinatorId: coordinatorId || null,
      coordinatorName: coordinatorName || '',
      action,
      previousCoordinatorName,
      assignedBy: actingUser?.name || actingUser?.email || '',
      assignedByUserId: actingUser?._id || actingUser?.id || null,
      date: new Date(),
    };

    const student = await this.updateStudent(id, {
      assignedCoordinator: coordinatorId || null,
      assignedCoordinatorName: coordinatorName || '',
      assignedCoordinatorAt: coordinatorId ? new Date() : null,
      $push: { coordinatorHistory: historyEntry },
    });

    const message = coordinatorId
      ? action === 'Changed'
        ? `Coordinator changed from ${previousCoordinatorName || 'Unassigned'} to ${coordinatorName || 'coordinator'} successfully`
        : `Student assigned to ${coordinatorName || 'coordinator'} successfully`
      : 'Coordinator unassigned successfully';

    return { student, message };
  }

  static async syncAllWorkflowContactsToStudents() {
    try {
      const workflows = await WorkflowModel.find({}, { requests: 1 }).lean();
      const allRequests = workflows.flatMap((w) => w.requests || []);
      const requestsWithContacts = allRequests.filter(
        (r) => Array.isArray(r.contactedIndustries) && r.contactedIndustries.length > 0
      );
      if (requestsWithContacts.length === 0) return 0;

      let syncedCount = 0;
      for (const req of requestsWithContacts) {
        const studentKeys = [req.studentId, req.student, req.name].filter(Boolean);
        if (studentKeys.length === 0) continue;

        const orConditions = [];
        if (req.studentId) {
          orConditions.push({ studentId: req.studentId });
          if (mongoose.Types.ObjectId.isValid(req.studentId)) {
            orConditions.push({ _id: req.studentId });
          }
        }
        if (req.name) {
          orConditions.push({ name: req.name });
          orConditions.push({ name: { $regex: new RegExp(`^${req.name.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') } });
        }
        if (req.student && req.student !== req.name) {
          orConditions.push({ name: req.student });
          orConditions.push({ name: { $regex: new RegExp(`^${req.student.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') } });
        }

        const matchedStudents = await StudentModel.find({ $or: orConditions });
        for (const stu of matchedStudents) {
          const currentContacts = Array.isArray(stu.contactedIndustries) ? [...stu.contactedIndustries] : [];
          const seenOrgs = new Set(
            currentContacts.map((c) => (c.organizationName || c.name || '').trim().toLowerCase()).filter(Boolean)
          );
          let modified = false;
          for (const c of req.contactedIndustries) {
            const org = (c.organizationName || c.name || '').trim().toLowerCase();
            if (org && !seenOrgs.has(org)) {
              seenOrgs.add(org);
              currentContacts.push(c);
              modified = true;
            } else if (!org && c) {
              currentContacts.push(c);
              modified = true;
            }
          }
          if (modified) {
            await StudentModel.findByIdAndUpdate(stu._id, {
              $set: {
                contactedIndustries: currentContacts,
                placementStatus: stu.placementStatus === 'Awaiting' ? 'Industry Contacted' : stu.placementStatus,
              },
            });
            syncedCount++;
          }
        }
      }
      return syncedCount;
    } catch (err) {
      console.error('[StudentService] syncAllWorkflowContactsToStudents error:', err.message);
      return 0;
    }
  }
}

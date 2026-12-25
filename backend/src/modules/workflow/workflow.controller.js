import { projectWorkflowItem } from '../student/currentPlacement.service.js';
import mongoose from 'mongoose';
import StudentModel from '../student/student.model.js';
import WorkflowModel from './workflow.model.js';
import {
  createWorkflow,
  getAllWorkflows,
  getWorkflowById,
  updateWorkflow,
  deleteWorkflow,
  updateWorkflowStep,
  addStudentsToWorkflow,
  removeStudentFromWorkflow,
  createInternshipRequest,
  updateInternshipRequest,
  deleteInternshipRequest,
  createAppointment,
  updateAppointment,
  deleteAppointment,
  createInternship,
  updateInternship,
  deleteInternship,
  bulkDeleteInternshipRequests,
  bulkDeleteAppointments,
  bulkDeleteInternships,
  getWorkflowDashboardData,
  getWorkflowStudents,
} from './workflow.service.js';
import { checkAndSendPlacementAlerts } from '../email/email.service.js';
import {
  workflowSchema,
  internshipRequestSchema,
  appointmentSchema,
  internshipSchema,
} from './workflow.dto.js';

import { filterWorkflowForUser, getStudentQueryScope } from '../../core/utils/rbacScope.js';
import { sanitizeStudentDataForRole } from '../../core/utils/rbacSanitizer.js';

export const createWorkflowController = async (req, res, next) => {
  try {
    if (!req.body || Object.keys(req.body).length === 0) {
      return res.status(400).json({ message: 'Request body is missing' });
    }

    const validatedData = workflowSchema.parse(req.body);
    const workflow = await createWorkflow(validatedData);

    res.status(201).json({
      message: 'Workflow created successfully',
      success: true,
      data: workflow,
    });
  } catch (error) {
    next(error);
  }
};

export const getAllWorkflowsController = async (req, res, next) => {
  try {
    const workflows = await getAllWorkflows();
    let filteredWorkflows = await Promise.all(
      workflows.map((wf) => filterWorkflowForUser(wf, req.user))
    );
    const role = req.user?.role;
    if (role === 'RTO Manager' || role === 'RTO') {
      filteredWorkflows = filteredWorkflows.filter((wf) => {
        const hasStudents = (wf.students || []).length > 0;
        const hasRequests = (wf.requests || []).length > 0;
        const hasAppointments = (wf.appointments || []).length > 0;
        const hasInternships = (wf.internships || []).length > 0;
        return hasStudents || hasRequests || hasAppointments || hasInternships;
      });
    }
    res.status(200).json({
      message: 'Workflows fetched successfully',
      success: true,
      data: filteredWorkflows,
    });
  } catch (error) {
    next(error);
  }
};

export const getWorkflowByIdController = async (req, res, next) => {
  try {
    const { id } = req.params;
    const workflow = await getWorkflowById(id);

    if (!workflow) {
      return res.status(404).json({
        message: 'Workflow not found',
        success: false,
      });
    }

    const filteredWorkflow = await filterWorkflowForUser(workflow, req.user);
    const role = req.user?.role;
    if (role === 'RTO Manager' || role === 'RTO') {
      const origHasItems =
        (workflow.students || []).length > 0 ||
        (workflow.requests || []).length > 0 ||
        (workflow.appointments || []).length > 0 ||
        (workflow.internships || []).length > 0;
      const filteredHasItems =
        (filteredWorkflow.students || []).length > 0 ||
        (filteredWorkflow.requests || []).length > 0 ||
        (filteredWorkflow.appointments || []).length > 0 ||
        (filteredWorkflow.internships || []).length > 0;
      if (origHasItems && !filteredHasItems) {
        return res.status(403).json({
          message: 'Access denied to workflow belonging to another organization',
          success: false,
        });
      }
    }

    res.status(200).json({
      message: 'Workflow fetched successfully',
      success: true,
      data: filteredWorkflow,
    });
  } catch (error) {
    next(error);
  }
};

export const updateWorkflowController = async (req, res, next) => {
  try {
    const { id } = req.params;

    if (!req.body || Object.keys(req.body).length === 0) {
      return res.status(400).json({ message: 'Request body is missing' });
    }

    const validatedData = workflowSchema.partial().parse(req.body);
    const workflow = await updateWorkflow(id, validatedData);

    if (!workflow) {
      return res.status(404).json({
        message: 'Workflow not found',
        success: false,
      });
    }

    res.status(200).json({
      message: 'Workflow updated successfully',
      success: true,
      data: workflow,
    });
  } catch (error) {
    next(error);
  }
};

export const deleteWorkflowController = async (req, res, next) => {
  try {
    const { id } = req.params;
    const workflow = await deleteWorkflow(id);

    if (!workflow) {
      return res.status(404).json({
        message: 'Workflow not found',
        success: false,
      });
    }

    res.status(200).json({
      message: 'Workflow deleted successfully',
      success: true,
    });
  } catch (error) {
    next(error);
  }
};

export const updateWorkflowStepController = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { step } = req.body;

    if (!step || step < 1 || step > 4) {
      return res.status(400).json({
        message: 'Step must be between 1 and 4',
        success: false,
      });
    }

    const workflow = await updateWorkflowStep(id, step);

    if (!workflow) {
      return res.status(404).json({
        message: 'Workflow not found',
        success: false,
      });
    }

    res.status(200).json({
      message: 'Workflow step updated successfully',
      success: true,
      data: workflow,
    });
  } catch (error) {
    next(error);
  }
};

export const addStudentsToWorkflowController = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { studentIds } = req.body;

    if (!studentIds || !Array.isArray(studentIds) || studentIds.length === 0) {
      return res.status(400).json({
        message: 'studentIds array is required',
        success: false,
      });
    }

    const workflow = await addStudentsToWorkflow(id, studentIds);

    if (!workflow) {
      return res.status(404).json({
        message: 'Workflow not found',
        success: false,
      });
    }

    res.status(200).json({
      message: 'Students added to workflow successfully',
      success: true,
      data: workflow,
    });
  } catch (error) {
    next(error);
  }
};

export const removeStudentFromWorkflowController = async (req, res, next) => {
  try {
    const { id, studentId } = req.params;
    const workflow = await removeStudentFromWorkflow(id, studentId);

    if (!workflow) {
      return res.status(404).json({
        message: 'Workflow not found',
        success: false,
      });
    }

    res.status(200).json({
      message: 'Student removed from workflow successfully',
      success: true,
      data: workflow,
    });
  } catch (error) {
    next(error);
  }
};

export const createInternshipRequestController = async (req, res, next) => {
  try {
    const { id } = req.params;

    if (!req.body || Object.keys(req.body).length === 0) {
      return res.status(400).json({ message: 'Request body is missing' });
    }

    const payload = { ...req.body };
    if (typeof payload.student === 'object' && payload.student !== null) {
      if (!payload.studentId) {
        payload.studentId = payload.student.studentId || payload.student._id || payload.student.id;
      }
      payload.student = payload.student.name || `${payload.student.firstName || ''} ${payload.student.lastName || ''}`.trim();
    }
    if (!payload.studentId && (payload.id || payload._id)) {
      payload.studentId = payload.id || payload._id;
    }
    const candidateId = payload.studentId || payload.id || payload._id;
    if ((!payload.student || !payload.studentId) && candidateId) {
      const studentDoc = await StudentModel.findOne({
        $or: [
          ...(mongoose.Types.ObjectId.isValid(candidateId) ? [{ _id: candidateId }] : []),
          { studentId: candidateId },
        ],
      }).lean();
      if (studentDoc) {
        if (!payload.student) {
          payload.student = [studentDoc.firstName, studentDoc.lastName].filter(Boolean).join(' ') || studentDoc.name || 'Student';
        }
        if (!payload.studentId) {
          payload.studentId = studentDoc.studentId || String(studentDoc._id);
        }
        if (!payload.title) {
          payload.title = `${studentDoc.courseQualification || studentDoc.courses || 'Internship'} Placement`;
        }
        if (!payload.rto) {
          payload.rto = studentDoc.assignedRto || 'TBD';
        }
      }
    }

    const validatedData = internshipRequestSchema.parse(payload);
    const request = await createInternshipRequest(id, validatedData);

    if (!request) {
      return res.status(404).json({
        message: 'Workflow not found',
        success: false,
      });
    }

    res.status(201).json({
      message: 'Internship request created successfully',
      success: true,
      data: request,
    });
  } catch (error) {
    next(error);
  }
};

export const updateInternshipRequestController = async (req, res, next) => {
  try {
    const { id, requestId } = req.params;

    if (!req.body || Object.keys(req.body).length === 0) {
      return res.status(400).json({ message: 'Request body is missing' });
    }

    const validatedData = internshipRequestSchema.partial().parse(req.body);

    const cleanedData = {};
    Object.keys(req.body).forEach((key) => {
      if (key in validatedData) {
        cleanedData[key] = validatedData[key];
      }
    });

    const request = await updateInternshipRequest(id, requestId, cleanedData);

    if (!request) {
      return res.status(404).json({
        message: 'Internship request not found',
        success: false,
      });
    }

    res.status(200).json({
      message: 'Internship request updated successfully',
      success: true,
      data: request,
    });
  } catch (error) {
    next(error);
  }
};

export const deleteInternshipRequestController = async (req, res, next) => {
  try {
    const { id, requestId } = req.params;
    const request = await deleteInternshipRequest(id, requestId);

    if (!request) {
      return res.status(404).json({
        message: 'Internship request not found',
        success: false,
      });
    }

    res.status(200).json({
      message: 'Internship request deleted successfully',
      success: true,
    });
  } catch (error) {
    next(error);
  }
};

export const createAppointmentController = async (req, res, next) => {
  try {
    const { id } = req.params;

    if (!req.body || Object.keys(req.body).length === 0) {
      return res.status(400).json({ message: 'Request body is missing' });
    }

    const validatedData = appointmentSchema.parse(req.body);
    const appointment = await createAppointment(id, validatedData);

    if (!appointment) {
      return res.status(404).json({
        message: 'Workflow not found',
        success: false,
      });
    }

    res.status(201).json({
      message: 'Appointment created successfully',
      success: true,
      data: appointment,
    });
  } catch (error) {
    next(error);
  }
};

export const updateAppointmentController = async (req, res, next) => {
  try {
    const { id, appointmentId } = req.params;

    if (!req.body || Object.keys(req.body).length === 0) {
      return res.status(400).json({ message: 'Request body is missing' });
    }

    const validatedData = appointmentSchema.partial().parse(req.body);

    const cleanedData = {};
    Object.keys(req.body).forEach((key) => {
      if (key in validatedData) {
        cleanedData[key] = validatedData[key];
      }
    });

    // Date chronology validation
    if (cleanedData.commencementDate && cleanedData.expectedCompletionDate) {
      const startT = new Date(cleanedData.commencementDate).getTime();
      const endT = new Date(cleanedData.expectedCompletionDate).getTime();
      if (!isNaN(startT) && !isNaN(endT) && endT < startT) {
        return res.status(400).json({
          success: false,
          message: 'Expected completion date cannot be before commencement date.',
        });
      }
    }

    // Role-based facility ownership check for Industry users
    const user = req.user;
    if (user && (user.role === 'Industry' || user.role === 'Industry/Host')) {
      const facName = (user.facilityName || '').trim().toLowerCase();
      const existingWf = await WorkflowModel.findById(id).lean();
      const appt = (existingWf?.appointments || []).find(
        (a) => (a._id?.toString() === appointmentId || a.apptId === appointmentId)
      );
      if (!appt || (facName && (appt.company || '').trim().toLowerCase() !== facName)) {
        return res.status(404).json({
          success: false,
          message: 'Appointment not found or not assigned to your facility.',
        });
      }
    }

    const appointment = await updateAppointment(id, appointmentId, cleanedData);

    if (!appointment) {
      return res.status(404).json({
        message: 'Appointment not found',
        success: false,
      });
    }

    res.status(200).json({
      message: 'Appointment updated successfully',
      success: true,
      data: await projectWorkflowItem(appointment),
    });
  } catch (error) {
    next(error);
  }
};

export const deleteAppointmentController = async (req, res, next) => {
  try {
    const { id, appointmentId } = req.params;
    const appointment = await deleteAppointment(id, appointmentId);

    if (!appointment) {
      return res.status(404).json({
        message: 'Appointment not found',
        success: false,
      });
    }

    res.status(200).json({
      message: 'Appointment deleted successfully',
      success: true,
    });
  } catch (error) {
    next(error);
  }
};

export const createInternshipController = async (req, res, next) => {
  try {
    const { id } = req.params;

    if (!req.body || Object.keys(req.body).length === 0) {
      return res.status(400).json({ message: 'Request body is missing' });
    }

    const validatedData = internshipSchema.parse(req.body);
    const internship = await createInternship(id, validatedData);

    if (!internship) {
      return res.status(404).json({
        message: 'Workflow not found',
        success: false,
      });
    }

    res.status(201).json({
      message: 'Internship created successfully',
      success: true,
      data: internship,
    });
  } catch (error) {
    next(error);
  }
};

export const updateInternshipController = async (req, res, next) => {
  try {
    const { id, internshipId } = req.params;

    if (!req.body || Object.keys(req.body).length === 0) {
      return res.status(400).json({ message: 'Request body is missing' });
    }

    const validatedData = internshipSchema.partial().parse(req.body);

    const cleanedData = {};
    Object.keys(req.body).forEach((key) => {
      if (key in validatedData) {
        cleanedData[key] = validatedData[key];
      }
    });

    // Date chronology validation
    if (cleanedData.start && cleanedData.end) {
      const startT = new Date(cleanedData.start).getTime();
      const endT = new Date(cleanedData.end).getTime();
      if (!isNaN(startT) && !isNaN(endT) && endT < startT) {
        return res.status(400).json({
          success: false,
          message: 'Internship end date cannot be before start date.',
        });
      }
    }

    // Role-based facility ownership check for Industry users
    const user = req.user;
    if (user && (user.role === 'Industry' || user.role === 'Industry/Host')) {
      const facName = (user.facilityName || '').trim().toLowerCase();
      const existingWf = await WorkflowModel.findById(id).lean();
      const intern = (existingWf?.internships || []).find(
        (i) => (i._id?.toString() === internshipId || i.intId === internshipId)
      );
      if (!intern || (facName && (intern.company || '').trim().toLowerCase() !== facName)) {
        return res.status(404).json({
          success: false,
          message: 'Placement record not found or not assigned to your facility.',
        });
      }
    }

    const internship = await updateInternship(id, internshipId, cleanedData);

    if (!internship) {
      return res.status(404).json({
        message: 'Internship not found',
        success: false,
      });
    }

    res.status(200).json({
      message: 'Internship updated successfully',
      success: true,
      data: await projectWorkflowItem(internship),
    });
  } catch (error) {
    next(error);
  }
};

export const deleteInternshipController = async (req, res, next) => {
  try {
    const { id, internshipId } = req.params;
    const internship = await deleteInternship(id, internshipId);

    if (!internship) {
      return res.status(404).json({
        message: 'Internship not found',
        success: false,
      });
    }

    res.status(200).json({
      message: 'Internship deleted successfully',
      success: true,
    });
  } catch (error) {
    next(error);
  }
};

export const getWorkflowDashboardDataController = async (req, res, next) => {
  try {
    const data = await getWorkflowDashboardData(req.user);
    res.status(200).json({
      message: 'Workflow dashboard data fetched successfully',
      success: true,
      data,
    });
  } catch (error) {
    next(error);
  }
};

export const getWorkflowStudentsController = async (req, res, next) => {
  try {
    let filter = {};
    const role = req.user?.role;
    const isAdmin = role === 'Administrator' || role === 'Admin';
    if (req.user && !isAdmin) {
      filter = await getStudentQueryScope(req.user);
    } else if (req.query.coordinatorId) {
      if (req.query.coordinatorId === 'unassigned') {
        filter = { $or: [{ assignedCoordinator: null }, { assignedCoordinator: { $exists: false } }] };
      } else {
        filter = { assignedCoordinator: req.query.coordinatorId };
      }
    }
    const students = await getWorkflowStudents(filter);
    const sanitizedStudents = students.map((s) => sanitizeStudentDataForRole(s, role));
    res.status(200).json({
      message: 'Workflow students fetched successfully',
      success: true,
      data: sanitizedStudents,
    });
  } catch (error) {
    next(error);
  }
};

export const checkPlacementAlertsController = async (req, res, next) => {
  try {
    const result = await checkAndSendPlacementAlerts();
    res.status(200).json({
      message: 'Placement alert check completed',
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

export const bulkDeleteInternshipRequestsController = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { requestIds } = req.body;
    if (!Array.isArray(requestIds) || !requestIds.length) {
      return res.status(400).json({ message: 'requestIds array is required', success: false });
    }
    const result = await bulkDeleteInternshipRequests(id, requestIds);
    res.status(200).json({
      message: `Deleted ${result.count || requestIds.length} request(s) successfully`,
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

export const bulkDeleteAppointmentsController = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { appointmentIds } = req.body;
    if (!Array.isArray(appointmentIds) || !appointmentIds.length) {
      return res.status(400).json({ message: 'appointmentIds array is required', success: false });
    }
    const result = await bulkDeleteAppointments(id, appointmentIds);
    res.status(200).json({
      message: `Deleted ${result.count || appointmentIds.length} appointment(s) successfully`,
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

export const bulkDeleteInternshipsController = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { internshipIds } = req.body;
    if (!Array.isArray(internshipIds) || !internshipIds.length) {
      return res.status(400).json({ message: 'internshipIds array is required', success: false });
    }
    const result = await bulkDeleteInternships(id, internshipIds);
    res.status(200).json({
      message: `Deleted ${result.count || internshipIds.length} placement(s) successfully`,
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

import { z } from 'zod';

export const studentSchema = z.object({
  // ===== Personal Information =====
  firstName: z
    .string()
    .trim()
    .min(2, 'First name must be at least 2 characters')
    .max(50, 'First name cannot exceed 50 characters'),

  middleName: z
    .string()
    .trim()
    .optional()
    .default(''),

  lastName: z
    .string()
    .trim()
    .min(2, 'Last name must be at least 2 characters')
    .max(50, 'Last name cannot exceed 50 characters'),

  preferredName: z
    .string()
    .trim()
    .optional()
    .default(''),

  dateOfBirth: z.coerce.date().nullable().optional(),

  gender: z
    .string()
    .trim()
    .optional()
    .default(''),

  nationality: z
    .string()
    .trim()
    .optional()
    .default(''),

  language: z
    .string()
    .trim()
    .optional()
    .default(''),

  emailAddress: z
    .email('Please provide a valid email address')
    .trim()
    .toLowerCase(),

  phoneCode: z
    .string()
    .default('+61'),

  phoneNumber: z
    .string()
    .trim()
    .refine(
      (val) => {
        const digits = val.replace(/[\s\-\+]/g, '');
        return /^\d{7,15}$/.test(digits);
      },
      { message: 'Please provide a valid phone number (7–15 digits)' }
    ),

  altPhoneCode: z
    .string()
    .optional()
    .default('+61'),

  alternatePhone: z
    .string()
    .trim()
    .optional()
    .default(''),

  waPhoneCode: z
    .string()
    .optional()
    .default('+61'),

  whatsappNumber: z
    .string()
    .trim()
    .optional()
    .default(''),

  address: z
    .string()
    .trim()
    .optional()
    .default(''),

  suburb: z
    .string()
    .trim()
    .optional()
    .default(''),

  state: z
    .string()
    .trim()
    .optional()
    .default(''),

  postCode: z
    .string()
    .trim()
    .optional()
    .default(''),

  country: z
    .string()
    .trim()
    .optional()
    .default('Australia'),

  // ===== Education Details =====
  courseQualification: z
    .string()
    .trim()
    .min(1, 'Course qualification is required'),

  specialisation: z
    .string()
    .trim()
    .optional()
    .default(''),

  courseLevel: z
    .string()
    .trim()
    .optional()
    .default(''),

  studyMode: z
    .string()
    .trim()
    .optional()
    .default(''),

  enrollmentId: z
    .string()
    .trim()
    .optional()
    .default(''),

  institute: z
    .string()
    .trim()
    .optional()
    .default(''),

  campus: z
    .string()
    .trim()
    .optional()
    .default(''),

  startDate: z.coerce.date().nullable().optional(),

  expectedEndDate: z.coerce.date().nullable().optional(),

  currentYearSemester: z
    .string()
    .trim()
    .optional()
    .default(''),

  attendanceStatus: z
    .string()
    .trim()
    .optional()
    .default(''),

  academicStatus: z
    .string()
    .trim()
    .optional()
    .default(''),

  gpa: z
    .string()
    .trim()
    .optional()
    .default(''),

  previousQualification: z
    .string()
    .trim()
    .optional()
    .default(''),

  yearOfCompletion: z
    .string()
    .trim()
    .optional()
    .default(''),

  documents: z
    .string()
    .nullable()
    .optional()
    .default(null),

  // ===== RTO & Source =====
  studentType: z
    .enum(['RTO Student', 'Independent Student', 'Awaiting RTO Assignment'])
    .optional()
    .default('RTO Student'),

  rtoId: z
    .string()
    .nullable()
    .optional()
    .default(null),

  independentFee: z
    .coerce
    .number()
    .nullable()
    .optional()
    .default(null),

  assignedRto: z
    .string()
    .trim()
    .optional()
    .default(''),

  courses: z
    .string()
    .trim()
    .optional()
    .default(''),

  internshipPriority: z
    .string()
    .trim()
    .optional()
    .default(''),

  studentSource: z
    .string()
    .trim()
    .optional()
    .default(''),

  transport: z
    .string()
    .trim()
    .optional()
    .default(''),

  licenceNumber: z
    .string()
    .trim()
    .optional()
    .default(''),

  policeCheckDoc: z
    .string()
    .nullable()
    .optional()
    .default(null),

  covidCheckDoc: z
    .string()
    .nullable()
    .optional()
    .default(null),

  additionalDocuments: z
    .any()
    .optional()
    .default([]),

  // ===== Structured Compliance / Identity Documents =====
  ndisDoc: z.string().nullable().optional().default(null),
  resumeDoc: z.string().nullable().optional().default(null),
  wwccDoc: z.string().nullable().optional().default(null),
  passportDoc: z.string().nullable().optional().default(null),
  drivingLicenceDoc: z.string().nullable().optional().default(null),
  infectionControlDoc: z.string().nullable().optional().default(null),
  handHygieneDoc: z.string().nullable().optional().default(null),
  cprDoc: z.string().nullable().optional().default(null),
  cbrDoc: z.string().nullable().optional().default(null),
  snoozed: z.boolean().optional().default(false),
  snoozedAt: z.any().nullable().optional().default(null),
  snoozeUntil: z.any().nullable().optional().default(null),
  snoozeReason: z.string().optional().default(''),
  internshipPriority: z.enum(['Normal', 'Urgent', 'Inactive', 'Snooze', '']).optional(),
  placementStatus: z.string().optional(),
  appointmentDate: z.string().trim().optional(),
  appointmentTime: z.string().trim().optional(),
  commencementDate: z.string().trim().optional(),
  completionDate: z.string().trim().optional(),
  expectedCompletionDate: z.string().trim().optional(),
  isOnline: z.boolean().optional().default(false),
  lastActive: z.any().optional(),
  lastSeen: z.any().optional(),

  preferredLocation: z
    .string()
    .trim()
    .optional()
    .default(''),

  placementRadius: z
    .string()
    .trim()
    .optional()
    .default(''),

  placementSite: z
    .any()
    .optional()
    .default([]),

  preferredIndustry: z
    .any()
    .optional()
    .default([]),

  availabilityDays: z
    .record(z.string(), z.boolean())
    .optional()
    .default({}),

  availabilityFrom: z
    .string()
    .default('09:00 AM'),

  availabilityTo: z
    .string()
    .default('05:00 PM'),

  willingToRelocate: z
    .string()
    .trim()
    .optional()
    .default(''),

  placementNotes: z
    .string()
    .trim()
    .optional()
    .default(''),

  placementHours: z
    .coerce
    .number()
    .nullable()
    .optional()
    .default(null),

  // ===== Additional Information =====
  visaStatus: z
    .string()
    .trim()
    .optional()
    .default(''),

  visaSubclass: z
    .string()
    .trim()
    .optional()
    .default(''),

  visaExpiryDate: z
    .coerce
    .date()
    .nullable()
    .optional()
    .default(null),

  workRights: z
    .string()
    .trim()
    .optional()
    .default(''),

  workExperience: z
    .string()
    .trim()
    .optional()
    .default(''),

  englishProficiency: z
    .string()
    .trim()
    .optional()
    .default(''),

  emergencyContactName: z
    .string()
    .trim()
    .optional()
    .default(''),

  emergencyContactPhone: z
    .string()
    .trim()
    .optional()
    .default(''),

  heardAboutUs: z
    .string()
    .trim()
    .optional()
    .default(''),

  hasResume: z
    .string()
    .trim()
    .optional()
    .default('No'),

  resumeFile: z
    .string()
    .nullable()
    .optional()
    .default(null),

  additionalNotes: z
    .string()
    .trim()
    .max(2000, 'Additional notes cannot exceed 2000 characters')
    .optional()
    .default(''),

  // ===== Coordinator Assignment =====
  assignedCoordinator: z
    .string()
    .nullable()
    .optional()
    .default(null),

  assignedCoordinatorName: z
    .string()
    .trim()
    .optional()
    .default(''),

  assignedCoordinatorAt: z
    .union([z.string(), z.date()])
    .nullable()
    .optional()
    .default(null),

  // ===== System / Display Fields =====
  studentId: z
    .string()
    .trim()
    .uppercase()
    .optional(),

  avatar: z
    .string()
    .optional()
    .default(''),

  status: z
    .enum(['Active', 'Pending', 'Inactive', 'Graduated', 'Suspended'])
    .optional()
    .default('Active'),

  created: z
    .string()
    .optional()
    .default(''),

  // ===== Lifecycle Status (System-managed) =====
  lifecycleStatus: z
    .enum([
      'Registered',
      'Under Review',
      'Request Pending',
      'Request Approved',
      'Request Rejected',
      'Appointment Scheduled',
      'Appointment Successful',
      'Appointment Missed',
      'Appointment Cancelled',
      'Placement In Progress',
      'Placement Completed',
      'Placement Unsuccessful',
      'Student Withdrawn',
      'Student On Hold',
      'Student Rejected',
      'Student Inactive',
    ])
    .optional()
    .default('Registered'),

  statusHistory: z
    .array(
      z.object({
        fromStatus: z.string(),
        toStatus: z.string(),
        reason: z.string().optional(),
        triggeredBy: z.string().optional(),
        triggeringEvent: z.string().optional(),
        changedAt: z.union([z.string(), z.date()]).optional(),
      })
    )
    .optional()
    .default([]),
});

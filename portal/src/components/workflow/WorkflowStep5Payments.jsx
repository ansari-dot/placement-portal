import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  CreditCard,
  Search,
  Filter,
  RefreshCw,
  FileText,
  CheckCircle2,
  AlertTriangle,
  Calendar,
  Building2,
  DollarSign,
  UserCheck,
  ChevronDown,
  Layers,
  Info,
  Printer,
  Eye,
  Download,
  X,
  Edit2,
  UserPlus,
  Trash2,
  UserMinus,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'react-toastify';
import {
  fetchPayments,
  fetchPaymentTotals,
  updatePaymentStatus,
  bulkGenerateInvoices,
  bulkMarkPaymentReceived,
  downloadInvoicePDF,
  removePayment,
} from '../../api/paymentApi';
import { fetchRtos } from '../../api/rtoApi';
import { repairStudentRto } from '../../api/studentsApi';
import PaymentInvoiceModal from './PaymentInvoiceModal';
import AddPaymentStudentModal from './AddPaymentStudentModal';
import CanonicalStatusBadge from '../common/CanonicalStatusBadge';

const PLACEMENT_STATUSES = [
  'Appointment Scheduled',
  'Appointment Successful',
  'Student Withdraw',
  'Student Missed Appointment',
  'Placement Started',
  'Placement Completed',
  'Snooze',
  'Inactive',
];

const PAYMENT_STATUSES = [
  'Pending',
  'Invoice Generated',
  '30% Received',
  'Full Payment Received',
];

const getPlacementStatusBadge = (status) => {
  // Match badge colors used in other steps (e.g., Internships)
  switch (status) {
    case 'Active':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'Placement Started':
      return 'bg-emerald-50 text-emerald-800 border-emerald-300';
    case 'Joined':
      return 'bg-blue-50 text-blue-700 border-blue-200';
    case 'Waiting to Join':
      return 'bg-amber-50 text-amber-700 border-amber-200';
    case 'Completed':
      return 'bg-purple-50 text-purple-700 border-purple-200';
    case 'Placement Completed':
      return 'bg-purple-50 text-purple-700 border-purple-200';
    case 'Appointment Successful':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'Declined':
    case 'Industry Rejected':
      return 'bg-rose-50 text-rose-700 border-rose-200';
    case 'Student Missed Appointment':
    case 'Student Withdraw':
      return 'bg-orange-50 text-orange-700 border-orange-200';
    case 'Not Suitable Site':
      return 'bg-amber-50 text-amber-800 border-amber-400';
    case 'Withdrawn':
      return 'bg-orange-50 text-orange-700 border-orange-200';
    case 'Cancelled':
      return 'bg-slate-100 text-slate-600 border-slate-200';
    case 'Inactive':
      return 'bg-purple-50 text-purple-700 border-purple-200';
    case 'Snooze':
    case 'Snoozed':
      return 'bg-amber-50 text-amber-700 border-amber-200';
    default:
      return 'bg-slate-100 text-slate-500 border-slate-200';
  }
};

const getPaymentStatusBadge = (status) => {
  switch (status) {
    case 'Invoice Generated':
    case 'Invoice Sent':
      return 'bg-blue-50 text-blue-700 border-blue-200';
    case '30% Received':
      return 'bg-indigo-50 text-indigo-700 border-indigo-200';
    case 'Full Payment Received':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'Pending':
    default:
      return 'bg-amber-50 text-amber-700 border-amber-200';
  }
};

const formatDate = (dateString) => {
  if (!dateString) return '—';
  try {
    const d = new Date(dateString);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('en-AU', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return '—';
  }
};

export default function WorkflowStep5Payments({ initialSearch = '', inactiveSnoozedMap = null }) {
  const navigate = useNavigate();
  const [payments, setPayments] = useState([]);
  const [totals, setTotals] = useState({
    total100Price: 0,
    total30Price: 0,
    totalRevenue: 0,
    totalCount: 0,
    missingPricingCount: 0,
  });
  const [rtos, setRtos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedIds, setSelectedIds] = useState([]);

  // Filter States
  const [selectedRto, setSelectedRto] = useState('All');
  const [selectedPlacementStatus, setSelectedPlacementStatus] = useState('All');
  const [selectedPaymentStatus, setSelectedPaymentStatus] = useState('All');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [searchQuery, setSearchQuery] = useState(initialSearch || '');

  useEffect(() => {
    if (typeof initialSearch === 'string') {
      setSearchQuery(initialSearch);
    }
  }, [initialSearch]);

  // Bulk Confirmation Modal States
  const [confirmModal, setConfirmModal] = useState({
    isOpen: false,
    actionType: null, // 'invoice' | 'received'
    title: '',
    message: '',
    count: 0,
  });

  // Invoice Preview Modal State
  const [invoiceModal, setInvoiceModal] = useState({
    isOpen: false,
    payments: [],
  });

  // Add / Manage Students Modal State
  const [showAddStudentModal, setShowAddStudentModal] = useState(false);

  // Remove confirmation modal state
  const [deleteConfirmPayment, setDeleteConfirmPayment] = useState(null);

  const handleConfirmRemovePayment = async () => {
    if (!deleteConfirmPayment) return;
    try {
      const pId = deleteConfirmPayment._id || deleteConfirmPayment.id;
      const res = await removePayment(pId);
      toast.success(res?.message || `${deleteConfirmPayment.studentName} removed from Payment`);
      setDeleteConfirmPayment(null);
      loadData();
    } catch (err) {
      console.error('Failed to remove student from payment:', err);
      toast.error(err?.response?.data?.message || 'Failed to remove student from payment');
    }
  };

  // Fee Override Modal State
  const [feeOverrideModal, setFeeOverrideModal] = useState({
    isOpen: false,
    payment: null,
    newPrice: '',
    chargePercentage: '100',
    reason: '',
    saving: false,
  });

  const openFeeOverrideModal = (paymentRecord) => {
    setFeeOverrideModal({
      isOpen: true,
      payment: paymentRecord,
      newPrice: paymentRecord.originalPrice !== undefined ? String(paymentRecord.originalPrice) : '',
      chargePercentage: paymentRecord.isPercentageOverridden ? String(paymentRecord.chargePercentage ?? 100) : 'auto',
      reason: paymentRecord.feeOverrideReason || '',
      saving: false,
    });
  };

  const handleSaveFeeOverride = async (e) => {
    e?.preventDefault();
    if (!feeOverrideModal.payment) return;
    const priceNum = Number(feeOverrideModal.newPrice);
    if (isNaN(priceNum) || priceNum < 0) {
      toast.error('Please enter a valid non-negative fee amount');
      return;
    }
    const pId = feeOverrideModal.payment._id || feeOverrideModal.payment.id;
    try {
      setFeeOverrideModal(prev => ({ ...prev, saving: true }));
      const updatePayload = {
        originalPrice: priceNum,
        feeOverrideReason: feeOverrideModal.reason,
      };

      if (feeOverrideModal.chargePercentage === 'auto') {
        updatePayload.isPercentageOverridden = false;
      } else {
        updatePayload.chargePercentage = Number(feeOverrideModal.chargePercentage);
        updatePayload.isPercentageOverridden = true;
      }

      const res = await updatePaymentStatus(pId, updatePayload);
      toast.success(res?.message || 'Placement fee & charge percentage updated successfully');
      setFeeOverrideModal({ isOpen: false, payment: null, newPrice: '', chargePercentage: '100', reason: '', saving: false });
      loadData();
    } catch (err) {
      console.error('Failed to update fee override:', err);
      toast.error(err?.response?.data?.message || 'Failed to update fee override');
      setFeeOverrideModal(prev => ({ ...prev, saving: false }));
    }
  };

  // Quick Charge Percentage change from row dropdown
  const handleChargePercentageChange = async (paymentId, value) => {
    try {
      if (value === 'auto') {
        await updatePaymentStatus(paymentId, {
          isPercentageOverridden: false,
        });
        toast.success('Charge percentage reset to auto (status-based)');
      } else {
        const pct = Number(value);
        await updatePaymentStatus(paymentId, {
          chargePercentage: pct,
          isPercentageOverridden: true,
        });
        toast.success(`Charge percentage set to ${pct}%`);
      }
      loadData();
    } catch (err) {
      console.error('Failed to change charge percentage:', err);
      toast.error(err?.response?.data?.message || 'Failed to update charge percentage');
    }
  };

  const openSingleInvoiceModal = (paymentRecord) => {
    setInvoiceModal({
      isOpen: true,
      payments: [paymentRecord],
    });
  };

  const openSelectedInvoiceModal = () => {
    if (selectedIds.length === 0) {
      toast.info('Please select at least one student first.');
      return;
    }
    const selected = payments.filter((p) => selectedIds.includes(p._id || p.id));
    setInvoiceModal({
      isOpen: true,
      payments: selected,
    });
  };

  const handleInvoiceModalConfirm = async (selections, gstEnabled) => {
    try {
      const res = await bulkGenerateInvoices(selections, gstEnabled);
      if (res?.confirmationMessages && res.confirmationMessages.length > 0) {
        res.confirmationMessages.forEach((msg) => toast.success(msg));
      } else {
        toast.success(res?.message || 'Invoices generated successfully!');
      }
      setInvoiceModal({ isOpen: false, payments: [] });
      setSelectedIds([]);
      loadData();
    } catch (err) {
      console.error('Failed to generate invoices:', err);
      toast.error(err?.response?.data?.message || 'Failed to generate invoices.');
    }
  };

  const handleDownloadPDF = async (invoiceNumber) => {
    if (!invoiceNumber) return;
    try {
      const blobData = await downloadInvoicePDF(invoiceNumber);
      const url = window.URL.createObjectURL(new Blob([blobData], { type: 'application/pdf' }));
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `Invoice_${invoiceNumber}.pdf`);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      toast.success(`Invoice ${invoiceNumber} downloaded.`);
    } catch (err) {
      console.error('PDF download error:', err);
      toast.error('Failed to download invoice PDF.');
    }
  };

  const [repairing, setRepairing] = useState(false);

  const handleRepairRto = async () => {
    setRepairing(true);
    try {
      const res = await repairStudentRto();
      toast.success(res.message || 'RTO repair complete');
      if (res.repaired?.length > 0) {
        res.repaired.forEach(r => toast.info(`Fixed: ${r.name} → ${r.rto}`, { autoClose: 4000 }));
      }
      loadData();
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Repair failed');
    } finally {
      setRepairing(false);
    }
  };

  // Fetch RTOs list for filter dropdown
  useEffect(() => {
    fetchRtos()
      .then((res) => {
        if (res && res.data) {
          setRtos(res.data);
        }
      })
      .catch((err) => console.error('Failed to fetch RTOs for filter:', err));
  }, []);

  // Fetch payments and dynamic totals from backend
  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      const params = {
        rto: selectedRto,
        placementStatus: selectedPlacementStatus,
        paymentStatus: selectedPaymentStatus,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
        search: searchQuery || undefined,
      };

      const [paymentsRes, totalsRes] = await Promise.all([
        fetchPayments(params),
        fetchPaymentTotals(params),
      ]);

      if (paymentsRes && paymentsRes.data) {
        setPayments(paymentsRes.data);
      }
      if (totalsRes && totalsRes.data) {
        setTotals(totalsRes.data);
      }
    } catch (err) {
      console.error('Failed to load payment data:', err);
      toast.error('Failed to load payment data.');
    } finally {
      setLoading(false);
    }
  }, [selectedRto, selectedPlacementStatus, selectedPaymentStatus, fromDate, toDate, searchQuery]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Handle single payment status change from dropdown
  const handleSingleStatusChange = async (paymentId, newStatus) => {
    try {
      await updatePaymentStatus(paymentId, newStatus);
      toast.success(`Status updated to "${newStatus}"`);
      loadData();
    } catch (err) {
      console.error('Failed to update status:', err);
      toast.error(err.response?.data?.message || 'Failed to update payment status.');
    }
  };

  const handleToggleGst = async (paymentId, newGstState) => {
    try {
      await updatePaymentStatus(paymentId, { gstEnabled: newGstState });
      toast.success(newGstState ? '10% GST added to payment' : 'GST removed from payment');
      loadData();
    } catch (err) {
      console.error('Failed to toggle GST:', err);
      toast.error(err.response?.data?.message || 'Failed to update GST setting.');
    }
  };

  // Selection handlers
  const handleSelectAll = (e) => {
    if (e.target.checked) {
      setSelectedIds(sortedPayments.map((p) => p._id || p.id));
    } else {
      setSelectedIds([]);
    }
  };

  const handleSelectOne = (id) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  // Trigger Bulk Confirmation Modal
  const openBulkInvoiceModal = () => {
    if (selectedIds.length === 0) {
      toast.info('Please select at least one student first.');
      return;
    }
    setConfirmModal({
      isOpen: true,
      actionType: 'invoice',
      title: 'Generate Invoices',
      message: `Are you sure you want to generate invoices for ${selectedIds.length} selected student(s)? Payment status will update to "Invoice Generated" and current date will be recorded.`,
      count: selectedIds.length,
    });
  };

  const openBulkReceivedModal = () => {
    if (selectedIds.length === 0) {
      toast.info('Please select at least one student first.');
      return;
    }
    setConfirmModal({
      isOpen: true,
      actionType: 'received',
      title: 'Mark Payment Received',
      message: `Are you sure you want to mark payment as received for ${selectedIds.length} selected student(s)? 100% charge students will update to "Full Payment Received" and 30% charge students will update to "30% Received".`,
      count: selectedIds.length,
    });
  };

  // Execute confirmed bulk action
  const executeBulkAction = async () => {
    const { actionType } = confirmModal;
    setConfirmModal({ ...confirmModal, isOpen: false });

    try {
      if (actionType === 'invoice') {
        const res = await bulkGenerateInvoices(selectedIds);
        toast.success(res.message || 'Invoices generated successfully!');
      } else if (actionType === 'received') {
        const res = await bulkMarkPaymentReceived(selectedIds);
        toast.success(res.message || 'Payments marked as received successfully!');
      }
      setSelectedIds([]);
      loadData();
    } catch (err) {
      console.error('Bulk action error:', err);
      toast.error(err.response?.data?.message || 'Bulk action failed.');
    }
  };

  const resetFilters = () => {
    setSelectedRto('All');
    setSelectedPlacementStatus('All');
    setSelectedPaymentStatus('All');
    setFromDate('');
    setToDate('');
    setSearchQuery('');
    setSelectedIds([]);
  };

  // Helper to determine placement status display in payment section
  const getDisplayPlacementStatus = useCallback((p) => {
    if (p.canonicalStatus) return p.canonicalStatus;
    if (p.placementStatus === 'Snooze' || p.placementStatus === 'Inactive') {
      return p.placementStatus;
    }
    if (inactiveSnoozedMap && inactiveSnoozedMap.size > 0) {
      const keys = [p.student, p.studentId, p.studentName]
        .filter(Boolean)
        .map((k) => String(k).trim().toLowerCase());
      for (const k of keys) {
        if (inactiveSnoozedMap.has(k)) {
          return inactiveSnoozedMap.get(k);
        }
      }
    }
    return p.canonicalPlacementStatus || p.studentCanonicalStatus || p.placementStatus || '—';
  }, [inactiveSnoozedMap]);

  // Payments are NEVER filtered out when students become inactive or snoozed
  const activePayments = payments;

  // Compute payment status metrics for top cards
  const metrics = useMemo(() => {
    const total = activePayments.length;
    const pending = activePayments.filter((p) => (p.paymentStatus || 'Pending') === 'Pending').length;
    const invoiceSent = activePayments.filter((p) => p.paymentStatus === 'Invoice Generated' || p.paymentStatus === 'Invoice Sent').length;
    const received30 = activePayments.filter((p) => p.paymentStatus === '30% Received').length;
    const fullReceived = activePayments.filter((p) => p.paymentStatus === 'Full Payment Received').length;
    return { total, pending, invoiceSent, received30, fullReceived };
  }, [activePayments]);

  // Sort payments with most recently created / generated invoice student at the top
  const sortedPayments = useMemo(() => {
    return [...activePayments].sort((a, b) => {
      const tA = new Date(a.createdAt || a.invoiceDate || a.updatedAt || 0).getTime();
      const tB = new Date(b.createdAt || b.invoiceDate || b.updatedAt || 0).getTime();
      return tB - tA;
    });
  }, [activePayments]);

  const isAllSelected = sortedPayments.length > 0 && selectedIds.length === sortedPayments.length;

  return (
    <div className="space-y-5 select-none">
      {/* =========================================================
          HEADER ROW (Matching Step 1-4 Clean Header Style)
      ========================================================= */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-5 rounded-2xl border border-slate-200 shadow-xs">
        <div className="flex items-center space-x-3">
          <div className="p-3 bg-blue-50 text-blue-600 rounded-xl border border-blue-100">
            <CreditCard className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900 tracking-tight">Step 5 — Payments Management</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Track chargeable students, calculate 100% & 30% RTO course fees, manage invoice dates, and record payments.
            </p>
          </div>
        </div>
        <div className="flex items-center space-x-3 shrink-0">
          <button
            onClick={() => setShowAddStudentModal(true)}
            className="flex items-center space-x-2 px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold transition shadow-xs cursor-pointer"
            title="Manually add a student to payment or restore removed students"
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>Manage / Add Students</span>
          </button>
          <button
            onClick={() => navigate('/workflow?step=1&mode=paymentImport')}
            className="flex items-center space-x-2 px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold border border-slate-200 transition shadow-xs cursor-pointer"
            title="Import students into Payment (advance payments, unscheduled appointments)"
          >
            <span>Import Student</span>
          </button>
          <button
            onClick={handleRepairRto}
            disabled={repairing || loading}
            className="flex items-center space-x-2 px-3.5 py-2 bg-amber-50 hover:bg-amber-100 text-amber-700 rounded-xl text-xs font-semibold border border-amber-200 transition shadow-xs"
            title="Fix students whose RTO was wiped by a previous bug"
          >
            <UserCheck className={`w-3.5 h-3.5 ${repairing ? 'animate-spin' : ''}`} />
            <span>{repairing ? 'Repairing...' : 'Repair RTO Data'}</span>
          </button>
          <button
            onClick={loadData}
            disabled={loading}
            className="flex items-center space-x-2 px-3.5 py-2 bg-slate-50 hover:bg-slate-100 text-slate-700 rounded-xl text-xs font-semibold border border-slate-200 transition shadow-xs"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh Data</span>
          </button>
        </div>
      </div>

      {/* =========================================================
          FINANCIAL KPI SUMMARY CARDS (Client Requirement 5)
      ========================================================= */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Total Revenue */}
        <div className="bg-gradient-to-br from-emerald-600 to-teal-700 text-white p-5 rounded-2xl shadow-sm border border-emerald-500/30 flex items-center justify-between">
          <div>
            <p className="text-xs text-emerald-100 font-bold uppercase tracking-wider">Total Revenue</p>
            <h2 className="text-2xl font-black mt-1 text-white">
              AUD ${(totals.totalRevenue || totals.totalAmount || 0).toLocaleString('en-AU', { minimumFractionDigits: 2 })}
            </h2>
            <p className="text-[11px] text-emerald-200 mt-1">
              Active billable placement fees (100% + 30%)
            </p>
          </div>
          <div className="w-12 h-12 bg-white/10 rounded-2xl flex items-center justify-center shrink-0 border border-white/20">
            <DollarSign className="w-6 h-6 text-white" />
          </div>
        </div>

        {/* Total Received */}
        <div className="bg-gradient-to-br from-blue-600 to-indigo-700 text-white p-5 rounded-2xl shadow-sm border border-blue-500/30 flex items-center justify-between">
          <div>
            <p className="text-xs text-blue-100 font-bold uppercase tracking-wider">Total Received</p>
            <h2 className="text-2xl font-black mt-1 text-white">
              AUD ${(totals.paidAmount || 0).toLocaleString('en-AU', { minimumFractionDigits: 2 })}
            </h2>
            <p className="text-[11px] text-blue-200 mt-1">
              Collected & confirmed payments
            </p>
          </div>
          <div className="w-12 h-12 bg-white/10 rounded-2xl flex items-center justify-center shrink-0 border border-white/20">
            <CheckCircle2 className="w-6 h-6 text-white" />
          </div>
        </div>

        {/* Total Pending */}
        <div className="bg-gradient-to-br from-amber-600 to-orange-700 text-white p-5 rounded-2xl shadow-sm border border-amber-500/30 flex items-center justify-between">
          <div>
            <p className="text-xs text-amber-100 font-bold uppercase tracking-wider">Total Pending</p>
            <h2 className="text-2xl font-black mt-1 text-white">
              AUD ${(totals.pendingAmount || 0).toLocaleString('en-AU', { minimumFractionDigits: 2 })}
            </h2>
            <p className="text-[11px] text-amber-200 mt-1">
              Uninvoiced & outstanding invoices
            </p>
          </div>
          <div className="w-12 h-12 bg-white/10 rounded-2xl flex items-center justify-center shrink-0 border border-white/20">
            <AlertTriangle className="w-6 h-6 text-white" />
          </div>
        </div>
      </div>

      {/* =========================================================
          TOP METRICS CARDS (Status Breakdown)
      ========================================================= */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs flex items-center justify-between">
          <div>
            <p className="text-[10px] text-slate-500 font-semibold uppercase tracking-wider">Total Chargeable</p>
            <h3 className="text-lg font-bold text-slate-900 mt-0.5">{metrics.total}</h3>
          </div>
          <div className="w-8 h-8 bg-slate-50 text-slate-600 rounded-lg flex items-center justify-center border border-slate-100">
            <CreditCard className="w-4 h-4" />
          </div>
        </div>

        <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs flex items-center justify-between">
          <div>
            <p className="text-[10px] text-slate-500 font-semibold uppercase tracking-wider">Pending</p>
            <h3 className="text-lg font-bold text-slate-900 mt-0.5">{metrics.pending}</h3>
          </div>
          <div className="w-8 h-8 bg-amber-50 text-amber-600 rounded-lg flex items-center justify-center border border-amber-100">
            <Layers className="w-4 h-4" />
          </div>
        </div>

        <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs flex items-center justify-between">
          <div>
            <p className="text-[10px] text-slate-500 font-semibold uppercase tracking-wider">Invoice Generated</p>
            <h3 className="text-lg font-bold text-slate-900 mt-0.5">{metrics.invoiceSent}</h3>
          </div>
          <div className="w-8 h-8 bg-blue-50 text-blue-600 rounded-lg flex items-center justify-center border border-blue-100">
            <FileText className="w-4 h-4" />
          </div>
        </div>

        <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs flex items-center justify-between">
          <div>
            <p className="text-[10px] text-slate-500 font-semibold uppercase tracking-wider">30% Received</p>
            <h3 className="text-lg font-bold text-slate-900 mt-0.5">{metrics.received30}</h3>
          </div>
          <div className="w-8 h-8 bg-indigo-50 text-indigo-600 rounded-lg flex items-center justify-center border border-indigo-100">
            <DollarSign className="w-4 h-4" />
          </div>
        </div>

        <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs flex items-center justify-between">
          <div>
            <p className="text-[10px] text-slate-500 font-semibold uppercase tracking-wider">Full Received</p>
            <h3 className="text-lg font-bold text-slate-900 mt-0.5">{metrics.fullReceived}</h3>
          </div>
          <div className="w-8 h-8 bg-emerald-50 text-emerald-600 rounded-lg flex items-center justify-center border border-emerald-100">
            <CheckCircle2 className="w-4 h-4" />
          </div>
        </div>
      </div>

      {/* =========================================================
          FILTERS SECTION
      ========================================================= */}
      <div className="bg-white rounded-2xl p-4 shadow-xs border border-slate-200 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center space-x-2 text-slate-800 font-bold text-xs uppercase tracking-wider">
            <Filter className="w-3.5 h-3.5 text-blue-600" />
            <span>Search & Filter Payments</span>
          </div>
          <button
            onClick={resetFilters}
            className="text-xs text-blue-600 hover:text-blue-800 font-semibold hover:underline flex items-center space-x-1"
          >
            <span>Reset Filters</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-6 gap-2.5">
          {/* Search Input */}
          <div className="lg:col-span-2 relative">
            <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
            <input
              type="text"
              placeholder="Search student, ID, or RTO..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:border-blue-500 focus:outline-none transition"
            />
          </div>

          {/* RTO Filter */}
          <div>
            <select
              value={selectedRto}
              onChange={(e) => setSelectedRto(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:border-blue-500 focus:outline-none transition font-medium text-slate-700"
            >
              <option value="All">All RTOs</option>
              {rtos.map((rto) => (
                <option key={rto._id || rto.id} value={rto.name}>
                  {rto.name}
                </option>
              ))}
            </select>
          </div>

          {/* Placement Status Filter */}
          <div>
            <select
              value={selectedPlacementStatus}
              onChange={(e) => setSelectedPlacementStatus(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:border-blue-500 focus:outline-none transition font-medium text-slate-700"
            >
              <option value="All">All Placement Statuses</option>
              {PLACEMENT_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>

          {/* Payment Status Filter */}
          <div>
            <select
              value={selectedPaymentStatus}
              onChange={(e) => setSelectedPaymentStatus(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:border-blue-500 focus:outline-none transition font-medium text-slate-700"
            >
              <option value="All">All Payment Statuses</option>
              {PAYMENT_STATUSES.map((pst) => (
                <option key={pst} value={pst}>
                  {pst}
                </option>
              ))}
            </select>
          </div>

          {/* Date Range Filters */}
          <div className="flex space-x-1.5">
            <input
              type="date"
              title="From Date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="w-1/2 px-2 py-1.5 text-[11px] bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:border-blue-500 focus:outline-none transition text-slate-700"
            />
            <input
              type="date"
              title="To Date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="w-1/2 px-2 py-1.5 text-[11px] bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:border-blue-500 focus:outline-none transition text-slate-700"
            />
          </div>
        </div>
      </div>

      {/* =========================================================
          BULK ACTIONS BAR
      ========================================================= */}
      <div className="bg-slate-900 text-white rounded-xl p-3 shadow-xs flex flex-wrap sm:flex-row items-center justify-between gap-3 border border-slate-800">
        <div className="flex items-center space-x-3">
          <label className="flex items-center space-x-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={isAllSelected}
              onChange={handleSelectAll}
              className="w-4 h-4 rounded border-slate-600 text-blue-600 focus:ring-blue-500 cursor-pointer"
            />
            <span className="text-xs font-semibold">Select All ({sortedPayments.length})</span>
          </label>
          {selectedIds.length > 0 && (
            <span className="text-xs bg-blue-500/20 text-blue-300 border border-blue-400/30 px-2.5 py-0.5 rounded-full font-medium">
              {selectedIds.length} Selected
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={openSelectedInvoiceModal}
            disabled={selectedIds.length === 0}
            className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
              selectedIds.length > 0
                ? 'bg-slate-700 hover:bg-slate-600 text-white shadow-xs cursor-pointer'
                : 'bg-slate-800 text-slate-500 border border-slate-700 cursor-not-allowed'
            }`}
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Preview & Print ({selectedIds.length})</span>
          </button>

          <button
            onClick={openBulkInvoiceModal}
            disabled={selectedIds.length === 0}
            className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
              selectedIds.length > 0
                ? 'bg-blue-600 hover:bg-blue-500 text-white shadow-xs cursor-pointer'
                : 'bg-slate-800 text-slate-500 border border-slate-700 cursor-not-allowed'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Generate Invoice</span>
          </button>

          <button
            onClick={openBulkReceivedModal}
            disabled={selectedIds.length === 0}
            className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
              selectedIds.length > 0
                ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-xs cursor-pointer'
                : 'bg-slate-800 text-slate-500 border border-slate-700 cursor-not-allowed'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>Payment Received</span>
          </button>
        </div>
      </div>

      {/* =========================================================
          PAYMENTS TABLE
      ========================================================= */}
      <div className="bg-white rounded-2xl shadow-xs border border-slate-200 overflow-hidden">
        {loading ? (
          <div className="p-12 text-center text-slate-500 flex flex-col items-center justify-center space-y-3">
            <RefreshCw className="w-8 h-8 animate-spin text-blue-600" />
            <p className="text-xs font-semibold">Loading payments data...</p>
          </div>
        ) : sortedPayments.length === 0 ? (
          <div className="p-12 text-center text-slate-500 flex flex-col items-center justify-center space-y-3">
            <Info className="w-10 h-10 text-slate-300" />
            <p className="text-sm font-semibold text-slate-700">No chargeable students found</p>
            <p className="text-xs text-slate-500 max-w-md">
              Students become visible in Payments once their placement reaches <strong>Appointment Scheduled</strong> or higher.
            </p>
          </div>
        ) : (
          <div className="w-full overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 text-slate-700 text-[10px] sm:text-[11px] font-bold uppercase tracking-wider border-b border-slate-200">
                  <th className="py-3 px-3 w-8 text-center whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={isAllSelected}
                      onChange={handleSelectAll}
                      className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                    />
                  </th>
                  <th className="py-3 px-3 whitespace-nowrap">Student Name</th>
                  <th className="py-3 px-3 whitespace-nowrap">RTO Name</th>
                  <th className="py-3 px-3 whitespace-nowrap">Placement Status</th>
                  <th className="py-3 px-3 whitespace-nowrap">Invoice Date</th>
                  <th className="py-3 px-3 whitespace-nowrap">Payment Date</th>
                  <th className="py-3 px-3 whitespace-nowrap">Payment Status</th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">Payment Amount</th>
                  <th className="py-3 px-3 text-center whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {sortedPayments.map((p) => {
                  const pId = p._id || p.id;
                  const isSelected = selectedIds.includes(pId);
                  const is30Pct = p.chargePercentage === 30;

                  return (
                    <tr
                      key={pId}
                      className={`hover:bg-slate-50/80 transition ${
                        isSelected ? 'bg-blue-50/40' : ''
                      }`}
                    >
                      {/* Checkbox */}
                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => handleSelectOne(pId)}
                          className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                        />
                      </td>

                      {/* Column 1 — Student Name */}
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-semibold text-slate-900">{p.studentName}</span>
                          <CanonicalStatusBadge status={p.studentCanonicalStatus || p.canonicalStatus || 'Awaiting'} size="xs" />
                        </div>
                        <div className="text-[10px] text-slate-500 flex items-center space-x-1.5 mt-0.5">
                          <span className="font-mono bg-slate-100 px-1.5 py-0.2 rounded text-slate-600">
                            {p.studentId || 'N/A'}
                          </span>
                          {p.course && <span className="truncate max-w-[140px] inline-block">{p.course}</span>}
                        </div>
                      </td>

                      {/* Column 2 — RTO Name */}
                      <td className="py-2.5 px-3 whitespace-nowrap font-medium text-slate-700">
                        {p.studentType === 'Independent Student' || p.rto === 'Independent Student' ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                            Independent Student
                          </span>
                        ) : p.studentType === 'Awaiting RTO Assignment' || (!p.rto && p.studentType !== 'Independent Student') ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                            Awaiting RTO
                          </span>
                        ) : (
                          <div className="flex items-center space-x-1.5">
                            <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span className="truncate max-w-[130px] inline-block">{p.rto}</span>
                          </div>
                        )}
                      </td>

                      {/* Column 3 — Placement Status */}
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border ${getPlacementStatusBadge(
                            getDisplayPlacementStatus(p)
                          )}`}
                        >
                          {getDisplayPlacementStatus(p)}
                        </span>
                      </td>

                      {/* Column 4 — Invoice Generated Date */}
                      <td className="py-2.5 px-3 whitespace-nowrap text-slate-600 font-mono text-[11px]">
                        {formatDate(p.invoiceGeneratedDate)}
                      </td>

                      {/* Column 5 — Payment Received Date */}
                      <td className="py-2.5 px-3 whitespace-nowrap text-slate-600 font-mono text-[11px]">
                        {formatDate(p.paymentReceivedDate)}
                      </td>

                      {/* Column 6 — Payment Status Control */}
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <select
                          value={p.paymentStatus || 'Pending'}
                          onChange={(e) => handleSingleStatusChange(pId, e.target.value)}
                          className={`px-2 py-1 rounded-lg text-xs font-semibold border cursor-pointer shadow-2xs focus:outline-none transition ${getPaymentStatusBadge(
                            p.paymentStatus
                          )}`}
                        >
                          {PAYMENT_STATUSES.map((st) => (
                            <option key={st} value={st} className="bg-white text-slate-800 font-normal">
                              {st}
                            </option>
                          ))}
                        </select>
                      </td>

                      {/* Column 7 — Payment Amount */}
                      <td className="py-2.5 px-3 whitespace-nowrap text-right">
                        {!p.priceConfigured && !p.isPriceOverridden ? (
                          <div className="flex flex-col items-end">
                            <span className="text-rose-600 font-bold flex items-center space-x-1">
                              <AlertTriangle className="w-3.5 h-3.5" />
                              <span>AUD 0</span>
                            </span>
                            <span className="text-[10px] text-rose-500 font-medium">Unconfigured RTO price</span>
                            <button
                              type="button"
                              onClick={() => openFeeOverrideModal(p)}
                              className="mt-1 inline-flex items-center space-x-1 text-[10px] font-bold text-blue-600 hover:text-blue-800 hover:underline cursor-pointer"
                            >
                              <Edit2 className="w-2.5 h-2.5" />
                              <span>Set Override Fee</span>
                            </button>
                          </div>
                        ) : (
                          <div className="flex flex-col items-end gap-0.5">
                            <div className="flex items-center space-x-1.5">
                              {p.isPriceOverridden && (
                                <span
                                  className="inline-flex items-center px-1.5 py-0.2 rounded text-[9px] font-bold bg-purple-100 text-purple-800 border border-purple-200"
                                  title={p.feeOverrideReason ? `Override reason: ${p.feeOverrideReason}` : 'Price overridden by Admin'}
                                >
                                  Custom Fee
                                </span>
                              )}
                              <span className="font-bold text-slate-900 text-xs">
                                AUD {(p.totalAmount || p.paymentAmount)?.toLocaleString('en-AU', { minimumFractionDigits: 2 })}
                              </span>
                              <button
                                type="button"
                                onClick={() => openFeeOverrideModal(p)}
                                title="Edit placement fee override"
                                className="p-1 hover:bg-slate-200 text-slate-400 hover:text-blue-600 rounded transition cursor-pointer"
                              >
                                <Edit2 className="w-3 h-3" />
                              </button>
                            </div>
                            <div className="flex items-center space-x-1">
                              <select
                                value={p.isPercentageOverridden ? String(p.chargePercentage ?? 100) : 'auto'}
                                onChange={(e) => handleChargePercentageChange(pId, e.target.value)}
                                className={`text-[10px] font-bold px-1.5 py-0.5 rounded border cursor-pointer shadow-2xs focus:outline-none transition ${
                                  is30Pct
                                    ? 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100'
                                    : 'bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100'
                                }`}
                                title={
                                  p.isPercentageOverridden
                                    ? `Manual Override: ${p.chargePercentage}% charge (Click to switch to 100%, 30%, or Auto)`
                                    : `Auto (${is30Pct ? '30%' : '100%'} based on status). Click to change.`
                                }
                              >
                                <option value="100" className="bg-white text-slate-800 font-semibold">100% Charge</option>
                                <option value="30" className="bg-white text-slate-800 font-semibold">30% Charge</option>
                                <option value="auto" className="bg-white text-slate-500 font-normal italic">
                                  Auto ({is30Pct ? '30%' : '100%'})
                                </option>
                              </select>

                              {p.gstEnabled ? (
                                <button
                                  type="button"
                                  onClick={() => handleToggleGst(pId, false)}
                                  title="Click to remove 10% GST"
                                  className="text-[10px] font-semibold px-1.5 py-0.2 rounded bg-blue-100 hover:bg-rose-100 text-blue-800 hover:text-rose-800 transition cursor-pointer flex items-center space-x-1 border border-blue-200"
                                >
                                  <span>+10% GST</span>
                                  <X className="w-2.5 h-2.5" />
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleToggleGst(pId, true)}
                                  title="Click to add 10% GST"
                                  className="text-[10px] font-medium px-1.5 py-0.2 rounded bg-slate-100 hover:bg-blue-100 text-slate-500 hover:text-blue-800 transition cursor-pointer border border-slate-200"
                                >
                                  + Add GST
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </td>

                      {/* Column 8 — Actions (Preview / Print Invoice / Download PDF) */}
                      <td className="py-2.5 px-3 whitespace-nowrap text-center">
                        <div className="flex items-center justify-center space-x-1.5">
                          <button
                            onClick={() => openSingleInvoiceModal(p)}
                            title="Preview & Print Tax Invoice"
                            className="inline-flex items-center space-x-1 px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg text-[11px] font-semibold transition border border-slate-200 shadow-2xs cursor-pointer"
                          >
                            <Printer className="w-3.5 h-3.5 text-blue-600" />
                            <span>Invoice</span>
                          </button>
                          {p.invoiceNumber && (
                            <button
                              onClick={() => handleDownloadPDF(p.invoiceNumber)}
                              title="Download Server PDF"
                              className="inline-flex items-center space-x-1 px-2.5 py-1 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-lg text-[11px] font-semibold transition border border-blue-200 shadow-2xs cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5 text-blue-600" />
                              <span>PDF</span>
                            </button>
                          )}
                          <button
                            onClick={() => setDeleteConfirmPayment(p)}
                            title="Remove student from Payment"
                            className="inline-flex items-center space-x-1 px-2 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 rounded-lg text-[11px] font-semibold transition border border-rose-200 shadow-2xs cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                            <span>Remove</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* =========================================================
          TOTALS SUMMARY SECTION (Consistent slate summary box)
      ========================================================= */}
      <div className="bg-slate-900 text-white rounded-2xl p-5 shadow-sm border border-slate-800 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center space-x-2 text-xs font-bold uppercase tracking-wider text-slate-300">
            <DollarSign className="w-4 h-4 text-emerald-400" />
            <span>Summary Totals (Reflects Active Filters)</span>
          </div>
          {totals.missingPricingCount > 0 && (
            <div className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/30 px-3 py-1 rounded-full flex items-center space-x-1.5">
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>{totals.missingPricingCount} student(s) have unconfigured RTO pricing</span>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Total Revenue */}
          <div className="bg-emerald-950/40 rounded-xl p-4 border border-emerald-500/30">
            <div className="text-xs text-emerald-300 font-bold uppercase tracking-wider">Total Revenue</div>
            <div className="text-2xl font-black text-emerald-400 mt-1">
              AUD ${(totals.totalRevenue || totals.totalAmount || 0).toLocaleString('en-AU', { minimumFractionDigits: 2 })}
            </div>
            <div className="text-[10px] text-emerald-300/80 mt-1 flex items-center justify-between">
              <span>100%: AUD {totals.total100Price?.toLocaleString('en-AU', { minimumFractionDigits: 2 })}</span>
              <span>30%: AUD {totals.total30Price?.toLocaleString('en-AU', { minimumFractionDigits: 2 })}</span>
            </div>
          </div>

          {/* Total Received */}
          <div className="bg-blue-950/40 rounded-xl p-4 border border-blue-500/30">
            <div className="text-xs text-blue-300 font-bold uppercase tracking-wider">Total Received</div>
            <div className="text-2xl font-black text-blue-400 mt-1">
              AUD ${(totals.paidAmount || 0).toLocaleString('en-AU', { minimumFractionDigits: 2 })}
            </div>
            <div className="text-[10px] text-blue-300/80 mt-1">
              Collected & confirmed payment receipts
            </div>
          </div>

          {/* Total Pending */}
          <div className="bg-amber-950/40 rounded-xl p-4 border border-amber-500/30">
            <div className="text-xs text-amber-300 font-bold uppercase tracking-wider">Total Pending</div>
            <div className="text-2xl font-black text-amber-400 mt-1">
              AUD ${(totals.pendingAmount || 0).toLocaleString('en-AU', { minimumFractionDigits: 2 })}
            </div>
            <div className="text-[10px] text-amber-300/80 mt-1">
              Uninvoiced balance & sent invoices pending payment
            </div>
          </div>
        </div>
      </div>

      {/* =========================================================
          BULK ACTION CONFIRMATION MODAL
      ========================================================= */}
      {confirmModal.isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl p-6 max-w-md w-full shadow-2xl border border-slate-200 animate-in fade-in zoom-in duration-200">
            <div className="flex items-center space-x-3 text-slate-900 font-bold text-base mb-2">
              <div className="p-2 bg-blue-100 text-blue-600 rounded-xl">
                <FileText className="w-5 h-5" />
              </div>
              <h3>{confirmModal.title}</h3>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed mb-6">
              {confirmModal.message}
            </p>
            <div className="flex justify-end space-x-3">
              <button
                onClick={() => setConfirmModal({ ...confirmModal, isOpen: false })}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={executeBulkAction}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold shadow-md transition cursor-pointer"
              >
                Confirm Action ({confirmModal.count})
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================
          PLACEMENT FEE OVERRIDE MODAL
      ========================================================= */}
      {feeOverrideModal.isOpen && feeOverrideModal.payment && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl p-6 max-w-md w-full shadow-2xl border border-slate-200 animate-in fade-in zoom-in duration-200">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-4">
              <div className="flex items-center space-x-3 text-slate-900 font-bold text-base">
                <div className="p-2 bg-purple-100 text-purple-600 rounded-xl">
                  <DollarSign className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold">Edit Placement Fee Override</h3>
                  <p className="text-[11px] text-slate-400 font-normal">
                    {feeOverrideModal.payment.studentName} ({feeOverrideModal.payment.studentId || 'N/A'})
                  </p>
                </div>
              </div>
              <button
                onClick={() => setFeeOverrideModal({ isOpen: false, payment: null, newPrice: '', reason: '', saving: false })}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveFeeOverride} className="space-y-4 text-xs">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Default Agreement Fee
                </label>
                <input
                  type="text"
                  disabled
                  value={`AUD $${(feeOverrideModal.payment.defaultPlacementFee || 0).toLocaleString('en-AU', { minimumFractionDigits: 2 })}`}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-slate-500 font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Custom Base Fee (AUD) <span className="text-rose-500">*</span>
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  required
                  placeholder="e.g. 750"
                  value={feeOverrideModal.newPrice}
                  onChange={(e) => setFeeOverrideModal(prev => ({ ...prev, newPrice: e.target.value }))}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600 font-mono text-sm"
                  autoFocus
                />
                <p className="text-[10px] text-slate-400 mt-1">
                  This custom fee will persist across workflow syncs and will be used to compute 100% or 30% milestone invoices.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Charge Percentage
                </label>
                <select
                  value={feeOverrideModal.chargePercentage}
                  onChange={(e) => setFeeOverrideModal(prev => ({ ...prev, chargePercentage: e.target.value }))}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600 font-semibold text-xs text-slate-800"
                >
                  <option value="100">100% Charge (Full Placement Fee)</option>
                  <option value="30">30% Charge (Withdrawal / Admin Fee)</option>
                  <option value="auto">Auto (Calculate based on Student Placement Status)</option>
                </select>
                <p className="text-[10px] text-slate-400 mt-1">
                  Select 100% to charge the full placement amount, 30% for withdrawal/cancellation admin fee, or Auto to follow workflow status.
                </p>
              </div>

              {feeOverrideModal.newPrice && (
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-slate-700">
                  <div className="flex justify-between items-center text-xs">
                    <span className="text-slate-500 font-medium">Estimated Payment Amount:</span>
                    <span className="font-bold text-slate-900 font-mono">
                      AUD ${(
                        (Number(feeOverrideModal.newPrice) *
                          (feeOverrideModal.chargePercentage === '30'
                            ? 0.3
                            : feeOverrideModal.chargePercentage === 'auto'
                            ? (feeOverrideModal.payment?.chargePercentage === 30 ? 0.3 : 1.0)
                            : 1.0)
                        ).toFixed(2)
                      )}
                    </span>
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Override Reason (Optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g. Approved scholarship, Special client discount"
                  value={feeOverrideModal.reason}
                  onChange={(e) => setFeeOverrideModal(prev => ({ ...prev, reason: e.target.value }))}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                />
              </div>

              <div className="flex justify-end space-x-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setFeeOverrideModal({ isOpen: false, payment: null, newPrice: '', reason: '', saving: false })}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-semibold transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={feeOverrideModal.saving}
                  className="px-4 py-2 bg-purple-600 hover:bg-purple-700 text-white rounded-xl font-semibold transition cursor-pointer shadow-xs disabled:opacity-50"
                >
                  {feeOverrideModal.saving ? 'Saving...' : 'Save Override'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =========================================================
          TAX INVOICE PREVIEW & PRINT MODAL
      ========================================================= */}
      <PaymentInvoiceModal
        isOpen={invoiceModal.isOpen}
        onClose={() => setInvoiceModal({ isOpen: false, payments: [] })}
        payments={invoiceModal.payments}
        onConfirmStatusUpdate={handleInvoiceModalConfirm}
      />

      {/* =========================================================
          REMOVE FROM PAYMENT CONFIRMATION MODAL
      ========================================================= */}
      {deleteConfirmPayment && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl p-6 max-w-md w-full shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center space-x-3 text-slate-900 font-bold text-base">
              <div className="p-2.5 bg-rose-100 text-rose-600 rounded-xl">
                <Trash2 className="w-5 h-5" />
              </div>
              <h3>Remove from Payment</h3>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Are you sure you want to remove <span className="font-bold text-slate-900">{deleteConfirmPayment.studentName}</span> from the Payment list?
            </p>
            <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-900 leading-relaxed">
              <strong>Note:</strong> This student will NOT be automatically re-added by background sync. You can manually restore them at any time using the <em>"Manage / Add Students"</em> button.
            </div>
            <div className="flex justify-end space-x-3 pt-2">
              <button
                type="button"
                onClick={() => setDeleteConfirmPayment(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmRemovePayment}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
              >
                Yes, Remove Student
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================
          ADD / MANAGE STUDENTS MODAL
      ========================================================= */}
      <AddPaymentStudentModal
        isOpen={showAddStudentModal}
        onClose={() => setShowAddStudentModal(false)}
        onUpdated={loadData}
      />
    </div>
  );
}

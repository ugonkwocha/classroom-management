'use client';

import { WhatsAppFields } from '@/components/WhatsAppFields';
import { whatsappDraft, whatsappError, whatsappPayload } from '@/lib/whatsapp';

import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  FiCheckCircle,
  FiCreditCard,
  FiDatabase,
  FiEdit3,
  FiExternalLink,
  FiLink,
  FiPlus,
  FiRefreshCw,
  FiSearch,
  FiSend,
  FiSettings,
  FiTrash2,
  FiUpload,
  FiUsers,
  FiX,
} from 'react-icons/fi';
import { useCourses, useFamilies, usePricing, usePrograms } from '@/lib/hooks';
import { fetchWithAuth } from '@/lib/fetch-with-auth';
import { findFluentFormOptionMapping } from '@/lib/fluent-form-option-matching';
import { allocateConfirmedAmount } from '@/lib/payment-allocation';
import type {
  ConfirmedRegistrationImport,
  Family,
  FluentFormMapping,
  PriceType,
  Program,
} from '@/types';
import { PhoneInput } from '@/components/ui';
import { guardianPhoneError, importFamilyMatches } from '@/lib/guardian-phone';
import { ReturningCustomerEnrollment } from './ReturningCustomerEnrollment';

type WorkspaceTab = 'import' | 'existing-family' | 'mappings' | 'history';

type DuplicatePaymentNotice = {
  familyId?: string | null;
  familyName?: string | null;
  familyIsArchived?: boolean;
  studentId?: string | null;
  studentName?: string;
  programName?: string;
  batchNumber?: number;
};

type ImportPaymentEditRow = {
  paymentRecordId: string;
  studentName: string;
  programName: string;
  batchNumber: number;
  priceType: PriceType;
  amountConfirmed: number;
};

type ImportPaymentEditor = {
  importId: string;
  parentName: string;
  paymentProofNote: string;
  rows: ImportPaymentEditRow[];
};

type ExternalRegistration = {
  sourceFormId: string;
  sourceSubmissionId: string;
  submittedAt?: string | null;
  parentFirstName: string;
  parentLastName: string;
  parentEmail?: string | null;
  parentPhone?: string | null;
  parentPhoneCountryCode?: string | null;
  expectedAmount?: number | null;
  children: Array<{
    firstName: string;
    lastName: string;
    email?: string | null;
    phone?: string | null;
    phoneCountryCode?: string | null;
    dateOfBirth?: string | null;
    courseId?: string | null;
    courseName?: string | null;
    batchNumber?: number | null;
    sourceOptionText?: string | null;
    priceType?: PriceType | string | null;
    priceAmount?: number | null;
  }>;
  matchingFamilies?: Family[];
  rawPayload?: unknown;
};

function formatCurrency(amount?: number | null) {
  return new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: 'NGN',
    maximumFractionDigits: 0,
  }).format(amount || 0);
}

function formatLabel(value: string) {
  return value
    .toLowerCase()
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function statusClass(status?: string) {
  if (status === 'SYNCED' || status === 'PROCESSED') return 'border-emerald-100 bg-emerald-50 text-emerald-700';
  if (status === 'FAILED') return 'border-rose-100 bg-rose-50 text-rose-700';
  return 'border-amber-100 bg-amber-50 text-amber-700';
}

function Pill({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return (
    <span className={`inline-flex rounded-full border px-3 py-1 text-xs font-bold ${className}`}>
      {children}
    </span>
  );
}

function SectionCard({ children }: { children: React.ReactNode }) {
  return <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">{children}</section>;
}

function optionStringsFromValue(value: unknown) {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }

  if (typeof value === 'string') {
    return value
      .split(/\s*\|\s*|\s*;\s*|,\s*(?=(January|February|March|April|May|June|July|August|September|October|November|December)\b)/)
      .map((item) => item.trim())
      .filter((item) => item && !/^(January|February|March|April|May|June|July|August|September|October|November|December)$/.test(item));
  }

  return [];
}

function getSelectedFormOptions(registration: ExternalRegistration | null) {
  if (!registration) return [];
  const rawPayload = registration.rawPayload as any;
  const directSelectedSlots = [
    ...optionStringsFromValue(rawPayload?.fluentFormPayload?.multi_select),
    ...optionStringsFromValue(rawPayload?.multi_select),
  ];
  const fallbackSelectedSlots = directSelectedSlots.length > 0
    ? []
    : [
        ...optionStringsFromValue(rawPayload?.selectedSlots),
        ...optionStringsFromValue(rawPayload?.selectedSlot),
        ...optionStringsFromValue(rawPayload?.selectedOptions),
      ];

  const childOptions = registration.children
    .map((child) => child.sourceOptionText)
    .filter((value): value is string => Boolean(value?.trim()));

  return Array.from(new Set([...directSelectedSlots, ...fallbackSelectedSlots, ...childOptions]));
}

function getMappedSelectedOptions(registration: ExternalRegistration | null, mapping: FluentFormMapping | null) {
  const selectedOptions = getSelectedFormOptions(registration);
  const activeMappings = mapping?.optionMappings?.filter((option) => option.isActive) || [];

  return selectedOptions.map((optionText) => ({
    optionText,
    mapping: findFluentFormOptionMapping(activeMappings, optionText) || null,
  }));
}

function Header({ title, subtitle, icon }: { title: string; subtitle: string; icon: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 border-b border-slate-100 p-5">
      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
        {icon}
      </div>
      <div>
        <h2 className="text-base font-bold text-slate-950">{title}</h2>
        <p className="mt-1 text-sm leading-6 text-slate-500">{subtitle}</p>
      </div>
    </div>
  );
}

async function uploadProof(file: File | null, payload: Record<string, string>) {
  if (!file) return null;
  const formData = new FormData();
  formData.append('file', file);
  Object.entries(payload).forEach(([key, value]) => {
    if (value) formData.append(key, value);
  });

  const response = await fetchWithAuth('/api/payment-proofs', {
    method: 'POST',
    body: formData,
  });

  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || 'Payment proof upload failed');
  }

  return response.json();
}

export function ConfirmedRegistrationsManagement({
  canEditPayments = false,
  canManageOverrides = false,
}: {
  canEditPayments?: boolean;
  canManageOverrides?: boolean;
}) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('import');
  const [mappings, setMappings] = useState<FluentFormMapping[]>([]);
  const [imports, setImports] = useState<ConfirmedRegistrationImport[]>([]);
  const [searchResults, setSearchResults] = useState<ExternalRegistration[]>([]);
  const [selectedRegistration, setSelectedRegistration] = useState<ExternalRegistration | null>(null);
  const [includedChildIndexes, setIncludedChildIndexes] = useState<number[]>([]);
  const [selectedFamilyId, setSelectedFamilyId] = useState('');
  const [importPhone, setImportPhone] = useState({ number: '', country: 'NG' });
  const [whatsapp, setWhatsApp] = useState(() => whatsappDraft());
  const importContact = { phone: importPhone.number, phoneCountryCode: importPhone.country };
  const [familyImportChoice, setFamilyImportChoice] = useState<'create' | 'existing' | 'review'>('review');
  const [search, setSearch] = useState({ email: '', phone: '', submissionId: '', formId: '' });
  const [isBusy, setIsBusy] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [successDialog, setSuccessDialog] = useState<{ title: string; text: string } | null>(null);
  const [duplicatePaymentNotice, setDuplicatePaymentNotice] = useState<DuplicatePaymentNotice | null>(null);
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [paymentEditor, setPaymentEditor] = useState<ImportPaymentEditor | null>(null);
  const [importForm, setImportForm] = useState({
    priceType: 'FULL_PRICE' as PriceType,
    confirmedAmount: 0,
    paymentProofNote: '',
  });
  const { programs } = usePrograms();
  const { courses } = useCourses();
  const { families, mutate: mutateFamilies } = useFamilies();
  const { priceOptions } = usePricing();

  const [mappingForm, setMappingForm] = useState({
    id: '',
    formId: '',
    formName: '',
    programId: '',
    leadTag: '',
    paidTag: '',
    removeLeadTagOnPaid: false,
    isActive: true,
    optionMappings: [{ sourceOptionText: '', batchNumber: 1, paidTag: '', isActive: true }],
  });

  const loadMappings = useCallback(async () => {
    const response = await fetchWithAuth('/api/fluent-form-mappings');
    if (response.ok) setMappings(await response.json());
  }, []);

  const loadImports = useCallback(async () => {
    const response = await fetchWithAuth('/api/confirmed-registrations');
    if (response.ok) setImports(await response.json());
  }, []);

  const openPaymentEditor = (item: ConfirmedRegistrationImport) => {
    const rows = (item.paymentRecords || []).map((record) => ({
      paymentRecordId: record.id,
      studentName: record.student
        ? `${record.student.firstName} ${record.student.lastName}`
        : 'Unknown student',
      programName: record.enrollment?.program?.name || item.program?.name || 'Program',
      batchNumber: record.enrollment?.batchNumber || item.defaultBatch,
      priceType: record.enrollment?.priceType || 'FULL_PRICE',
      amountConfirmed: record.amountConfirmed,
    }));

    if (rows.length === 0) {
      setMessage({ type: 'error', text: 'This import has no linked enrollment payment records to edit.' });
      return;
    }

    setMessage(null);
    setPaymentEditor({
      importId: item.id,
      parentName: `${item.parentFirstName} ${item.parentLastName}`,
      paymentProofNote: item.paymentProofNote || '',
      rows,
    });
  };

  const handleSavePaymentCorrections = async () => {
    if (!paymentEditor) return;
    if (paymentEditor.rows.some((row) => !Number.isInteger(row.amountConfirmed) || row.amountConfirmed <= 0)) {
      setMessage({ type: 'error', text: 'Every enrollment amount must be a whole number greater than zero.' });
      return;
    }

    setIsBusy(true);
    setMessage(null);
    try {
      const response = await fetchWithAuth(`/api/confirmed-registrations/${paymentEditor.importId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          paymentProofNote: paymentEditor.paymentProofNote,
          records: paymentEditor.rows.map((row) => ({
            paymentRecordId: row.paymentRecordId,
            priceType: row.priceType,
            amountConfirmed: row.amountConfirmed,
          })),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Failed to update enrollment payment details');

      setPaymentEditor(null);
      await loadImports();
      setSuccessDialog({
        title: 'Payment details corrected',
        text: `The imported payment total is now ${formatCurrency(data.newTotal)}. Enrollment records and dashboard revenue were updated together.`,
      });
    } catch (error) {
      setMessage({ type: 'error', text: error instanceof Error ? error.message : 'Failed to update enrollment payment details' });
    } finally {
      setIsBusy(false);
    }
  };

  const handleResendConfirmation = async (item: ConfirmedRegistrationImport) => {
    setIsBusy(true);
    setMessage(null);
    try {
      const response = await fetchWithAuth(`/api/confirmed-registrations/${item.id}/resend-confirmation`, {
        method: 'POST',
      });
      const data = await response.json();
      if (!response.ok || !data.success) {
        throw new Error(data.error || data.notification?.error || 'Failed to resend enrollment confirmation');
      }
      setSuccessDialog({
        title: 'Confirmation sent',
        text: `The paid enrollment confirmation was sent to ${item.parentEmail}.`,
      });
    } catch (error) {
      setMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Failed to resend enrollment confirmation',
      });
    } finally {
      setIsBusy(false);
    }
  };

  useEffect(() => {
    loadMappings();
    loadImports();
  }, [loadImports, loadMappings]);

  const importMatches = useMemo(() => selectedRegistration
    ? importFamilyMatches(selectedRegistration.matchingFamilies || [], families, importPhone.number, importPhone.country)
    : [], [selectedRegistration, families, importPhone]);
  const updateImportPhone = (change: Partial<typeof importPhone>) => {
    setImportPhone(current => ({ ...current, ...change }));
    setFamilyImportChoice('review');
    setSelectedFamilyId('');
  };

  const matchingMapping = selectedRegistration
    ? mappings.find((mapping) => mapping.formId === selectedRegistration.sourceFormId && mapping.isActive)
    : null;
  const mappedSelectedOptions = getMappedSelectedOptions(selectedRegistration, matchingMapping || null);
  const hasUnmappedSelectedOptions = mappedSelectedOptions.some((item) => !item.mapping);
  const selectedChildren = selectedRegistration?.children.filter((_, index) => includedChildIndexes.includes(index)) || [];
  const mappedBatchCount = new Set(
    mappedSelectedOptions
      .map((item) => item.mapping?.batchNumber)
      .filter((batchNumber): batchNumber is number => typeof batchNumber === 'number')
  ).size;
  const allocationItemCount = selectedChildren.length * mappedBatchCount;
  const hasAllocatableAmount = allocationItemCount > 0 && importForm.confirmedAmount >= allocationItemCount;
  const allocationPreview = hasAllocatableAmount
    ? allocateConfirmedAmount(importForm.confirmedAmount, allocationItemCount)
    : [];

  const handleSearch = async (event: FormEvent) => {
    event.preventDefault();
    setIsBusy(true);
    setMessage(null);
    setSuccessDialog(null);
    setDuplicatePaymentNotice(null);
    setSelectedRegistration(null);
    setIncludedChildIndexes([]);
    try {
      const params = new URLSearchParams();
      Object.entries(search).forEach(([key, value]) => {
        if (value.trim()) params.set(key, value.trim());
      });
      const response = await fetchWithAuth(`/api/confirmed-registrations/search?${params.toString()}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Search failed');
      setSearchResults(data.results || []);
      if ((data.results || []).length === 0) {
        setMessage({ type: 'error', text: 'No matching WordPress registration found.' });
      }
    } catch (error) {
      setMessage({ type: 'error', text: error instanceof Error ? error.message : 'Search failed' });
    } finally {
      setIsBusy(false);
    }
  };

  const handleImport = async () => {
    if (!selectedRegistration) return;
    setIsBusy(true);
    setMessage(null);
    setSuccessDialog(null);
    setDuplicatePaymentNotice(null);
    try {
      if (!matchingMapping) {
        throw new Error(`No active form mapping exists for form ${selectedRegistration.sourceFormId}.`);
      }

      if (mappedSelectedOptions.length === 0) {
        throw new Error('No selected date/batch option was found in this WordPress registration.');
      }

      const unmappedOption = mappedSelectedOptions.find((item) => !item.mapping);
      if (unmappedOption) {
        throw new Error(`The selected form option "${unmappedOption.optionText}" is not mapped to a CMS batch yet.`);
      }

      const confirmedAmount = Number(importForm.confirmedAmount || 0);
      if (confirmedAmount <= 0) {
        throw new Error('Confirmed amount must be greater than zero.');
      }

      if (selectedChildren.length === 0) {
        throw new Error('Select at least one child covered by this payment.');
      }

      if (familyImportChoice === 'review' && importMatches.length) {
        throw new Error('Review the matching family and choose whether to attach this registration or create a new family.');
      }
      if (familyImportChoice !== 'existing') {
        const phoneIssue = guardianPhoneError(importPhone.number, importPhone.country);
        if (phoneIssue) throw new Error(phoneIssue);
        const issue = whatsappError(whatsapp, importContact);
        if (issue) throw new Error(issue);
      }
      if (familyImportChoice === 'existing' && !importMatches.some(family => family.id === selectedFamilyId)) {
        throw new Error('Choose the existing family to attach this paid registration to.');
      }

      const mappedOptionsByBatch = new Map<number, NonNullable<(typeof mappedSelectedOptions)[number]['mapping']>>();
      mappedSelectedOptions.forEach((item) => {
        if (item.mapping && !mappedOptionsByBatch.has(item.mapping.batchNumber)) {
          mappedOptionsByBatch.set(item.mapping.batchNumber, item.mapping);
        }
      });
      const mappedOptions = Array.from(mappedOptionsByBatch.values());

      const response = await fetchWithAuth('/api/confirmed-registrations/import', {
        method: 'POST',
        body: JSON.stringify({
          ...selectedRegistration,
          ...(familyImportChoice !== 'existing' ? {
            parentPhone: importPhone.number.trim(),
            parentWhatsApp: whatsappPayload(whatsapp, importContact),
            parentPhoneCountryCode: importPhone.country,
          } : {}),
          familyId: familyImportChoice === 'existing' ? selectedFamilyId || undefined : undefined,
          forceCreateFamily: familyImportChoice === 'create',
          confirmedAmount,
          paymentProofNote: importForm.paymentProofNote,
          rawPayload: selectedRegistration.rawPayload || selectedRegistration,
          children: selectedChildren.flatMap((child) =>
            mappedOptions.map((mappedOption) => ({
              ...child,
              programId: matchingMapping.programId,
              sourceOptionText: mappedOption.sourceOptionText,
              batchNumber: mappedOption.batchNumber,
              priceType: importForm.priceType,
            }))
          ),
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        if (data.duplicatePayment) {
          setDuplicatePaymentNotice({
            familyId: data.familyId || null,
            familyName: data.familyName || null,
            familyIsArchived: Boolean(data.familyIsArchived),
            studentId: data.studentId || null,
            studentName: data.studentName,
            programName: data.programName,
            batchNumber: data.batchNumber,
          });
        }
        throw new Error(data.error || 'Import failed');
      }
      await uploadProof(proofFile, {
        importId: data.import?.id || '',
        paymentRecordId: data.import?.paymentRecords?.[0]?.id || '',
        note: importForm.paymentProofNote || 'Proof attached during confirmed registration import',
      });
      const familyName = data.import?.family?.displayName;
      const crmSyncStatus = data.import?.crmSyncStatus;
      const crmStatusText = crmSyncStatus === 'SYNCED'
        ? ' The configured paid tag was created if needed and applied in FluentCRM.'
        : crmSyncStatus === 'FAILED'
          ? ` The CMS import succeeded, but FluentCRM tagging failed${data.import?.crmError ? `: ${data.import.crmError}` : '.'} Use Retry CRM in Import History after checking the WordPress sync endpoint.`
          : crmSyncStatus === 'SKIPPED'
            ? ' The CMS import succeeded, but FluentCRM tagging was skipped because no paid tag was available.'
            : '';
      setSuccessDialog({
        title: data.duplicate ? 'Registration already imported' : 'Paid registration imported',
        text: data.duplicate
          ? `This registration was already imported${familyName ? ` into ${familyName}` : ''}.`
          : `Paid registration imported successfully${familyName ? ` into ${familyName}` : ''}.${crmStatusText}`,
      });
      setSelectedRegistration(null);
      setIncludedChildIndexes([]);
      setSelectedFamilyId('');
      setDuplicatePaymentNotice(null);
      setFamilyImportChoice('create');
      setProofFile(null);
      setImportForm({ priceType: 'FULL_PRICE', confirmedAmount: 0, paymentProofNote: '' });
      await Promise.all([loadImports(), mutateFamilies()]);
    } catch (error) {
      setMessage({ type: 'error', text: error instanceof Error ? error.message : 'Import failed' });
    } finally {
      setIsBusy(false);
    }
  };

  const handleSaveMapping = async (event: FormEvent) => {
    event.preventDefault();
    setIsBusy(true);
    setMessage(null);
    setSuccessDialog(null);
    try {
      const isEditing = Boolean(mappingForm.id);
      const response = await fetchWithAuth(
        isEditing ? `/api/fluent-form-mappings/${mappingForm.id}` : '/api/fluent-form-mappings',
        {
          method: isEditing ? 'PUT' : 'POST',
          body: JSON.stringify(mappingForm),
        }
      );
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Failed to save mapping');
      setMappingForm({
        id: '',
        formId: '',
        formName: '',
        programId: '',
        leadTag: '',
        paidTag: '',
        removeLeadTagOnPaid: false,
        isActive: true,
        optionMappings: [{ sourceOptionText: '', batchNumber: 1, paidTag: '', isActive: true }],
      });
      setSuccessDialog({
        title: 'Form mapping saved',
        text: 'The mapping is ready. Its paid FluentCRM tag will be created, if needed, and applied when the first paid registration is imported successfully.',
      });
      await loadMappings();
    } catch (error) {
      setMessage({ type: 'error', text: error instanceof Error ? error.message : 'Failed to save mapping' });
    } finally {
      setIsBusy(false);
    }
  };

  const tabs: Array<{ id: WorkspaceTab; label: string; icon: React.ReactNode }> = [
    { id: 'import', label: 'Import Paid Registration', icon: <FiDatabase /> },
    { id: 'existing-family', label: 'Returning Customer Enrollment', icon: <FiUsers /> },
    { id: 'mappings', label: 'Form Mappings', icon: <FiSettings /> },
    { id: 'history', label: 'Import History', icon: <FiCreditCard /> },
  ];

  return (
    <div className="space-y-6">
      {paymentEditor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 px-4 py-8">
          <div role="dialog" aria-modal="true" aria-labelledby="edit-import-payment-title" className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-slate-100 bg-white px-6 py-5">
              <div>
                <h2 id="edit-import-payment-title" className="text-xl font-bold text-slate-950">Edit enrollment payment details</h2>
                <p className="mt-1 text-sm text-slate-500">{paymentEditor.parentName}</p>
              </div>
              <button type="button" onClick={() => setPaymentEditor(null)} disabled={isBusy} aria-label="Close payment editor" className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-50">
                <FiX className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-5 p-6">
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900">
                Correct the amount allocated to each child and batch. The total below is calculated automatically and will replace the imported total.
              </div>

              <div className="space-y-3">
                {paymentEditor.rows.map((row, index) => (
                  <div key={row.paymentRecordId} className="grid gap-4 rounded-xl border border-slate-200 p-4 md:grid-cols-[1.4fr_1fr_1fr] md:items-end">
                    <div>
                      <p className="font-bold text-slate-950">{row.studentName}</p>
                      <p className="mt-1 text-sm text-slate-500">{row.programName} · Batch {row.batchNumber}</p>
                    </div>
                    <label className="block">
                      <span className="mb-2 block text-xs font-bold uppercase text-slate-500">Pricing option</span>
                      <select value={row.priceType} onChange={(event) => setPaymentEditor((current) => current ? ({ ...current, rows: current.rows.map((currentRow, rowIndex) => rowIndex === index ? { ...currentRow, priceType: event.target.value } : currentRow) }) : current)} className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm">
                        {priceOptions.map((option) => <option key={option.type} value={option.type}>{option.label}</option>)}
                      </select>
                    </label>
                    <label className="block">
                      <span className="mb-2 block text-xs font-bold uppercase text-slate-500">Confirmed amount</span>
                      <div className="relative">
                        <span className="absolute inset-y-0 left-3 flex items-center text-slate-500">₦</span>
                        <input type="number" min={1} max={10000000} step={1} value={row.amountConfirmed} onChange={(event) => setPaymentEditor((current) => current ? ({ ...current, rows: current.rows.map((currentRow, rowIndex) => rowIndex === index ? { ...currentRow, amountConfirmed: Number(event.target.value) } : currentRow) }) : current)} className="w-full rounded-xl border border-slate-200 py-2.5 pl-8 pr-3 text-sm" />
                      </div>
                    </label>
                  </div>
                ))}
              </div>

              <label className="block">
                <span className="mb-2 block text-sm font-bold text-slate-700">Payment confirmation note</span>
                <textarea maxLength={2000} value={paymentEditor.paymentProofNote} onChange={(event) => setPaymentEditor((current) => current ? { ...current, paymentProofNote: event.target.value } : current)} placeholder="Reason for correction or bank transfer note" className="min-h-24 w-full rounded-xl border border-slate-200 px-4 py-3 text-sm" />
              </label>

              <div className="flex flex-col gap-4 rounded-xl border border-blue-100 bg-blue-50 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-xs font-bold uppercase text-blue-700">Corrected total</p>
                  <p className="mt-1 text-2xl font-bold text-slate-950">{formatCurrency(paymentEditor.rows.reduce((sum, row) => sum + (Number.isFinite(row.amountConfirmed) ? row.amountConfirmed : 0), 0))}</p>
                </div>
                <div className="flex gap-3">
                  <button type="button" onClick={() => setPaymentEditor(null)} disabled={isBusy} className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold text-slate-700">Cancel</button>
                  <button type="button" onClick={handleSavePaymentCorrections} disabled={isBusy} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-bold text-white hover:bg-blue-700 disabled:opacity-50">
                    <FiCheckCircle className="h-4 w-4" />
                    {isBusy ? 'Saving...' : 'Save corrections'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {successDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 px-4 py-8">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirmed-registration-success-title"
            className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-4">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
                <FiCheckCircle className="h-6 w-6" />
              </div>
              <button
                type="button"
                onClick={() => setSuccessDialog(null)}
                className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-900"
                aria-label="Close success message"
              >
                <FiX className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-5">
              <h2 id="confirmed-registration-success-title" className="text-xl font-bold text-slate-950">
                {successDialog.title}
              </h2>
              <p className="mt-2 text-sm leading-6 text-slate-600">{successDialog.text}</p>
            </div>
            <button
              type="button"
              onClick={() => setSuccessDialog(null)}
              className="mt-6 w-full rounded-2xl bg-blue-600 px-4 py-3 text-sm font-bold text-white hover:bg-blue-700"
            >
              Continue
            </button>
          </div>
        </div>
      )}

      {message && message.type === 'error' && (
        <div className="rounded-2xl border border-rose-100 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">
          {message.text}
        </div>
      )}

      {duplicatePaymentNotice && (
        <div className="rounded-2xl border border-rose-100 bg-rose-50 p-4 text-sm text-rose-800">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div>
              <p className="font-bold text-rose-900">Existing paid enrollment found</p>
              <p className="mt-1">
                {duplicatePaymentNotice.studentName || 'This student'} already has a confirmed payment
                {duplicatePaymentNotice.programName ? ` for ${duplicatePaymentNotice.programName}` : ''}
                {duplicatePaymentNotice.batchNumber ? ` Batch ${duplicatePaymentNotice.batchNumber}` : ''}.
                {duplicatePaymentNotice.familyName ? ` Family: ${duplicatePaymentNotice.familyName}${duplicatePaymentNotice.familyIsArchived ? ' (archived)' : ''}.` : ''}
              </p>
            </div>
            {duplicatePaymentNotice.familyId && (
              <button
                type="button"
                onClick={() => {
                  router.push(`/?tab=families&familyId=${encodeURIComponent(duplicatePaymentNotice.familyId || '')}`);
                }}
                className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-3 text-sm font-bold text-white hover:bg-rose-700"
              >
                <FiExternalLink className="h-4 w-4" />
                Open existing family
              </button>
            )}
          </div>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-sm font-semibold text-slate-500">Paid imports</p>
          <p className="mt-2 text-3xl font-bold text-slate-950">{imports.length}</p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-sm font-semibold text-slate-500">CRM failures</p>
          <p className="mt-2 text-3xl font-bold text-rose-600">{imports.filter((item) => item.crmSyncStatus === 'FAILED').length}</p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-sm font-semibold text-slate-500">Active mappings</p>
          <p className="mt-2 text-3xl font-bold text-slate-950">{mappings.filter((item) => item.isActive).length}</p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-sm font-semibold text-slate-500">Existing families</p>
          <p className="mt-2 text-3xl font-bold text-slate-950">{families.length}</p>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 rounded-2xl border border-slate-200 bg-white p-2 shadow-sm">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-bold transition ${
              activeTab === tab.id ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-50 hover:text-slate-950'
            }`}
          >
            {tab.icon}
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === 'import' && (
        <div className="grid gap-6 xl:grid-cols-[1.05fr_.95fr]">
          <SectionCard>
            <Header title="Search WordPress registrations" subtitle="Fetch Fluent Forms submissions without saving unpaid registrations in the CMS." icon={<FiSearch className="h-5 w-5" />} />
            <form onSubmit={handleSearch} className="grid gap-4 p-5 md:grid-cols-2">
              <input value={search.email} onChange={(event) => setSearch((current) => ({ ...current, email: event.target.value }))} placeholder="Parent email" className="rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-blue-300" />
              <input value={search.phone} onChange={(event) => setSearch((current) => ({ ...current, phone: event.target.value }))} placeholder="Parent phone" className="rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-blue-300" />
              <input value={search.submissionId} onChange={(event) => setSearch((current) => ({ ...current, submissionId: event.target.value }))} placeholder="Submission ID" className="rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-blue-300" />
              <select value={search.formId} onChange={(event) => setSearch((current) => ({ ...current, formId: event.target.value }))} className="rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-blue-300">
                <option value="">All mapped forms</option>
                {mappings.map((mapping) => <option key={mapping.id} value={mapping.formId}>{mapping.formName}</option>)}
              </select>
              <button disabled={isBusy} className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-bold text-white md:col-span-2">
                <FiSearch /> {isBusy ? 'Searching...' : 'Search registrations'}
              </button>
            </form>

            <div className="space-y-3 border-t border-slate-100 p-5">
              {searchResults.map((result) => (
                <button
                  key={`${result.sourceFormId}-${result.sourceSubmissionId}`}
                  type="button"
                  onClick={() => {
                    setSelectedRegistration(result);
                    setWhatsApp(whatsappDraft(undefined, result.parentPhoneCountryCode || 'NG'));
                    setImportPhone({ number: result.parentPhone || '', country: result.parentPhoneCountryCode || 'NG' });
                    setIncludedChildIndexes(result.children.map((_, index) => index));
                    setSelectedFamilyId('');
                    setFamilyImportChoice('review');
                    setImportForm((current) => ({
                      ...current,
                      confirmedAmount: result.expectedAmount || current.confirmedAmount || 0,
                    }));
                  }}
                  className={`w-full rounded-2xl border p-4 text-left transition ${selectedRegistration?.sourceSubmissionId === result.sourceSubmissionId ? 'border-blue-300 bg-blue-50' : 'border-slate-200 bg-white hover:border-blue-200'}`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="font-bold text-slate-950">{result.parentFirstName} {result.parentLastName}</p>
                      <p className="mt-1 text-sm text-slate-500">{result.parentEmail || result.parentPhone || 'No contact shown'} · Submission {result.sourceSubmissionId}</p>
                    </div>
                    <Pill className={result.matchingFamilies?.length ? 'border-blue-100 bg-blue-50 text-blue-700' : 'border-slate-200 bg-slate-50 text-slate-600'}>
                      {result.matchingFamilies?.length ? 'Existing family found' : 'New family'}
                    </Pill>
                  </div>
                  <p className="mt-3 text-sm text-slate-600">{result.children.length} child{result.children.length === 1 ? '' : 'ren'} · Expected {formatCurrency(result.expectedAmount)}</p>
                </button>
              ))}
            </div>
          </SectionCard>

          <SectionCard>
            <Header title="Confirm and import" subtitle="Only click import after bank transfer payment has been confirmed." icon={<FiCheckCircle className="h-5 w-5" />} />
            <div className="space-y-4 p-5">
              {!selectedRegistration ? (
                <div className="rounded-2xl border border-dashed border-slate-200 p-8 text-center text-sm text-slate-500">
                  Select a registration search result to preview and import.
                </div>
              ) : (
                <>
                  <div>
                    <p className="text-sm font-bold text-slate-500">Parent</p>
                    <p className="mt-1 text-lg font-bold text-slate-950">{selectedRegistration.parentFirstName} {selectedRegistration.parentLastName}</p>
                    <p className="text-sm text-slate-500">{selectedRegistration.parentEmail || selectedRegistration.parentPhone}</p>
                  </div>
                  {importMatches.length > 0 && (
                    <div>
                      <label className="mb-2 block text-sm font-bold text-slate-700">Family handling</label>
                      <div className="grid gap-3">
                        <label className={`rounded-xl border p-3 text-sm font-semibold ${familyImportChoice === 'create' ? 'border-blue-200 bg-blue-50 text-blue-800' : 'border-slate-200 text-slate-600'}`}>
                          <input
                            type="radio"
                            name="familyImportChoice"
                            checked={familyImportChoice === 'create'}
                            onChange={() => {
                              setFamilyImportChoice('create');
                              setSelectedFamilyId('');
                            }}
                            className="mr-2"
                          />
                          Create a new family
                        </label>
                        <label className={`rounded-xl border p-3 text-sm font-semibold ${familyImportChoice === 'existing' ? 'border-blue-200 bg-blue-50 text-blue-800' : 'border-slate-200 text-slate-600'}`}>
                          <input
                            type="radio"
                            name="familyImportChoice"
                            checked={familyImportChoice === 'existing'}
                            onChange={() => setFamilyImportChoice('existing')}
                            className="mr-2"
                          />
                          Attach to an existing matching family
                        </label>
                        {familyImportChoice === 'existing' && (
                          <select value={selectedFamilyId} onChange={(event) => setSelectedFamilyId(event.target.value)} className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm">
                            <option value="">Choose matching family</option>
                            {importMatches.map((family) => <option key={family.id} value={family.id}>{family.displayName}</option>)}
                          </select>
                        )}
                      </div>
                      <p className="mt-2 text-xs leading-5 text-slate-500">
                        The original contact details or the entered phone number match an existing family. Check the family before importing.
                      </p>
                    </div>
                  )}
                  {familyImportChoice !== 'existing' && (
                    <PhoneInput
                      label="Guardian Phone"
                      required
                      value={importPhone.number}
                      countryCode={importPhone.country}
                      onChange={number => updateImportPhone({ number })}
                      onCountryCodeChange={country => updateImportPhone({ country })}
                    />
                  )}
                  {familyImportChoice !== 'existing' ? (
                    <WhatsAppFields value={whatsapp} onChange={setWhatsApp} contact={importContact} />
                  ) : (
                    <p className="text-sm text-slate-600">This import keeps the saved WhatsApp preferences. Edit the guardian in Families to change them.</p>
                  )}
                  <div className="rounded-2xl border border-slate-200">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-slate-50 px-4 py-3">
                      <div>
                        <p className="text-sm font-bold text-slate-800">Children covered by this payment</p>
                        <p className="mt-1 text-xs text-slate-500">Include only the children the confirmed bank transfer paid for.</p>
                      </div>
                      <span className="rounded-full border border-blue-100 bg-blue-50 px-3 py-1 text-xs font-bold text-blue-700">
                        {selectedChildren.length} of {selectedRegistration.children.length} selected
                      </span>
                    </div>
                    {selectedRegistration.children.map((child, index) => (
                      <label
                        key={`${child.firstName}-${child.lastName}-${index}`}
                        className={`flex cursor-pointer items-start gap-3 border-b border-slate-100 p-4 last:border-b-0 ${includedChildIndexes.includes(index) ? 'bg-white' : 'bg-slate-50 opacity-70'}`}
                      >
                        <input
                          type="checkbox"
                          checked={includedChildIndexes.includes(index)}
                          onChange={(event) => {
                            setIncludedChildIndexes((current) => event.target.checked
                              ? [...current, index].sort((a, b) => a - b)
                              : current.filter((childIndex) => childIndex !== index));
                          }}
                          className="mt-1 h-4 w-4 rounded border-slate-300 text-blue-600"
                        />
                        <span>
                          <span className="block font-bold text-slate-950">{child.firstName} {child.lastName}</span>
                          <span className="mt-1 block text-sm text-slate-500">{child.courseName || matchingMapping?.program?.name || 'No course shown'}</span>
                          <span className={`mt-2 inline-flex rounded-full px-2.5 py-1 text-xs font-bold ${includedChildIndexes.includes(index) ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-200 text-slate-600'}`}>
                            {includedChildIndexes.includes(index) ? 'Included in paid import' : 'Not covered by payment'}
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>
                  {!matchingMapping && <p className="rounded-xl bg-rose-50 p-3 text-sm font-semibold text-rose-700">No active form mapping exists for form {selectedRegistration.sourceFormId}.</p>}
                  {matchingMapping && (
                    <div className="rounded-2xl border border-slate-200 p-4">
                      <p className="text-sm font-bold text-slate-700">Selected date/batch options</p>
                      {mappedSelectedOptions.length === 0 ? (
                        <p className="mt-3 rounded-xl bg-rose-50 p-3 text-sm font-semibold text-rose-700">No selected date/batch option was found in this WordPress registration.</p>
                      ) : (
                        <div className="mt-3 space-y-2">
                          {mappedSelectedOptions.map((item) => (
                            <div key={item.optionText} className={`rounded-xl border p-3 text-sm ${item.mapping ? 'border-emerald-100 bg-emerald-50 text-emerald-800' : 'border-rose-100 bg-rose-50 text-rose-700'}`}>
                              <p className="font-semibold">{item.optionText}</p>
                              <p className="mt-1">{item.mapping ? `Maps to CMS Batch ${item.mapping.batchNumber}` : 'Not mapped yet. Update Form Mappings before importing.'}</p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  <div className="grid gap-3 md:grid-cols-2">
                    <label className="block">
                      <span className="mb-2 block text-sm font-bold text-slate-700">Confirmed price option</span>
                      <select value={importForm.priceType} onChange={(event) => setImportForm((current) => ({ ...current, priceType: event.target.value as PriceType }))} className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm">
                        {priceOptions.map((option) => <option key={option.type} value={option.type}>{option.label}</option>)}
                      </select>
                    </label>
                    <label className="block">
                      <span className="mb-2 block text-sm font-bold text-slate-700">Confirmed amount paid</span>
                      <input type="number" min={1} value={importForm.confirmedAmount || ''} onChange={(event) => setImportForm((current) => ({ ...current, confirmedAmount: Number(event.target.value) }))} placeholder="Confirmed amount" className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm" />
                    </label>
                  </div>
                  {allocationItemCount > 0 && importForm.confirmedAmount > 0 && (
                    <div className="rounded-xl border border-blue-100 bg-blue-50 p-4 text-sm text-blue-900">
                      <p className="font-bold">Payment allocation preview</p>
                      <p className="mt-1 leading-6">
                        {formatCurrency(importForm.confirmedAmount)} will be recorded across {allocationItemCount} paid enrollment{allocationItemCount === 1 ? '' : 's'} for {selectedChildren.length} selected child{selectedChildren.length === 1 ? '' : 'ren'}.
                      </p>
                      <p className="mt-1 font-semibold">
                        {!hasAllocatableAmount
                          ? 'Enter a confirmed amount large enough for the selected enrollments.'
                          : allocationPreview.every((amount) => amount === allocationPreview[0])
                          ? `${formatCurrency(allocationPreview[0])} per enrollment.`
                          : `Allocations: ${allocationPreview.map((amount) => formatCurrency(amount)).join(', ')}.`}
                      </p>
                    </div>
                  )}
                  <label className="block">
                    <span className="mb-2 block text-sm font-bold text-slate-700">Payment proof note</span>
                    <textarea value={importForm.paymentProofNote} onChange={(event) => setImportForm((current) => ({ ...current, paymentProofNote: event.target.value }))} placeholder="Bank transfer confirmation note" className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm" />
                  </label>
                  <label className="block">
                    <span className="mb-2 block text-sm font-bold text-slate-700">Payment proof file</span>
                    <input type="file" accept="image/*,application/pdf" onChange={(event) => setProofFile(event.target.files?.[0] || null)} className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm" />
                  </label>
                  <button disabled={isBusy || !matchingMapping || hasUnmappedSelectedOptions || mappedSelectedOptions.length === 0 || selectedChildren.length === 0 || !hasAllocatableAmount} onClick={handleImport} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-bold text-white disabled:opacity-50">
                    <FiUpload /> Import paid registration
                  </button>
                </>
              )}
            </div>
          </SectionCard>
        </div>
      )}

      {activeTab === 'existing-family' && (
        <SectionCard>
          <Header title="Returning customer enrollment" subtitle="Find an existing or historical family, review current details, and record only confirmed paid enrollments." icon={<FiUsers className="h-5 w-5" />} />
          <ReturningCustomerEnrollment
            programs={programs}
            priceOptions={priceOptions}
            canManageOverrides={canManageOverrides}
            onCompleted={async () => {
              await Promise.all([loadImports(), mutateFamilies()]);
            }}
          />
        </SectionCard>
      )}

      {activeTab === 'mappings' && (
        <div className="grid gap-6 xl:grid-cols-[.9fr_1.1fr]">
          <SectionCard>
            <Header title="Form mapping" subtitle="Map one Fluent Form to a CMS program, then map each selected date option to the right batch." icon={<FiSettings className="h-5 w-5" />} />
            <form onSubmit={handleSaveMapping} className="grid gap-4 p-5">
              <input required value={mappingForm.formId} onChange={(event) => setMappingForm((current) => ({ ...current, formId: event.target.value }))} placeholder="Fluent Form ID" className="rounded-xl border border-slate-200 px-4 py-3 text-sm" />
              <input required value={mappingForm.formName} onChange={(event) => setMappingForm((current) => ({ ...current, formName: event.target.value }))} placeholder="Form name" className="rounded-xl border border-slate-200 px-4 py-3 text-sm" />
              <select required value={mappingForm.programId} onChange={(event) => setMappingForm((current) => ({ ...current, programId: event.target.value }))} className="rounded-xl border border-slate-200 px-4 py-3 text-sm">
                <option value="">Choose program</option>
                {programs.map((program: Program) => <option key={program.id} value={program.id}>{program.name}</option>)}
              </select>
              <input value={mappingForm.leadTag} onChange={(event) => setMappingForm((current) => ({ ...current, leadTag: event.target.value }))} placeholder="Lead tag" className="rounded-xl border border-slate-200 px-4 py-3 text-sm" />
              <label className="block">
                <span className="mb-1 block text-xs font-bold uppercase tracking-wide text-slate-500">Form-level paid CRM tag</span>
                <input required value={mappingForm.paidTag} onChange={(event) => setMappingForm((current) => ({ ...current, paidTag: event.target.value }))} placeholder="Paid tag" className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm" />
                <span className="mt-1 block text-xs leading-5 text-slate-500">The tag is created in FluentCRM, if needed, and applied when the first paid registration using it imports successfully.</span>
              </label>
              <div className="rounded-2xl border border-slate-200 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-bold text-slate-800">Date/batch option mappings</p>
                    <p className="mt-1 text-xs leading-5 text-slate-500">Paste the exact option text from Fluent Forms, choose the CMS batch, then set the paid CRM tag for that option.</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMappingForm((current) => ({
                      ...current,
                      optionMappings: [...current.optionMappings, { sourceOptionText: '', batchNumber: 1, paidTag: '', isActive: true }],
                    }))}
                    className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700"
                  >
                    <FiPlus /> Add option
                  </button>
                </div>
                <div className="mt-4 space-y-3">
                  {mappingForm.optionMappings.map((option, index) => (
                    <div key={index} className="rounded-xl bg-slate-50 p-3">
                      <label className="block w-full">
                        <span className="mb-1 block text-xs font-bold uppercase tracking-wide text-slate-500">Fluent Forms option text</span>
                        <input
                          required
                          value={option.sourceOptionText}
                          onChange={(event) => setMappingForm((current) => ({
                            ...current,
                            optionMappings: current.optionMappings.map((currentOption, currentIndex) =>
                              currentIndex === index ? { ...currentOption, sourceOptionText: event.target.value } : currentOption
                            ),
                          }))}
                          placeholder="e.g. July 27th – August 7th. 9am – 11am"
                          className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm"
                        />
                      </label>
                      <div className="mt-3 grid gap-3 sm:grid-cols-[160px_minmax(260px,1fr)_auto_auto] sm:items-end">
                        <label className="block">
                          <span className="mb-1 block text-xs font-bold uppercase tracking-wide text-slate-500">CMS batch</span>
                          <input
                            required
                            type="number"
                            min={1}
                            value={option.batchNumber}
                            onChange={(event) => setMappingForm((current) => ({
                              ...current,
                              optionMappings: current.optionMappings.map((currentOption, currentIndex) =>
                                currentIndex === index ? { ...currentOption, batchNumber: Number(event.target.value) } : currentOption
                              ),
                            }))}
                            aria-label="CMS batch number"
                            className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm"
                          />
                        </label>
                        <label className="block">
                          <span className="mb-1 block text-xs font-bold uppercase tracking-wide text-slate-500">Paid CRM tag for this option</span>
                          <input
                            value={option.paidTag || ''}
                            onChange={(event) => setMappingForm((current) => ({
                              ...current,
                              optionMappings: current.optionMappings.map((currentOption, currentIndex) =>
                                currentIndex === index ? { ...currentOption, paidTag: event.target.value } : currentOption
                              ),
                            }))}
                            placeholder="Leave blank to use form-level paid tag"
                            className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm"
                          />
                        </label>
                        <label className="flex items-center gap-2 pb-3 text-sm font-semibold text-slate-600">
                          <input
                            type="checkbox"
                            checked={option.isActive}
                            onChange={(event) => setMappingForm((current) => ({
                              ...current,
                              optionMappings: current.optionMappings.map((currentOption, currentIndex) =>
                                currentIndex === index ? { ...currentOption, isActive: event.target.checked } : currentOption
                              ),
                            }))}
                          />
                          Active
                        </label>
                        <button
                          type="button"
                          onClick={() => setMappingForm((current) => ({
                            ...current,
                            optionMappings: current.optionMappings.length > 1
                              ? current.optionMappings.filter((_, currentIndex) => currentIndex !== index)
                              : current.optionMappings,
                          }))}
                          className="inline-flex items-center justify-center rounded-xl border border-rose-100 bg-white px-3 py-3 text-rose-600"
                          aria-label="Remove option mapping"
                        >
                          <FiTrash2 />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
              <label className="flex items-center gap-2 text-sm font-semibold text-slate-600"><input type="checkbox" checked={mappingForm.isActive} onChange={(event) => setMappingForm((current) => ({ ...current, isActive: event.target.checked }))} /> Active</label>
              <button disabled={isBusy} className="rounded-xl bg-blue-600 px-4 py-3 text-sm font-bold text-white">{mappingForm.id ? 'Update mapping' : 'Create mapping'}</button>
            </form>
          </SectionCard>

          <SectionCard>
            <Header title="Mapped forms" subtitle="These mappings decide the CMS program, batch routing, and paid tag used during import." icon={<FiLink className="h-5 w-5" />} />
            <div className="divide-y divide-slate-100">
              {mappings.map((mapping) => (
                <div key={mapping.id} className="flex flex-wrap items-center justify-between gap-4 p-5">
                  <div>
                    <p className="font-bold text-slate-950">{mapping.formName}</p>
                    <p className="mt-1 text-sm text-slate-500">Form {mapping.formId} · {mapping.program?.name} · {mapping.optionMappings?.length || 0} option mapping{mapping.optionMappings?.length === 1 ? '' : 's'}</p>
                    <p className="mt-1 text-sm text-slate-500">Paid tag: {mapping.paidTag}</p>
                    <div className="mt-3 space-y-1">
                      {mapping.optionMappings?.map((option) => (
                        <p key={option.id || option.sourceOptionText} className="text-xs text-slate-500">
                          Batch {option.batchNumber}: {option.sourceOptionText}
                          {option.paidTag ? ` · Paid tag: ${option.paidTag}` : ' · Uses form paid tag'}
                        </p>
                      ))}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Pill className={mapping.isActive ? 'border-emerald-100 bg-emerald-50 text-emerald-700' : 'border-slate-200 bg-slate-50 text-slate-600'}>{mapping.isActive ? 'Active' : 'Inactive'}</Pill>
                    <button
                      type="button"
                      onClick={() => setMappingForm({
                        id: mapping.id,
                        formId: mapping.formId,
                        formName: mapping.formName,
                        programId: mapping.programId,
                        leadTag: mapping.leadTag || '',
                        paidTag: mapping.paidTag,
                        removeLeadTagOnPaid: mapping.removeLeadTagOnPaid,
                        isActive: mapping.isActive,
                        optionMappings: mapping.optionMappings?.length
                          ? mapping.optionMappings.map((option) => ({
                              sourceOptionText: option.sourceOptionText,
                              batchNumber: option.batchNumber,
                              paidTag: option.paidTag || '',
                              isActive: option.isActive,
                            }))
                          : [{ sourceOptionText: '', batchNumber: 1, paidTag: '', isActive: true }],
                      })}
                      className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-bold text-slate-700"
                    >
                      Edit
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </SectionCard>
        </div>
      )}

      {activeTab === 'history' && (
        <SectionCard>
          <Header title="Paid enrollment history" subtitle="Only confirmed paid Fluent Forms imports and returning-customer transactions appear here." icon={<FiCreditCard className="h-5 w-5" />} />
          <div className="overflow-x-auto p-5">
            <table className="min-w-full text-left text-sm">
              <thead className="text-xs font-bold uppercase tracking-wide text-slate-400">
                <tr>
                  <th className="px-4 py-3">Parent</th>
                  <th className="px-4 py-3">Program</th>
                  <th className="px-4 py-3">Children</th>
                  <th className="px-4 py-3">Amount</th>
                  <th className="px-4 py-3">CRM</th>
                  <th className="px-4 py-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {imports.map((item) => (
                  <tr key={item.id}>
                    <td className="px-4 py-4 font-bold text-slate-950">{item.parentFirstName} {item.parentLastName}<p className="mt-1 font-normal text-slate-500">{item.parentEmail || item.parentPhone}</p><Pill className={item.source === 'RETURNING_CUSTOMER' ? 'mt-2 border-violet-100 bg-violet-50 text-violet-700' : 'mt-2 border-blue-100 bg-blue-50 text-blue-700'}>{item.source === 'RETURNING_CUSTOMER' ? 'Returning customer' : item.source === 'EXISTING_FAMILY' ? 'Existing family' : 'Fluent Forms'}</Pill></td>
                    <td className="px-4 py-4 text-slate-600">{item.program?.name}</td>
                    <td className="px-4 py-4 text-slate-600">{item.children?.length || 0}</td>
                    <td className="px-4 py-4 text-slate-600">{formatCurrency(item.confirmedAmount)}</td>
                    <td className="px-4 py-4">
                      <Pill className={statusClass(item.crmSyncStatus)}>{formatLabel(item.crmSyncStatus)}</Pill>
                      {item.crmTag && <p className="mt-2 text-xs text-slate-500">Tag: {item.crmTag}</p>}
                      {item.crmError && <p className="mt-1 max-w-xs text-xs text-slate-500">{item.crmError}</p>}
                    </td>
                    <td className="px-4 py-4">
                      <div className="flex flex-wrap gap-2">
                      {canEditPayments && item.paymentRecords?.length ? (
                        <button
                          type="button"
                          onClick={() => openPaymentEditor(item)}
                          className="inline-flex items-center gap-2 rounded-xl border border-blue-100 bg-blue-50 px-3 py-2 text-xs font-bold text-blue-700"
                        >
                          <FiEdit3 /> Edit payments
                        </button>
                      ) : null}
                      {item.paymentRecords?.[0] && (
                        <button
                          type="button"
                          onClick={async () => {
                            setIsBusy(true);
                            await fetchWithAuth(`/api/payment-records/${item.paymentRecords?.[0].id}/sync-crm`, { method: 'POST' });
                            await loadImports();
                            setIsBusy(false);
                          }}
                          className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700"
                        >
                          <FiRefreshCw /> Retry CRM
                        </button>
                      )}
                      {item.source === 'RETURNING_CUSTOMER' && item.parentEmail && (
                        <button
                          type="button"
                          onClick={() => handleResendConfirmation(item)}
                          disabled={isBusy}
                          className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 disabled:opacity-50"
                        >
                          <FiSend /> Resend confirmation
                        </button>
                      )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}
    </div>
  );
}

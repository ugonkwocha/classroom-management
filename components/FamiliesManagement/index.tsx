'use client';

import { useDirectoryFilter, showRecord, closeRecord } from '@/components/academy/DirectoryState';

import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import { Family, ParentGuardian, Student } from '@/types';
import { useFamilies, useStudents } from '@/lib/hooks';
import { useAuth } from '@/lib/hooks/useAuth';
import { fetchWithAuth } from '@/lib/fetch-with-auth';
import { PERMISSIONS } from '@/lib/permissions';
import { formatPhoneNumberForDisplay } from '@/lib/constants/countries';
import { WhatsAppFields } from '@/components/WhatsAppFields';
import { whatsappDraft, whatsappPayload } from '@/lib/whatsapp';
import { guardianPhoneError } from '@/lib/guardian-phone';
import { formatGuardianName } from '@/lib/family-utils';
import { Button, Input, Modal, PhoneInput, Select } from '@/components/ui';
import { StudentForm } from '@/components/StudentManagement/StudentForm';
import {
  FiAlertCircle,
  FiGitMerge,
  FiHome,
  FiMail,
  FiMove,
  FiPhone,
  FiPlus,
  FiSave,
  FiSearch,
  FiTrash2,
  FiUsers,
} from 'react-icons/fi';

const relationshipOptions = [
  { value: 'PARENT', label: 'Parent' },
  { value: 'MOTHER', label: 'Mother' },
  { value: 'FATHER', label: 'Father' },
  { value: 'GUARDIAN', label: 'Guardian' },
  { value: 'OTHER', label: 'Other' },
];

function getPrimaryGuardian(family: Family) {
  return family.guardians.find((guardian) => guardian.isPrimary && guardian.isActive)
    || family.guardians.find((guardian) => guardian.isActive)
    || family.guardians[0];
}

function guardianPhoneDisplay(guardian?: ParentGuardian) {
  return guardian?.phone?.trim()
    ? formatPhoneNumberForDisplay(guardian.phone, guardian.phoneCountryCode || 'NG')
    : 'Phone required';
}

export function FamiliesManagement() {
  const searchParams = useSearchParams();
  const requestedFamilyId = searchParams.get('familyId');
  const [search, setSearch] = useDirectoryFilter<string>('families.search', '');
  const [debouncedSearch, setDebouncedSearch] = useState(search);
  const [selectedFamily, setSelectedFamily] = useState<Family | null>(null);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isEditingFamily, setIsEditingFamily] = useState(false);
  const [isAddStudentOpen, setIsAddStudentOpen] = useState(false);
  const [moveSelections, setMoveSelections] = useState<Record<string, string>>({});
  const [mergeSourceId, setMergeSourceId] = useState('');
  const [studentFormErrors, setStudentFormErrors] = useState<string[]>([]);
  const [newWhatsApp, setNewWhatsApp] = useState(() => whatsappDraft());
  const [editWhatsApp, setEditWhatsApp] = useState(() => whatsappDraft());
  const [formData, setFormData] = useState({
    displayName: '',
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    phoneCountryCode: 'NG',
    relationship: 'PARENT',
  });
  const [editingGuardian, setEditingGuardian] = useState<ParentGuardian>();
  const [editFormData, setEditFormData] = useState({
    displayName: '',
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    phoneCountryCode: 'NG',
    relationship: 'PARENT',
  });

  const {
    families,
    isLoaded,
    isLoading,
    createFamily,
    updateFamily,
    deleteFamily,
    deleteEmptyFamilies,
    mergeFamily,
    moveStudentToFamily,
    mutate,
  } = useFamilies(debouncedSearch);
  const { students, addStudent } = useStudents();
  const { user, hasPermission } = useAuth();
  const canReview = user?.role === 'ADMIN' || user?.role === 'SUPERADMIN';

  const canCreate = hasPermission(PERMISSIONS.CREATE_FAMILY);
  const canEdit = hasPermission(PERMISSIONS.UPDATE_FAMILY);
  const canDelete = hasPermission(PERMISSIONS.DELETE_FAMILY);
  const canMerge = hasPermission(PERMISSIONS.MERGE_FAMILY);
  const isSearchPending = search.trim() !== debouncedSearch.trim();

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setDebouncedSearch(search.trim());
    }, 300);

    return () => window.clearTimeout(timeout);
  }, [search]);

  useEffect(() => {
    if (!requestedFamilyId) {
      setSelectedFamily(null);
      setIsEditingFamily(false);
    }
  }, [requestedFamilyId]);

  useEffect(() => {
    if (!requestedFamilyId || selectedFamily?.id === requestedFamilyId) return;

    const listedFamily = families.find((family) => family.id === requestedFamilyId);
    if (listedFamily) {
      setSelectedFamily(listedFamily);
      return;
    }

    let isMounted = true;

    const loadRequestedFamily = async () => {
      try {
        const response = await fetchWithAuth(`/api/families/${encodeURIComponent(requestedFamilyId)}`);
        const family = await response.json();
        if (!response.ok) throw new Error(family.error || 'Family not found');
        if (isMounted) setSelectedFamily(family);
      } catch (error) {
        if (isMounted) {
          alert(error instanceof Error ? error.message : 'Family not found');
        }
      }
    };

    loadRequestedFamily();

    return () => {
      isMounted = false;
    };
  }, [families, requestedFamilyId, selectedFamily?.id]);

  const activeGuardians = families.reduce(
    (total, family) => total + family.guardians.filter((guardian) => guardian.isActive).length,
    0
  );
  const linkedStudents = families.reduce((total, family) => total + (family.students?.length || 0), 0);
  const emptyFamilyIds = families
    .filter(family => !family.isArchived && !family.students?.length && !family.guardians.some(g => g.needsReview || g.userId))
    .map(family => family.id);
  const emptyFamilies = emptyFamilyIds.length;
  // Highlight incomplete profiles without changing the guardian’s access or verification state.
  const reviewIds = new Set(families.filter(family => !family.isArchived && family.guardians.some(
    guardian => guardian.needsReview || guardianPhoneError(guardian.phone, guardian.phoneCountryCode)
  )).map(family => family.id));

  const familyOptions = useMemo(
    () =>
      families
        .filter((family) => family.id !== selectedFamily?.id && !family.isArchived)
        .map((family) => ({ value: family.id, label: family.displayName })),
    [families, selectedFamily?.id]
  );

  const handleCreateFamily = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      const createdFamily = await createFamily({
        displayName: formData.displayName || `${formData.lastName} Family`,
        guardians: [
          {
            firstName: formData.firstName,
            lastName: formData.lastName,
            email: formData.email || null,
            phone: formData.phone || null,
            phoneCountryCode: formData.phoneCountryCode,
            whatsapp: whatsappPayload(newWhatsApp, formData),
            relationship: formData.relationship,
            isPrimary: true,
            isActive: true,
            needsReview: false,
          },
        ],
      });
      setSelectedFamily(createdFamily);
      setNewWhatsApp(whatsappDraft());
      setFormData({
        displayName: '',
        firstName: '',
        lastName: '',
        email: '',
        phone: '',
        phoneCountryCode: 'NG',
        relationship: 'PARENT',
      });
      setIsCreateOpen(false);
    } catch (error) {
      alert(error instanceof Error ? error.message : 'Failed to create family');
    }
  };

  const openEditFamily = (family: Family, primary = getPrimaryGuardian(family)) => {
    setEditingGuardian(primary);
    setEditWhatsApp(whatsappDraft(primary?.whatsapp, primary?.phoneCountryCode || 'NG'));
    setEditFormData({
      displayName: family.displayName,
      firstName: primary?.firstName || '',
      lastName: primary?.lastName || '',
      email: primary?.email || '',
      phone: primary?.phone || '',
      phoneCountryCode: primary?.phoneCountryCode || 'NG',
      relationship: primary?.relationship || 'PARENT',
    });
    setSelectedFamily(family);
    setIsEditingFamily(true);
  };

  const handleUpdateFamily = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedFamily) return;

    try {
      const { displayName, ...fields } = editFormData;
      const changes: Record<string, unknown> = editingGuardian && Object.fromEntries(
        Object.entries(fields).filter(([key, value]) => {
          const prior = editingGuardian[key as keyof ParentGuardian] ?? (key === 'phoneCountryCode' ? 'NG' : '');
          return prior !== value;
        })
      );
      if (editingGuardian && changes) {
        const initial = whatsappDraft(editingGuardian.whatsapp, editingGuardian.phoneCountryCode || 'NG');
        const whatsapp = whatsappPayload(editWhatsApp, editFormData);
        if (JSON.stringify(initial) !== JSON.stringify(whatsapp)) changes.whatsapp = whatsapp;
      }
      const updated = await updateFamily(selectedFamily.id, {
        displayName,
        ...(editingGuardian && changes && Object.keys(changes).length ? {
          guardians: [{ id: editingGuardian.id, updatedAt: editingGuardian.updatedAt, ...changes }],
        } : {}),
      });
      setSelectedFamily(updated);
      setIsEditingFamily(false);
    } catch (error) {
      alert(error instanceof Error ? error.message : 'Failed to update family');
    }
  };

  const confirmGuardianAction = async (guardian: ParentGuardian, verify: boolean) => {
    if (!selectedFamily) return;
    const name = formatGuardianName(guardian.firstName, guardian.lastName);
    const prompt = verify
      ? `Have you independently verified ${name}’s identity and authority to access this family? This can enable parent access.`
      : `Make ${name} the primary guardian for all children in this family?`;
    if (!window.confirm(prompt)) return;
    try {
      setSelectedFamily(await updateFamily(selectedFamily.id, verify
        ? { verifiedGuardian: { id: guardian.id, updatedAt: guardian.updatedAt } }
        : { primaryGuardianId: guardian.id }));
    } catch (error) {
      alert(error instanceof Error ? error.message : 'Failed to update guardian');
    }
  };

  const handleAddStudentToFamily = async (studentData: Omit<Student, 'id' | 'createdAt'>) => {
    try {
      setStudentFormErrors([]);
      await addStudent(studentData);
      await mutate();
      setIsAddStudentOpen(false);
      if (requestedFamilyId) closeRecord('families');
      else setSelectedFamily(null);
    } catch (error) {
      if (error instanceof Error) {
        try {
          const errorData = JSON.parse(error.message);
          if (errorData.details && Array.isArray(errorData.details)) {
            setStudentFormErrors(errorData.details);
            return;
          }
        } catch {
          // Fall through to alert.
        }
        setStudentFormErrors([error.message]);
        return;
      }
      setStudentFormErrors(['Failed to add student']);
    }
  };

  const handleDelete = async (family: Family) => {
    if (!window.confirm(`Delete ${family.displayName}? This will also remove its guardian records.`)) return;
    try {
      await deleteFamily(family.id);
      if (selectedFamily?.id === family.id) setSelectedFamily(null);
    } catch (error) {
      alert(error instanceof Error ? error.message : 'Failed to delete family');
    }
  };

  const handleDeleteEmptyFamilies = async () => {
    if (!window.confirm(`Delete up to ${emptyFamilies} empty families in this list? Financial records will be kept. This cannot be undone.`)) return;

    try {
      const result = await deleteEmptyFamilies(emptyFamilyIds);
      if (result.deletedFamilies !== emptyFamilies) alert('Some records have linked data and were kept.');
      setSelectedFamily(null);
    } catch (error) {
      alert(error instanceof Error ? error.message : 'Failed to delete empty families');
    }
  };

  const handleMoveStudent = async (studentId: string) => {
    const destinationFamilyId = moveSelections[studentId];
    if (!destinationFamilyId || !selectedFamily) return;
    if (!window.confirm('Move this learner and change which family can access their records?')) return;

    try {
      await moveStudentToFamily(studentId, destinationFamilyId, selectedFamily.id);
      await mutate();
      setSelectedFamily((family) =>
        family
          ? {
              ...family,
              students: family.students?.filter((student) => student.id !== studentId),
            }
          : family
      );
    } catch (error) {
      alert(error instanceof Error ? error.message : 'Failed to move student');
    }
  };

  const handleMerge = async () => {
    if (!selectedFamily || !mergeSourceId) return;

    try {
      const merged = await mergeFamily(selectedFamily.id, mergeSourceId);
      setSelectedFamily(merged);
      setMergeSourceId('');
    } catch (error) {
      alert(error instanceof Error ? error.message : 'Failed to merge families');
    }
  };

  if (!isLoaded && families.length === 0 && !search.trim()) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center rounded-2xl border border-slate-200 bg-white">
        <div className="text-center">
          <div className="mx-auto mb-4 h-12 w-12 animate-spin rounded-full border-b-2 border-blue-600" />
          <p className="text-sm text-slate-600">Loading families...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
        <MetricCard icon={<FiHome />} label="Total Families" value={families.length} tone="blue" />
        <MetricCard icon={<FiUsers />} label="Active Guardians" value={activeGuardians} tone="emerald" />
        <MetricCard icon={<FiUsers />} label="Linked Students" value={linkedStudents} tone="amber" />
        <MetricCard icon={<FiAlertCircle />} label="Needs Review" value={reviewIds.size} tone="rose" />
      </div>

      <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-4 border-b border-slate-100 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="text-base font-bold text-slate-950">Family Directory</h2>
            <p className="mt-1 text-sm text-slate-500">Manage households, guardians, sibling groups, and contact routing.</p>
          </div>
          <div className="flex flex-col gap-3 sm:flex-row">
            <div className="flex min-w-0 items-center rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-slate-500 shadow-sm sm:w-80">
              <FiSearch className="mr-3 h-5 w-5 text-slate-400" />
              <input
                type="text"
                placeholder="Search families, guardians, students..."
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                className="w-full bg-transparent text-sm outline-none placeholder:text-slate-400"
              />
              {(isSearchPending || isLoading) && search.trim() && (
                <span className="ml-3 h-2 w-2 shrink-0 animate-pulse rounded-full bg-blue-500" aria-label="Searching" />
              )}
            </div>
            {canCreate && (
              <button
                type="button"
                onClick={() => { setNewWhatsApp(whatsappDraft()); setIsCreateOpen(true); }}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-blue-700"
              >
                <FiPlus className="h-4 w-4" />
                Add Family
              </button>
            )}
            {canDelete && emptyFamilies > 0 && (
              <button
                type="button"
                onClick={handleDeleteEmptyFamilies}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-rose-700"
              >
                <FiTrash2 className="h-4 w-4" />
                Delete empty families
              </button>
            )}
          </div>
        </div>

        <div className="overflow-x-auto p-5">
          <table className="w-full min-w-[1040px] table-fixed text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-bold uppercase tracking-wide text-slate-400">
                <th className="w-[20%] px-5 py-4">Family</th>
                <th className="w-[17%] px-5 py-4">Primary Guardian</th>
                <th className="w-[27%] px-5 py-4">Contact</th>
                <th className="w-[10%] px-5 py-4">Children</th>
                <th className="w-[10%] px-5 py-4">Status</th>
                <th className="w-[16%] px-5 py-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {families.map((family) => {
                const primary = getPrimaryGuardian(family);
                const needsReview = reviewIds.has(family.id);
                return (
                  <tr key={family.id} className="transition hover:bg-slate-50">
                    <td className="px-5 py-4 align-middle">
                      <button type="button" onClick={() => showRecord('families', family.id)} className="flex items-center gap-3 text-left">
                        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
                          <FiHome className="h-5 w-5" />
                        </span>
                        <span className="min-w-0">
                          <span className="block font-bold text-slate-950">{family.displayName}</span>
                          <span className="text-xs text-slate-500">
                            {family.guardians.length} guardian{family.guardians.length === 1 ? '' : 's'}
                            {family.isArchived ? ' · archived' : ''}
                          </span>
                        </span>
                      </button>
                    </td>
                    <td className="px-5 py-4 align-middle font-medium text-slate-700">
                      {primary ? formatGuardianName(primary.firstName, primary.lastName) : 'No guardian'}
                    </td>
                    <td className="px-5 py-4 align-middle text-slate-600">
                      <p className="break-words">{primary?.email || 'No email'}</p>
                      <p className="mt-1 text-xs text-slate-500">{guardianPhoneDisplay(primary)}</p>
                    </td>
                    <td className="px-5 py-4 align-middle">
                      <span className="inline-flex min-w-[5.75rem] items-center justify-center whitespace-nowrap rounded-full border border-blue-100 bg-blue-50 px-3 py-1 text-xs font-bold text-blue-700">
                        {family.students?.length || 0} linked
                      </span>
                    </td>
                    <td className="px-5 py-4 align-middle">
                      <span className={`inline-flex whitespace-nowrap rounded-full border px-3 py-1 text-xs font-bold ${
                        family.isArchived
                          ? 'border-slate-200 bg-slate-100 text-slate-600'
                          : needsReview
                          ? 'border-amber-100 bg-amber-50 text-amber-700'
                          : 'border-emerald-100 bg-emerald-50 text-emerald-700'
                      }`}>
                        {family.isArchived ? 'Archived' : needsReview ? 'Needs review' : 'Ready'}
                      </span>
                    </td>
                    <td className="px-5 py-4 align-middle">
                      <div className="flex justify-end gap-2">
                        <Button type="button" variant="outline" size="sm" onClick={() => showRecord('families', family.id)}>
                          View
                        </Button>
                        {canEdit && !family.isArchived && (
                          <Button type="button" variant="outline" size="sm" onClick={() => openEditFamily(family)}>
                            Edit
                          </Button>
                        )}
                        {canDelete && emptyFamilyIds.includes(family.id) && (
                          <Button type="button" variant="danger" size="sm" onClick={() => handleDelete(family)}>
                            Delete
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <Modal isOpen={isCreateOpen} onClose={() => setIsCreateOpen(false)} title="Add Family" size="lg">
        <form onSubmit={handleCreateFamily} className="space-y-4">
          <Input
            label="Family Display Name"
            value={formData.displayName}
            onChange={(event) => setFormData({ ...formData, displayName: event.target.value })}
            placeholder="e.g., Nwkocha Family"
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="Guardian First Name"
              required
              value={formData.firstName}
              onChange={(event) => setFormData({ ...formData, firstName: event.target.value })}
            />
            <Input
              label="Guardian Last Name"
              required
              value={formData.lastName}
              onChange={(event) => setFormData({ ...formData, lastName: event.target.value })}
            />
          </div>
          <Input
            label="Guardian Email"
            type="email"
            value={formData.email}
            onChange={(event) => setFormData({ ...formData, email: event.target.value })}
          />
          <PhoneInput
            label="Guardian Phone"
            required
            value={formData.phone}
            countryCode={formData.phoneCountryCode}
            onCountryCodeChange={(phoneCountryCode) => setFormData({ ...formData, phoneCountryCode })}
            onChange={(phone) => setFormData({ ...formData, phone })}
          />
          <WhatsAppFields value={newWhatsApp} onChange={setNewWhatsApp} contact={formData} />
          <Select
            label="Relationship"
            value={formData.relationship}
            onChange={(event) => setFormData({ ...formData, relationship: event.target.value })}
            options={relationshipOptions}
          />
          <div className="flex gap-3 border-t border-slate-200 pt-4">
            <Button type="submit" className="flex-1">Create Family</Button>
            <Button type="button" variant="outline" className="flex-1" onClick={() => setIsCreateOpen(false)}>Cancel</Button>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={!!selectedFamily}
        onClose={() => {
          if (requestedFamilyId) closeRecord('families');
          else setSelectedFamily(null);
          setIsEditingFamily(false);
        }}
        title={isEditingFamily ? 'Edit Family' : selectedFamily?.displayName || 'Family'}
        size="xl"
      >
        {selectedFamily && (
          isEditingFamily ? (
            <form onSubmit={handleUpdateFamily} className="space-y-4">
              <Input
                aria-label="Family Display Name"
                label="Family Display Name"
                required
                value={editFormData.displayName}
                onChange={(event) => setEditFormData({ ...editFormData, displayName: event.target.value })}
              />
              {editingGuardian && (
                <fieldset className="space-y-4">
                  <legend className="text-sm font-bold text-slate-800">
                    {editingGuardian.isPrimary ? 'Primary guardian' : 'Guardian'} · {formatGuardianName(editingGuardian.firstName, editingGuardian.lastName)}
                  </legend>
                  <p className="text-sm text-slate-600">Changing contact details pauses this guardian’s portal access until an administrator verifies them.</p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Input
                      aria-label="Guardian First Name"
                      label="Guardian First Name"
                      required
                      value={editFormData.firstName}
                      onChange={(event) => setEditFormData({ ...editFormData, firstName: event.target.value })}
                    />
                    <Input
                      aria-label="Guardian Last Name"
                      label="Guardian Last Name"
                      required
                      value={editFormData.lastName}
                      onChange={(event) => setEditFormData({ ...editFormData, lastName: event.target.value })}
                    />
                  </div>
                  <Input
                    aria-label="Guardian Email"
                    label="Guardian Email"
                    type="email"
                    value={editFormData.email}
                    onChange={(event) => setEditFormData({ ...editFormData, email: event.target.value })}
                  />
                  <PhoneInput
                    label="Guardian Phone"
                    required
                    value={editFormData.phone}
                    countryCode={editFormData.phoneCountryCode}
                    onCountryCodeChange={(phoneCountryCode) => setEditFormData({ ...editFormData, phoneCountryCode })}
                    onChange={(phone) => setEditFormData({ ...editFormData, phone })}
                  />
                  <WhatsAppFields value={editWhatsApp} onChange={setEditWhatsApp} contact={editFormData} />
                  <Select
                    label="Relationship"
                    value={editFormData.relationship}
                    onChange={(event) => setEditFormData({ ...editFormData, relationship: event.target.value })}
                    options={relationshipOptions}
                  />
                </fieldset>
              )}
              <div className="flex gap-3 border-t border-slate-200 pt-4">
                <Button type="submit" className="flex-1">
                  <FiSave className="h-4 w-4" />
                  Save Changes
                </Button>
                <Button type="button" variant="outline" className="flex-1" onClick={() => setIsEditingFamily(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          ) : (
            <div className="space-y-6">
              <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-bold text-slate-950">Family actions</p>
                  <p className="mt-1 text-sm text-slate-500">Update guardian details or add a child directly to this family.</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {canEdit && !selectedFamily.isArchived && (
                    <Button type="button" variant="outline" onClick={() => openEditFamily(selectedFamily)}>
                      Edit Family
                    </Button>
                  )}
                  {canCreate && !selectedFamily.isArchived && (
                    <Button
                      type="button"
                      onClick={() => {
                        setStudentFormErrors([]);
                        setIsAddStudentOpen(true);
                      }}
                    >
                      <FiPlus className="h-4 w-4" />
                      Add Student
                    </Button>
                  )}
                </div>
              </div>

              <section>
                <h3 className="mb-3 text-sm font-bold uppercase tracking-wide text-slate-400">Guardians</h3>
                <div className="grid gap-3 md:grid-cols-2">
                  {selectedFamily.guardians.map((guardian) => {
                    const phoneIssue = guardianPhoneError(guardian.phone, guardian.phoneCountryCode);
                    return (
                      <div key={guardian.id} className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="font-bold text-slate-950">{formatGuardianName(guardian.firstName, guardian.lastName)}</p>
                            <p className="mt-1 text-xs font-bold uppercase tracking-wide text-slate-400">{guardian.relationship}</p>
                          </div>
                          {guardian.isPrimary && (
                            <span className="rounded-full bg-blue-600 px-3 py-1 text-xs font-bold text-white">Primary</span>
                          )}
                        </div>
                        <div className="mt-4 space-y-2 text-sm text-slate-600">
                          <p className="flex items-center gap-2"><FiMail className="h-4 w-4" /> {guardian.email || 'No email'}</p>
                          <p className="flex items-center gap-2"><FiPhone className="h-4 w-4" /> {guardianPhoneDisplay(guardian)}</p>
                          {guardian.whatsapp?.number && (
                            <p className="text-xs leading-5">
                              WhatsApp · {guardian.whatsapp.sameAsPhone ? 'Same as phone' : formatPhoneNumberForDisplay(guardian.whatsapp.number, guardian.whatsapp.countryCode || 'NG')}
                              {' · '}{guardian.whatsapp.consentedAt ? 'Consent given' : 'No consent'}
                            </p>
                          )}
                        </div>
                        {phoneIssue && (
                          <p className="mt-2 text-xs font-semibold text-amber-800">Edit this guardian to add a valid phone number before verification or selection as primary.</p>
                        )}
                        {guardian.needsReview && (
                          <p className="mt-3 rounded-xl border border-amber-100 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-700">
                            Pending review · parent access paused
                          </p>
                        )}
                        {!selectedFamily.isArchived && (
                          <div className="mt-3 flex flex-wrap gap-3 text-sm font-semibold text-blue-800">
                            {canEdit && <button type="button" onClick={() => openEditFamily(selectedFamily, guardian)}>Edit guardian</button>}
                            {canReview && !phoneIssue && guardian.isActive && guardian.needsReview && (
                              <button type="button" onClick={() => confirmGuardianAction(guardian, true)}>Verify guardian</button>
                            )}
                            {canReview && !phoneIssue && guardian.isActive && !guardian.needsReview && !guardian.isPrimary && (
                              <button type="button" onClick={() => confirmGuardianAction(guardian, false)}>Make primary</button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>

              <section>
                <h3 className="mb-3 text-sm font-bold uppercase tracking-wide text-slate-400">Linked Students</h3>
                <div className="space-y-2">
                  {(selectedFamily.students || []).map((student) => (
                    <div key={student.id} className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <p className="font-bold text-slate-950">{student.firstName} {student.lastName}</p>
                        <p className="text-sm text-slate-500">{student.email || 'No student email'}</p>
                      </div>
                      {canEdit && !selectedFamily.isArchived && (
                        <div className="flex min-w-0 gap-2 sm:w-80">
                          <select
                            value={moveSelections[student.id] || ''}
                            onChange={(event) => setMoveSelections({ ...moveSelections, [student.id]: event.target.value })}
                            className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-blue-300 focus:ring-4 focus:ring-blue-50"
                          >
                            <option value="">Move to...</option>
                            {familyOptions.map((option) => (
                              <option key={option.value} value={option.value}>{option.label}</option>
                            ))}
                          </select>
                          <Button type="button" variant="outline" size="sm" onClick={() => handleMoveStudent(student.id)}>
                            <FiMove className="h-4 w-4" />
                          </Button>
                        </div>
                      )}
                    </div>
                  ))}
                  {(selectedFamily.students || []).length === 0 && (
                    <p className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-sm text-slate-500">
                      No students linked to this family yet.
                    </p>
                  )}
                </div>
              </section>

              {canMerge && !selectedFamily.isArchived && (
                <section className="rounded-2xl border border-blue-100 bg-blue-50 p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                    <div className="flex-1">
                      <label className="mb-2 block text-sm font-bold text-blue-950">Merge another family into this one</label>
                      <select
                        value={mergeSourceId}
                        onChange={(event) => setMergeSourceId(event.target.value)}
                        className="w-full rounded-xl border border-blue-100 bg-white px-4 py-2.5 text-sm outline-none focus:border-blue-300 focus:ring-4 focus:ring-blue-100"
                      >
                        <option value="">Choose duplicate family...</option>
                        {familyOptions.map((option) => (
                          <option key={option.value} value={option.value}>{option.label}</option>
                        ))}
                      </select>
                    </div>
                    <Button type="button" onClick={handleMerge} disabled={!mergeSourceId}>
                      <FiGitMerge className="h-4 w-4" />
                      Merge
                    </Button>
                  </div>
                </section>
              )}
            </div>
          )
        )}
      </Modal>

      <Modal
        isOpen={isAddStudentOpen}
        onClose={() => setIsAddStudentOpen(false)}
        title={selectedFamily ? `Add Student to ${selectedFamily.displayName}` : 'Add Student'}
        size="lg"
      >
        {selectedFamily && (
          <StudentForm
            onSubmit={handleAddStudentToFamily}
            onCancel={() => setIsAddStudentOpen(false)}
            existingStudents={students}
            apiErrors={studentFormErrors}
            lockedFamilyId={selectedFamily.id}
          />
        )}
      </Modal>
    </div>
  );
}

function MetricCard({ icon, label, value, tone }: { icon: ReactNode; label: string; value: number; tone: 'blue' | 'emerald' | 'amber' | 'rose' }) {
  const tones = {
    blue: 'bg-blue-50 text-blue-600',
    emerald: 'bg-emerald-50 text-emerald-600',
    amber: 'bg-amber-50 text-amber-600',
    rose: 'bg-rose-50 text-rose-600',
  };

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className={`mb-4 flex h-11 w-11 items-center justify-center rounded-2xl ${tones[tone]}`}>
        {icon}
      </div>
      <p className="text-sm font-medium text-slate-500">{label}</p>
      <p className="mt-1 text-3xl font-bold text-slate-950">{value}</p>
    </div>
  );
}

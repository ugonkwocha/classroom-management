'use client';

import { useState } from 'react';
import { Program, ProgramType, Season } from '@/types';
import { Input, Select, Button } from '@/components/ui';
import { useSeasons } from '@/lib/hooks/useSeasons';

interface ProgramFormProps {
  onSubmit: (program: Omit<Program, 'id' | 'createdAt'>) => Promise<void>;
  onCancel?: () => void;
  initialData?: Program;
  isLoading?: boolean;
}

const programTypeOptions = [
  { value: 'WEEKEND_CLUB', label: 'Weekend Club' },
  { value: 'HOLIDAY_CAMP', label: 'Holiday Camp' },
];

const toDateInputValue = (value?: string | Date | null) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString().slice(0, 10);
};

export function ProgramForm({ onSubmit, onCancel, initialData, isLoading = false }: ProgramFormProps) {
  const { seasons, error: seasonsError, isLoading: loadingSeasons, mutate: reloadSeasons } = useSeasons();
  const seasonOptions = seasons.filter((season) => season.isActive || season.code === initialData?.season)
    .map((season) => ({ value: season.code, label: `${season.label}${season.isActive ? '' : ' (inactive)'}` }));
  const [formData, setFormData] = useState({
    name: initialData?.name || '',
    type: (initialData?.type || '') as ProgramType,
    season: (initialData?.season || '') as Season,
    year: initialData?.year || 2025,
    batches: initialData?.batches || 1,
    slots: initialData?.slots || [],
    startDate: toDateInputValue(initialData?.startDate),
    batchStartDates: Array.from({ length: initialData?.batches || 1 }, (_, index) => {
      const batchNumber = index + 1;
      const schedule = initialData?.batchSchedules?.find((item) => item.batchNumber === batchNumber);
      return toDateInputValue(schedule?.startDate);
    }),
    batchEndDates: Array.from({ length: initialData?.batches || 1 }, (_, index) => {
      const batchNumber = index + 1;
      const schedule = initialData?.batchSchedules?.find((item) => item.batchNumber === batchNumber);
      return toDateInputValue(schedule?.endDate);
    }),
    batchPaidCrmTags: Array.from({ length: initialData?.batches || 1 }, (_, index) => {
      const batchNumber = index + 1;
      return initialData?.batchSchedules?.find((item) => item.batchNumber === batchNumber)?.paidCrmTag || '';
    }),
  });

  const [newSlot, setNewSlot] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const newErrors: Record<string, string> = {};

    if (!formData.name.trim()) newErrors.name = 'Program name is required';
    if (!formData.type) newErrors.type = 'Program type is required';
    if (!formData.season) newErrors.season = 'Season is required';
    if (formData.year < 2024) newErrors.year = 'Year must be 2024 or later';
    if (formData.year > 2100) newErrors.year = 'Year must be 2100 or earlier';
    if (!formData.startDate) newErrors.startDate = 'Program start date is required';
    if (formData.batches < 1) newErrors.batches = 'Batches must be at least 1';
    if (formData.batches > 10) newErrors.batches = 'Batches cannot exceed 10';
    if (formData.slots.length === 0) newErrors.slots = 'At least one slot is required';
    if (!initialData) {
      formData.batchStartDates.slice(0, formData.batches).forEach((date, index) => {
        if (!date) newErrors[`batchStartDate-${index + 1}`] = `Batch ${index + 1} start date is required`;
      });
      formData.batchEndDates.slice(0, formData.batches).forEach((date, index) => {
        if (!date) newErrors[`batchEndDate-${index + 1}`] = `Batch ${index + 1} end date is required`;
      });
    }
    formData.batchStartDates.slice(0, formData.batches).forEach((startDate, index) => {
      const endDate = formData.batchEndDates[index];
      if (startDate && endDate && endDate < startDate) {
        newErrors[`batchEndDate-${index + 1}`] = `Batch ${index + 1} end date cannot be before its start date`;
      }
    });

    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      return;
    }

    try {
      await onSubmit({
        name: formData.name,
        type: formData.type,
        season: formData.season,
        year: formData.year,
        batches: Math.floor(formData.batches),
        slots: formData.slots,
        startDate: formData.startDate,
        batchSchedules: formData.batchStartDates
          .slice(0, formData.batches)
          .map((startDate, index) => ({
            batchNumber: index + 1,
            startDate,
            endDate: formData.batchEndDates[index] || null,
            paidCrmTag: formData.batchPaidCrmTags[index]?.trim() || null,
          }))
          .filter((schedule) => Boolean(schedule.startDate)),
      });
    } catch {
      return;
    }

    setFormData({
      name: '',
      type: '' as ProgramType,
      season: '' as Season,
      year: 2025,
      batches: 1,
      slots: [],
      startDate: '',
      batchStartDates: [''],
      batchEndDates: [''],
      batchPaidCrmTags: [''],
    });
    setNewSlot('');
    setErrors({});
  };

  const addSlot = () => {
    if (newSlot.trim()) {
      setFormData({
        ...formData,
        slots: [...formData.slots, newSlot.trim()],
      });
      setNewSlot('');
    }
  };

  const removeSlot = (index: number) => {
    setFormData({
      ...formData,
      slots: formData.slots.filter((_, i) => i !== index),
    });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <Input
        label="Program Name"
        type="text"
        placeholder="e.g., Easter Holiday Code Camp"
        value={formData.name}
        onChange={(e) => setFormData({ ...formData, name: e.target.value })}
        error={errors.name}
      />

      <Select
        label="Program Type"
        options={programTypeOptions}
        value={formData.type}
        onChange={(e) => setFormData({ ...formData, type: e.target.value as ProgramType })}
        error={errors.type}
      />

      <Select
        label="Season"
        options={seasonOptions}
        disabled={loadingSeasons || Boolean(seasonsError)}
        value={formData.season}
        onChange={(e) => setFormData({ ...formData, season: e.target.value as Season })}
        error={errors.season}
      />

      {loadingSeasons && <p role="status" className="text-sm text-slate-500">Loading seasons...</p>}
      {seasonsError && <p role="alert" className="text-sm text-rose-600">Could not load seasons. <button type="button" onClick={() => reloadSeasons()} className="underline">Retry</button></p>}

      <Input
        label="Year"
        type="number"
        min="2024"
        max="2100"
        value={formData.year}
        onChange={(e) => setFormData({ ...formData, year: parseInt(e.target.value) || 2025 })}
        error={errors.year}
      />

      <Input
        label="Fallback Program Start Date"
        type="date"
        value={formData.startDate}
        onChange={(e) => {
          const startDate = e.target.value;
          const batchStartDates = [...formData.batchStartDates];
          if (!batchStartDates[0]) batchStartDates[0] = startDate;
          setFormData({ ...formData, startDate, batchStartDates });
        }}
        error={errors.startDate}
      />
      <p className="-mt-2 text-xs leading-5 text-slate-500">
        Existing programs use this date only when a batch-specific date has not been configured.
      </p>

      <Input
        label="Number of Batches"
        type="number"
        min="1"
        max="10"
        value={formData.batches}
        onChange={(e) => {
          const batches = parseInt(e.target.value) || 1;
          const batchStartDates = Array.from(
            { length: batches },
            (_, index) => formData.batchStartDates[index] || ''
          );
          const batchEndDates = Array.from(
            { length: batches },
            (_, index) => formData.batchEndDates[index] || ''
          );
          const batchPaidCrmTags = Array.from(
            { length: batches },
            (_, index) => formData.batchPaidCrmTags[index] || ''
          );
          setFormData({ ...formData, batches, batchStartDates, batchEndDates, batchPaidCrmTags });
        }}
        error={errors.batches}
      />

      <div className="rounded-xl border border-blue-100 bg-blue-50 p-4">
        <div className="mb-3">
          <p className="text-sm font-bold text-slate-800">Batch Dates</p>
          <p className="mt-1 text-xs leading-5 text-slate-600">
            Start dates control enrollment availability. End dates become the default completion date on certificates.
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {Array.from({ length: formData.batches }, (_, index) => {
            const batchNumber = index + 1;
            return <div key={batchNumber} className="rounded-xl border border-blue-100 bg-white p-3">
              <p className="mb-3 text-sm font-bold text-slate-700">Batch {batchNumber}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Input
                  label="Start Date"
                  type="date"
                  value={formData.batchStartDates[index] || ''}
                  onChange={(event) => {
                    const batchStartDates = [...formData.batchStartDates];
                    batchStartDates[index] = event.target.value;
                    setFormData({ ...formData, batchStartDates });
                  }}
                  error={errors[`batchStartDate-${batchNumber}`]}
                />
                <Input
                  label="End Date"
                  type="date"
                  value={formData.batchEndDates[index] || ''}
                  onChange={(event) => {
                    const batchEndDates = [...formData.batchEndDates];
                    batchEndDates[index] = event.target.value;
                    setFormData({ ...formData, batchEndDates });
                  }}
                  error={errors[`batchEndDate-${batchNumber}`]}
                />
              </div>
              <Input
                label="Paid FluentCRM Tag"
                type="text"
                placeholder={`e.g., Paid ${formData.season || 'Program'} ${formData.year} B${batchNumber}`}
                value={formData.batchPaidCrmTags[index] || ''}
                onChange={(event) => {
                  const batchPaidCrmTags = [...formData.batchPaidCrmTags];
                  batchPaidCrmTags[index] = event.target.value;
                  setFormData({ ...formData, batchPaidCrmTags });
                }}
              />
              <p className="mt-1 text-xs leading-5 text-slate-500">
                Required when staff record a form-free returning-customer payment for this batch.
              </p>
            </div>;
          })}
        </div>
      </div>

      <div className="border-t border-slate-100 pt-4">
        <label className="mb-3 block text-sm font-bold text-slate-700">Time Slots</label>
        <div className="space-y-2">
          <div className="flex gap-2">
            <input
              type="text"
              placeholder="e.g., Morning 9am-11am"
              value={newSlot}
              onChange={(e) => setNewSlot(e.target.value)}
              onKeyPress={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addSlot();
                }
              }}
              className="flex-1 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm text-slate-900 shadow-sm outline-none transition placeholder:text-slate-400 focus:border-blue-300 focus:ring-4 focus:ring-blue-50"
            />
            <Button type="button" variant="secondary" size="sm" onClick={addSlot}>
              Add Slot
            </Button>
          </div>

          {formData.slots.length > 0 && (
            <div className="space-y-2">
              {formData.slots.map((slot, index) => (
                <div
                  key={index}
                  className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 p-3"
                >
                  <span className="text-sm font-medium text-slate-700">{slot}</span>
                  <button
                    type="button"
                    onClick={() => removeSlot(index)}
                    className="text-xs font-bold text-rose-600 hover:text-rose-700"
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          )}
          {errors.slots && <p className="text-sm font-medium text-rose-600">{errors.slots}</p>}
        </div>
      </div>

      <div className="flex gap-3">
        <Button type="submit" variant="primary" className="flex-1" disabled={isLoading || loadingSeasons || Boolean(seasonsError)}>
          {initialData ? 'Update Program' : 'Create Program'}
        </Button>
        {onCancel && (
          <Button type="button" variant="outline" className="flex-1" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}

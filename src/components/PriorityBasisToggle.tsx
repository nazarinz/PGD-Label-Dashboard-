import React from 'react';
import { useControlSystem } from '../context/ControlSystemContext';
import { PriorityDateBasis } from '../types';

interface PriorityBasisToggleProps {
  compact?: boolean;
  fullWidth?: boolean;
  label?: string;
}

export function PriorityBasisToggle({
  compact = false,
  fullWidth = false,
  label = 'Acuan:',
}: PriorityBasisToggleProps) {
  const { priorityDateBasis, setPriorityDateBasis } = useControlSystem();

  const options: Array<{ id: PriorityDateBasis; label: string; title: string }> = [
    { id: 'podd', label: 'PODD', title: 'Gunakan PO Delivery Date (PODD) sebagai acuan prioritas' },
    { id: 'lpd', label: 'LPD', title: 'Gunakan LPD (beralih ke PODD apabila LPD kosong) sebagai acuan prioritas' },
  ];

  return (
    <div className={`flex items-center gap-2 ${fullWidth ? 'w-full justify-between' : ''}`}>
      {label && (
        <span className="font-label text-label-sm text-light-on-surface-variant whitespace-nowrap">
          {label}
        </span>
      )}
      <div
        role="group"
        aria-label="Acuan tanggal prioritas PODD atau LPD"
        className={`inline-flex rounded border border-light-outline-variant p-0.5 bg-light-surface-container-low shrink-0 ${
          fullWidth ? 'flex-1 grid grid-cols-2' : ''
        }`}
      >
        {options.map((opt) => {
          const active = priorityDateBasis === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              title={opt.title}
              aria-pressed={active}
              onClick={() => setPriorityDateBasis(opt.id)}
              className={`${compact ? 'px-2.5 py-1' : 'px-3 py-1.5'} rounded-sm font-label text-label-sm transition-colors whitespace-nowrap ${
                active
                  ? 'bg-brand-teal text-on-brand-teal font-semibold'
                  : 'text-light-on-surface-variant hover:text-light-on-surface'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

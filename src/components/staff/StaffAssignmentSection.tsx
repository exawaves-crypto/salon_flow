import { useMemo, useState } from 'react';
import { Plus, Search, Trash2, Users } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { validateStaffAllocationTotal } from '@/schemas';
import type { StaffAssignmentInput, StaffOption } from '@/types/database';
import { formatINR } from '@/utils/format';

export function StaffAssignmentSection({
  staffOptions,
  loadingStaff,
  assignments,
  onChange,
  netAmount = 0,
  isAdmin = false,
  required = true,
}: {
  staffOptions: StaffOption[];
  loadingStaff?: boolean;
  assignments: StaffAssignmentInput[];
  onChange: (next: StaffAssignmentInput[]) => void;
  netAmount?: number;
  isAdmin?: boolean;
  required?: boolean;
}) {
  const [staffSearch, setStaffSearch] = useState('');

  const filteredOptions = useMemo(() => {
    const selectedIds = new Set(assignments.map((a) => a.staff_id).filter(Boolean));
    const q = staffSearch.trim().toLowerCase();
    if (!q) return staffOptions;
    return staffOptions.filter(
      (s) =>
        selectedIds.has(s.id) ||
        s.full_name.toLowerCase().includes(q) ||
        s.employee_code.toLowerCase().includes(q) ||
        s.designation.toLowerCase().includes(q),
    );
  }, [staffOptions, staffSearch, assignments]);

  const totalPct = assignments.reduce((acc, a) => acc + Number(a.allocation_percentage || 0), 0);
  const allocationError = validateStaffAllocationTotal(assignments);

  const primary = assignments[0] ?? {
    staff_id: '',
    assignment_role: 'PRIMARY' as const,
    allocation_percentage: 100,
  };
  const assisting = assignments.slice(1);

  const setPrimaryStaff = (staffId: string) => {
    if (!staffId) {
      onChange([]);
      return;
    }
    if (assignments.length === 0) {
      onChange([{ staff_id: staffId, assignment_role: 'PRIMARY', allocation_percentage: 100 }]);
      return;
    }
    const next = [...assignments];
    next[0] = { ...next[0], staff_id: staffId, assignment_role: 'PRIMARY' };
    onChange(next);
  };

  const setPrimaryPct = (pct: number) => {
    if (assignments.length === 0) return;
    const next = [...assignments];
    next[0] = { ...next[0], allocation_percentage: pct };
    onChange(next);
  };

  const handleAddAssisting = () => {
    if (!primary.staff_id) return;
    const selectedIds = new Set(assignments.map((a) => a.staff_id));
    const available = staffOptions.find((s) => !selectedIds.has(s.id));
    const newStaffId = available?.id ?? '';

    const countAfter = assignments.length + 1;
    const evenPct = Math.floor((100 / countAfter) * 100) / 100;
    const remainder = Number((100 - evenPct * (countAfter - 1)).toFixed(2));

    const redistributed = assignments.map((item, idx) => ({
      ...item,
      allocation_percentage: idx === 0 ? remainder : evenPct,
    }));
    redistributed.push({
      staff_id: newStaffId,
      assignment_role: 'ASSISTING',
      allocation_percentage: evenPct,
    });
    onChange(redistributed);
  };

  const handleUpdateAssisting = (indexOffset: number, patch: Partial<StaffAssignmentInput>) => {
    const idx = indexOffset + 1;
    const next = [...assignments];
    next[idx] = { ...next[idx], ...patch, assignment_role: 'ASSISTING' };
    onChange(next);
  };

  const handleRemoveAssisting = (indexOffset: number) => {
    const idx = indexOffset + 1;
    const removedPct = Number(assignments[idx]?.allocation_percentage ?? 0);
    const next = assignments.filter((_, i) => i !== idx);
    if (next.length > 0) {
      next[0] = {
        ...next[0],
        allocation_percentage: Number((Number(next[0].allocation_percentage) + removedPct).toFixed(2)),
      };
    }
    onChange(next);
  };

  if (!loadingStaff && staffOptions.length === 0) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-xs text-amber-900 space-y-1.5">
        <p className="font-semibold flex items-center gap-1.5">
          <Users className="h-4 w-4 text-amber-600" />
          No Stylists Currently Clocked In
        </p>
        <p>
          Only active staff who are currently clocked in today (and have not clocked out) can be
          assigned to services. Ask stylists to clock in from their portal, or save without staff
          assignment if applicable.
        </p>
        {isAdmin && (
          <Button asChild size="sm" variant="outline" className="bg-white mt-1">
            <Link to="/admin/staff">Go to Staff Management</Link>
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-primary" />
            <span className="text-sm font-semibold text-slate-900">
              Service Staff Assignment {required ? '*' : '(Optional)'}
            </span>
          </div>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Showing active stylists currently clocked in today
          </p>
        </div>
        {assignments.length > 0 && (
          <Badge variant={allocationError ? 'destructive' : 'success'} className="text-[11px]">
            {Math.abs(totalPct - Math.round(totalPct)) < 0.005
              ? `${Math.round(totalPct)}%`
              : `${totalPct.toFixed(2)}%`}{' '}
            Allocated
          </Badge>
        )}
      </div>

      {/* Quick Staff Search */}
      {staffOptions.length > 4 && (
        <div className="relative">
          <Search aria-hidden="true" className="h-3.5 w-3.5 text-slate-500 absolute left-3 top-3 sm:top-2.5" />
          <Input
            aria-label="Filter staff members"
            value={staffSearch}
            onChange={(e) => setStaffSearch(e.target.value)}
            placeholder="Filter staff by name, employee ID, or role..."
            className="pl-8 bg-white"
          />
        </div>
      )}

      {/* Primary Staff Row */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
        <div className={assisting.length > 0 ? 'sm:col-span-8 space-y-1' : 'sm:col-span-12 space-y-1'}>
          <Label htmlFor="primary-staff-select" className="text-xs">
            Primary Staff Member {required ? '*' : ''}
          </Label>
          <Select
            value={primary.staff_id || 'NONE'}
            onValueChange={(v) => setPrimaryStaff(v === 'NONE' ? '' : v)}
            disabled={loadingStaff}
          >
            <SelectTrigger id="primary-staff-select" className="bg-white">
              <SelectValue placeholder={loadingStaff ? 'Loading active staff...' : 'Select staff member'} />
            </SelectTrigger>
            <SelectContent>
              {!required && <SelectItem value="NONE">Unassigned</SelectItem>}
              {filteredOptions.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.full_name} ({s.employee_code}) &middot; {s.designation}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {assisting.length > 0 && (
          <div className="sm:col-span-4 space-y-1">
            <Label htmlFor="primary-staff-pct" className="text-xs">
              Primary Share (%)
            </Label>
            <div className="flex items-center gap-2">
              <Input
                id="primary-staff-pct"
                type="number"
                inputMode="decimal"
                step="0.01"
                min="1"
                max="100"
                className="bg-white"
                value={primary.allocation_percentage}
                onChange={(e) => setPrimaryPct(Number(e.target.value))}
              />
              {netAmount > 0 && (
                <span className="text-[11px] font-medium text-slate-500 whitespace-nowrap">
                  {formatINR((netAmount * Number(primary.allocation_percentage || 0)) / 100)}
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Quick Split Presets for 2-Stylist Teams */}
      {assisting.length === 1 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-slate-600 font-medium">Quick split:</span>
          {[
            { label: '50 / 50', p: 50, a: 50 },
            { label: '60 / 40', p: 60, a: 40 },
            { label: '70 / 30', p: 70, a: 30 },
          ].map((preset) => (
            <Button
              key={preset.label}
              type="button"
              size="sm"
              variant="outline"
              className="h-7 min-h-0 px-2 text-[11px] bg-white"
              onClick={() =>
                onChange([
                  { ...primary, allocation_percentage: preset.p },
                  { ...assisting[0], allocation_percentage: preset.a },
                ])
              }
            >
              {preset.label}
            </Button>
          ))}
        </div>
      )}

      {/* Assisting Staff Rows */}
      {assisting.map((item, idx) => (
        <div
          key={`assist-${idx}`}
          className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end pt-2 border-t border-slate-200/80"
        >
          <div className="sm:col-span-7 space-y-1">
            <Label htmlFor={`assisting-staff-${idx}`} className="text-xs">
              Assisting Staff #{idx + 1}
            </Label>
            <Select
              value={item.staff_id || ''}
              onValueChange={(v) => handleUpdateAssisting(idx, { staff_id: v })}
            >
              <SelectTrigger id={`assisting-staff-${idx}`} className="bg-white">
                <SelectValue placeholder="Select assisting staff" />
              </SelectTrigger>
              <SelectContent>
                {filteredOptions.map((s) => {
                  const usedElsewhere =
                    s.id === primary.staff_id ||
                    assisting.some((other, oIdx) => oIdx !== idx && other.staff_id === s.id);
                  return (
                    <SelectItem key={s.id} value={s.id} disabled={usedElsewhere}>
                      {s.full_name} ({s.employee_code}) &middot; {s.designation}
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          </div>

          <div className="sm:col-span-4 space-y-1">
            <Label htmlFor={`assisting-pct-${idx}`} className="text-xs">
              Share (%)
            </Label>
            <div className="flex items-center gap-2">
              <Input
                id={`assisting-pct-${idx}`}
                type="number"
                inputMode="decimal"
                step="0.01"
                min="1"
                max="100"
                className="bg-white"
                value={item.allocation_percentage}
                onChange={(e) =>
                  handleUpdateAssisting(idx, { allocation_percentage: Number(e.target.value) })
                }
              />
              {netAmount > 0 && (
                <span className="text-[11px] font-medium text-slate-500 whitespace-nowrap">
                  {formatINR((netAmount * Number(item.allocation_percentage || 0)) / 100)}
                </span>
              )}
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label={`Remove assisting staff #${idx + 1}`}
                className="sm:hidden shrink-0 text-rose-600 hover:bg-rose-50"
                onClick={() => handleRemoveAssisting(idx)}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          </div>

          <div className="hidden sm:flex sm:col-span-1 justify-end">
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label={`Remove assisting staff #${idx + 1}`}
              className="text-rose-600 hover:bg-rose-50"
              onClick={() => handleRemoveAssisting(idx)}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        </div>
      ))}

      {primary.staff_id && staffOptions.length > assignments.length && (
        <div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="bg-white text-xs"
            onClick={handleAddAssisting}
          >
            <Plus className="h-3.5 w-3.5" />
            Add Assisting Staff (Split Revenue)
          </Button>
        </div>
      )}

      {allocationError && <p className="text-xs font-medium text-rose-600">{allocationError}</p>}
    </div>
  );
}

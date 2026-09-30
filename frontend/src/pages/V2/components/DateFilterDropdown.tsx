import { useState, useRef, useEffect, useMemo } from 'react';
import { Calendar, ChevronDown, X, RotateCcw, Check } from 'lucide-react';
import { format, parseISO, subDays, startOfMonth } from 'date-fns';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export type DateFilterMode = 'between' | 'after' | 'before';

export interface DateFilterValue {
  mode: DateFilterMode;
  startDate?: string; // YYYY-MM-DD
  endDate?: string;   // YYYY-MM-DD
}

export interface DateFilterDropdownProps {
  value?: DateFilterValue | null;
  onChange?: (val: DateFilterValue | null) => void;
  className?: string;
  align?: 'start' | 'end';
}

/**
 * Converts a DateFilterValue to ISO date strings for API query parameters.
 * Normalizes start to 00:00:00 and end to 23:59:59.999 local time.
 */
export const dateFilterToIsoRange = (
  filter: DateFilterValue | null | undefined
): { startDate?: string; endDate?: string } => {
  if (!filter) return {};

  const { mode, startDate, endDate } = filter;

  try {
    if (mode === 'between') {
      return {
        startDate: startDate ? new Date(`${startDate}T00:00:00.000`).toISOString() : undefined,
        endDate: endDate ? new Date(`${endDate}T23:59:59.999`).toISOString() : undefined,
      };
    }

    if (mode === 'after') {
      return {
        startDate: startDate ? new Date(`${startDate}T00:00:00.000`).toISOString() : undefined,
        endDate: undefined,
      };
    }

    if (mode === 'before') {
      return {
        startDate: undefined,
        endDate: endDate ? new Date(`${endDate}T23:59:59.999`).toISOString() : undefined,
      };
    }
  } catch (err) {
    console.error('Error converting date filter to ISO range:', err);
  }

  return {};
};

/**
 * Returns a human-readable display string for the active filter value.
 */
export const getDateFilterDisplayLabel = (filter: DateFilterValue | null | undefined): string => {
  if (!filter) return 'Date';

  const { mode, startDate, endDate } = filter;

  try {
    if (mode === 'between' && startDate && endDate) {
      const s = parseISO(startDate);
      const e = parseISO(endDate);
      const sameYear = s.getFullYear() === e.getFullYear();
      if (sameYear) {
        return `${format(s, 'MMM d')} - ${format(e, 'MMM d')}`;
      }
      return `${format(s, 'MMM d, yyyy')} - ${format(e, 'MMM d, yyyy')}`;
    }

    if (mode === 'between' && startDate) {
      return `From ${format(parseISO(startDate), 'MMM d, yyyy')}`;
    }

    if (mode === 'between' && endDate) {
      return `Until ${format(parseISO(endDate), 'MMM d, yyyy')}`;
    }

    if (mode === 'after' && startDate) {
      return `After ${format(parseISO(startDate), 'MMM d, yyyy')}`;
    }

    if (mode === 'before' && endDate) {
      return `Before ${format(parseISO(endDate), 'MMM d, yyyy')}`;
    }
  } catch {
    return 'Date';
  }

  return 'Date';
};

export const isDateFilterActive = (filter: DateFilterValue | null | undefined): boolean => {
  if (!filter) return false;
  if (filter.mode === 'between') return Boolean(filter.startDate || filter.endDate);
  if (filter.mode === 'after') return Boolean(filter.startDate);
  if (filter.mode === 'before') return Boolean(filter.endDate);
  return false;
};

const DateFilterDropdown = ({
  value,
  onChange,
  className,
  align = 'start',
}: DateFilterDropdownProps) => {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  // Draft state while popover is open
  const [draftMode, setDraftMode] = useState<DateFilterMode>(value?.mode || 'between');
  const [draftStart, setDraftStart] = useState<string>(value?.startDate || '');
  const [draftEnd, setDraftEnd] = useState<string>(value?.endDate || '');

  // Synchronize draft when value changes externally or dropdown opens
  useEffect(() => {
    setDraftMode(value?.mode || 'between');
    setDraftStart(value?.startDate || '');
    setDraftEnd(value?.endDate || '');
  }, [value, isOpen]);

  // Click outside listener
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    };

    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('keydown', handleKeyDown);
    }

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  const isActive = isDateFilterActive(value);
  const displayLabel = useMemo(() => getDateFilterDisplayLabel(value), [value]);

  const handleApply = () => {
    if (draftMode === 'between' && !draftStart && !draftEnd) {
      handleClear();
      return;
    }
    if (draftMode === 'after' && !draftStart) {
      handleClear();
      return;
    }
    if (draftMode === 'before' && !draftEnd) {
      handleClear();
      return;
    }

    onChange?.({
      mode: draftMode,
      startDate: draftMode !== 'before' ? (draftStart || undefined) : undefined,
      endDate: draftMode !== 'after' ? (draftEnd || undefined) : undefined,
    });
    setIsOpen(false);
  };

  const handleClear = () => {
    setDraftStart('');
    setDraftEnd('');
    setDraftMode('between');
    onChange?.(null);
    setIsOpen(false);
  };

  const handleQuickPreset = (preset: 'today' | 'yesterday' | 'last7' | 'last30' | 'thisMonth') => {
    const now = new Date();
    let start = '';
    let end = '';

    if (preset === 'today') {
      start = format(now, 'yyyy-MM-dd');
      end = format(now, 'yyyy-MM-dd');
    } else if (preset === 'yesterday') {
      const yesterday = subDays(now, 1);
      start = format(yesterday, 'yyyy-MM-dd');
      end = format(yesterday, 'yyyy-MM-dd');
    } else if (preset === 'last7') {
      start = format(subDays(now, 6), 'yyyy-MM-dd');
      end = format(now, 'yyyy-MM-dd');
    } else if (preset === 'last30') {
      start = format(subDays(now, 29), 'yyyy-MM-dd');
      end = format(now, 'yyyy-MM-dd');
    } else if (preset === 'thisMonth') {
      start = format(startOfMonth(now), 'yyyy-MM-dd');
      end = format(now, 'yyyy-MM-dd');
    }

    setDraftMode('between');
    setDraftStart(start);
    setDraftEnd(end);

    // Apply immediately for presets
    onChange?.({
      mode: 'between',
      startDate: start,
      endDate: end,
    });
    setIsOpen(false);
  };

  const isApplyDisabled = useMemo(() => {
    if (draftMode === 'between') {
      if (!draftStart && !draftEnd) return true;
      if (draftStart && draftEnd && draftStart > draftEnd) return true;
      return false;
    }
    if (draftMode === 'after') {
      return !draftStart;
    }
    if (draftMode === 'before') {
      return !draftEnd;
    }
    return false;
  }, [draftMode, draftStart, draftEnd]);

  return (
    <div className={cn('relative inline-block text-left', className)} ref={containerRef}>
      {/* Trigger Button */}
      <Button
        type="button"
        variant="outline"
        onClick={() => setIsOpen((prev) => !prev)}
        className={cn(
          'gap-1.5 px-3 py-2.5 h-auto text-sm rounded-lg font-normal flex-shrink-0 transition-colors',
          isActive
            ? 'bg-brand-light text-brand border-brand/30 hover:bg-brand-light font-medium shadow-xs'
            : 'text-gray-600 bg-white border-gray-200 hover:bg-gray-50'
        )}
      >
        <Calendar className={cn('h-3.5 w-3.5', isActive ? 'text-brand' : 'text-gray-500')} />
        <span className="truncate max-w-[140px] sm:max-w-[200px]">{displayLabel}</span>

        {isActive ? (
          <span
            role="button"
            tabIndex={0}
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              handleClear();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.stopPropagation();
                handleClear();
              }
            }}
            className="ml-0.5 p-0.5 rounded-full hover:bg-brand/15 text-brand transition-colors cursor-pointer pointer-events-auto [&_svg]:pointer-events-auto"
            title="Clear date filter"
          >
            <X className="h-3 w-3" />
          </span>
        ) : (
          <ChevronDown className="h-3.5 w-3.5 text-gray-400" />
        )}
      </Button>

      {/* Popover Dropdown */}
      {isOpen && (
        <div
          className={cn(
            'absolute z-50 mt-1.5 w-[19rem] sm:w-[22rem] bg-white border border-gray-200 rounded-xl shadow-xl p-4 space-y-3.5 animate-in fade-in-50 zoom-in-95',
            align === 'end' ? 'right-0' : 'left-0'
          )}
        >
          {/* Header & Mode Switcher */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-gray-500">
                Filter by Date
              </span>
              {isActive && (
                <button
                  type="button"
                  onClick={handleClear}
                  className="text-xs text-subtle hover:text-rose-600 transition-colors flex items-center gap-1"
                >
                  <RotateCcw className="h-3 w-3" />
                  Reset
                </button>
              )}
            </div>

            {/* Segmented Mode Selector */}
            <div className="grid grid-cols-3 gap-1 p-1 bg-gray-100/90 rounded-lg text-xs">
              <button
                type="button"
                onClick={() => setDraftMode('between')}
                className={cn(
                  'py-1.5 px-2 rounded-md font-medium transition-all text-center',
                  draftMode === 'between'
                    ? 'bg-white text-gray-900 shadow-xs'
                    : 'text-gray-500 hover:text-gray-800'
                )}
              >
                Between
              </button>
              <button
                type="button"
                onClick={() => setDraftMode('after')}
                className={cn(
                  'py-1.5 px-2 rounded-md font-medium transition-all text-center',
                  draftMode === 'after'
                    ? 'bg-white text-gray-900 shadow-xs'
                    : 'text-gray-500 hover:text-gray-800'
                )}
              >
                After
              </button>
              <button
                type="button"
                onClick={() => setDraftMode('before')}
                className={cn(
                  'py-1.5 px-2 rounded-md font-medium transition-all text-center',
                  draftMode === 'before'
                    ? 'bg-white text-gray-900 shadow-xs'
                    : 'text-gray-500 hover:text-gray-800'
                )}
              >
                Before
              </button>
            </div>
          </div>

          {/* Date Inputs based on mode */}
          <div className="space-y-2.5">
            {draftMode === 'between' && (
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-medium text-gray-600 mb-1">
                    Start Date
                  </label>
                  <input
                    type="date"
                    value={draftStart}
                    max={draftEnd || undefined}
                    onChange={(e) => setDraftStart(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-colors"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-gray-600 mb-1">
                    End Date
                  </label>
                  <input
                    type="date"
                    value={draftEnd}
                    min={draftStart || undefined}
                    onChange={(e) => setDraftEnd(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-colors"
                  />
                </div>
              </div>
            )}

            {draftMode === 'after' && (
              <div>
                <label className="block text-[11px] font-medium text-gray-600 mb-1">
                  On or after date
                </label>
                <input
                  type="date"
                  value={draftStart}
                  onChange={(e) => setDraftStart(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-colors"
                />
              </div>
            )}

            {draftMode === 'before' && (
              <div>
                <label className="block text-[11px] font-medium text-gray-600 mb-1">
                  On or before date
                </label>
                <input
                  type="date"
                  value={draftEnd}
                  onChange={(e) => setDraftEnd(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-colors"
                />
              </div>
            )}

            {draftMode === 'between' && draftStart && draftEnd && draftStart > draftEnd && (
              <p className="text-[11px] text-rose-500">Start date cannot be after end date</p>
            )}
          </div>

          {/* Quick Presets */}
          <div className="space-y-1.5 pt-1 border-t border-gray-100">
            <span className="block text-[11px] font-medium text-gray-400">Quick Presets</span>
            <div className="flex flex-wrap gap-1.5">
              {[
                { id: 'today', label: 'Today' },
                { id: 'yesterday', label: 'Yesterday' },
                { id: 'last7', label: 'Last 7 Days' },
                { id: 'last30', label: 'Last 30 Days' },
                { id: 'thisMonth', label: 'This Month' },
              ].map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleQuickPreset(preset.id as any)}
                  className="px-2 py-1 text-[11px] font-medium text-gray-600 bg-gray-50 border border-gray-200/80 rounded-md hover:bg-gray-100 hover:text-gray-900 transition-colors"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {/* Footer Actions */}
          <div className="flex items-center justify-between pt-2 border-t border-gray-100">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setIsOpen(false)}
              className="text-xs text-gray-500 hover:text-gray-800 h-8 px-2.5"
            >
              Cancel
            </Button>

            <Button
              type="button"
              size="sm"
              disabled={isApplyDisabled}
              onClick={handleApply}
              className="text-xs bg-brand hover:bg-brand-hover text-white gap-1 h-8 px-3 rounded-lg shadow-xs"
            >
              <Check className="h-3.5 w-3.5" />
              Apply
            </Button>
          </div>
        </div>
      )}
    </div>
  );
};

export default DateFilterDropdown;

import React, { useMemo } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/core-ui/components/atoms/ui/popover';
import { Button } from '@/core-ui/components/atoms/ui/button';
import { Checkbox } from '@/core-ui/components/atoms/ui/checkbox';
import { ScrollArea } from '@/core-ui/components/atoms/ui/scroll-area';
import { ChevronDown, Layers } from 'lucide-react';
import { cn } from '@/core-ui/utils/utils';

export type EpicOption = { id: string; name: string };

type Props = {
  epics: EpicOption[];
  storiesByEpic: Record<string, unknown[] | undefined>;
  unmappedCount: number;
  selectedEpicIds: Set<string>;
  onSelectionChange: (next: Set<string>) => void;
  className?: string;
};

export function EpicMultiSelectDropdown({
  epics,
  storiesByEpic,
  unmappedCount,
  selectedEpicIds,
  onSelectionChange,
  className,
}: Props) {
  const [open, setOpen] = React.useState(false);

  const allIds = useMemo(() => {
    const ids = epics.map((e) => e.id);
    if (unmappedCount > 0) ids.push('unmapped');
    return ids;
  }, [epics, unmappedCount]);

  const allSelected = allIds.length > 0 && allIds.every((id) => selectedEpicIds.has(id));
  const someSelected = allIds.some((id) => selectedEpicIds.has(id));

  const toggle = (id: string) => {
    const next = new Set(selectedEpicIds);
    if (next.has(id)) {
      next.delete(id);
      if (next.size === 0 && epics[0]) next.add(epics[0].id);
    } else {
      next.add(id);
    }
    onSelectionChange(next);
  };

  const selectAllToggle = () => {
    if (allSelected) {
      onSelectionChange(new Set(epics[0] ? [epics[0].id] : []));
    } else {
      onSelectionChange(new Set(allIds));
    }
  };

  const summaryLabel = () => {
    const n = selectedEpicIds.size;
    if (n === 0) return 'Select epics';
    if (n === 1) {
      const id = selectedEpicIds.values().next().value;
      if (id === 'unmapped') return `Unmapped (${unmappedCount})`;
      const ep = epics.find((e) => e.id === id);
      return ep?.name ?? '1 epic';
    }
    return `${n} epics selected`;
  };

  const selectAllChecked: boolean | 'indeterminate' =
    allSelected ? true : someSelected ? 'indeterminate' : false;

  const roundCheckbox = 'rounded-full h-4 w-4';

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          className={cn('justify-between min-w-[260px] max-w-full sm:max-w-md font-normal', className)}
          data-testid="button-epic-multiselect"
        >
          <span className="flex items-center gap-2 min-w-0">
            <Layers className="w-4 h-4 shrink-0 opacity-70" />
            <span className="truncate text-left">{summaryLabel()}</span>
          </span>
          <ChevronDown className="w-4 h-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-0" align="start">
        <div className="p-2 border-b border-border">
          <label className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm hover:bg-muted/50">
            <Checkbox
              checked={selectAllChecked}
              onCheckedChange={() => selectAllToggle()}
              className={roundCheckbox}
              aria-label="Select all epics"
            />
            <span className="font-medium">Select all</span>
          </label>
        </div>
        <ScrollArea className="max-h-64">
          <div className="p-2 space-y-1">
            {epics.map((epic) => {
              const count = storiesByEpic[epic.id]?.length ?? 0;
              const checked = selectedEpicIds.has(epic.id);
              return (
                <label
                  key={epic.id}
                  className="flex items-center gap-2 rounded-md px-2 py-2 text-sm hover:bg-muted/50 cursor-pointer"
                >
                  <Checkbox
                    checked={checked}
                    onCheckedChange={() => toggle(epic.id)}
                    className={roundCheckbox}
                    aria-label={epic.name}
                  />
                  <span className="flex-1 truncate">{epic.name}</span>
                  {count > 0 && (
                    <span className="text-xs text-muted-foreground font-mono tabular-nums">{count}</span>
                  )}
                </label>
              );
            })}
            {unmappedCount > 0 && (
              <label className="flex items-center gap-2 rounded-md px-2 py-2 text-sm hover:bg-muted/50 cursor-pointer text-yellow-500/90">
                <Checkbox
                  checked={selectedEpicIds.has('unmapped')}
                  onCheckedChange={() => toggle('unmapped')}
                  className={cn(
                    roundCheckbox,
                    'border-yellow-500/40 data-[state=checked]:bg-yellow-500 data-[state=checked]:border-yellow-500 data-[state=checked]:text-yellow-950'
                  )}
                  aria-label="Unmapped stories"
                />
                <span className="flex-1">Unmapped</span>
                <span className="text-xs font-mono tabular-nums">{unmappedCount}</span>
              </label>
            )}
          </div>
        </ScrollArea>
      </PopoverContent>
    </Popover>
  );
}

/** Stories from all selected epics, in epic list order then story order. */
export function storiesForEpicSelection<T extends { epicId?: string }>(
  epics: EpicOption[],
  storiesByEpic: Record<string, T[] | undefined>,
  selectedEpicIds: Set<string>
): T[] {
  const out: T[] = [];
  for (const epic of epics) {
    if (selectedEpicIds.has(epic.id)) {
      out.push(...(storiesByEpic[epic.id] || []));
    }
  }
  if (selectedEpicIds.has('unmapped')) {
    out.push(...(storiesByEpic['unmapped'] || []));
  }
  return out;
}

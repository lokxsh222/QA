import { Button } from '@/core-ui/components/atoms/ui/button';
import type { ScopeCreepFilter } from '@/core-ui/utils/scopeCreepUtils';

type Props = {
  value: ScopeCreepFilter;
  onChange: (value: ScopeCreepFilter) => void;
  newCount: number;
  existingCount: number;
  className?: string;
};

export function ScopeCreepFilterTabs({ value, onChange, newCount, existingCount, className }: Props) {
  const tabs: { id: ScopeCreepFilter; label: string }[] = [
    { id: 'new', label: `New (${newCount})` },
    { id: 'all', label: `All (${newCount + existingCount})` },
    { id: 'existing', label: `Existing (${existingCount})` },
  ];

  return (
    <div className={`flex flex-wrap gap-2 ${className ?? ''}`}>
      {tabs.map((tab) => (
        <Button
          key={tab.id}
          type="button"
          size="sm"
          variant={value === tab.id ? 'default' : 'outline'}
          onClick={() => onChange(tab.id)}
        >
          {tab.label}
        </Button>
      ))}
    </div>
  );
}

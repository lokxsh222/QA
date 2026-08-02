import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import { cn } from '@/core-ui/utils/utils';

interface HoverActionProps {
  onClick: () => void;
}

export function HoverAction({ onClick }: HoverActionProps) {
  const [expanded, setExpanded] = useState(false);

  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex items-center gap-2 h-9 rounded-full bg-primary text-primary-foreground overflow-hidden transition-all duration-200 ease-out shrink-0',
        expanded ? 'w-[220px] pl-3 pr-4 justify-start shadow-lg' : 'w-9 justify-center p-0'
      )}
      onMouseEnter={() => setExpanded(true)}
      onMouseLeave={() => setExpanded(false)}
      aria-label="Start a new project"
    >
      {expanded && <span className="text-sm font-semibold whitespace-nowrap">Start a new project</span>}
      <Plus size={18} className="flex-shrink-0" />
    </button>
  );
}

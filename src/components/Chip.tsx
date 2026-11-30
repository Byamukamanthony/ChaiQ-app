import { cn } from '../lib/utils';

interface ChipProps {
  children: string;
  active?: boolean;
  onClick?: () => void;
}

export default function Chip({ children, active = false, onClick }: ChipProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'min-h-[36px] px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors border whitespace-nowrap shrink-0 cursor-pointer',
        active
          ? 'bg-primary border-primary text-white'
          : 'bg-surface border-border text-text-secondary hover:bg-surface-muted'
      )}
    >
      {children}
    </button>
  );
}

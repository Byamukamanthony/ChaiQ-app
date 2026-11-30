interface LoaderProps {
  variant?: 'scanning' | 'app';
  label?: string;
}

export default function Loader({ variant = 'scanning', label }: LoaderProps) {
  if (variant === 'app') {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-8">
        <div className="w-9 h-9 rounded-full border-2 border-border border-t-primary animate-spin" />
        <p className="text-xs font-semibold text-muted">
          {label || 'Loading ChaiQ'}
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center justify-center gap-4 py-8">
      <div className="w-12 h-12 rounded-full border-3 border-accent border-t-primary animate-spin" />
      <div className="text-center space-y-1">
        <p className="text-sm font-bold text-text-primary">
          {label || 'Analyzing Leaf Structure...'}
        </p>
        <p className="text-xs text-muted">
          Checking tea foliage for diseases and nutrient stress
        </p>
      </div>
    </div>
  );
}

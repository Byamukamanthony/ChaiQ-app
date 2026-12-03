import React from 'react';
import { cn } from '../lib/utils';

interface BadgeProps {
  children: React.ReactNode;
  variant?: 'low' | 'medium' | 'high' | 'success' | 'warning' | 'danger' | 'info' | 'neutral';
  className?: string;
}

export default function Badge({ children, variant = 'neutral', className }: BadgeProps) {
  const variants: Record<NonNullable<BadgeProps['variant']>, string> = {
    low: 'bg-lime/35 text-[#111312] dark:bg-lime/20 dark:text-lime',
    medium: 'bg-amber-500/15 text-amber-800 dark:text-amber-300',
    high: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
    success: 'bg-lime/35 text-[#111312] dark:bg-lime/20 dark:text-lime',
    warning: 'bg-amber-500/15 text-amber-800 dark:text-amber-300',
    danger: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
    info: 'bg-surface-muted text-text-secondary',
    neutral: 'bg-surface-muted text-text-secondary',
  };

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 px-2.5 py-0.5 text-[11px] font-semibold rounded-full whitespace-nowrap shrink-0',
        variants[variant] || variants.neutral,
        className
      )}
    >
      {children}
    </span>
  );
}

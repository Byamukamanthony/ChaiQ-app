import React, { ButtonHTMLAttributes, ReactNode } from 'react';
import { cn } from '../lib/utils';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  children: ReactNode;
  variant?: 'primary' | 'lime' | 'dark' | 'secondary' | 'outline' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  fullWidth?: boolean;
  className?: string;
}

const Button = React.memo(
  ({
    children,
    variant = 'primary',
    size = 'md',
    fullWidth = false,
    className,
    type = 'button',
    ...props
  }: ButtonProps) => {
    const variants = {
      primary:
        'bg-[#111312] text-white hover:bg-[#232624] dark:bg-lime dark:text-[#111312] dark:hover:bg-lime-hover active:scale-[0.98]',
      lime:
        'bg-lime text-[#111312] hover:bg-lime-hover active:scale-[0.98]',
      dark:
        'bg-[#111312] text-white hover:bg-[#232624] dark:bg-white dark:text-[#111312] dark:hover:bg-white/90 active:scale-[0.98]',
      secondary:
        'bg-surface-muted text-text-primary hover:bg-border/70 active:scale-[0.98]',
      outline:
        'bg-surface border border-border text-text-primary hover:bg-surface-muted active:scale-[0.98]',
      ghost:
        'text-text-secondary hover:bg-surface-muted active:scale-[0.98]',
      danger:
        'bg-danger/10 text-danger hover:bg-danger/15 active:scale-[0.98]',
    };

    const sizes = {
      sm: 'min-h-[38px] px-4 py-2 text-xs font-semibold rounded-full',
      md: 'min-h-[44px] px-5 py-2.5 text-sm font-semibold rounded-full',
      lg: 'min-h-[50px] px-6 py-3 text-sm font-bold rounded-full',
    };

    return (
      <button
        type={type}
        className={cn(
          'inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lime/70 disabled:opacity-50 disabled:pointer-events-none cursor-pointer',
          variants[variant],
          sizes[size],
          fullWidth && 'w-full',
          className
        )}
        {...props}
      >
        {children}
      </button>
    );
  }
);

Button.displayName = 'Button';

export default Button;

import React, { ReactNode } from 'react';
import { cn } from '../lib/utils';

interface CardProps {
  children: ReactNode;
  className?: string;
  onClick?: () => void;
}

const Card = React.memo(({ children, className, onClick }: CardProps) => {
  return (
    <div
      onClick={onClick}
      className={cn(
        'bg-surface rounded-[24px] p-5 transition-all duration-150',
        onClick && 'cursor-pointer hover:bg-surface-muted/80 active:scale-[0.99]',
        className
      )}
    >
      {children}
    </div>
  );
});

Card.displayName = 'Card';

export default Card;

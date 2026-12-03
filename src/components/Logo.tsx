import { useState } from 'react';
import { Leaf } from 'lucide-react';
import { cn } from '../lib/utils';

const LOGO_URL = '/assets/aistudio/Gemini_Generated_Image_fz45sxfz45sxfz45__1__272385d7.png';

interface LogoProps {
  className?: string;
  size?: 'sm' | 'md' | 'lg';
  showText?: boolean;
  showSubtitle?: boolean;
}

export default function Logo({
  className,
  size = 'md',
  showText = false,
  showSubtitle = false,
}: LogoProps) {
  const [imgError, setImgError] = useState(false);

  const boxSizes = {
    sm: 'w-9 h-9 rounded-xl p-1',
    md: 'w-11 h-11 rounded-xl p-1',
    lg: 'w-14 h-14 rounded-2xl p-1.5',
  };

  const iconSizes = {
    sm: 18,
    md: 22,
    lg: 28,
  };

  return (
    <div className={cn('inline-flex items-center gap-2.5 shrink-0', className)}>
      <div
        className={cn(
          'rounded-full bg-lime/25 dark:bg-white/10 flex items-center justify-center shrink-0 overflow-hidden',
          boxSizes[size]
        )}
      >
        {!imgError ? (
          <img
            src={LOGO_URL}
            alt="ChaiQ logo"
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
            className="w-full h-full object-contain"
          />
        ) : (
          <Leaf size={iconSizes[size]} className="text-primary" strokeWidth={2.2} />
        )}
      </div>
      {showText && (
        <div className="flex flex-col leading-tight">
          <span className="text-lg font-extrabold tracking-tight text-text-primary whitespace-nowrap shrink-0">
            ChaiQ
          </span>
          {showSubtitle && (
            <span className="text-[11px] font-medium text-muted whitespace-nowrap">
              Agricultural Intelligence
            </span>
          )}
        </div>
      )}
    </div>
  );
}

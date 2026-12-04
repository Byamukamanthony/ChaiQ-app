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

  const iconSizes = {
    sm: 'w-8 h-8',
    md: 'w-10 h-10',
    lg: 'w-14 h-14',
  };

  const fallbackSizes = {
    sm: 20,
    md: 24,
    lg: 32,
  };

  return (
    <div className={cn('inline-flex items-center gap-2.5 shrink-0', className)}>
      {!imgError ? (
        <img
          src={LOGO_URL}
          alt="ChaiQ logo"
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className={cn('object-contain shrink-0', iconSizes[size])}
        />
      ) : (
        <Leaf size={fallbackSizes[size]} className="text-primary shrink-0" strokeWidth={2.2} />
      )}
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

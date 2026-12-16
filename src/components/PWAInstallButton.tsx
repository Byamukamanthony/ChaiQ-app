import React, { useState } from 'react';
import { Download, Share, X, ChevronRight } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import Button from './Button';

interface PWAInstallButtonProps {
  variant?: 'compact' | 'row';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ variant = 'compact' }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (!isInstallable && !isIOS) {
    return null;
  }

  const handleClick = () => {
    if (isInstallable) {
      void install();
    } else if (isIOS) {
      setShowIOSGuide(true);
    }
  };

  return (
    <>
      {variant === 'row' ? (
        <button
          type="button"
          onClick={handleClick}
          className="w-full p-4 min-h-[60px] flex items-center justify-between hover:bg-surface-muted/60 text-left cursor-pointer transition-colors"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-10 h-10 rounded-full bg-lime text-[#111312] flex items-center justify-center shrink-0">
              <Download size={18} />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-text-primary">Install ChaiQ App</p>
              <p className="text-xs text-muted truncate">
                {isInstallable
                  ? 'Add ChaiQ to your home screen for offline access'
                  : 'Add ChaiQ to your iPhone or iPad home screen'}
              </p>
            </div>
          </div>
          <ChevronRight size={18} className="text-muted shrink-0" />
        </button>
      ) : (
        <Button size="sm" variant="outline" onClick={handleClick}>
          <Download size={14} />
          <span>{isInstallable ? 'Install App' : 'Install'}</span>
        </Button>
      )}

      {showIOSGuide && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-black/55 backdrop-blur-[2px]">
          <div className="w-full max-w-sm rounded-t-3xl sm:rounded-2xl bg-surface border border-border p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <img
                  src="/apple-touch-icon.png"
                  alt="ChaiQ app icon"
                  className="w-11 h-11 rounded-xl border border-border object-cover shrink-0"
                />
                <div>
                  <h3 className="text-base font-bold text-text-primary">Install ChaiQ</h3>
                  <p className="text-xs text-muted">iPhone &amp; iPad Safari</p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close install instructions"
                onClick={() => setShowIOSGuide(false)}
                className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-muted hover:bg-surface-muted cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>
            <ol className="text-sm text-text-secondary space-y-2.5 leading-relaxed">
              <li className="flex items-start gap-2">
                <span className="font-bold text-text-primary">1.</span>
                <span>
                  Tap the <strong className="inline-flex items-center gap-1 text-text-primary"><Share size={14} /> Share</strong> button in the Safari toolbar.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="font-bold text-text-primary">2.</span>
                <span>
                  Scroll down and tap <strong className="text-text-primary">Add to Home Screen</strong>.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="font-bold text-text-primary">3.</span>
                <span>
                  Tap <strong className="text-text-primary">Add</strong> to install ChaiQ with the leaf icon.
                </span>
              </li>
            </ol>
            <Button fullWidth onClick={() => setShowIOSGuide(false)}>
              Done
            </Button>
          </div>
        </div>
      )}
    </>
  );
};

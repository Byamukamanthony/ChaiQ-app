import React, { useState } from 'react';
import { Camera, Languages, CloudRain, ClipboardCheck, ArrowRight, CheckCircle2, X } from 'lucide-react';
import Button from './Button';
import Logo from './Logo';

interface OnboardingStep {
  title: string;
  description: string;
  icon: React.ReactNode;
}

const steps: OnboardingStep[] = [
  {
    title: 'Welcome to ChaiQ Uganda',
    description:
      'Tea agricultural intelligence built for Ugandan growers, cooperatives, and field extension officers.',
    icon: <Logo size="lg" />,
  },
  {
    title: 'Offline-Ready Leaf Scan',
    description:
      'Capture and analyze tea leaves even with poor field connectivity. Observations automatically sync when back online.',
    icon: (
      <div className="w-16 h-16 rounded-2xl bg-accent text-primary flex items-center justify-center">
        <Camera size={32} />
      </div>
    ),
  },
  {
    title: 'Follow-ups & Analytics',
    description:
      'Track disease severity trends, soil health, and treatment outcomes across your tea plots and district.',
    icon: (
      <div className="w-16 h-16 rounded-2xl bg-accent text-primary flex items-center justify-center">
        <ClipboardCheck size={32} />
      </div>
    ),
  },
  {
    title: 'Voice Guidance & Microclimate',
    description:
      'Listen to treatment guidance in English, Luganda, Runyankore, or Swahili and check district weather alerts.',
    icon: (
      <div className="w-16 h-16 rounded-2xl bg-accent text-primary flex items-center justify-center gap-1">
        <Languages size={24} />
        <CloudRain size={24} />
      </div>
    ),
  },
];

interface OnboardingProps {
  onComplete: () => void;
}

const Onboarding: React.FC<OnboardingProps> = ({ onComplete }) => {
  const [currentStep, setCurrentStep] = useState(0);

  const nextStep = () => {
    if (currentStep < steps.length - 1) {
      setCurrentStep(currentStep + 1);
    } else {
      onComplete();
    }
  };

  return (
    <div className="fixed inset-0 z-[100] bg-background flex items-center justify-center p-6">
      <div className="w-full max-w-md bg-surface border border-border rounded-2xl p-6 sm:p-8 shadow-sm space-y-8">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-muted tabular-nums">
            Step {currentStep + 1} of {steps.length}
          </span>
          <button
            type="button"
            onClick={onComplete}
            className="min-h-[36px] px-2.5 text-xs font-semibold text-muted hover:text-text-primary inline-flex items-center gap-1 cursor-pointer"
          >
            <span>Skip</span>
            <X size={15} />
          </button>
        </div>

        <div className="py-6 flex flex-col items-center text-center space-y-5">
          {steps[currentStep].icon}
          <div className="space-y-2.5">
            <h2 className="text-2xl font-bold text-text-primary tracking-tight">
              {steps[currentStep].title}
            </h2>
            <p className="text-sm text-text-secondary leading-relaxed max-w-sm">
              {steps[currentStep].description}
            </p>
          </div>
        </div>

        <div className="flex items-center justify-center gap-2">
          {steps.map((_, idx) => (
            <button
              key={idx}
              type="button"
              aria-label={`Go to step ${idx + 1}`}
              onClick={() => setCurrentStep(idx)}
              className={`h-2 rounded-full transition-all cursor-pointer ${
                idx === currentStep ? 'w-7 bg-primary' : 'w-2 bg-border'
              }`}
            />
          ))}
        </div>

        <Button fullWidth size="lg" onClick={nextStep}>
          <span>{currentStep === steps.length - 1 ? 'Start Using ChaiQ' : 'Continue'}</span>
          {currentStep === steps.length - 1 ? <CheckCircle2 size={18} /> : <ArrowRight size={18} />}
        </Button>
      </div>
    </div>
  );
};

export default Onboarding;

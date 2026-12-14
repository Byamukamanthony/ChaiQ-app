import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Upload,
  X,
  Zap,
  CheckCircle2,
  AlertCircle,
  Volume2,
  Square,
  Loader2,
  WifiOff,
  RefreshCw,
  Languages,
  Sprout,
} from 'lucide-react';
import {
  analyzeAndSaveObservation,
  compressImageForUpload,
  requestTtsAudio,
} from '../../lib/diagnosisEngine';
import { listQueuedObservations, QueuedObservation } from '../../lib/offlineQueue';
import {
  CropObservation,
  Farm,
  FarmPlot,
  SupportedLanguage,
  UserProfile,
} from '../../types/agritech';
import { SUPPORTED_LANGUAGES } from '../../lib/ugandaData';
import Button from '../Button';
import Badge from '../Badge';

interface ScanViewProps {
  profile: UserProfile;
  farms: Farm[];
  plotsByFarm: Record<string, FarmPlot[]>;
  isOnline: boolean;
  initialObservation?: CropObservation | null;
  initialFarmId?: string | null;
  onClose: () => void;
  onSyncPending: () => Promise<void>;
}

export default function ScanView({
  profile,
  farms,
  plotsByFarm,
  isOnline,
  initialObservation = null,
  initialFarmId = null,
  onClose,
  onSyncPending,
}: ScanViewProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioCacheRef = useRef<Record<string, string>>({});

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraRetryNonce, setCameraRetryNonce] = useState(0);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [previewDataUrl, setPreviewDataUrl] = useState<string | null>(
    initialObservation?.imageUrl || initialObservation?.imageDataUrl || null
  );
  const [lastFile, setLastFile] = useState<File | null>(null);

  const [selectedFarmId, setSelectedFarmId] = useState<string>(
    initialFarmId || farms[0]?.id || ''
  );
  const [selectedPlotId, setSelectedPlotId] = useState<string>('');
  const [notes, setNotes] = useState('');

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [queuedNotice, setQueuedNotice] = useState<string | null>(null);
  const [pendingQueue, setPendingQueue] = useState<QueuedObservation[]>([]);
  const [result, setResult] = useState<CropObservation | null>(initialObservation);
  const [showFullPlan, setShowFullPlan] = useState(false);
  const [marketplaceMatches, setMarketplaceMatches] = useState<any[]>([]);
  const [marketplaceLoading, setMarketplaceLoading] = useState(false);

  const [selectedLang, setSelectedLang] = useState<SupportedLanguage>(
    profile.preferredLanguage || 'English'
  );
  const [isLoadingAudio, setIsLoadingAudio] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [savedBanner, setSavedBanner] = useState(false);

  const availablePlots = selectedFarmId ? plotsByFarm[selectedFarmId] || [] : [];
  const needsLiveCamera = !result && !previewDataUrl;

  useEffect(() => {
    if (!result || result.isHealthy || !isOnline) {
      setMarketplaceMatches([]);
      setMarketplaceLoading(false);
      return;
    }
    let active = true;
    setMarketplaceLoading(true);
    fetch('/api/marketplace', { headers: { Accept: 'application/json' } })
      .then(async (response) => {
        if (!response.ok) throw new Error('Marketplace unavailable');
        return response.json();
      })
      .then((payload) => {
        if (!active || !Array.isArray(payload.items)) return;
        const diagnosisText = [result.diseaseName, result.cause || '', result.recommendedAction || '', ...(result.treatmentSteps || [])].join(' ').toLowerCase();
        const terms = new Set(diagnosisText.replace(/[^a-z0-9\\s-]/g, ' ').split(/\\s+/).filter((word) => word.length >= 4));
        const inputTerms = ['fungicide','fungicides','pesticide','pesticides','insecticide','insecticides','acaricide','fertilizer','fertiliser','fertilizers','fertilisers','foliar','copper','sprayer','sprayers','bio-control','biocontrol','micronutrient','micronutrients','compost','manure'];
        const requestedTypes = inputTerms.filter((term) => diagnosisText.includes(term));
        const matches = payload.items.filter((item: any) => {
          if (String(item.category || '').toLowerCase() !== 'inputs') return false;
          const itemText = `${item.title || ''} ${item.description || ''}`.toLowerCase();
          const typeMatch = requestedTypes.some((term) => itemText.includes(term) || itemText.includes(term.replace(/s$/, '')));
          const overlap = [...terms].filter((term) => term.length >= 5 && itemText.includes(term));
          return typeMatch || overlap.length >= 2;
        }).slice(0, 3);
        setMarketplaceMatches(matches);
      })
      .catch(() => { if (active) setMarketplaceMatches([]); })
      .finally(() => { if (active) setMarketplaceLoading(false); });
    return () => { active = false; };
  }, [result, isOnline]);

  useEffect(() => {
    listQueuedObservations(profile.uid).then(setPendingQueue).catch(() => {});
  }, [profile.uid, queuedNotice, isOnline]);

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
      Object.values(audioCacheRef.current).forEach((url) => URL.revokeObjectURL(url));
      audioCacheRef.current = {};
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  useEffect(() => {
    if (!needsLiveCamera) {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      setCameraActive(false);
      setCameraReady(false);
      setTorchSupported(false);
      setTorchOn(false);
      return;
    }

    let cancelled = false;

    const startCamera = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('Live camera preview is unavailable in this browser. Use Upload Gallery below.');
        return;
      }
      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 960 } },
            audio: false,
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        }
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const track = stream.getVideoTracks()[0];
        const caps = track?.getCapabilities?.() as { torch?: boolean } | undefined;
        setTorchSupported(Boolean(caps?.torch));
        setCameraReady(false);
        setCameraActive(true);
        setCameraError(null);
      } catch {
        setCameraError('Camera access not granted. You can still upload a tea leaf photo from your device.');
      }
    };

    startCamera();

    return () => {
      cancelled = true;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      setCameraActive(false);
      setCameraReady(false);
    };
  }, [needsLiveCamera, cameraRetryNonce]);

  // Attach active MediaStream once the <video> element mounts into the DOM
  useEffect(() => {
    const video = videoRef.current;
    const stream = streamRef.current;
    if (!cameraActive || previewDataUrl || !video || !stream) return;

    if (video.srcObject !== stream) {
      video.srcObject = stream;
    }
    const handleCanPlay = () => {
      if (video.videoWidth > 0) setCameraReady(true);
    };
    video.addEventListener('loadedmetadata', handleCanPlay);
    video.addEventListener('canplay', handleCanPlay);
    video.play().then(handleCanPlay).catch(() => {});

    return () => {
      video.removeEventListener('loadedmetadata', handleCanPlay);
      video.removeEventListener('canplay', handleCanPlay);
    };
  }, [cameraActive, previewDataUrl]);

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || !torchSupported) return;
    try {
      const capabilities = track.getCapabilities?.() as any;
      if (capabilities?.torch) {
        const next = !torchOn;
        await track.applyConstraints({ advanced: [{ torch: next }] as any });
        setTorchOn(next);
      }
    } catch {
      // Torch not supported on current device lens
    }
  };

  const processFile = async (file: File) => {
    setLastFile(file);
    setError(null);
    setQueuedNotice(null);
    setIsAnalyzing(true);
    try {
      const compressed = await compressImageForUpload(file);
      setPreviewDataUrl(compressed.dataUrl);

      const farm = farms.find((f) => f.id === selectedFarmId);
      const plot = availablePlots.find((p) => p.id === selectedPlotId);

      const outcome = await analyzeAndSaveObservation(compressed, {
        profile,
        farmId: farm?.id,
        farmName: farm?.name,
        plotId: plot?.id,
        plotName: plot?.name,
        notes: notes.trim() || undefined,
        language: selectedLang,
      });

      if ('observation' in outcome) {
        setResult(outcome.observation);
        setSavedBanner(true);
      } else {
        setQueuedNotice(
          'Offline mode: Photo compressed and saved locally. It will auto-sync when connection returns.'
        );
        const items = await listQueuedObservations(profile.uid);
        setPendingQueue(items);
      }
    } catch (err: any) {
      const msg = typeof err?.message === 'string' && err.message.startsWith('{')
        ? 'Unable to save observation to your farm records. Please check your connection and permissions.'
        : err?.message || 'Unable to analyze leaf photo. Please try again.';
      setError(msg);
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleCaptureFromCamera = async () => {
    const video = videoRef.current;
    if (!video || !cameraActive || video.readyState < 2 || video.videoWidth === 0) {
      setError('Camera is still initializing. Wait a moment or choose Upload Gallery.');
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.85)
    );
    if (!blob) return;
    const file = new File([blob], `tea-scan-${Date.now()}.jpg`, { type: 'image/jpeg' });
    await processFile(file);
  };

  const handleFileInput = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      await processFile(file);
    }
    e.target.value = '';
  };

  const handleSpeak = async () => {
    if (!result) return;
    if (isSpeaking) {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      setIsSpeaking(false);
      return;
    }
    if (isLoadingAudio) return;

    const cacheKey = `${result.id || result.diseaseName}:${selectedLang}`;
    const audioEl = audioRef.current || new Audio();
    audioEl.preload = 'auto';
    audioRef.current = audioEl;

    const steps = Array.isArray(result.treatmentSteps) ? result.treatmentSteps : [];
    const summaryText =
      selectedLang === 'English'
        ? `Diagnosis: ${result.diseaseName}. Severity: ${result.severity}. ${
            result.recommendedAction || ''
          }${steps.length ? ` Treatment steps: ${steps.join('. ')}` : ''}`
        : `${result.diseaseName}. ${result.recommendedAction || ''}${
            steps.length ? `. ${steps.join('. ')}` : ''
          }`;
    const cleanScript = summaryText.trim().slice(0, 3800);

    setIsLoadingAudio(true);
    setError(null);
    try {
      let objectUrl = audioCacheRef.current[cacheKey];
      if (!objectUrl) {
        const { audioBase64, mimeType } = await requestTtsAudio(cleanScript, selectedLang);
        const binary = atob(audioBase64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) {
          bytes[i] = binary.charCodeAt(i);
        }
        const blob = new Blob([bytes], { type: mimeType || 'audio/wav' });
        objectUrl = URL.createObjectURL(blob);
        audioCacheRef.current[cacheKey] = objectUrl;
      }

      audioEl.pause();
      audioEl.src = objectUrl;
      audioEl.currentTime = 0;
      audioEl.onended = () => setIsSpeaking(false);
      audioEl.onerror = () => {
        setIsSpeaking(false);
        setError('Unable to play the audio clip on this device.');
      };
      setIsSpeaking(true);
      await audioEl.play();
    } catch (err: any) {
      // Fallback to built-in browser speech synthesis if server TTS or audio autoplay is unavailable
      if (typeof window !== 'undefined' && 'speechSynthesis' in window && cleanScript) {
        try {
          window.speechSynthesis.cancel();
          const utterance = new SpeechSynthesisUtterance(cleanScript);
          utterance.onend = () => setIsSpeaking(false);
          utterance.onerror = () => {
            setIsSpeaking(false);
            setError(err?.message || 'Unable to play voice guidance.');
          };
          setIsSpeaking(true);
          window.speechSynthesis.speak(utterance);
          return;
        } catch {
          // Fall through to surface error
        }
      }
      setError(err?.message || 'Unable to play voice guidance.');
      setIsSpeaking(false);
    } finally {
      setIsLoadingAudio(false);
    }
  };

  const resetForNewScan = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
    setResult(null);
    setPreviewDataUrl(null);
    setLastFile(null);
    setError(null);
    setQueuedNotice(null);
    setShowFullPlan(false);
    setSavedBanner(false);
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#141A15] flex flex-col overflow-hidden font-sans">
      {/* Camera / Leaf Preview Area (Top Half) */}
      <div className="relative flex-1 min-h-[42vh] flex items-center justify-center overflow-hidden bg-[#1D281F]">
        {previewDataUrl ? (
          <img
            src={previewDataUrl}
            alt="Captured tea leaf"
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover"
          />
        ) : cameraActive ? (
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className="absolute inset-0 w-full h-full object-cover"
          />
        ) : cameraError ? (
          <div className="relative z-10 text-center px-6 space-y-3 max-w-xs">
            <div className="w-16 h-16 rounded-2xl bg-white/10 text-white flex items-center justify-center mx-auto border border-white/15">
              <Camera size={28} />
            </div>
            <p className="text-xs text-white/80 leading-relaxed">{cameraError}</p>
            <button
              type="button"
              onClick={() => setCameraRetryNonce((n) => n + 1)}
              className="px-3.5 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw size={13} />
              <span>Retry Camera</span>
            </button>
          </div>
        ) : (
          <div className="relative z-10 flex items-center justify-center">
            <div className="w-16 h-16 rounded-2xl bg-white/10 text-white flex items-center justify-center">
              <Camera size={28} />
            </div>
          </div>
        )}

        <div className="absolute inset-0 bg-black/25 pointer-events-none" />

        {/* Top Bar Controls */}
        <div className="absolute top-4 left-4 right-4 z-20 flex items-center justify-between">
          <button
            type="button"
            aria-label="Close scanner"
            onClick={onClose}
            className="w-11 h-11 rounded-full bg-black/50 text-white flex items-center justify-center border border-white/20 hover:bg-black/70 cursor-pointer"
          >
            <X size={20} />
          </button>

          {!isOnline && (
            <span className="px-3 py-1 rounded-full bg-amber-900/85 text-amber-100 text-xs font-semibold inline-flex items-center gap-1.5 border border-amber-400/30">
              <WifiOff size={13} />
              Offline Queue Ready
            </span>
          )}

          {torchSupported ? (
            <button
              type="button"
              aria-label="Toggle flash"
              onClick={toggleTorch}
              className={`w-11 h-11 rounded-full flex items-center justify-center border border-white/20 cursor-pointer ${
                torchOn ? 'bg-amber-500 text-white' : 'bg-black/50 text-white hover:bg-black/70'
              }`}
            >
              <Zap size={18} />
            </button>
          ) : (
            <div className="w-11 h-11" aria-hidden="true" />
          )}
        </div>

        {/* Scan Reticle */}
        <div className="relative z-10 w-52 h-52 sm:w-64 sm:h-64 pointer-events-none flex items-center justify-center">
          <div className="absolute top-0 left-0 w-8 h-8 border-t-3 border-l-3 border-amber-400 rounded-tl-2xl" />
          <div className="absolute top-0 right-0 w-8 h-8 border-t-3 border-r-3 border-amber-400 rounded-tr-2xl" />
          <div className="absolute bottom-0 left-0 w-8 h-8 border-b-3 border-l-3 border-amber-400 rounded-bl-2xl" />
          <div className="absolute bottom-0 right-0 w-8 h-8 border-b-3 border-r-3 border-amber-400 rounded-br-2xl" />

          {isAnalyzing && (
            <div className="absolute left-3 right-3 top-1/2 h-0.5 bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.9)]" />
          )}
        </div>

        {/* Status Pill */}
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20">
          <div className="px-4 py-1.5 rounded-full bg-black/70 text-white text-xs font-semibold border border-white/15 inline-flex items-center gap-2 whitespace-nowrap">
            {isAnalyzing ? (
              <>
                <Loader2 size={13} className="animate-spin text-emerald-400" />
                <span>Analyzing Leaf Structure...</span>
              </>
            ) : result ? (
              <>
                <CheckCircle2 size={13} className="text-emerald-400" />
                <span>Observation Recorded</span>
              </>
            ) : (
              <span>Center tea leaf inside frame</span>
            )}
          </div>
        </div>
      </div>

      {/* Bottom Sheet */}
      <div className="bg-surface text-text-primary rounded-t-3xl border-t border-border max-h-[58vh] overflow-y-auto px-5 pt-3 pb-6 space-y-4">
        <div className="w-10 h-1 rounded-full bg-border mx-auto" />

        {error && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 dark:bg-rose-950/50 dark:border-rose-800/70 dark:text-rose-200 text-xs font-semibold flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle size={16} className="shrink-0" />
              <span>{error}</span>
            </div>
            {lastFile && !isAnalyzing && (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => processFile(lastFile)}
                  className="px-3 py-1.5 rounded-full bg-[#111312] text-white dark:bg-lime dark:text-[#111312] text-xs font-bold cursor-pointer"
                >
                  Retry Scan
                </button>
                <button
                  type="button"
                  onClick={resetForNewScan}
                  className="px-3 py-1.5 rounded-full border border-rose-300 dark:border-rose-700 text-xs font-semibold cursor-pointer"
                >
                  Retake
                </button>
              </div>
            )}
          </div>
        )}

        {queuedNotice && (
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 dark:bg-amber-950/50 dark:border-amber-800/70 dark:text-amber-200 text-xs font-medium space-y-2">
            <p>{queuedNotice}</p>
          </div>
        )}

        {pendingQueue.length > 0 && isOnline && !result && (
          <div className="p-3 rounded-xl bg-accent border border-primary/20 flex items-center justify-between gap-3">
            <p className="text-xs font-semibold text-primary tabular-nums">
              {pendingQueue.length} offline observation(s) ready to sync
            </p>
            <Button size="sm" onClick={onSyncPending}>
              <RefreshCw size={14} />
              <span>Sync Now</span>
            </Button>
          </div>
        )}

        {!result ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-text-secondary">Farm</label>
                <select
                  value={selectedFarmId}
                  onChange={(e) => {
                    setSelectedFarmId(e.target.value);
                    setSelectedPlotId('');
                  }}
                  className="w-full min-h-[42px] bg-background border border-border rounded-xl px-3 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
                >
                  <option value="">General Farm Observation</option>
                  {farms.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name} ({f.district})
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-text-secondary">Tea Block / Plot</label>
                <select
                  value={selectedPlotId}
                  onChange={(e) => setSelectedPlotId(e.target.value)}
                  disabled={availablePlots.length === 0}
                  className="w-full min-h-[42px] bg-background border border-border rounded-xl px-3 text-sm text-text-primary disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-primary/30"
                >
                  <option value="">
                    {availablePlots.length === 0 ? 'All Blocks / Unspecified' : 'Select Tea Plot'}
                  </option>
                  {availablePlots.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.teaVariety})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1 sm:col-span-2">
                <label className="text-xs font-semibold text-text-secondary">Field Notes (Optional)</label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="e.g. Yellow blisters spotted after morning mist"
                  className="w-full min-h-[42px] bg-background border border-border rounded-xl px-3.5 text-sm text-text-primary placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-text-secondary">Diagnosis &amp; Voice Language</label>
                <select
                  aria-label="Diagnosis and voice language"
                  value={selectedLang}
                  onChange={(e) => setSelectedLang(e.target.value as SupportedLanguage)}
                  className="w-full min-h-[42px] bg-background border border-border rounded-xl px-3 text-sm font-medium text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
                >
                  {SUPPORTED_LANGUAGES.map((l) => (
                    <option key={l.code} value={l.name}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-1">
              {cameraActive ? (
                <Button
                  size="lg"
                  variant="lime"
                  disabled={isAnalyzing || !cameraReady}
                  onClick={handleCaptureFromCamera}
                >
                  <Camera size={18} />
                  <span>
                    {isAnalyzing ? 'Analyzing...' : !cameraReady ? 'Starting Camera...' : 'Capture Leaf'}
                  </span>
                </Button>
              ) : (
                <label className="min-h-[50px] px-4 py-2.5 rounded-full bg-lime text-[#111312] hover:bg-lime-hover text-sm font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors">
                  <Camera size={18} />
                  <span>{isAnalyzing ? 'Analyzing...' : 'Take Photo'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    disabled={isAnalyzing}
                    onChange={handleFileInput}
                  />
                </label>
              )}

              <label className="min-h-[50px] px-4 py-2.5 rounded-full border border-border bg-surface text-text-primary text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer hover:bg-surface-muted transition-colors">
                <Upload size={18} />
                <span>Upload Gallery</span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  disabled={isAnalyzing}
                  onChange={handleFileInput}
                />
              </label>
            </div>
          </div>
        ) : (
          /* Diagnosis Result Sheet */
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1.5">
                <h2 className="text-xl font-bold text-text-primary tracking-tight">
                  {result.diseaseName}
                </h2>
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 text-xs font-semibold tabular-nums">
                  <CheckCircle2 size={14} />
                  <span>{result.confidence}% Confidence</span>
                </div>
              </div>
              <Badge variant={(result.severity || 'Low').toLowerCase() as any}>
                {result.severity || 'Low'} Severity
              </Badge>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl bg-background border border-border p-3 space-y-1">
                <p className="text-[11px] font-medium text-muted">Affected Area</p>
                <p className="text-sm font-bold text-text-primary">
                  {result.affectedArea || 'Leaves & Shoots'}
                </p>
              </div>
              <div className="rounded-xl bg-background border border-border p-3 space-y-1">
                <p className="text-[11px] font-medium text-muted">Cause</p>
                <p className="text-sm font-bold text-text-primary">{result.cause || 'Agronomic'}</p>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-sm font-bold text-text-primary">
                  <Sprout size={16} className="text-primary" />
                  <span>Recommended Action</span>
                </div>

                <div className="flex items-center gap-1.5">
                  <select
                    aria-label="Voice language"
                    value={selectedLang}
                    onChange={(e) => setSelectedLang(e.target.value as SupportedLanguage)}
                    className="h-9 rounded-lg border border-border bg-background px-2 text-xs font-semibold text-text-primary"
                  >
                    {SUPPORTED_LANGUAGES.map((l) => (
                      <option key={l.code} value={l.name}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={handleSpeak}
                    disabled={isLoadingAudio}
                    className="h-9 px-3 rounded-lg border border-border bg-surface hover:bg-surface-muted text-xs font-semibold text-primary inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {isLoadingAudio ? (
                      <Loader2 size={13} className="animate-spin" />
                    ) : isSpeaking ? (
                      <Square size={12} />
                    ) : (
                      <Volume2 size={13} />
                    )}
                    <span>{isLoadingAudio ? 'Loading...' : isSpeaking ? 'Stop' : 'Listen'}</span>
                  </button>
                </div>
              </div>

              <p className="text-xs text-text-secondary leading-relaxed">
                {result.recommendedAction ||
                  result.treatmentSteps[0] ||
                  'Inspect surrounding bushes and follow the treatment checklist.'}
              </p>
            </div>

            {(marketplaceLoading || marketplaceMatches.length > 0) && (
              <section className="space-y-2 rounded-xl border border-border bg-background p-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-text-primary">Relevant marketplace supplies</h3>
                  <span className="text-[10px] font-semibold text-muted">Matched to this diagnosis</span>
                </div>
                {marketplaceLoading ? (
                  <p className="text-xs text-text-secondary">Checking available farm inputs…</p>
                ) : (
                  <div className="space-y-2">
                    {marketplaceMatches.map((item) => (
                      <a key={item.id} href={item.sourceUrl} target="_blank" rel="noopener noreferrer" className="flex items-center justify-between gap-3 rounded-lg border border-border p-3 hover:bg-surface-muted transition-colors">
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-text-primary">{item.title}</p>
                          <p className="text-[11px] text-text-secondary line-clamp-2">{item.description}</p>
                          <p className="text-[11px] text-muted mt-1">{item.seller || 'Supplier'} · {item.district || 'Uganda'}</p>
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="text-xs font-bold text-text-primary">{item.priceLabel || `${item.currency || 'UGX'} ${Number(item.price || 0).toLocaleString()}`}</p>
                          <span className="text-[10px] font-semibold text-primary">View supplier ↗</span>
                        </div>
                      </a>
                    ))}
                    <p className="text-[10px] text-muted">Matching catalogue listings only; not a prescription or endorsement. Confirm suitability, registration, stock and label instructions with a qualified tea extension officer or supplier before use.</p>
                  </div>
                )}
              </section>
            )}

            {showFullPlan && (
              <div className="rounded-xl bg-background border border-border p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold text-text-primary">Step-by-Step Treatment Plan</p>
                  {result.followUpDate && (
                    <span className="text-[11px] font-medium text-muted tabular-nums">
                      Follow-up due {result.followUpDate}
                    </span>
                  )}
                </div>
                <ol className="space-y-1.5 text-xs text-text-secondary list-decimal pl-4">
                  {(result.treatmentSteps || []).map((step, i) => (
                    <li key={i} className="leading-relaxed">
                      {step}
                    </li>
                  ))}
                </ol>
              </div>
            )}

            {savedBanner && (
              <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                <Languages size={13} />
                <span>
                  {profile.uid === 'guest-local'
                    ? `Saved locally in browser bucket. Follow-up due ${result.followUpDate} (Sign in with Google in Profile to sync across devices).`
                    : `Saved to your Cloud Bucket & farm records. Follow-up check scheduled for ${result.followUpDate}.`}
                </span>
              </p>
            )}

            <div className="grid grid-cols-2 gap-3 pt-1">
              <Button variant="outline" size="lg" onClick={resetForNewScan}>
                Scan Another
              </Button>
              <Button
                size="lg"
                onClick={() => (showFullPlan ? onClose() : setShowFullPlan(true))}
              >
                {showFullPlan ? 'Done' : 'Get Treatment Plan'}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

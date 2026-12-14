import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  Lock,
  Shield,
  ShieldCheck,
  User,
} from 'lucide-react';
import './auth-switch.css';

export type AuthMode = 'signin' | 'signup';
type ActiveView = AuthMode | 'reset-info';

interface AuthSwitchProps {
  onAuthenticate: (mode: AuthMode, username: string, password: string) => Promise<void>;
  notification?: string | null;
}

interface SentinelRobotProps {
  headRef?: React.RefObject<SVGGElement | null>;
  eyesRef?: React.RefObject<SVGGElement | null>;
  antennaColor: string;
  gradientPrefix: string;
  className?: string;
  strokeWidthScale?: number;
}

function SentinelRobotSvg({
  headRef,
  eyesRef,
  antennaColor,
  gradientPrefix,
  className = 'w-28 h-28',
  strokeWidthScale = 1,
}: SentinelRobotProps) {
  const uid = useId().replace(/:/g, '');
  const shellId = `${gradientPrefix}-shell-${uid}`;
  const trimId = `${gradientPrefix}-trim-${uid}`;

  return (
    <svg className={`${className} relative z-10 overflow-visible`} viewBox="0 0 140 140" fill="none">
      <defs>
        <linearGradient id={shellId} x1="25" y1="20" x2="115" y2="120" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#18262C" />
          <stop offset="100%" stopColor="#0B1215" />
        </linearGradient>
        <linearGradient id={trimId} x1="20" y1="20" x2="120" y2="120" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1CE0CF" />
          <stop offset="100%" stopColor="#22D3EE" />
        </linearGradient>
      </defs>

      <circle
        cx="70"
        cy="70"
        r="58"
        stroke={`url(#${trimId})`}
        strokeWidth={1 * strokeWidthScale}
        strokeDasharray="3 7"
        strokeOpacity="0.35"
      />

      <path
        d="M38 112 C38 96, 50 90, 70 90 C90 90, 102 96, 102 112"
        fill={`url(#${shellId})`}
        stroke={`url(#${trimId})`}
        strokeWidth={1.6 * strokeWidthScale}
        strokeOpacity="0.7"
      />
      <circle cx="70" cy="103" r="4" fill="#1CE0CF" fillOpacity="0.85" />

      <g ref={headRef} style={{ transformBox: 'fill-box', transformOrigin: 'center' }}>
        <line
          x1="70"
          y1="24"
          x2="70"
          y2="14"
          stroke="#22D3EE"
          strokeWidth={2 * strokeWidthScale}
          strokeLinecap="round"
        />
        <circle cx="70" cy="12" r={4 * Math.min(1.2, strokeWidthScale)} fill={antennaColor} />

        <rect
          x="24"
          y="50"
          width="8"
          height="22"
          rx="4"
          fill="#111C21"
          stroke="#1CE0CF"
          strokeWidth={1.5 * strokeWidthScale}
        />
        <rect
          x="108"
          y="50"
          width="8"
          height="22"
          rx="4"
          fill="#111C21"
          stroke="#22D3EE"
          strokeWidth={1.5 * strokeWidthScale}
        />

        <rect
          x="30"
          y="26"
          width="80"
          height="62"
          rx="22"
          fill={`url(#${shellId})`}
          stroke={`url(#${trimId})`}
          strokeWidth={2 * strokeWidthScale}
        />
        <rect
          x="39"
          y="38"
          width="62"
          height="34"
          rx="12"
          fill="#090E11"
          stroke="#1B2E33"
          strokeWidth={1.2 * strokeWidthScale}
        />

        <g ref={eyesRef} style={{ transformBox: 'fill-box', transformOrigin: 'center' }}>
          <rect className="vr-bot-eye" x="50" y="48" width="11" height="14" rx="5.5" fill="#1CE0CF" />
          <rect className="vr-bot-eye" x="79" y="48" width="11" height="14" rx="5.5" fill="#22D3EE" />
          <circle cx="53.5" cy="52" r="2" fill="#FFFFFF" fillOpacity="0.85" />
          <circle cx="82.5" cy="52" r="2" fill="#FFFFFF" fillOpacity="0.85" />
        </g>

        <g className="vr-bot-shield-lid">
          <rect
            x="39"
            y="38"
            width="62"
            height="34"
            rx="12"
            fill="#0D161A"
            fillOpacity="0.96"
            stroke="#1CE0CF"
            strokeWidth={1.5 * strokeWidthScale}
          />
          <path
            d="M64 52 H76 M70 46 V58"
            stroke="#1CE0CF"
            strokeWidth={1.8 * strokeWidthScale}
            strokeLinecap="round"
            opacity="0.8"
          />
        </g>
      </g>
    </svg>
  );
}

export default function AuthSwitch({ onAuthenticate, notification }: AuthSwitchProps) {
  const [view, setView] = useState<ActiveView>('signin');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingPhase, setLoadingPhase] = useState('');
  const [error, setError] = useState('');
  const [usernameError, setUsernameError] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [confirmError, setConfirmError] = useState('');

  // Sentinel interactive state
  const [focusedField, setFocusedField] = useState<'none' | 'username' | 'password' | 'confirm'>('none');
  const [botStatus, setBotStatus] = useState('Sentinel active · Move cursor or focus a field');
  const [antennaColor, setAntennaColor] = useState('#1CE0CF');

  const submitting = useRef(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const desktopBotRef = useRef<HTMLDivElement | null>(null);
  const desktopHeadRef = useRef<SVGGElement | null>(null);
  const desktopEyesRef = useRef<SVGGElement | null>(null);
  const tabletHeadRef = useRef<SVGGElement | null>(null);
  const tabletEyesRef = useRef<SVGGElement | null>(null);
  const mobileHeadRef = useRef<SVGGElement | null>(null);
  const mobileEyesRef = useRef<SVGGElement | null>(null);

  const targetRef = useRef({ x: 0, y: 0 });
  const isPrivacyRef = useRef(false);

  const isSignUp = view === 'signup';
  const isPrivacyEngaged = focusedField === 'password' || focusedField === 'confirm';
  const isPeeking =
    (focusedField === 'password' && showPassword) ||
    (focusedField === 'confirm' && showConfirmPassword) ||
    (focusedField === 'none' && (showPassword || showConfirmPassword));

  // Sync privacy / tracking status text
  useEffect(() => {
    isPrivacyRef.current = isPrivacyEngaged;
    if (loading) return;

    if (isPrivacyEngaged) {
      targetRef.current = { x: 0, y: 0.25 };
      if ((focusedField === 'password' && showPassword) || (focusedField === 'confirm' && showConfirmPassword)) {
        setBotStatus('Password visible · Sentinel peeking');
      } else {
        setBotStatus('Privacy shield engaged · Visor locked');
      }
    } else if (focusedField === 'username') {
      targetRef.current = { x: 0.75, y: 0.1 };
      setBotStatus('Verifying input · Tracking active');
    } else if (showPassword || showConfirmPassword) {
      setBotStatus('Password visible · Sentinel peeking');
    } else {
      setBotStatus('Sentinel active · Move cursor or focus a field');
    }
  }, [focusedField, isPrivacyEngaged, loading, showConfirmPassword, showPassword]);

  // Cursor-tracking Sentinel Robot (rAF lerp, respects prefers-reduced-motion)
  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    let curX = 0;
    let curY = 0;
    let rafId = 0;

    const handlePointerMove = (e: PointerEvent) => {
      if (isPrivacyRef.current) return;
      const anchor = desktopBotRef.current;
      const rect = anchor?.getBoundingClientRect();
      const cx = rect && rect.width ? rect.left + rect.width / 2 : window.innerWidth * 0.3;
      const cy = rect && rect.height ? rect.top + rect.height / 2 : window.innerHeight * 0.35;
      const dx = (e.clientX - cx) / (window.innerWidth * 0.45);
      const dy = (e.clientY - cy) / (window.innerHeight * 0.45);
      targetRef.current = {
        x: Math.max(-1, Math.min(1, dx)),
        y: Math.max(-1, Math.min(1, dy)),
      };
    };

    const handleMouseLeave = () => {
      if (!isPrivacyRef.current) {
        targetRef.current = { x: 0, y: 0 };
      }
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    document.addEventListener('mouseleave', handleMouseLeave);

    const animateBot = () => {
      curX += (targetRef.current.x - curX) * 0.12;
      curY += (targetRef.current.y - curY) * 0.12;
      const headTransform = `translate(${(curX * 4.5).toFixed(2)}px, ${(curY * 3.2).toFixed(2)}px) rotate(${(curX * 5.5).toFixed(2)}deg)`;
      const eyesTransform = `translate(${(curX * 7).toFixed(2)}px, ${(curY * 4.5).toFixed(2)}px)`;

      [desktopHeadRef.current, tabletHeadRef.current, mobileHeadRef.current].forEach((el) => {
        if (el) el.style.transform = headTransform;
      });
      [desktopEyesRef.current, tabletEyesRef.current, mobileEyesRef.current].forEach((el) => {
        if (el) el.style.transform = eyesTransform;
      });

      rafId = requestAnimationFrame(animateBot);
    };
    rafId = requestAnimationFrame(animateBot);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', handlePointerMove);
      document.removeEventListener('mouseleave', handleMouseLeave);
    };
  }, []);

  // Subtle atmospheric particles canvas (respects prefers-reduced-motion)
  useEffect(() => {
    const canvas = canvasRef.current;
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!canvas || prefersReduced) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const resize = () => {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    };
    resize();
    window.addEventListener('resize', resize);

    const dots = Array.from({ length: 24 }, (_, i) => ({
      x: Math.random() * canvas.width,
      y: Math.random() * canvas.height,
      r: 0.8 + Math.random() * 1.4,
      vx: (Math.random() - 0.5) * 0.18,
      vy: -0.08 - Math.random() * 0.16,
      c: i % 2 === 0 ? 'rgba(28, 224, 207, 0.32)' : 'rgba(34, 211, 238, 0.26)',
    }));

    let rafId = 0;
    const tick = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (const d of dots) {
        d.x += d.vx;
        d.y += d.vy;
        if (d.y < -10) {
          d.y = canvas.height + 10;
          d.x = Math.random() * canvas.width;
        }
        if (d.x < -10) d.x = canvas.width + 10;
        if (d.x > canvas.width + 10) d.x = -10;
        ctx.beginPath();
        ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
        ctx.fillStyle = d.c;
        ctx.fill();
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, []);

  function clearErrors() {
    setError('');
    setUsernameError('');
    setPasswordError('');
    setConfirmError('');
  }

  function switchView(nextView: ActiveView) {
    if (loading || nextView === view) return;
    setView(nextView);
    clearErrors();
    setPassword('');
    setConfirmPassword('');
    setShowPassword(false);
    setShowConfirmPassword(false);
    setFocusedField('none');
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || loading || view === 'reset-info') return;

    clearErrors();
    const normalizedUsername = username.trim();
    let valid = true;

    if (!normalizedUsername) {
      setUsernameError(isSignUp ? 'Choose a username (at least 3 characters).' : 'Enter your workspace username.');
      valid = false;
    } else if (normalizedUsername.length < 3) {
      setUsernameError('Username must be at least 3 characters.');
      valid = false;
    }

    if (!password) {
      setPasswordError(isSignUp ? 'Password must be at least 6 characters.' : 'Enter your workspace password.');
      valid = false;
    } else if (isSignUp && password.length < 6) {
      setPasswordError('Password must be at least 6 characters.');
      valid = false;
    }

    if (isSignUp && password !== confirmPassword) {
      setConfirmError('Passwords must match before creating your account.');
      valid = false;
    }

    if (!valid) return;

    submitting.current = true;
    setLoading(true);
    setAntennaColor('#22D3EE');
    setLoadingPhase(isSignUp ? 'Creating workspace…' : 'Verifying credentials…');
    setBotStatus(isSignUp ? 'Provisioning workspace keys…' : 'Verifying encrypted session…');

    const stageTimer = setTimeout(() => {
      if (submitting.current) {
        setLoadingPhase(isSignUp ? 'Deriving keys & securing enclave…' : 'Establishing secure session…');
      }
    }, 250);

    try {
      await onAuthenticate(view, normalizedUsername, password);
      setAntennaColor('#1CE0CF');
      setBotStatus(isSignUp ? 'Workspace keys generated · Ready' : 'Session authenticated · Vault unlocked');
    } catch (cause) {
      setAntennaColor('#1CE0CF');
      setError(cause instanceof Error ? cause.message : 'Authentication failed.');
      setBotStatus('Sentinel active · Move cursor or focus a field');
    } finally {
      clearTimeout(stageTimer);
      submitting.current = false;
      setLoading(false);
      setLoadingPhase('');
    }
  }

  const botStateClass = isPeeking
    ? 'vr-bot-privacy vr-bot-peek'
    : isPrivacyEngaged
      ? 'vr-bot-privacy'
      : '';

  return (
    <div className="vr-stitch-auth">
      {/* Silky Animated Teal/Cyan Light-Streak Background */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden bg-[#070C0E]" aria-hidden="true">
        <svg
          className="vr-ribbon-1 absolute -top-24 -left-24 w-[125%] h-[125%] opacity-75"
          viewBox="0 0 1440 900"
          fill="none"
          preserveAspectRatio="xMidYMid slice"
        >
          <defs>
            <linearGradient id="vrSilk1" x1="0" y1="0" x2="1440" y2="900" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#042426" stopOpacity="0.14" />
              <stop offset="35%" stopColor="#0D9488" stopOpacity="0.34" />
              <stop offset="65%" stopColor="#06B6D4" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#070C0E" stopOpacity="0.05" />
            </linearGradient>
            <linearGradient id="vrSilk2" x1="1440" y1="100" x2="0" y2="800" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#22D3EE" stopOpacity="0.24" />
              <stop offset="50%" stopColor="#14B8A6" stopOpacity="0.36" />
              <stop offset="100%" stopColor="#031A1C" stopOpacity="0.05" />
            </linearGradient>
            <filter id="vrSilkBlur" x="-10%" y="-10%" width="120%" height="120%">
              <feGaussianBlur stdDeviation="24" />
            </filter>
          </defs>
          <path
            d="M-120 680 C 240 420, 560 760, 920 380 C 1180 110, 1380 220, 1600 80 L 1600 320 C 1320 420, 1080 340, 840 580 C 520 880, 200 620, -120 860 Z"
            fill="url(#vrSilk1)"
            filter="url(#vrSilkBlur)"
          />
          <path
            d="M-80 240 C 260 40, 620 420, 1040 160 C 1260 20, 1440 120, 1600 40 L 1600 180 C 1320 260, 1060 180, 780 390 C 480 610, 180 240, -80 420 Z"
            fill="url(#vrSilk2)"
            filter="url(#vrSilkBlur)"
          />
        </svg>
        <svg
          className="vr-ribbon-2 absolute -bottom-24 -right-24 w-[120%] h-[120%] opacity-60"
          viewBox="0 0 1440 900"
          fill="none"
          preserveAspectRatio="xMidYMid slice"
        >
          <path
            d="M-100 820 C 320 560, 680 820, 1100 440 C 1320 240, 1480 320, 1620 200"
            stroke="#1CE0CF"
            strokeOpacity="0.22"
            strokeWidth="64"
            strokeLinecap="round"
            filter="url(#vrSilkBlur)"
          />
          <path
            d="M120 920 C 480 640, 820 740, 1280 340"
            stroke="#22D3EE"
            strokeOpacity="0.18"
            strokeWidth="36"
            strokeLinecap="round"
            filter="url(#vrSilkBlur)"
          />
        </svg>
        <div className="vr-grid-bg absolute inset-0" />
        <canvas ref={canvasRef} className="absolute inset-0 w-full h-full opacity-55" />
      </div>

      {/* MOBILE COMPACT HEADER (< 640px) */}
      <header className="relative z-10 w-full max-w-lg flex sm:hidden items-center justify-between gap-2 pb-4">
        <div className="flex items-center gap-2.5">
          <div
            className={`vr-bot-float relative w-11 h-11 shrink-0 flex items-center justify-center select-none ${botStateClass}`}
            role="img"
            aria-label="VaultRoom sentinel guardian"
          >
            <div className="absolute inset-0 rounded-full bg-[#0D9488]/20 blur-md" aria-hidden="true" />
            <SentinelRobotSvg
              headRef={mobileHeadRef}
              eyesRef={mobileEyesRef}
              antennaColor={antennaColor}
              gradientPrefix="mob"
              className="w-11 h-11"
              strokeWidthScale={1.2}
            />
          </div>
          <div className="flex flex-col">
            <span className="vr-font-display text-[15px] font-semibold tracking-wide text-[#EDF3F5] leading-tight">
              VAULTROOM
            </span>
            <span className="vr-font-display text-[11px] font-medium tracking-[0.06em] uppercase text-[#1CE0CF]">
              {isPrivacyEngaged ? 'PRIVACY SHIELD' : loading ? 'VERIFYING' : 'SENTINEL ACTIVE'}
            </span>
          </div>
        </div>
        <span className="vr-font-display text-[11px] font-medium text-[#1CE0CF] px-2.5 py-1 rounded-md bg-[#0F2B2E]/60 border border-[#1CE0CF]/30 shrink-0">
          E2E
        </span>
      </header>

      {/* CENTERED SPLIT GLASSMORPHIC AUTH SHELL */}
      <div className="relative z-10 w-full max-w-lg lg:max-w-5xl rounded-[24px] bg-[#090E11]/82 backdrop-blur-2xl border border-[#1B2E33]/85 shadow-2xl grid grid-cols-1 lg:grid-cols-12 overflow-hidden vr-panel-enter">
        {/* Top edge specular highlight */}
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[#1CE0CF]/60 to-transparent"
          aria-hidden="true"
        />

        {/* LEFT PANEL (Desktop ≥ 1024px): Brand Showcase + Cursor-Tracking Sentinel */}
        <aside className="hidden lg:flex lg:col-span-6 relative flex-col justify-between p-8 border-r border-[#1B2E33]/60 bg-gradient-to-br from-[#0F2B2E]/45 via-[#0D161A]/70 to-[#090E11]/85">
          <header className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex items-center justify-center w-9 h-9 rounded-[12px] bg-[#111C21] border border-[#1CE0CF]/30 text-[#1CE0CF]">
                <Shield className="w-5 h-5" aria-hidden="true" />
              </span>
              <span className="vr-font-display text-[16px] font-semibold text-[#EDF3F5] tracking-wide">
                VAULTROOM
              </span>
            </div>
            <span className="vr-font-display text-[12px] text-[#1CE0CF] px-3 py-1 rounded-[10px] bg-[#0F2B2E]/50 border border-[#1CE0CF]/30">
              End-to-end encrypted
            </span>
          </header>

          <div className="my-6 flex flex-col gap-6">
            {/* Cursor-Tracking Sentinel Robot Stage */}
            <div className="relative flex items-center gap-6 py-2">
              <div
                ref={desktopBotRef}
                className={`vr-bot-float relative w-28 h-28 shrink-0 flex items-center justify-center select-none ${botStateClass}`}
                role="img"
                aria-label="VaultRoom interactive sentinel guardian that follows your cursor"
              >
                <div className="absolute inset-1 rounded-full bg-[#0D9488]/20 blur-xl" aria-hidden="true" />
                <SentinelRobotSvg
                  headRef={desktopHeadRef}
                  eyesRef={desktopEyesRef}
                  antennaColor={antennaColor}
                  gradientPrefix="desk"
                  className="w-28 h-28"
                />
              </div>

              <div className="flex flex-col gap-1">
                <div className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-[#1CE0CF]" />
                  <span className="vr-font-display text-[12px] tracking-[0.04em] text-[#1CE0CF]">
                    PRIVATE WORKSPACE
                  </span>
                </div>
                <p className="vr-font-body text-[13px] text-[#9DB2B5]">{botStatus}</p>
              </div>
            </div>

            {/* Brand Headline & Supporting Text */}
            <div className="flex flex-col gap-2">
              <h1 className="vr-font-display text-[32px] leading-[38px] tracking-[-0.6px] font-semibold text-[#EDF3F5]">
                Your work. Your space.
                <br />
                <span className="text-[#1CE0CF]">Securely connected.</span>
              </h1>
              <p className="vr-font-body text-[14px] leading-[21px] text-[#9DB2B5] max-w-md">
                A secure space to collaborate, create and manage documents.
              </p>
            </div>

            {/* Three Compact Feature Highlights */}
            <ul className="flex flex-col gap-2.5 pt-2" aria-label="VaultRoom core capabilities">
              <li className="flex items-start gap-2.5">
                <span className="inline-flex items-center justify-center w-6 h-6 rounded-[6px] bg-[#0F2B2E]/60 border border-[#1CE0CF]/30 text-[#1CE0CF] shrink-0 mt-0.5">
                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                </span>
                <div className="flex flex-col">
                  <span className="vr-font-display text-[13px] font-medium text-[#EDF3F5]">
                    Private collaborative rooms
                  </span>
                  <span className="vr-font-body text-[13px] text-[#9DB2B5]">
                    Isolated spaces protected with client-side encryption.
                  </span>
                </div>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="inline-flex items-center justify-center w-6 h-6 rounded-[6px] bg-[#0F2B2E]/60 border border-[#1CE0CF]/30 text-[#1CE0CF] shrink-0 mt-0.5">
                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                </span>
                <div className="flex flex-col">
                  <span className="vr-font-display text-[13px] font-medium text-[#EDF3F5]">
                    Secure document sharing
                  </span>
                  <span className="vr-font-body text-[13px] text-[#9DB2B5]">
                    Granular room access, keys, and audit approvals.
                  </span>
                </div>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="inline-flex items-center justify-center w-6 h-6 rounded-[6px] bg-[#0F2B2E]/60 border border-[#1CE0CF]/30 text-[#1CE0CF] shrink-0 mt-0.5">
                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                </span>
                <div className="flex flex-col">
                  <span className="vr-font-display text-[13px] font-medium text-[#EDF3F5]">
                    Real-time collaboration
                  </span>
                  <span className="vr-font-body text-[13px] text-[#9DB2B5]">
                    Edit and co-author live without compromising privacy.
                  </span>
                </div>
              </li>
            </ul>
          </div>

          <footer className="pt-4 border-t border-[#1B2E33]/60 flex items-center gap-2 text-[#849B9F]">
            <ShieldCheck className="w-4 h-4 text-[#1CE0CF]" aria-hidden="true" />
            <span className="vr-font-display text-[12px] text-[#9DB2B5]">
              Client-side encryption · Zero trust architecture
            </span>
          </footer>
        </aside>

        {/* RIGHT PANEL (All viewports): Form Card */}
        <main className="lg:col-span-6 flex flex-col justify-between p-5 sm:p-8 bg-[#0D161A]/65">
          {/* TABLET / HALF-SCREEN COMPACT HEADER (640px – 1023px) */}
          <header className="hidden sm:flex lg:hidden items-center justify-between gap-4 pb-5 mb-5 border-b border-[#1B2E33]/60">
            <div className="flex items-center gap-3.5">
              <div
                className={`vr-bot-float relative w-16 h-16 shrink-0 flex items-center justify-center select-none ${botStateClass}`}
                role="img"
                aria-label="VaultRoom interactive sentinel guardian"
              >
                <div className="absolute inset-0 rounded-full bg-[#0D9488]/20 blur-lg" aria-hidden="true" />
                <SentinelRobotSvg
                  headRef={tabletHeadRef}
                  eyesRef={tabletEyesRef}
                  antennaColor={antennaColor}
                  gradientPrefix="tab"
                  className="w-16 h-16"
                  strokeWidthScale={1.1}
                />
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="vr-font-display text-[16px] font-semibold text-[#EDF3F5] tracking-wide">
                  VAULTROOM
                </span>
                <p className="vr-font-body text-[13px] text-[#9DB2B5]">{botStatus}</p>
              </div>
            </div>
            <span className="vr-font-display text-[12px] text-[#1CE0CF] px-3 py-1 rounded-[10px] bg-[#0F2B2E]/50 border border-[#1CE0CF]/30 shrink-0">
              E2E Encrypted
            </span>
          </header>

          {/* Desktop Top Session Meta Bar */}
          <div className="hidden lg:flex items-center justify-between gap-2 mb-6">
            <div className="inline-flex items-center gap-1.5 text-[#22D3EE]">
              <Lock className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="vr-font-display text-[12px] tracking-[0.3px] text-[#22D3EE]">
                SECURE SESSION
              </span>
            </div>
            <span className="vr-font-display text-[12px] text-[#849B9F]">VAULTROOM V2</span>
          </div>

          {/* Segmented Mode Switcher (Sign In / Create Account) */}
          <div
            className="grid grid-cols-2 gap-1 p-1 rounded-[10px] bg-[#090E11] border border-[#1B2E33] mb-5 sm:mb-6"
            role="tablist"
            aria-label="Authentication mode"
          >
            <button
              id="vr-signin-tab"
              type="button"
              role="tab"
              aria-selected={view === 'signin'}
              disabled={loading}
              onClick={() => switchView('signin')}
              className={`min-h-10 py-2 px-3 rounded-[6px] vr-font-display text-[13px] font-medium border transition-colors duration-150 ${
                view === 'signin'
                  ? 'bg-[#0F2B2E]/85 text-[#EDF3F5] border-[#1CE0CF]/40'
                  : 'text-[#9DB2B5] hover:text-[#EDF3F5] border-transparent'
              }`}
            >
              Sign In
            </button>
            <button
              id="vr-signup-tab"
              type="button"
              role="tab"
              aria-selected={view === 'signup'}
              disabled={loading}
              onClick={() => switchView('signup')}
              className={`min-h-10 py-2 px-3 rounded-[6px] vr-font-display text-[13px] font-medium border transition-colors duration-150 ${
                view === 'signup'
                  ? 'bg-[#0F2B2E]/85 text-[#EDF3F5] border-[#1CE0CF]/40'
                  : 'text-[#9DB2B5] hover:text-[#EDF3F5] border-transparent'
              }`}
            >
              Create Account
            </button>
          </div>

          {/* Persistent Notification Banner (e.g., Session Expired / Kicked) */}
          {notification && (
            <div
              className="mb-4 rounded-[8px] px-4 py-2.5 border border-[#F59E0B]/45 bg-[#F59E0B]/10 text-[#FDE68A] vr-font-body text-[13px]"
              role="status"
              aria-live="polite"
            >
              {notification}
            </div>
          )}

          {/* VIEW 1 & 2: SIGN IN / CREATE ACCOUNT */}
          {view !== 'reset-info' ? (
            <section
              key={view}
              className="vr-view-animate flex flex-col gap-4 my-auto"
              aria-labelledby="vr-auth-heading"
            >
              <header className="flex flex-col gap-1">
                <h2
                  id="vr-auth-heading"
                  className="vr-font-display text-[24px] leading-[30px] tracking-[-0.4px] font-semibold text-[#EDF3F5]"
                >
                  {isSignUp ? 'Create your account' : 'Welcome back'}
                </h2>
                <p className="vr-font-body text-[14px] leading-[21px] text-[#9DB2B5]">
                  {isSignUp
                    ? 'Set up your encrypted VaultRoom workspace.'
                    : 'Sign in to continue to your secure workspace.'}
                </p>
              </header>

              <form onSubmit={handleSubmit} className="flex flex-col gap-3.5" aria-busy={loading} noValidate>
                {error && (
                  <div
                    className="rounded-[6px] px-4 py-2.5 border border-[#FFB4AB] bg-[#93000A]/40 text-[#FFDAD6] vr-font-body text-[13px]"
                    role="alert"
                    aria-live="polite"
                  >
                    {error}
                  </div>
                )}

                {/* Username */}
                <label className="flex flex-col gap-1 w-full">
                  <span className="vr-font-display text-[13px] font-medium text-[#EDF3F5]">
                    Username
                  </span>
                  <div className="relative flex items-center">
                    <User
                      aria-hidden="true"
                      className="w-[18px] h-[18px] text-[#849B9F] absolute left-3 pointer-events-none"
                    />
                    <input
                      id="vr-auth-username"
                      name="username"
                      type="text"
                      required
                      autoComplete="username"
                      autoCapitalize="none"
                      spellCheck={false}
                      minLength={3}
                      maxLength={50}
                      value={username}
                      onChange={(e) => {
                        setUsername(e.target.value);
                        if (usernameError) setUsernameError('');
                        if (error) setError('');
                      }}
                      onFocus={() => setFocusedField('username')}
                      onBlur={() => setFocusedField((prev) => (prev === 'username' ? 'none' : prev))}
                      placeholder={isSignUp ? 'Choose a username' : 'your_username'}
                      aria-invalid={usernameError ? 'true' : undefined}
                      className={`vr-stitch-input min-h-11 pl-10 pr-4 py-2.5 ${
                        usernameError ? 'vr-stitch-input--invalid' : ''
                      }`}
                    />
                  </div>
                  {usernameError && (
                    <span role="alert" className="vr-font-body text-[13px] text-[#FFB4AB]">
                      {usernameError}
                    </span>
                  )}
                </label>

                {/* Password */}
                <label className="flex flex-col gap-1 w-full">
                  <span className="vr-font-display text-[13px] font-medium text-[#EDF3F5]">
                    Password
                  </span>
                  <div className="relative flex items-center">
                    <Lock
                      aria-hidden="true"
                      className="w-[18px] h-[18px] text-[#849B9F] absolute left-3 pointer-events-none"
                    />
                    <input
                      id="vr-auth-password"
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete={isSignUp ? 'new-password' : 'current-password'}
                      minLength={isSignUp ? 6 : 1}
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        if (passwordError) setPasswordError('');
                        if (error) setError('');
                      }}
                      onFocus={() => setFocusedField('password')}
                      onBlur={() => setFocusedField((prev) => (prev === 'password' ? 'none' : prev))}
                      placeholder={isSignUp ? 'At least 6 characters' : 'Enter your password'}
                      aria-invalid={passwordError ? 'true' : undefined}
                      className={`vr-stitch-input min-h-11 pl-10 pr-11 py-2.5 ${
                        passwordError ? 'vr-stitch-input--invalid' : ''
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      title={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2 inline-flex items-center justify-center w-8 h-8 rounded-[6px] text-[#849B9F] hover:text-[#EDF3F5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1CE0CF]"
                    >
                      {showPassword ? (
                        <EyeOff className="w-[18px] h-[18px]" aria-hidden="true" />
                      ) : (
                        <Eye className="w-[18px] h-[18px]" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                  {passwordError && (
                    <span role="alert" className="vr-font-body text-[13px] text-[#FFB4AB]">
                      {passwordError}
                    </span>
                  )}
                </label>

                {/* Confirm Password (Create Account only) */}
                {isSignUp && (
                  <label className="flex flex-col gap-1 w-full">
                    <span className="vr-font-display text-[13px] font-medium text-[#EDF3F5]">
                      Confirm password
                    </span>
                    <div className="relative flex items-center">
                      <ShieldCheck
                        aria-hidden="true"
                        className="w-[18px] h-[18px] text-[#849B9F] absolute left-3 pointer-events-none"
                      />
                      <input
                        id="vr-auth-confirm-password"
                        name="confirmPassword"
                        type={showConfirmPassword ? 'text' : 'password'}
                        required
                        autoComplete="new-password"
                        value={confirmPassword}
                        onChange={(e) => {
                          setConfirmPassword(e.target.value);
                          if (confirmError) setConfirmError('');
                          if (error) setError('');
                        }}
                        onFocus={() => setFocusedField('confirm')}
                        onBlur={() => setFocusedField((prev) => (prev === 'confirm' ? 'none' : prev))}
                        placeholder="Re-enter your password"
                        aria-invalid={confirmError ? 'true' : undefined}
                        className={`vr-stitch-input min-h-11 pl-10 pr-11 py-2.5 ${
                          confirmError ? 'vr-stitch-input--invalid' : ''
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowConfirmPassword((prev) => !prev)}
                        aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                        title={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                        className="absolute right-2 inline-flex items-center justify-center w-8 h-8 rounded-[6px] text-[#849B9F] hover:text-[#EDF3F5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1CE0CF]"
                      >
                        {showConfirmPassword ? (
                          <EyeOff className="w-[18px] h-[18px]" aria-hidden="true" />
                        ) : (
                          <Eye className="w-[18px] h-[18px]" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                    {confirmError && (
                      <span role="alert" className="vr-font-body text-[13px] text-[#FFB4AB]">
                        {confirmError}
                      </span>
                    )}
                  </label>
                )}

                {/* Forgot Password Info Link (Sign In only) */}
                {!isSignUp && (
                  <div className="flex items-center justify-end">
                    <button
                      type="button"
                      onClick={() => switchView('reset-info')}
                      className="vr-font-display text-[13px] font-medium text-[#1CE0CF] hover:text-[#22D3EE] transition-colors focus-visible:outline-none focus-visible:underline"
                    >
                      Forgot password?
                    </button>
                  </div>
                )}

                {/* Primary Submit */}
                <button
                  type="submit"
                  disabled={loading}
                  className="vr-stitch-submit w-full min-h-11 mt-1 inline-flex items-center justify-center gap-2 px-6 py-3 rounded-[10px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#22D3EE] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0B1215]"
                >
                  {loading && (
                    <span
                      className="w-4 h-4 border-2 border-[#022624]/30 border-t-[#022624] rounded-full vr-spinner"
                      aria-hidden="true"
                    />
                  )}
                  <span>
                    {loading
                      ? loadingPhase || (isSignUp ? 'Creating workspace…' : 'Verifying credentials…')
                      : isSignUp
                        ? 'Create Account'
                        : 'Sign In'}
                  </span>
                  {!loading && <ArrowRight className="w-[18px] h-[18px]" aria-hidden="true" />}
                </button>
              </form>

              {!isSignUp && (
                <div className="flex items-center gap-4" role="separator">
                  <div className="h-px flex-1 bg-[#1B2E33]" />
                  <span className="vr-font-display text-[12px] text-[#849B9F]">OR</span>
                  <div className="h-px flex-1 bg-[#1B2E33]" />
                </div>
              )}

              <div className="text-center">
                <p className="vr-font-body text-[13px] text-[#9DB2B5]">
                  {isSignUp ? 'Already have an account? ' : 'New to VaultRoom? '}
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => switchView(isSignUp ? 'signin' : 'signup')}
                    className="vr-font-display text-[13px] font-medium text-[#1CE0CF] hover:text-[#22D3EE] transition-colors focus-visible:outline-none focus-visible:underline"
                  >
                    {isSignUp ? 'Sign in' : 'Create an account.'}
                  </button>
                </p>
              </div>
            </section>
          ) : (
            /* VIEW 3: ZERO-KNOWLEDGE PASSWORD INFO (no simulated reset) */
            <section
              key="reset-info"
              className="vr-view-animate flex flex-col gap-4 my-auto"
              aria-labelledby="vr-reset-heading"
            >
              <header className="flex flex-col gap-1">
                <h2
                  id="vr-reset-heading"
                  className="vr-font-display text-[24px] leading-[30px] tracking-[-0.4px] font-semibold text-[#EDF3F5]"
                >
                  Zero-knowledge recovery
                </h2>
                <p className="vr-font-body text-[14px] leading-[21px] text-[#9DB2B5]">
                  VaultRoom encrypts workspace data client-side and does not store plaintext credentials or offer remote password resets.
                </p>
              </header>

              <div className="rounded-[10px] px-4 py-3 border border-[#1CE0CF]/30 bg-[#0F2B2E]/45 vr-font-body text-[13px] leading-[20px] text-[#E2EAEC]">
                If you lost access to your credentials, register a new account and ask your room host to admit you to the workspace.
              </div>

              <div className="text-center pt-1">
                <button
                  type="button"
                  onClick={() => switchView('signin')}
                  className="inline-flex items-center gap-1.5 vr-font-display text-[13px] font-medium text-[#1CE0CF] hover:text-[#22D3EE] transition-colors focus-visible:outline-none focus-visible:underline"
                >
                  <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                  <span>Back to Sign In</span>
                </button>
              </div>
            </section>
          )}

          {/* Bottom Card Footer */}
          <footer className="pt-4 mt-6 border-t border-[#1B2E33]/60 flex items-center justify-between text-[#849B9F]">
            <div className="inline-flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="vr-font-display text-[12px]">End-to-end encrypted</span>
            </div>
            <span className="vr-font-display text-[12px]">VAULTROOM</span>
          </footer>
        </main>
      </div>
    </div>
  );
}

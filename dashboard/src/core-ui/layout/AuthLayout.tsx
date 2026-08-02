import React from 'react';
import { FileText, GitBranch, LayoutTemplate, ArrowRight, Bot, Cpu, Cog, Target, Radar, Zap, Binary, Puzzle, Microchip, Wrench, Database, Settings } from 'lucide-react';
import { APP_DISPLAY_NAME, APP_DISPLAY_NAME_ACCENT, APP_DISPLAY_NAME_PRIMARY } from '@/core-ui/constants/appDisplayName';

interface AuthLayoutProps {
  children: React.ReactNode;
}

function PhtnLogo({ size = 32, className = '' }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={Math.round(size * 0.912)} viewBox="0 0 50 46" fill="none" xmlns="http://www.w3.org/2000/svg" className={className}>
      <g clipPath="url(#phtn-clip)">
        <path d="M5.37728 29.1307L1.28653 28.3073C-0.406189 27.2673 0.052257 25.0484 0.0610732 23.393C0.0787058 20.8015 -0.044722 18.1146 0.0610732 15.5404C0.105155 14.3703 0.202134 13.7463 1.05731 12.8969C3.85207 10.132 7.06119 7.6272 9.85595 4.84501C10.2174 4.61099 10.4378 4.25563 10.8434 4.09095C18.8485 2.67819 26.889 1.33476 34.9118 0C35.2027 0.0433364 35.4672 0.112675 35.6964 0.303355L48.0392 9.56867C48.7445 10.1494 49.2118 11.0074 49.2823 11.9088C49.5027 14.6477 49.2294 17.8719 49.2206 20.6455C49.2118 23.419 49.203 26.4005 49.1589 29.2694C49.1324 30.8902 49.5997 33.9931 48.2243 35.0678C43.8427 37.226 39.3728 39.2628 34.9382 41.3256L12.06 45.1738C10.9492 45.2605 10.623 45.0265 9.92648 44.2551C8.7451 42.9637 7.15817 41.1089 6.15312 39.7048C5.65059 39.0027 5.3861 38.3527 5.32439 37.486L5.37728 29.1394V29.1307ZM17.3145 42.6257L34.5239 38.8207C37.9975 37.0959 41.4975 35.4318 44.9535 33.6724C45.2268 33.5337 46.9372 32.6843 46.9989 32.589C47.0518 32.4936 47.0606 32.3549 47.0694 32.2423C47.0342 25.5078 47.184 18.7733 47.1576 12.0562L47.0342 11.8828L34.9294 2.44417C28.0615 3.47558 21.2201 4.73233 14.3522 5.76374C14.317 5.90242 14.3875 5.85908 14.4316 5.90242C17.7112 8.65861 21.5551 11.0248 24.8789 13.7636C25.3902 14.3183 25.7781 15.0897 25.8398 15.8438C26.0603 18.2706 25.7869 21.2175 25.7781 23.6877C25.7517 28.1513 25.7605 32.6063 25.7252 37.0699C25.6194 37.9107 25.3197 38.7341 24.5527 39.1934C22.8247 40.2335 20.4884 40.9355 18.681 41.9236L17.3145 42.6257ZM6.86723 30.2575L6.83197 37.8067C8.18086 39.4881 9.58264 41.1262 11.0197 42.7297L23.5388 36.5152C23.5564 36.3246 23.6005 36.1339 23.6181 35.9345C23.7857 33.291 23.6622 30.2401 23.6799 27.5533C23.7063 23.7137 23.6799 19.8827 23.7151 16.0431L23.4683 15.7484L11.3723 6.35311L11.1343 6.41378C7.94282 9.32599 4.63672 12.1169 1.48049 15.0551C1.38351 16.1818 1.45404 17.3259 1.43641 18.4613C1.43641 18.6 1.3747 18.73 1.3747 18.8687C1.33943 21.2782 1.3747 23.6877 1.40115 26.0972L1.44523 26.2012L5.42136 26.9292C5.439 26.0452 5.40373 25.1611 5.42136 24.2857C5.42136 24.147 5.48308 24.017 5.48308 23.8783C5.50953 22.3442 5.14806 19.016 6.05614 17.8459C7.43147 16.7885 8.87734 15.3757 10.3232 14.431C10.8257 14.1017 11.2577 13.989 11.8308 14.249C13.4001 15.5924 15.3749 16.8752 16.8472 18.288C18.3196 19.7007 17.8259 22.1102 17.8082 23.9304C17.7906 25.7505 17.9405 27.718 17.8082 29.4601C17.7553 30.1448 17.5437 30.8382 17.0765 31.3582C15.5865 32.2336 13.982 33.161 12.4215 33.9151C11.6016 34.3137 11.1079 34.4524 10.332 33.8197C9.38869 33.0483 8.29547 31.6182 7.39621 30.6995C7.3345 30.6302 6.91131 30.1881 6.8496 30.2575H6.86723ZM11.0902 16.4678L7.11409 19.458C6.92013 19.6054 6.85842 19.8221 6.86723 20.0474L6.88487 27.5966C8.0398 28.81 9.19473 30.0408 10.3849 31.2369C10.7288 31.5836 11.0285 32.0949 11.5134 31.6876L15.8069 29.3041C15.9568 29.1567 15.8863 28.6714 15.9568 28.4373L15.9392 20.4721C15.9127 20.3941 15.613 20.1254 15.5248 20.0387C14.4051 18.9987 12.8094 17.6292 11.5928 16.7105C11.4517 16.6065 11.2666 16.4072 11.0902 16.4505V16.4678Z" fill="#E8B867"/>
        <path d="M29.9302 22.2142C29.9302 24.3463 30.3534 26.7818 31.0939 28.0299L35.3963 26.7992C36.1104 25.3864 36.2955 24.329 36.4718 22.2228C36.6482 20.1167 36.1368 17.8285 35.3963 16.5891L31.0939 17.4732C30.3534 18.7126 29.9302 20.0907 29.9302 22.2315V22.2142Z" fill="rgba(255,255,255,0.15)"/>
        <path d="M38.7993 20.4546C38.7993 22.4568 38.9933 24.3983 39.6986 25.5597L43.4896 24.3983C44.1773 23.0895 44.3536 21.33 44.3536 19.9173C44.3536 17.7938 44.1596 16.1557 43.4543 14.9856L39.6898 15.6876C38.9757 17.1004 38.7905 18.4352 38.7905 20.446L38.7993 20.4546Z" fill="rgba(255,255,255,0.15)"/>
      </g>
      <defs>
        <clipPath id="phtn-clip">
          <rect width="50" height="45.576" fill="white"/>
        </clipPath>
      </defs>
    </svg>
  );
}

export function AuthLayout({ children }: AuthLayoutProps) {
  return (
    <div className="relative box-border min-h-screen w-full max-w-full overflow-x-hidden bg-background text-foreground">
      {/* Full-screen branding background (same treatment on login and hero columns) */}
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.12]"
        style={{
          backgroundImage:
            'linear-gradient(rgba(232,184,103,0.18) 1px, transparent 1px), linear-gradient(90deg, rgba(232,184,103,0.18) 1px, transparent 1px)',
          backgroundSize: '48px 48px',
        }}
      />
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
        <div
          className="h-[500px] w-[500px] rounded-full blur-[120px]"
          style={{ background: 'rgba(232,184,103,0.12)', animation: 'breathe 7s ease-in-out infinite' }}
        />
      </div>

      <div className="relative z-10 grid min-h-screen w-full min-w-0 grid-cols-1 md:grid-cols-[minmax(0,65%)_minmax(0,35%)]">
      {/* â”€â”€ Left branding panel â”€â”€ */}
      <div className="relative hidden min-h-0 min-w-0 flex-col justify-between overflow-hidden p-6 md:flex lg:p-10 xl:p-12">

        <style>{`
          @keyframes breathe {
            0%, 100% { transform: scale(1);   opacity: 0.6; }
            50%       { transform: scale(1.15); opacity: 1;   }
          }
          @keyframes fadeUp {
            from { opacity: 0; transform: translateY(20px); }
            to   { opacity: 1; transform: translateY(0); }
          }
          @keyframes pipelineFlow {
            0%   { background-position: 0% 0%; }
            100% { background-position: 0% 300%; }
          }
          @keyframes stepActivate {
            0%, 12%  { border-color: rgba(232,184,103,0.85); background: rgba(232,184,103,0.18); box-shadow: 0 0 18px 4px rgba(232,184,103,0.35); }
            20%, 100% { border-color: rgba(232,184,103,0.35); background: rgba(232,184,103,0.07); box-shadow: 0 0 0 0 transparent; }
          }
          @keyframes stepTextActivate {
            0%, 12%  { color: #E8B867; }
            20%, 100% { color: hsl(var(--foreground)); }
          }
          @keyframes stepSubActivate {
            0%, 12%  { color: rgba(232,184,103,0.7); }
            20%, 100% { color: hsl(var(--muted-foreground)); }
          }
          @keyframes particleDrop {
            0%   { top: 0%; opacity: 0; }
            10%  { opacity: 1; }
            90%  { opacity: 1; }
            100% { top: 100%; opacity: 0; }
          }
          .step-node {
            transition: box-shadow 0.25s, border-color 0.25s, background 0.25s;
            animation: stepActivate 5s ease-in-out infinite;
          }
          .step-item:nth-child(1) .step-node { animation-delay: 0s; }
          .step-item:nth-child(2) .step-node { animation-delay: 1s; }
          .step-item:nth-child(3) .step-node { animation-delay: 2s; }
          .step-item:nth-child(4) .step-node { animation-delay: 3s; }
          .step-item .step-label {
            transition: color 0.2s;
            animation: stepTextActivate 5s ease-in-out infinite;
          }
          .step-item:nth-child(1) .step-label { animation-delay: 0s; }
          .step-item:nth-child(2) .step-label { animation-delay: 1s; }
          .step-item:nth-child(3) .step-label { animation-delay: 2s; }
          .step-item:nth-child(4) .step-label { animation-delay: 3s; }
          .step-item .step-sub {
            animation: stepSubActivate 5s ease-in-out infinite;
          }
          .step-item:nth-child(1) .step-sub { animation-delay: 0s; }
          .step-item:nth-child(2) .step-sub { animation-delay: 1s; }
          .step-item:nth-child(3) .step-sub { animation-delay: 2s; }
          .step-item:nth-child(4) .step-sub { animation-delay: 3s; }
          .step-connector {
            position: relative;
            overflow: hidden;
          }
          .step-connector::after {
            content: '';
            position: absolute;
            left: 50%;
            width: 4px;
            height: 8px;
            margin-left: -2px;
            border-radius: 4px;
            background: #E8B867;
            opacity: 0;
            animation: particleDrop 1.2s ease-in-out infinite;
          }
          .step-item:nth-child(1) .step-connector::after { animation-delay: 0.3s; }
          .step-item:nth-child(2) .step-connector::after { animation-delay: 1.3s; }
          .step-item:nth-child(3) .step-connector::after { animation-delay: 2.3s; }
          .step-item:hover .step-node {
            border-color: rgba(232,184,103,0.95) !important;
            background: rgba(232,184,103,0.22) !important;
            box-shadow: 0 0 22px 6px rgba(232,184,103,0.45) !important;
          }
          .step-item:hover .step-label {
            color: #E8B867 !important;
          }

          /* ── Floating automation icons ── */
          @keyframes floatIcon {
            0%   { transform: translate(0, 0) rotate(0deg); }
            25%  { transform: translate(3px, -6px) rotate(4deg); }
            50%  { transform: translate(-2px, -10px) rotate(-3deg); }
            75%  { transform: translate(4px, -4px) rotate(2deg); }
            100% { transform: translate(0, 0) rotate(0deg); }
          }

          /* ── Workflow Infographic Animation ── */
          @keyframes cardAppear1 { 0%{opacity:0;transform:translateY(6px) scale(0.96)} 5%,28%{opacity:1;transform:translateY(0) scale(1)} 33%,100%{opacity:0;transform:translateY(-4px) scale(0.96)} }
          @keyframes cardAppear2 { 0%,33%{opacity:0;transform:translateY(6px) scale(0.96)} 38%,61%{opacity:1;transform:translateY(0) scale(1)} 66%,100%{opacity:0;transform:translateY(-4px) scale(0.96)} }
          @keyframes cardAppear3 { 0%,66%{opacity:0;transform:translateY(6px) scale(0.96)} 71%,94%{opacity:1;transform:translateY(0) scale(1)} 99%,100%{opacity:0;transform:translateY(-4px) scale(0.96)} }
          @keyframes flowDown {
            0%   { top: 0; opacity: 0; }
            5%   { opacity: 0.8; }
            95%  { opacity: 0.8; }
            100% { top: 100%; opacity: 0; }
          }
          @keyframes aiSpin {
            from { transform: rotate(0deg); }
            to   { transform: rotate(360deg); }
          }
          @keyframes aiBreathe {
            0%,100% { box-shadow: 0 0 12px 3px rgba(232,184,103,0.15); }
            50%     { box-shadow: 0 0 24px 8px rgba(232,184,103,0.3); }
          }
          @keyframes resultPopIn {
            from { opacity: 0; transform: translateY(8px) scale(0.9); }
            to   { opacity: 1; transform: translateY(0) scale(1); }
          }
        `}</style>

        {/* ── Workflow Infographic (center gap) ── */}
        <div
          className="pointer-events-none absolute hidden lg:flex items-center justify-center"
          style={{ left: '72%', top: '56%', transform: 'translate(-50%, -50%)', width: 300, height: 400 }}
        >
          <div style={{ transform: 'scale(1.15)', transformOrigin: 'center' }}>
            <div className="flex flex-col items-center w-[220px]" style={{ animation: 'fadeUp 0.8s ease 0.5s both' }}>
              {/* === TOP: Input cards cycling through source types === */}
              <div className="relative h-[52px] w-[160px] mb-3">
                {/* Card 1: PRD Document */}
                <div className="absolute inset-0 rounded-lg border border-[#E8B867]/20 bg-background px-3 py-2 flex items-center gap-2.5" style={{ animation: 'cardAppear1 8s ease-in-out infinite' }}>
                  <div className="absolute inset-0 rounded-lg bg-[#E8B867]/[0.04]"></div>
                  <div className="w-7 h-7 rounded-md bg-[#E8B867]/10 border border-[#E8B867]/20 flex items-center justify-center shrink-0 relative z-10">
                    <FileText size={14} color="#E8B867" strokeWidth={1.6} style={{ opacity: 0.7 }} />
                  </div>
                  <div className="min-w-0 relative z-10">
                    <p className="text-[10px] font-semibold text-[#E8B867]/80 leading-tight">Raw PRD</p>
                    <p className="text-[8px] text-muted-foreground/50 leading-tight mt-0.5">Unstructured text</p>
                  </div>
                </div>
                {/* Card 2: Email/MOM */}
                <div className="absolute inset-0 rounded-lg border border-[#E8B867]/20 bg-background px-3 py-2 flex items-center gap-2.5" style={{ animation: 'cardAppear2 8s ease-in-out infinite' }}>
                  <div className="absolute inset-0 rounded-lg bg-[#E8B867]/[0.04]"></div>
                  <div className="w-7 h-7 rounded-md bg-[#E8B867]/10 border border-[#E8B867]/20 flex items-center justify-center shrink-0 relative z-10">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#E8B867" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" style={{ opacity: 0.7 }}><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/></svg>
                  </div>
                  <div className="min-w-0 relative z-10">
                    <p className="text-[10px] font-semibold text-[#E8B867]/80 leading-tight">Emails & MOM</p>
                    <p className="text-[8px] text-muted-foreground/50 leading-tight mt-0.5">Meeting notes</p>
                  </div>
                </div>
                {/* Card 3: Screenshot */}
                <div className="absolute inset-0 rounded-lg border border-[#E8B867]/20 bg-background px-3 py-2 flex items-center gap-2.5" style={{ animation: 'cardAppear3 8s ease-in-out infinite' }}>
                  <div className="absolute inset-0 rounded-lg bg-[#E8B867]/[0.04]"></div>
                  <div className="w-7 h-7 rounded-md bg-[#E8B867]/10 border border-[#E8B867]/20 flex items-center justify-center shrink-0 relative z-10">
                    <LayoutTemplate size={14} color="#E8B867" strokeWidth={1.6} style={{ opacity: 0.7 }} />
                  </div>
                  <div className="min-w-0 relative z-10">
                    <p className="text-[10px] font-semibold text-[#E8B867]/80 leading-tight">UI Screenshots</p>
                    <p className="text-[8px] text-muted-foreground/50 leading-tight mt-0.5">Figma exports</p>
                  </div>
                </div>
              </div>

          {/* === ARROW: Input → AI === */}
          <div className="relative w-[1px] h-[32px] bg-gradient-to-b from-[#E8B867]/20 to-[#E8B867]/10 overflow-hidden">
            <div className="absolute w-[3px] h-[6px] left-1/2 -translate-x-1/2 rounded-full bg-[#E8B867]/60" style={{ animation: 'flowDown 1.5s linear infinite' }} />
          </div>
          <svg width="8" height="6" className="mb-1 -mt-0.5" style={{ opacity: 0.3 }}><path d="M4 6 L0 0 L8 0 Z" fill="#E8B867"/></svg>

          {/* === MIDDLE: AI Processing Engine === */}
          <div className="relative flex items-center justify-center my-2">
            {/* Rotating outer ring */}
            <div className="absolute w-[72px] h-[72px] rounded-full border border-dashed border-[#E8B867]/15" style={{ animation: 'aiSpin 10s linear infinite', borderTopColor: 'rgba(232,184,103,0.35)' }} />
            {/* Inner ring reverse */}
            <div className="absolute w-[54px] h-[54px] rounded-full border border-dotted border-[#E8B867]/10" style={{ animation: 'aiSpin 7s linear reverse infinite', borderRightColor: 'rgba(232,184,103,0.3)' }} />
            {/* Core */}
            <div className="relative w-10 h-10 rounded-full border border-[#E8B867]/25 bg-[#E8B867]/[0.06] flex items-center justify-center" style={{ animation: 'aiBreathe 3s ease-in-out infinite' }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#E8B867" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{ opacity: 0.65 }}>
                <path d="M12 2a4 4 0 0 1 4 4c0 1.95-2 3-2 8h-4c0-5-2-6.05-2-8a4 4 0 0 1 4-4Z"/><path d="M10 14h4"/><path d="M10 17h4"/><path d="M12 20v2"/>
              </svg>
            </div>
            {/* Label */}
            <span className="absolute -bottom-5 text-[9px] font-bold uppercase tracking-[0.18em] text-[#E8B867]/50">AI Agents</span>
          </div>

          {/* === ARROW: AI → Outputs === */}
          <svg width="8" height="6" className="mt-6 mb-0.5" style={{ opacity: 0.3 }}><path d="M4 6 L0 0 L8 0 Z" fill="#E8B867"/></svg>
          <div className="relative w-[1px] h-[28px] bg-gradient-to-b from-[#E8B867]/10 to-[#E8B867]/20 overflow-hidden">
            <div className="absolute w-[3px] h-[6px] left-1/2 -translate-x-1/2 rounded-full bg-[#E8B867]/60" style={{ animation: 'flowDown 1.5s linear 0.5s infinite' }} />
          </div>

          {/* === BOTTOM: Output artifacts grid === */}
          <div className="grid grid-cols-2 gap-2 mt-3 w-[188px]">
            {(['Epics & Stories', 'UI Components'] as const).map((label, i) => (
              <div
                key={label}
                className="rounded-md border border-[#E8B867]/15 bg-[#E8B867]/[0.03] px-2 py-1.5 text-center"
                style={{ animation: `resultPopIn 0.5s ease ${0.8 + i * 0.15}s both` }}
              >
                <p className="text-[9px] font-semibold text-[#E8B867]/60 leading-tight">{label}</p>
              </div>
            ))}
            <div
              className="col-span-2 rounded-md border border-[#E8B867]/15 bg-[#E8B867]/[0.03] px-2 py-1.5 text-center"
              style={{ animation: `resultPopIn 0.5s ease ${0.8 + 2 * 0.15}s both` }}
            >
              <p className="text-[9px] font-semibold text-[#E8B867]/60 leading-tight">Jira Tickets</p>
            </div>
          </div>

            {/* Subtle tagline */}
            <p className="mt-4 text-[8px] uppercase tracking-[0.15em] text-muted-foreground/30 text-center">Minutes, not weeks</p>
            </div>
          </div>
        </div>

        {/* Logo */}
        <div className="relative z-10 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1" style={{ animation: 'fadeUp 0.5s ease both' }}>
          <PhtnLogo size={32} />
          <span className="text-sm font-semibold text-foreground">PHTN.ai</span>
          <span className="text-xs text-muted-foreground/70">A Photon Group Company</span>
        </div>

        {/* ── Floating Automation Icons (scattered background) ── */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden" style={{ animation: 'fadeUp 1.2s ease 0.3s both' }}>
          {([
            { Icon: Bot,       x: '6%',  y: '12%', size: 30, opacity: 0.08, dur: '14s', delay: '0s' },
            { Icon: Cpu,       x: '28%', y: '5%',  size: 26, opacity: 0.06, dur: '18s', delay: '2s' },
            { Icon: Cog,       x: '52%', y: '8%',  size: 32, opacity: 0.05, dur: '20s', delay: '1s' },
            { Icon: Target,    x: '70%', y: '16%', size: 24, opacity: 0.06, dur: '16s', delay: '3s' },
            { Icon: Radar,     x: '86%', y: '6%',  size: 28, opacity: 0.05, dur: '22s', delay: '0.5s' },
            { Icon: Microchip, x: '5%',  y: '42%', size: 26, opacity: 0.06, dur: '17s', delay: '4s' },
            { Icon: Zap,       x: '18%', y: '65%', size: 22, opacity: 0.08, dur: '15s', delay: '1.5s' },
            { Icon: Binary,    x: '42%', y: '75%', size: 24, opacity: 0.05, dur: '19s', delay: '2.5s' },
            { Icon: Puzzle,    x: '66%', y: '84%', size: 22, opacity: 0.06, dur: '21s', delay: '0.8s' },
            { Icon: Wrench,    x: '80%', y: '70%', size: 26, opacity: 0.05, dur: '16s', delay: '3.5s' },
            { Icon: Database,  x: '92%', y: '45%', size: 24, opacity: 0.08, dur: '18s', delay: '1.2s' },
            { Icon: Settings,  x: '34%', y: '36%', size: 22, opacity: 0.04, dur: '23s', delay: '5s' },
            { Icon: Bot,       x: '55%', y: '58%', size: 24, opacity: 0.05, dur: '20s', delay: '2.8s' },
            { Icon: Cpu,       x: '75%', y: '35%', size: 22, opacity: 0.06, dur: '17s', delay: '4.2s' },
            { Icon: Cog,       x: '10%', y: '88%', size: 28, opacity: 0.06, dur: '19s', delay: '1.8s' },
            { Icon: Target,    x: '48%', y: '92%', size: 20, opacity: 0.05, dur: '22s', delay: '3.2s' },
          ] as { Icon: React.ElementType; x: string; y: string; size: number; opacity: number; dur: string; delay: string }[]).map(({ Icon, x, y, size, opacity, dur, delay }, i) => (
            <Icon
              key={i}
              size={size}
              className="absolute text-[#E8B867]"
              strokeWidth={1.5}
              style={{
                left: x,
                top: y,
                opacity,
                animation: `floatIcon ${dur} ease-in-out ${delay} infinite`,
              }}
            />
          ))}
        </div>

        {/* Hero text centre of gravity */}
        <div className="relative z-10 space-y-8" style={{ animation: 'fadeUp 0.6s ease 0.1s both' }}>

          {/* Headline */}
          <div>
            <p className="text-xs font-semibold tracking-[0.2em] uppercase text-[#E8B867] mb-4">AI-Native BA Platform</p>
            <h1 className="text-4xl font-extrabold tracking-tight leading-[1.1] sm:text-5xl lg:text-6xl">
              {APP_DISPLAY_NAME_PRIMARY}{' '}
              <span className="text-[#E8B867]">{APP_DISPLAY_NAME_ACCENT}</span>
            </h1>
            <p className="mt-5 text-base text-muted-foreground leading-relaxed max-w-[320px]">
              From raw requirements to Jira-ready artifacts in minutes.
            </p>
          </div>

          {/* Vertical timeline stepper */}
          <div className="relative">
            {[
              { icon: FileText,       step: '01', label: 'Structure the PRD',        sub: 'AI-structured, quality-scored' },
              { icon: GitBranch,      step: '02', label: 'Generate Epics & Stories', sub: 'With acceptance criteria' },
              { icon: LayoutTemplate, step: '03', label: 'Frontend Creation',       sub: 'UI flows & components' },
              { icon: ArrowRight,     step: '04', label: 'Sync to Jira',             sub: 'One-click artifact push' },
            ].map(({ icon: Icon, step, label, sub }, i) => (
              <div
                key={step}
                className="step-item flex gap-4 cursor-default"
                style={{ animation: `fadeUp 0.5s ease ${0.2 + i * 0.09}s both` }}
              >
                {/* Node + connector */}
                <div className="flex flex-col items-center shrink-0">
                  <div className="step-node w-9 h-9 rounded-full border border-[#E8B867]/40 bg-[#E8B867]/10 flex items-center justify-center">
                    <span className="text-[11px] font-bold text-[#E8B867] tracking-wider">{step}</span>
                  </div>
                  {i < 3 && (
                    <div className="step-connector w-px min-h-[32px] flex-1 my-1" style={{
                      background: 'linear-gradient(to bottom, rgba(232,184,103,0.25), rgba(232,184,103,0.04))'
                    }} />
                  )}
                </div>

                {/* Content */}
                <div className="pb-5 pt-1.5 min-w-0">
                  <div className="flex items-center gap-2 mb-0.5">
                    <Icon size={12} className="text-[#E8B867]/80 shrink-0" strokeWidth={2.2} />
                    <span className="step-label text-sm font-semibold text-foreground">{label}</span>
                  </div>
                  <p className="step-sub text-xs text-muted-foreground pl-[20px]">{sub}</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Footer tagline */}
        <div className="relative z-10" style={{ animation: 'fadeUp 0.5s ease 0.55s both' }}>
          <div className="flex items-center gap-2">
            <span className="w-1.5 h-1.5 rounded-full bg-[#E8B867] animate-pulse" />
            <span className="text-xs text-muted-foreground/70 tracking-wide">Powered by PHTN.ai agents</span>
          </div>
        </div>
      </div>

      {/* â”€â”€ Right form panel â”€â”€ */}
      <div className="flex min-h-screen w-full min-w-0 flex-col items-center justify-center px-4 py-8 sm:px-6 md:px-5 md:py-10 lg:px-8">
        <div className="w-full min-w-0 max-w-[400px]">
          <div className="md:hidden flex items-center gap-2 mb-8">
            <PhtnLogo size={26} />
            <span className="text-sm font-semibold text-foreground">PHTN.ai</span>
          </div>
          <p className="text-xs font-semibold tracking-widest uppercase text-[#E8B867] mb-2">Welcome back</p>
          <h2 className="text-2xl font-bold text-foreground mb-8">{APP_DISPLAY_NAME}</h2>
          {children}
        </div>
      </div>
      </div>
    </div>
  );
}

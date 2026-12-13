import { useId, useRef } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { MotionPathPlugin } from 'gsap/MotionPathPlugin';

gsap.registerPlugin(useGSAP, MotionPathPlugin);

/**
 * Parameterized 16:9 (1600x900) vector overlay scenes aligned to each generated visual.
 * Animates continuous directional packet flow + heartbeat pulses via GSAP MotionPathPlugin.
 */
const SCENE_CONFIGS = {
  'cluster-streams': {
    hudLabel: 'LIVE STREAMS // 12 CONDUITS',
    hudColor: 'text-emerald-400',
    dashLength: '10 14',
    dashSpeed: 0.85,
    paths: [
      { id: 'bl-em', d: 'M 248 900 L 748 614', color: '#10b981', duration: 2.1, delay: 0 },
      { id: 'bl-in', d: 'M 304 900 L 768 634', color: '#818cf8', duration: 2.35, delay: 0.85 },
      { id: 'br-em', d: 'M 1352 900 L 852 614', color: '#10b981', duration: 2.05, delay: 0.35 },
      { id: 'br-am', d: 'M 1296 900 L 832 634', color: '#f59e0b', duration: 2.4, delay: 1.1 },
      { id: 'tl-top', d: 'M 288 0 L 692 232', color: '#f59e0b', duration: 1.9, delay: 0.25 },
      {
        id: 'tl-side',
        d: 'M 0 264 L 548 580 Q 608 615 724 612',
        color: '#f43f5e',
        duration: 2.6,
        delay: 0.15,
      },
      {
        id: 'tl-loop',
        d: 'M 342 584 Q 295 628 362 666 L 560 778 Q 618 810 668 780 L 748 730',
        color: '#818cf8',
        duration: 2.45,
        delay: 0.65,
      },
      { id: 'tr-top', d: 'M 1312 0 L 908 232', color: '#818cf8', duration: 1.95, delay: 0.5 },
      {
        id: 'tr-side',
        d: 'M 1600 264 L 1052 580 Q 992 615 876 612',
        color: '#10b981',
        duration: 2.55,
        delay: 0.4,
      },
      {
        id: 'tr-loop',
        d: 'M 1258 584 Q 1305 628 1238 666 L 1040 778 Q 982 810 932 780 L 852 730',
        color: '#f59e0b',
        duration: 2.5,
        delay: 0.95,
      },
      { id: 'core-l', d: 'M 724 616 L 724 278', color: '#10b981', duration: 1.6, delay: 0.2 },
      { id: 'core-r', d: 'M 876 616 L 876 278', color: '#818cf8', duration: 1.6, delay: 0.9 },
    ],
    pulses: [
      {
        type: 'polygon',
        points: '800,520 960,612 800,704 640,612',
        color: '#10b981',
        origin: '800 612',
        scaleFrom: 0.82,
        scaleTo: 1.24,
        delay: 0,
      },
      {
        type: 'polygon',
        points: '800,152 882,198 800,244 718,198',
        color: '#818cf8',
        origin: '800 198',
        scaleFrom: 0.78,
        scaleTo: 1.32,
        delay: 0.8,
      },
    ],
  },

  'chaos-storm': {
    hudLabel: 'LIVE BUFFER // STORM DAMPENED',
    hudColor: 'text-amber-300',
    dashLength: '10 14',
    dashSpeed: 0.75,
    paths: [
      // Incoming jagged fault waves -> queue buffer wall
      {
        id: 'in-am-1',
        d: 'M 0 658 L 155 568 L 220 578 L 315 470 L 420 495 L 545 415 L 692 396',
        color: '#f59e0b',
        duration: 1.75,
        delay: 0,
      },
      {
        id: 'in-am-2',
        d: 'M 30 765 L 180 655 L 270 670 L 425 510 L 530 535 L 680 435',
        color: '#f59e0b',
        duration: 1.9,
        delay: 0.55,
      },
      {
        id: 'in-rs-1',
        d: 'M 75 862 L 245 735 L 350 755 L 495 570 L 605 565 L 712 475',
        color: '#f43f5e',
        duration: 1.65,
        delay: 0.25,
      },
      {
        id: 'in-rs-2',
        d: 'M 160 900 L 325 785 L 415 795 L 560 635 L 655 605 L 740 515',
        color: '#f43f5e',
        duration: 1.85,
        delay: 0.85,
      },
      {
        id: 'in-rs-3',
        d: 'M 255 900 L 440 740 L 545 715 L 650 615 L 765 556',
        color: '#f43f5e',
        duration: 1.95,
        delay: 0.4,
      },
      // Smoothed downstream emerald & indigo telemetry waves -> upper right
      {
        id: 'out-in-top',
        d: 'M 865 295 L 1045 190 L 1110 198 L 1460 0',
        color: '#818cf8',
        duration: 2.2,
        delay: 0.2,
      },
      {
        id: 'out-em-top',
        d: 'M 902 335 C 1100 265 1190 225 1515 12',
        color: '#10b981',
        duration: 2.1,
        delay: 0.6,
      },
      {
        id: 'out-em-mid',
        d: 'M 936 375 L 1558 12',
        color: '#10b981',
        duration: 2.0,
        delay: 0.1,
      },
      {
        id: 'out-in-mid',
        d: 'M 968 415 C 1135 315 1290 235 1600 62',
        color: '#818cf8',
        duration: 2.25,
        delay: 0.9,
      },
      {
        id: 'out-em-bot',
        d: 'M 985 455 L 1600 104',
        color: '#10b981',
        duration: 2.15,
        delay: 0.45,
      },
      {
        id: 'out-in-bot',
        d: 'M 1020 486 L 1185 385 L 1280 395 L 1600 212',
        color: '#818cf8',
        duration: 2.35,
        delay: 0.75,
      },
    ],
    pulses: [
      {
        type: 'rect',
        x: 745,
        y: 350,
        width: 85,
        height: 210,
        rx: 6,
        color: '#10b981',
        origin: '787 455',
        scaleFrom: 0.95,
        scaleTo: 1.12,
        delay: 0.2,
      },
    ],
  },

  'rag-lattice': {
    hudLabel: 'LIVE FUSION // RRF VECTOR STREAM',
    hudColor: 'text-indigo-300',
    dashLength: '8 14',
    dashSpeed: 0.85,
    paths: [
      // Funneling left lexical + vector points into center node (760, 450)
      { id: 'vec-tl', d: 'M 145 145 Q 430 295 748 432', color: '#f59e0b', duration: 2.0, delay: 0 },
      { id: 'vec-ml-1', d: 'M 255 245 Q 485 340 748 440', color: '#f43f5e', duration: 2.15, delay: 0.55 },
      { id: 'vec-mid-1', d: 'M 95 395 Q 430 420 746 446', color: '#f59e0b', duration: 1.85, delay: 0.2 },
      { id: 'vec-mid-2', d: 'M 95 505 Q 430 480 746 454', color: '#f43f5e', duration: 1.9, delay: 0.8 },
      { id: 'vec-bl-1', d: 'M 245 655 Q 485 560 748 460', color: '#f59e0b', duration: 2.1, delay: 0.4 },
      { id: 'vec-bl-2', d: 'M 155 755 Q 430 605 748 468', color: '#f43f5e', duration: 2.25, delay: 0.95 },
      // High-speed merged emerald output laser -> right
      { id: 'rag-beam-top', d: 'M 848 446 L 1600 446', color: '#10b981', duration: 1.4, delay: 0 },
      { id: 'rag-beam-bot', d: 'M 848 454 L 1600 454', color: '#10b981', duration: 1.4, delay: 0.7 },
    ],
    pulses: [
      {
        type: 'polygon',
        points: '800,375 872,415 872,485 800,525 728,485 728,415',
        color: '#818cf8',
        origin: '800 450',
        scaleFrom: 0.86,
        scaleTo: 1.35,
        delay: 0,
      },
      {
        type: 'circle',
        cx: 848,
        cy: 450,
        r: 18,
        color: '#10b981',
        origin: '848 450',
        scaleFrom: 0.7,
        scaleTo: 1.8,
        delay: 0.5,
      },
    ],
  },

  'hero-warroom': {
    hudLabel: 'LIVE TELEMETRY // CORRELATION ENGINE',
    hudColor: 'text-emerald-400',
    dashLength: '8 12',
    dashSpeed: 0.8,
    paths: [
      // Left noisy crimson bursts converging to central funnel apex (878, 450)
      { id: 'hero-top', d: 'M 262 356 Q 570 390 878 450', color: '#f43f5e', duration: 2.0, delay: 0 },
      { id: 'hero-mid', d: 'M 255 450 L 878 450', color: '#f43f5e', duration: 1.75, delay: 0.45 },
      { id: 'hero-bot', d: 'M 262 544 Q 570 510 878 450', color: '#f43f5e', duration: 2.05, delay: 0.85 },
      // Calmed emerald wave -> splits into 3 AI reasoning nodes
      {
        id: 'hero-sine',
        d: 'M 878 450 Q 912 482 952 432 Q 992 405 1030 452 L 1096 450',
        color: '#10b981',
        duration: 1.45,
        delay: 0.2,
      },
      {
        id: 'hero-branch-1',
        d: 'M 1096 450 L 1096 360 L 1148 360',
        color: '#10b981',
        duration: 1.3,
        delay: 0.1,
      },
      {
        id: 'hero-branch-2',
        d: 'M 1096 450 L 1180 450',
        color: '#10b981',
        duration: 1.2,
        delay: 0.4,
      },
      {
        id: 'hero-branch-3',
        d: 'M 1096 450 L 1096 544 L 1148 544',
        color: '#818cf8',
        duration: 1.3,
        delay: 0.7,
      },
    ],
    pulses: [
      {
        type: 'circle',
        cx: 878,
        cy: 450,
        r: 14,
        color: '#10b981',
        origin: '878 450',
        scaleFrom: 0.65,
        scaleTo: 2.0,
        delay: 0,
      },
      {
        type: 'circle',
        cx: 1295,
        cy: 344,
        r: 7,
        color: '#818cf8',
        origin: '1295 344',
        scaleFrom: 0.7,
        scaleTo: 1.9,
        delay: 0.4,
      },
      {
        type: 'circle',
        cx: 1322,
        cy: 434,
        r: 7,
        color: '#10b981',
        origin: '1322 434',
        scaleFrom: 0.7,
        scaleTo: 1.9,
        delay: 0.8,
      },
      {
        type: 'circle',
        cx: 1295,
        cy: 528,
        r: 7,
        color: '#818cf8',
        origin: '1295 528',
        scaleFrom: 0.7,
        scaleTo: 1.9,
        delay: 1.2,
      },
    ],
  },

  'auth-vault': {
    hudLabel: 'LIVE ISOLATION // JWT + ORG VAULTS',
    hudColor: 'text-emerald-400',
    dashLength: '9 14',
    dashSpeed: 0.85,
    paths: [
      // Top isometric 30-degree JWT/TLS ingress streams converging onto central vault core
      { id: 'auth-in-tl', d: 'M 252 0 L 664 238', color: '#818cf8', duration: 2.1, delay: 0.1 },
      { id: 'auth-in-tr', d: 'M 1348 0 L 936 238', color: '#818cf8', duration: 2.1, delay: 0.9 },
      // 3 Primary Org-Scoped Emerald Key Conduits riding along the drawn green pipes into each Shield
      {
        id: 'vault-left',
        d: 'M 692 348 L 626 388 Q 604 401 582 387 L 566 376 Q 546 364 526 378 Q 522 382 522 400 L 522 468 Q 522 482 508 490 L 426 534',
        color: '#10b981',
        duration: 1.9,
        delay: 0,
      },
      {
        id: 'vault-mid',
        d: 'M 800 388 L 800 548',
        color: '#10b981',
        duration: 1.35,
        delay: 0.35,
      },
      {
        id: 'vault-right',
        d: 'M 908 348 L 974 388 Q 996 401 1018 387 L 1034 376 Q 1054 364 1074 378 Q 1078 382 1078 400 L 1078 468 Q 1078 482 1092 490 L 1174 534',
        color: '#10b981',
        duration: 1.9,
        delay: 0.7,
      },
      // Isolated org vault lower isometric egress / audit streams
      { id: 'vault-out-l', d: 'M 280 760 L 38 900', color: '#f59e0b', duration: 1.85, delay: 0.4 },
      { id: 'vault-out-ml', d: 'M 780 836 L 670 900', color: '#818cf8', duration: 1.65, delay: 0.15 },
      { id: 'vault-out-mr', d: 'M 820 836 L 930 900', color: '#818cf8', duration: 1.65, delay: 0.85 },
      { id: 'vault-out-r', d: 'M 1320 760 L 1562 900', color: '#f59e0b', duration: 1.85, delay: 1.1 },
    ],
    pulses: [
      {
        type: 'polygon',
        points: '800,148 932,224 800,300 668,224',
        color: '#10b981',
        origin: '800 224',
        scaleFrom: 0.86,
        scaleTo: 1.24,
        delay: 0,
      },
      {
        type: 'circle',
        cx: 406,
        cy: 505,
        r: 28,
        color: '#818cf8',
        origin: '406 505',
        scaleFrom: 0.72,
        scaleTo: 1.95,
        delay: 0.25,
      },
      {
        type: 'circle',
        cx: 800,
        cy: 553,
        r: 28,
        color: '#818cf8',
        origin: '800 553',
        scaleFrom: 0.72,
        scaleTo: 1.95,
        delay: 0.65,
      },
      {
        type: 'circle',
        cx: 1194,
        cy: 505,
        r: 28,
        color: '#818cf8',
        origin: '1194 505',
        scaleFrom: 0.72,
        scaleTo: 1.95,
        delay: 1.05,
      },
    ],
  },
};

export function LiveSceneOverlay({ variant = 'cluster-streams', showHudBadge = true }) {
  const config = SCENE_CONFIGS[variant];
  const overlayRef = useRef(null);
  const pathRefs = useRef([]);
  const primaryRefs = useRef([]);
  const secondaryRefs = useRef([]);
  const uid = useId().replace(/:/g, '');

  useGSAP(
    () => {
      if (!config) return;

      const mm = gsap.matchMedia();

      mm.add('(prefers-reduced-motion: no-preference)', () => {
        gsap.to('.scene-conduit-dash', {
          strokeDashoffset: -36,
          duration: config.dashSpeed,
          repeat: -1,
          ease: 'none',
        });

        config.paths.forEach((stream, idx) => {
          const pathEl = pathRefs.current[idx];
          const primaryEl = primaryRefs.current[idx];
          const secondaryEl = secondaryRefs.current[idx];
          if (!pathEl) return;

          if (primaryEl) {
            gsap.to(primaryEl, {
              duration: stream.duration,
              repeat: -1,
              delay: stream.delay,
              ease: 'none',
              motionPath: {
                path: pathEl,
                align: pathEl,
                alignOrigin: [0.5, 0.5],
                autoRotate: true,
              },
            });
          }

          if (secondaryEl) {
            gsap.to(secondaryEl, {
              duration: stream.duration,
              repeat: -1,
              delay: stream.delay + stream.duration * 0.5,
              ease: 'none',
              motionPath: {
                path: pathEl,
                align: pathEl,
                alignOrigin: [0.5, 0.5],
                autoRotate: true,
              },
            });
          }
        });

        config.pulses.forEach((pulse, idx) => {
          gsap.fromTo(
            `.scene-pulse-${idx}`,
            { scale: pulse.scaleFrom, opacity: 0.75, svgOrigin: pulse.origin },
            {
              scale: pulse.scaleTo,
              opacity: 0,
              duration: 2.1,
              delay: pulse.delay || 0,
              repeat: -1,
              ease: 'power2.out',
            }
          );
        });
      });
    },
    { scope: overlayRef, dependencies: [variant] }
  );

  if (!config) return null;

  return (
    <div ref={overlayRef} className="pointer-events-none absolute inset-0 h-full w-full select-none">
      <svg
        viewBox="0 0 1600 900"
        preserveAspectRatio="xMidYMid slice"
        className="h-full w-full"
        aria-hidden="true"
      >
        <defs>
          <filter id={`scene-glow-${uid}`} x="-80%" y="-80%" width="260%" height="260%">
            <feGaussianBlur stdDeviation="3.2" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Heartbeat / Convergence Pulses */}
        {config.pulses.map((pulse, idx) => {
          const cls = `scene-pulse-${idx}`;
          if (pulse.type === 'polygon') {
            return (
              <polygon
                key={cls}
                className={cls}
                points={pulse.points}
                fill="none"
                stroke={pulse.color}
                strokeWidth="2"
                opacity="0"
              />
            );
          }
          if (pulse.type === 'rect') {
            return (
              <rect
                key={cls}
                className={cls}
                x={pulse.x}
                y={pulse.y}
                width={pulse.width}
                height={pulse.height}
                rx={pulse.rx}
                fill="none"
                stroke={pulse.color}
                strokeWidth="2"
                opacity="0"
              />
            );
          }
          return (
            <circle
              key={cls}
              className={cls}
              cx={pulse.cx}
              cy={pulse.cy}
              r={pulse.r}
              fill="none"
              stroke={pulse.color}
              strokeWidth="2"
              opacity="0"
            />
          );
        })}

        {/* Animated Conduit Flow Paths + MotionPath Fiber Packets */}
        {config.paths.map((stream, idx) => (
          <g key={stream.id}>
            <path
              ref={(el) => {
                pathRefs.current[idx] = el;
              }}
              d={stream.d}
              fill="none"
              stroke={stream.color}
              strokeWidth="2.4"
              strokeOpacity="0.45"
              strokeDasharray={config.dashLength}
              strokeLinecap="round"
              className="scene-conduit-dash"
            />

            <rect
              ref={(el) => {
                primaryRefs.current[idx] = el;
              }}
              x="0"
              y="0"
              width="30"
              height="4.2"
              rx="2.1"
              fill={stream.color}
              filter={`url(#scene-glow-${uid})`}
            />

            <circle
              ref={(el) => {
                secondaryRefs.current[idx] = el;
              }}
              cx="0"
              cy="0"
              r="3.6"
              fill={stream.color}
              filter={`url(#scene-glow-${uid})`}
            />
          </g>
        ))}
      </svg>

      {showHudBadge && (
        <div
          className={`absolute bottom-2.5 right-2.5 inline-flex items-center gap-1.5 rounded border border-[#27272a] bg-[#09090b] px-2 py-0.5 font-mono-tabular text-[10px] font-medium ${config.hudColor}`}
        >
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
          <span>{config.hudLabel}</span>
        </div>
      )}
    </div>
  );
}

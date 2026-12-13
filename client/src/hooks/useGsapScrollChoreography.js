import { useRef } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { ScrollToPlugin } from 'gsap/ScrollToPlugin';

gsap.registerPlugin(useGSAP, ScrollTrigger, ScrollToPlugin);

/**
 * Shared GSAP scroll choreography matching AegisOps's Landing Page motion language.
 * Uses gsap.matchMedia() for reduced-motion accessibility and automatic ScrollTrigger cleanup.
 */
export function useGsapScrollChoreography({ deps = [], enabled = true } = {}) {
  const rootRef = useRef(null);
  const progressBarRef = useRef(null);

  const { contextSafe } = useGSAP(
    () => {
      if (!enabled || !rootRef.current) return;

      const mm = gsap.matchMedia();

      mm.add(
        {
          isDesktop: '(min-width: 1024px)',
          reduceMotion: '(prefers-reduced-motion: reduce)',
        },
        (context) => {
          const { reduceMotion } = context.conditions;

          if (reduceMotion) {
            gsap.set(
              '.gsap-hero-item, .gsap-batch-card, .gsap-scrub-section, .gsap-parallax-frame',
              {
                autoAlpha: 1,
                x: 0,
                y: 0,
                scale: 1,
              }
            );
            if (progressBarRef.current) {
              gsap.set(progressBarRef.current, { scaleX: 0 });
            }
            return;
          }

          if (progressBarRef.current) {
            gsap.fromTo(
              progressBarRef.current,
              { scaleX: 0 },
              {
                scaleX: 1,
                ease: 'none',
                scrollTrigger: {
                  trigger: rootRef.current,
                  start: 'top top',
                  end: 'bottom bottom',
                  scrub: true,
                },
              }
            );
          }

          const scope = rootRef.current;

          const heroTargets = gsap.utils.toArray('.gsap-hero-item', scope);
          if (heroTargets.length > 0) {
            const heroTl = gsap.timeline({
              defaults: { duration: 0.55, ease: 'power3.out', clearProps: 'transform,opacity,visibility' },
            });
            heroTl.from(heroTargets, {
              autoAlpha: 0,
              y: 16,
              stagger: 0.06,
            });
          }

          gsap.utils.toArray('.gsap-parallax-frame', scope).forEach((frame) => {
            gsap.fromTo(
              frame,
              { yPercent: -3.5, scale: 1.03 },
              {
                yPercent: 3.5,
                scale: 1.03,
                ease: 'none',
                scrollTrigger: {
                  trigger: frame,
                  start: 'top bottom',
                  end: 'bottom top',
                  scrub: 0.7,
                },
              }
            );
          });

          const batchCards = gsap.utils.toArray('.gsap-batch-card', scope);
          if (batchCards.length > 0) {
            gsap.set(batchCards, { autoAlpha: 0, y: 18 });
            ScrollTrigger.batch(batchCards, {
              interval: 0.08,
              batchMax: 4,
              start: 'top 94%',
              once: true,
              onEnter: (batch) =>
                gsap.to(batch, {
                  autoAlpha: 1,
                  y: 0,
                  duration: 0.5,
                  stagger: 0.07,
                  ease: 'power3.out',
                  overwrite: true,
                  clearProps: 'transform,opacity,visibility',
                }),
            });
          }

          gsap.utils.toArray('.gsap-scrub-section', scope).forEach((section) => {
            gsap.from(section, {
              autoAlpha: 0,
              y: 22,
              duration: 0.55,
              ease: 'power3.out',
              clearProps: 'transform,opacity,visibility',
              scrollTrigger: {
                trigger: section,
                start: 'top 90%',
                once: true,
              },
            });
          });

          ScrollTrigger.refresh();
        }
      );
    },
    { scope: rootRef, dependencies: [enabled, ...deps] }
  );

  const scrollToSection = contextSafe((targetSelector, offsetY = 64) => {
    gsap.to(window, {
      duration: 0.7,
      ease: 'power3.inOut',
      scrollTo: { y: targetSelector, offsetY },
    });
  });

  return { rootRef, progressBarRef, scrollToSection, contextSafe };
}

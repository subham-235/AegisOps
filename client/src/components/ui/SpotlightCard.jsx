import { motion, useMotionTemplate, useMotionValue } from 'motion/react';

export function SpotlightCard({ children, className = '', onClick }) {
  const mouseX = useMotionValue(0);
  const mouseY = useMotionValue(0);

  const spotlightBg = useMotionTemplate`radial-gradient(320px circle at ${mouseX}px ${mouseY}px, rgba(250, 250, 250, 0.065), transparent 80%)`;

  const handleMouseMove = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    mouseX.set(e.clientX - rect.left);
    mouseY.set(e.clientY - rect.top);
  };

  return (
    <div
      onMouseMove={handleMouseMove}
      onClick={onClick}
      className={`group relative rounded-lg border border-[#27272a] bg-[#111113] transition-colors hover:border-[#3f3f46] ${className}`}
    >
      <motion.div
        aria-hidden="true"
        className="pointer-events-none absolute -inset-px rounded-lg opacity-0 transition-opacity duration-200 group-hover:opacity-100"
        style={{ background: spotlightBg }}
      />
      <div className="relative z-10">{children}</div>
    </div>
  );
}

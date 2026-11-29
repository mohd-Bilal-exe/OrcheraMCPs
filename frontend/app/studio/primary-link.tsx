'use client';

import { ArrowUpRight } from '@phosphor-icons/react';
import { motion, useMotionValue, useReducedMotion, useSpring } from 'framer-motion';
import type { PointerEvent, ReactNode } from 'react';

export function PrimaryLink({ href, children }: { href: string; children: ReactNode }) {
  const reduceMotion = useReducedMotion();
  const rawX = useMotionValue(0);
  const rawY = useMotionValue(0);
  const x = useSpring(rawX, { stiffness: 100, damping: 20 });
  const y = useSpring(rawY, { stiffness: 100, damping: 20 });

  function followPointer(event: PointerEvent<HTMLAnchorElement>) {
    if (reduceMotion || event.pointerType !== 'mouse') return;
    const bounds = event.currentTarget.getBoundingClientRect();
    rawX.set((event.clientX - bounds.left - bounds.width / 2) * 0.1);
    rawY.set((event.clientY - bounds.top - bounds.height / 2) * 0.15);
  }

  return (
    <motion.a
      className="studio-action"
      href={href}
      style={{ x, y }}
      onPointerMove={followPointer}
      onPointerLeave={() => {
        rawX.set(0);
        rawY.set(0);
      }}
    >
      {children} <ArrowUpRight size={16} weight="bold" aria-hidden="true" />
    </motion.a>
  );
}

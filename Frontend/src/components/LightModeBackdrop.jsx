import React from "react";
import { motion } from "framer-motion";
import { useThemeStore } from "../store/themeStore";

/**
 * LightModeBackdrop
 * Renders an animated atmospheric backdrop exclusively in Light Mode.
 * Returns null in Dark Mode so dark mode styling remains 100% untouched.
 */
const LightModeBackdrop = () => {
  const isDarkMode = useThemeStore((state) => state.isDarkMode);

  if (isDarkMode) return null;

  const motes = [
    { left: "8%", top: "18%", size: 8, delay: 0, dur: 9, color: "bg-amber-400/35" },
    { left: "22%", top: "72%", size: 10, delay: 1.5, dur: 11, color: "bg-orange-400/25" },
    { left: "38%", top: "28%", size: 6, delay: 2.2, dur: 8, color: "bg-indigo-400/25" },
    { left: "54%", top: "64%", size: 9, delay: 0.8, dur: 12, color: "bg-amber-500/30" },
    { left: "68%", top: "22%", size: 7, delay: 3.1, dur: 10, color: "bg-emerald-400/25" },
    { left: "82%", top: "55%", size: 11, delay: 1.2, dur: 13, color: "bg-amber-400/30" },
    { left: "91%", top: "80%", size: 6, delay: 2.8, dur: 9.5, color: "bg-sky-400/25" },
    { left: "14%", top: "45%", size: 7, delay: 4.0, dur: 11.5, color: "bg-emerald-400/20" },
  ];

  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 pointer-events-none overflow-hidden z-0"
    >
      {/* Subtle architectural dot-grid shimmer */}
      <div
        className="absolute inset-0 opacity-[0.35]"
        style={{
          backgroundImage:
            "radial-gradient(rgba(217, 119, 6, 0.22) 1px, transparent 1px)",
          backgroundSize: "32px 32px",
        }}
      />

      {/* Top-left drifting Warm Amber & Gold Aurora Orb */}
      <motion.div
        className="absolute -top-32 -left-24 w-[36rem] h-[36rem] rounded-full blur-3xl"
        style={{
          background:
            "radial-gradient(circle, rgba(251,191,36,0.28) 0%, rgba(245,158,11,0.12) 50%, rgba(255,255,255,0) 75%)",
        }}
        animate={{
          x: [0, 65, -20, 0],
          y: [0, 40, -15, 0],
          scale: [1, 1.12, 0.96, 1],
        }}
        transition={{
          duration: 20,
          repeat: Infinity,
          ease: "easeInOut",
        }}
      />

      {/* Top-right breathing Soft Indigo-Sky Academic Orb */}
      <motion.div
        className="absolute top-12 -right-28 w-[34rem] h-[34rem] rounded-full blur-3xl"
        style={{
          background:
            "radial-gradient(circle, rgba(99,102,241,0.14) 0%, rgba(56,189,248,0.12) 45%, rgba(255,255,255,0) 72%)",
        }}
        animate={{
          x: [0, -55, 25, 0],
          y: [0, 50, -25, 0],
          scale: [1, 1.08, 0.94, 1],
        }}
        transition={{
          duration: 24,
          repeat: Infinity,
          ease: "easeInOut",
        }}
      />

      {/* Bottom-center drifting Emerald Mint & Warm Peach Orb */}
      <motion.div
        className="absolute -bottom-36 left-1/3 w-[38rem] h-[38rem] rounded-full blur-3xl"
        style={{
          background:
            "radial-gradient(circle, rgba(16,185,129,0.13) 0%, rgba(251,191,36,0.14) 48%, rgba(255,255,255,0) 75%)",
        }}
        animate={{
          x: [0, 45, -45, 0],
          y: [0, -40, 20, 0],
          scale: [1, 1.1, 0.95, 1],
        }}
        transition={{
          duration: 22,
          repeat: Infinity,
          ease: "easeInOut",
        }}
      />

      {/* Subtle floating light motes */}
      {motes.map((m, i) => (
        <motion.div
          key={i}
          className={`absolute rounded-full ${m.color}`}
          style={{
            left: m.left,
            top: m.top,
            width: m.size,
            height: m.size,
          }}
          animate={{
            y: [0, -28, 0],
            x: [0, 14, -10, 0],
            opacity: [0.25, 0.75, 0.25],
            scale: [1, 1.35, 1],
          }}
          transition={{
            duration: m.dur,
            delay: m.delay,
            repeat: Infinity,
            ease: "easeInOut",
          }}
        />
      ))}
    </div>
  );
};

export default LightModeBackdrop;

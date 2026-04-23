import React from 'react';
import { motion } from 'framer-motion';
import '../styles/GlowOrbs.css';

const GlowOrbs = () => {
  return (
    <div className="glow-orbs-container">
      <motion.div
        className="glow-orb orb-1"
        animate={{
          x: [0, 100, -50, 0],
          y: [0, -80, 60, 0],
          scale: [1, 1.2, 0.9, 1],
        }}
        transition={{
          duration: 20,
          repeat: Infinity,
          ease: "easeInOut"
        }}
      />
      <motion.div
        className="glow-orb orb-2"
        animate={{
          x: [0, -80, 40, 0],
          y: [0, 60, -40, 0],
          scale: [1, 0.8, 1.1, 1],
        }}
        transition={{
          duration: 25,
          repeat: Infinity,
          ease: "easeInOut"
        }}
      />
      <motion.div
        className="glow-orb orb-3"
        animate={{
          x: [0, 50, -30, 0],
          y: [0, -50, 80, 0],
          scale: [1, 1.1, 0.95, 1],
        }}
        transition={{
          duration: 18,
          repeat: Infinity,
          ease: "easeInOut"
        }}
      />
    </div>
  );
};

export default GlowOrbs;

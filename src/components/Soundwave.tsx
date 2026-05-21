import { useEffect, useRef } from "react";
import { InteractionStatus } from "../types";

interface SoundwaveProps {
  status: InteractionStatus;
  analyser: AnalyserNode | null;
  accentHex: string;
}

export default function Soundwave({ status, analyser, accentHex }: SoundwaveProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const animationRef = useRef<number | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const resizeCanvas = () => {
      const dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      canvas.width = rect.width * dpr;
      canvas.height = rect.height * dpr;
      ctx.scale(dpr, dpr);
    };

    resizeCanvas();
    window.addEventListener("resize", resizeCanvas);

    // Prepare frequency/waveform buffer
    const bufferLength = analyser ? analyser.frequencyBinCount : 128;
    const dataArray = new Uint8Array(bufferLength);

    // Fluid phase trackers
    let phase1 = 0;
    let phase2 = 0;
    let phase3 = 0;

    const render = () => {
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      ctx.clearRect(0, 0, width, height);

      let volumeMultiplier = 1.0;
      if (analyser) {
        if (status === "speaking") {
          analyser.getByteFrequencyData(dataArray);
          // Calculate average volume to drive wave amplitude
          let sum = 0;
          for (let i = 0; i < bufferLength; i++) {
            sum += dataArray[i];
          }
          const average = sum / bufferLength;
          volumeMultiplier = Math.max(0.2, (average / 128.0) * 1.8);
        } else if (status === "listening") {
          // If we are listening, add an active micro-pulse
          volumeMultiplier = 0.8 + Math.sin(Date.now() / 150) * 0.3;
        } else {
          volumeMultiplier = 0.15;
        }
      } else {
        // Mock state reactions if no audio source is connected yet
        if (status === "listening") {
          volumeMultiplier = 0.5 + Math.sin(Date.now() / 200) * 0.2;
        } else if (status === "speaking") {
          volumeMultiplier = 1.0 + Math.sin(Date.now() / 120) * 0.5;
        } else {
          volumeMultiplier = 0.15; // silent idle state
        }
      }

      // 1. Draw glowing background halo (Aurora effect)
      const grad = ctx.createRadialGradient(
        width / 2,
        height / 2,
        10,
        width / 2,
        height / 2,
        height * 0.45
      );
      // Soft ambient pulse matching the accent hex
      const baseColor = hexToRgba(accentHex, 0.05 * volumeMultiplier);
      const outerColor = "rgba(0, 0, 0, 0)";
      grad.addColorStop(0, baseColor);
      grad.addColorStop(1, outerColor);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);

      // 2. Draw 3 overlapping beautiful bezier waves
      drawWave(ctx, width, height, phase1, 1.8, 15 * volumeMultiplier, accentHex, 0.5, 2.5);
      drawWave(ctx, width, height, phase2, 3.2, 28 * volumeMultiplier, accentHex, 0.3, 1.5);
      drawWave(ctx, width, height, phase3, 0.9, 10 * volumeMultiplier, accentHex, 0.7, 1.0);

      // Speed of waves corresponding to state
      const speedCoeff = status === "speaking" ? 0.09 : status === "listening" ? 0.06 : 0.02;
      phase1 += speedCoeff * 1.2;
      phase2 -= speedCoeff * 0.8;
      phase3 += speedCoeff * 1.5;

      // 3. Draw premium floating audio nodes/particles if speaking
      if (status === "speaking" && volumeMultiplier > 0.4) {
        ctx.save();
        ctx.shadowBlur = 12;
        ctx.shadowColor = accentHex;
        ctx.fillStyle = hexToRgba(accentHex, 0.4);
        
        const particleCount = Math.floor(6 * volumeMultiplier);
        for (let i = 0; i < particleCount; i++) {
          const x = (width / (particleCount + 1)) * (i + 1) + Math.sin(Date.now() / 200 + i) * 15;
          const currentAmp = Math.sin(phase3 + i * 1.5) * 15 * volumeMultiplier;
          const y = height / 2 + currentAmp + Math.cos(Date.now() / 150 + i) * 8;
          ctx.beginPath();
          ctx.arc(x, y, 2 + Math.abs(Math.sin(Date.now() / 500 + i)) * 2.5, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      animationRef.current = requestAnimationFrame(render);
    };

    render();

    return () => {
      window.removeEventListener("resize", resizeCanvas);
      if (animationRef.current) cancelAnimationFrame(animationRef.current);
    };
  }, [status, analyser, accentHex]);

  // Wave function
  const drawWave = (
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    phase: number,
    frequency: number,
    amplitude: number,
    color: string,
    opacity: number,
    lineWidth: number
  ) => {
    ctx.beginPath();
    ctx.strokeStyle = hexToRgba(color, opacity);
    ctx.lineWidth = lineWidth;
    ctx.lineCap = "round";

    // Ambient glow on the speaking lines
    if (status === "speaking" || status === "listening") {
      ctx.shadowBlur = 8;
      ctx.shadowColor = color;
    } else {
      ctx.shadowBlur = 0;
    }

    const midY = height / 2;

    for (let x = 0; x <= width; x += 4) {
      // Squish waves at the edges for premium soundwave bounds
      const normalizedX = x / width;
      const envelope = Math.sin(normalizedX * Math.PI); // 0 at edges, 1 in middle

      // Calculate sine wave value
      const angle = (normalizedX * Math.PI * 2 * frequency) + phase;
      const y = midY + Math.sin(angle) * amplitude * envelope;

      if (x === 0) {
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
      }
    }

    ctx.stroke();
    ctx.shadowBlur = 0; // reset
  };

  return (
    <div className="relative w-full h-full flex items-center justify-center">
      <canvas
        id="soundwave-canvas"
        ref={canvasRef}
        className="w-full h-full opacity-90"
      />
    </div>
  );
}

// Utility to convert color hex strings to RGBA so that opacities can be blended
function hexToRgba(hex: string, alpha: number): string {
  // Fast check and default
  let cleanHex = hex.trim().replace("#", "");
  if (cleanHex.length === 3) {
    cleanHex = cleanHex.split("").map((c) => c + c).join("");
  }
  if (cleanHex.length !== 6) {
    return `rgba(212, 175, 55, ${alpha})`; // fallback gold
  }
  const r = parseInt(cleanHex.substring(0, 2), 16);
  const g = parseInt(cleanHex.substring(2, 4), 16);
  const b = parseInt(cleanHex.substring(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

import { Component, useMemo, type ReactNode } from 'react';
import PatternWaves from './PatternWaves.jsx';

/** True when the browser can create a WebGL context (PatternWaves needs one). */
function supportsWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

/**
 * Catches any runtime failure inside the WebGL backdrop so a graphics problem
 * can never blank the whole app. Renders the static fallback instead.
 */
class BackdropBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function StaticDots() {
  return (
    <div
      className="home-backdrop-static h-full w-full"
      style={{
        backgroundImage:
          'radial-gradient(circle, rgba(129, 199, 132, 0.22) 1.2px, transparent 1.6px)',
        backgroundSize: '40px 40px',
        maskImage: 'radial-gradient(ellipse at 50% 30%, #000 30%, transparent 75%)',
        WebkitMaskImage: 'radial-gradient(ellipse at 50% 30%, #000 30%, transparent 75%)',
      }}
    />
  );
}

export default function HomeBackdrop() {
  const webgl = useMemo(() => supportsWebGL(), []);

  if (!webgl) return <StaticDots />;

  return (
    <BackdropBoundary fallback={<StaticDots />}>
      <PatternWaves
        speed={0.4}
        size={40}
        strokeWidth={1.2}
        color="rgba(129, 199, 132, 0.28)"
        style={{ width: '100%', height: '100%' }}
      />
    </BackdropBoundary>
  );
}

import type { EngineStatus } from "@lve/core";
import { useEffect, useState } from "react";
import { engine } from "./audioEngine";

/** Latest engine status, re-rendering at most `fps` times per second. */
export function useEngineStatus(fps = 20): EngineStatus | null {
  const [status, setStatus] = useState<EngineStatus | null>(engine.lastStatus);
  useEffect(() => {
    let last = 0;
    return engine.onStatus((s) => {
      const t = performance.now();
      if (t - last >= 1000 / fps) {
        last = t;
        setStatus(s);
      }
    });
  }, [fps]);
  return status;
}

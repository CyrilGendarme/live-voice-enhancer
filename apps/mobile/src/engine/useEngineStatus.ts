import { useEffect, useState } from "react";
import { engine, type MobileStatus } from "./mobileEngine";

/** Polls the engine status (JS-thread engine: no message passing needed). */
export function useEngineStatus(fps = 15): MobileStatus | null {
  const [s, setS] = useState<MobileStatus | null>(null);
  useEffect(() => {
    const id = setInterval(() => setS(engine.status()), 1000 / fps);
    return () => clearInterval(id);
  }, [fps]);
  return s;
}

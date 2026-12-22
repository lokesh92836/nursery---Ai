"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { LOW_BANDWIDTH_KEY, readLowBandwidthPreference, writeLowBandwidthPreference } from "./low-bandwidth-storage";

export { LOW_BANDWIDTH_KEY, readLowBandwidthPreference, writeLowBandwidthPreference };

const LowBandwidthContext = createContext({
  lowBandwidth: false,
  setLowBandwidth: () => {},
});

export function LowBandwidthProvider({ children }) {
  const [lowBandwidth, setLowBandwidthState] = useState(false);

  useEffect(() => {
    setLowBandwidthState(readLowBandwidthPreference());
    const onStorage = (event) => {
      if (event.key === LOW_BANDWIDTH_KEY) {
        setLowBandwidthState(event.newValue === "true");
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const setLowBandwidth = (next) => {
    const enabled = Boolean(next);
    setLowBandwidthState(enabled);
    writeLowBandwidthPreference(enabled);
  };

  return (
    <LowBandwidthContext.Provider value={{ lowBandwidth, setLowBandwidth }}>
      {children}
    </LowBandwidthContext.Provider>
  );
}

export function useLowBandwidth() {
  return useContext(LowBandwidthContext);
}

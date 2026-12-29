import { lazy, Suspense, useEffect, useState } from "react";
import { localJournal, pickupEvent } from "./board/pickup.ts";

const Watch = lazy(() => import("./PickupWatch"));
function hasWaiting() {
  try {
    return localJournal
      .keys()
      .some(
        (key) => key.endsWith(":assigned") || localJournal.get(key)?.includes('"state":"waiting"'),
      );
  } catch {
    return false;
  }
}

// Keep an armed card working when the sidebar is hidden or a different thread is open.
export function PickupHost() {
  const [active, setActive] = useState(hasWaiting);
  useEffect(() => {
    const changed = () => setActive(hasWaiting());
    window.addEventListener("storage", changed);
    window.addEventListener(pickupEvent, changed);
    changed();
    return () => {
      window.removeEventListener("storage", changed);
      window.removeEventListener(pickupEvent, changed);
    };
  }, []);
  return active ? (
    <Suspense fallback={null}>
      <Watch />
    </Suspense>
  ) : null;
}

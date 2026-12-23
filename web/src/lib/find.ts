/** Open the ⌘K box from anywhere; the frame (Layout.tsx) listens. */
const EVENT = "app:find";
export const openFind = () => window.dispatchEvent(new Event(EVENT));
export const onFind = (open: () => void) => {
  window.addEventListener(EVENT, open);
  return () => window.removeEventListener(EVENT, open);
};

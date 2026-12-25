import { useSyncExternalStore } from 'react';

// Include landscape phones, but keep mouse-only desktops and large tablets unchanged.
const phone = typeof window !== 'undefined' && window.matchMedia?.(
  '(any-pointer: coarse) and (max-width: 767px), (any-pointer: coarse) and (max-width: 959px) and (max-height: 500px)',
);

function subscribe(notify: () => void) {
  if (!phone) return () => {};
  phone.addEventListener('change', notify);
  return () => phone.removeEventListener('change', notify);
}

export function usePhoneLayout() {
  return useSyncExternalStore(subscribe, () => !!phone && phone.matches, () => false);
}

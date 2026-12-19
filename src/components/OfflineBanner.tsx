import {useEffect, useState} from 'react';
import {WifiOff} from 'lucide-react';

export function OfflineBanner() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  if (isOnline) return null;

  return (
    <div className="mx-4 mt-3 px-4 py-2.5 rounded-2xl bg-[#FEF3C7] dark:bg-[#2B210B] border border-[#FDE68A] dark:border-[#6B5016] text-[#92400E] dark:text-[#FCD34D] text-xs font-semibold flex items-center gap-2">
      <WifiOff className="w-4 h-4 shrink-0" />
      <span>Нет сети — показаны сохранённые данные.</span>
    </div>
  );
}

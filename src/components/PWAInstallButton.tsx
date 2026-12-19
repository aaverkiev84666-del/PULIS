import {useState} from 'react';
import {Download, X} from 'lucide-react';
import {usePWAInstall} from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export function PWAInstallButton({compact = false}: PWAInstallButtonProps) {
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={
          compact
            ? 'inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3 rounded-xl bg-[#0E0F12] dark:bg-[#F5F6FA] text-white dark:text-[#090A0D] text-xs font-bold active:scale-[0.98] transition-transform whitespace-nowrap shrink-0'
            : 'w-full inline-flex items-center justify-center gap-2 min-h-[48px] px-4 rounded-2xl bg-[#0E0F12] dark:bg-[#F5F6FA] text-white dark:text-[#090A0D] text-[13px] font-bold active:scale-[0.98] transition-transform'
        }
      >
        <Download className="w-4 h-4 shrink-0" />
        <span>{compact ? 'Установить' : 'Установить на телефон'}</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={
            compact
              ? 'inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3 rounded-xl bg-[#F0F2F5] dark:bg-[#191C24] text-[#0E0F12] dark:text-[#F5F6FA] text-xs font-semibold active:scale-[0.98] transition-transform whitespace-nowrap shrink-0'
              : 'w-full inline-flex items-center justify-center gap-2 min-h-[48px] px-4 rounded-2xl bg-[#0E0F12] dark:bg-[#F5F6FA] text-white dark:text-[#090A0D] text-[13px] font-bold active:scale-[0.98] transition-transform'
          }
        >
          <Download className="w-4 h-4 shrink-0" />
          <span>{compact ? 'На экран' : 'Установить на iPhone / iPad'}</span>
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-[2px]"
            onClick={() => setShowIOSGuide(false)}
          >
            <div
              className="w-full max-w-[460px] bg-white dark:bg-[#111319] border-t border-[#E6E8EC] dark:border-white/10 rounded-t-3xl px-6 pt-3 pb-8 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="w-10 h-1.5 bg-[#D1D5DB] dark:bg-white/20 rounded-full mx-auto mb-5" />
              <div className="flex items-start justify-between gap-3 mb-4">
                <h3 className="text-base font-bold text-[#0E0F12] dark:text-[#F5F6FA]">
                  Установка на iPhone / iPad
                </h3>
                <button
                  type="button"
                  aria-label="Закрыть"
                  onClick={() => setShowIOSGuide(false)}
                  className="min-h-[44px] min-w-[44px] -mr-2 -mt-2 flex items-center justify-center text-[#646973] dark:text-[#8B92A0]"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <ol className="space-y-3 text-sm text-[#374151] dark:text-[#D1D5DF] leading-relaxed mb-6">
                <li className="flex gap-3">
                  <span className="font-mono font-bold text-xs text-[#646973] dark:text-[#8B92A0] pt-0.5 shrink-0">
                    01.
                  </span>
                  <span>Нажмите кнопку «Поделиться» в нижней панели Safari.</span>
                </li>
                <li className="flex gap-3">
                  <span className="font-mono font-bold text-xs text-[#646973] dark:text-[#8B92A0] pt-0.5 shrink-0">
                    02.
                  </span>
                  <span>Выберите «На экран «Домой»» и подтвердите добавление.</span>
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full min-h-[48px] rounded-2xl bg-[#0E0F12] dark:bg-[#F5F6FA] text-white dark:text-[#090A0D] text-sm font-bold active:scale-[0.98] transition-transform"
              >
                Понятно
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  if (compact) return null;

  return (
    <div className="text-xs text-[#646973] dark:text-[#8B92A0] metric-well px-4 py-3 leading-relaxed">
      Чтобы установить как приложение, откройте меню браузера и нажмите{' '}
      <span className="font-semibold text-[#0E0F12] dark:text-[#F5F6FA]">
        «Установить приложение»
      </span>{' '}
      или{' '}
      <span className="font-semibold text-[#0E0F12] dark:text-[#F5F6FA]">
        «На экран Домой»
      </span>
      .
    </div>
  );
}

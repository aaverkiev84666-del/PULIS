import {useState} from 'react';
import {
  ChevronDown,
  Download,
  ExternalLink,
  Moon,
  RefreshCw,
  Sun,
  Trash2,
} from 'lucide-react';
import {CadenceSlider} from './CadenceSlider';
import {PWAInstallButton} from './PWAInstallButton';
import type {ConfigStatus, TrackedItem} from '../types';
import {exportSnapshotsCsv} from '../utils/metrics';

interface SetupGuideProps {
  config: ConfigStatus | null;
  onRecheck: () => void;
  checking: boolean;
  isDark: boolean;
  onThemeChange: (dark: boolean) => void;
  intervalMs: number;
  onIntervalChange: (ms: number) => void;
  lastLatencyMs: number | null;
  items: TrackedItem[];
  totalTracked: number;
  onClearHistory: () => void;
}

export function SetupGuide({
  config,
  onRecheck,
  checking,
  isDark,
  onThemeChange,
  intervalMs,
  onIntervalChange,
  lastLatencyMs,
  items,
  totalTracked,
  onClearHistory,
}: SetupGuideProps) {
  const [showOwnerHelp, setShowOwnerHelp] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  const hasAnySnapshots = items.some((item) => item.snapshots.length > 0);

  return (
    <div className="flex flex-col gap-4 animate-panel-in">
      <div className="surface-card p-5 flex flex-col gap-3.5">
        <div>
          <h2 className="text-[16px] font-bold tracking-tight text-[#0E0F12] dark:text-[#F5F6FA]">
            Оформление
          </h2>
          <p className="text-xs text-[#646973] dark:text-[#8B92A0] mt-0.5">
            Выберите удобную тему интерфейса
          </p>
        </div>

        <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#F0F2F5] dark:bg-[#191C24] rounded-2xl">
          <button
            type="button"
            onClick={() => onThemeChange(true)}
            className={`min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl text-[13px] font-bold transition-all ${
              isDark
                ? 'bg-[#090A0D] text-[#F5F6FA] shadow-sm'
                : 'text-[#646973] hover:text-[#0E0F12]'
            }`}
          >
            <Moon className="w-4 h-4" />
            Тёмная
          </button>
          <button
            type="button"
            onClick={() => onThemeChange(false)}
            className={`min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl text-[13px] font-bold transition-all ${
              !isDark
                ? 'bg-white text-[#0E0F12] shadow-sm'
                : 'text-[#8B92A0] hover:text-[#F5F6FA]'
            }`}
          >
            <Sun className="w-4 h-4" />
            Светлая
          </button>
        </div>
      </div>

      <div className="surface-card p-5 flex flex-col gap-3">
        <div>
          <h2 className="text-[16px] font-bold tracking-tight text-[#0E0F12] dark:text-[#F5F6FA]">
            Частота обновления
          </h2>
          <p className="text-xs text-[#646973] dark:text-[#8B92A0] mt-0.5">
            Плавно сдвигайте ползунок от паузы до 250 мс
          </p>
        </div>

        <CadenceSlider
          intervalMs={intervalMs}
          onChange={onIntervalChange}
          lastLatencyMs={lastLatencyMs}
          isDark={isDark}
        />
      </div>

      <div className="surface-card p-5 flex flex-col gap-3.5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-[16px] font-bold tracking-tight text-[#0E0F12] dark:text-[#F5F6FA]">
              Площадки
            </h2>
            <p className="text-xs text-[#646973] dark:text-[#8B92A0] mt-0.5">
              Состояние доступа к реальной статистике
            </p>
          </div>
          <button
            type="button"
            onClick={onRecheck}
            disabled={checking}
            aria-label="Проверить подключение"
            className="min-h-[40px] px-3 inline-flex items-center gap-1.5 rounded-xl bg-[#F0F2F5] dark:bg-[#191C24] text-xs font-bold text-[#0E0F12] dark:text-[#F5F6FA] active:scale-[0.96] transition-transform disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
            Проверить
          </button>
        </div>

        <div className="divide-y divide-[#F0F1F4] dark:divide-white/6">
          <div className="py-2.5 flex items-center justify-between gap-3">
            <span className="text-[13px] font-semibold text-[#0E0F12] dark:text-[#F5F6FA]">
              YouTube
            </span>
            <span
              className={`text-xs font-bold ${
                config === null
                  ? 'text-[#8B92A0]'
                  : config.youtubeConfigured
                    ? 'text-[#16A34A] dark:text-[#22C55E]'
                    : 'text-[#D97706] dark:text-[#FBBF24]'
              }`}
            >
              {config === null
                ? 'Проверка…'
                : config.youtubeConfigured
                  ? 'Подключён'
                  : 'Не подключён'}
            </span>
          </div>

          <div className="py-2.5 flex items-center justify-between gap-3">
            <span className="text-[13px] font-semibold text-[#0E0F12] dark:text-[#F5F6FA]">
              ВКонтакте
            </span>
            <span
              className={`text-xs font-bold ${
                config === null
                  ? 'text-[#8B92A0]'
                  : config.vkConfigured
                    ? 'text-[#16A34A] dark:text-[#22C55E]'
                    : 'text-[#D97706] dark:text-[#FBBF24]'
              }`}
            >
              {config === null
                ? 'Проверка…'
                : config.vkConfigured
                  ? 'Подключён'
                  : 'Не подключён'}
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowOwnerHelp((v) => !v)}
          className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#F3F4F7] dark:bg-[#181B23] text-xs font-semibold text-[#646973] dark:text-[#8B92A0] flex items-center justify-between"
        >
          <span>Инструкция для владельца приложения</span>
          <ChevronDown
            className={`w-4 h-4 transition-transform ${showOwnerHelp ? 'rotate-180' : ''}`}
          />
        </button>

        {showOwnerHelp && (
          <div className="text-xs text-[#4B505B] dark:text-[#B4BAC6] space-y-3 pt-1 leading-relaxed">
            <p>
              Ключи настраиваются один раз на сервере — после этого любой человек может проверять
              открытые каналы, страницы и ролики без ввода своих данных.
            </p>
            <div className="flex flex-col gap-2">
              <a
                href="https://console.cloud.google.com/apis/library/youtube.googleapis.com"
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[42px] px-3.5 inline-flex items-center justify-between rounded-xl border border-[#E6E8EC] dark:border-white/10 font-semibold text-[#0E0F12] dark:text-[#F5F6FA]"
              >
                <span>Google Cloud (YouTube)</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
              <a
                href="https://dev.vk.com/ru/apps"
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[42px] px-3.5 inline-flex items-center justify-between rounded-xl border border-[#E6E8EC] dark:border-white/10 font-semibold text-[#0E0F12] dark:text-[#F5F6FA]"
              >
                <span>VK Dev (ВКонтакте)</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>
        )}
      </div>

      <div className="surface-card p-5 flex flex-col gap-3">
        <h2 className="text-[16px] font-bold tracking-tight text-[#0E0F12] dark:text-[#F5F6FA]">
          Приложение и данные
        </h2>

        <PWAInstallButton />

        <div className="grid grid-cols-2 gap-2.5 pt-1">
          <button
            type="button"
            onClick={() => exportSnapshotsCsv(items)}
            disabled={!hasAnySnapshots}
            className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 rounded-2xl text-xs font-bold text-[#0E0F12] dark:text-[#F5F6FA] bg-[#F0F2F5] dark:bg-[#191C24] disabled:opacity-40 active:scale-[0.98] transition-transform"
          >
            <Download className="w-3.5 h-3.5" />
            Экспорт CSV
          </button>

          {!confirmClear ? (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              disabled={totalTracked === 0}
              className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 rounded-2xl text-xs font-bold text-[#DC2626] dark:text-[#FF5A52] bg-[#FEF2F2] dark:bg-[#2A1416] disabled:opacity-40 active:scale-[0.98] transition-transform"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Очистить
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                onClearHistory();
                setConfirmClear(false);
              }}
              className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 rounded-2xl text-xs font-bold text-white bg-[#DC2626] active:scale-[0.98] transition-transform"
            >
              Точно удалить?
            </button>
          )}
        </div>

        <p className="text-[11px] text-[#646973] dark:text-[#8B92A0] leading-relaxed">
          История, сохранённые каналы и ИИ-разборы хранятся локально на этом устройстве.
        </p>
      </div>
    </div>
  );
}

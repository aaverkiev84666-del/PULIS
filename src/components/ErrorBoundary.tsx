import {Component, type ErrorInfo, type ReactNode} from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = {hasError: false, message: ''};

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'Произошла ошибка интерфейса.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('UI ErrorBoundary:', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-dvh flex items-center justify-center bg-[#F4F5F7] dark:bg-[#090A0D] p-6">
          <div className="w-full max-w-[380px] surface-card p-6 text-center">
            <h1 className="text-base font-bold text-[#0E0F12] dark:text-[#F5F6FA] mb-2">
              Не удалось загрузить экран
            </h1>
            <p className="text-xs text-[#646973] dark:text-[#8B92A0] leading-relaxed mb-5 break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full min-h-[48px] rounded-2xl bg-[#0E0F12] dark:bg-[#F5F6FA] text-white dark:text-[#090A0D] text-sm font-bold active:scale-[0.98] transition-transform"
            >
              Перезагрузить приложение
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

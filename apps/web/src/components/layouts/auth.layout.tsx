import authBackground from '@/assets/images/auth/background.webp';
import whiteMarkSrc from '@/assets/logos/metarunners-white-mark.png';
import { LanguageSwitcher } from '@/components/language-switcher';
import { Button } from '@/components/ui/button';
import { m } from '@/paraglide/messages';
import { getApiBaseUrl, isCapacitor } from '@/utils/capacitor';
import { openServerSelection } from '@/utils/mobile-server';
import { Link } from 'react-router-dom';

interface P {
  children: React.ReactNode;
}

export function AuthLayout({ children }: P) {
  // The website shows prices: the store apps stay away from it (App Store
  // guideline 3.1.1)
  const websiteUrl =
    (!isCapacitor() && import.meta.env.VITE_WEBSITE_URL) || '/';
  return (
    <div className="grid min-h-svh lg:grid-cols-2">
      <div className="flex flex-col gap-4 p-6 pt-[calc(1.5rem+var(--safe-top))] pb-[calc(1.5rem+var(--safe-bottom))] md:p-10">
        <div className="flex items-center justify-between gap-4">
          <div className="flex flex-1 justify-start gap-2">
            <Link
              to={websiteUrl}
              className="flex items-center gap-2 font-medium"
            >
              <div className="flex h-8 w-auto items-center justify-center rounded-md bg-[var(--oa-bg)] px-2 text-primary-foreground">
                <img
                  src={whiteMarkSrc}
                  alt={m.ui_logo()}
                  className="h-5 w-auto object-contain"
                />
              </div>
              MetaRunners
            </Link>
          </div>
          <div className="flex items-center gap-2">
            {isCapacitor() && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={openServerSelection}
              >
                {m.mobile_server_change()}
              </Button>
            )}
            <LanguageSwitcher />
          </div>
        </div>
        <div className="flex flex-1 items-center justify-center">
          <div className="w-full max-w-xs space-y-4">
            {isCapacitor() && (
              <p className="truncate text-center text-xs text-muted-foreground">
                {getApiBaseUrl()}
              </p>
            )}
            {children}
          </div>
        </div>
        <p className="text-center text-[11px] leading-4 text-muted-foreground/50">
          MetaRunners · AGPL-3.0 ·{' '}
          <a
            href="https://github.com/Luis4334/proyectrun"
            target="_blank"
            rel="noreferrer"
            className="hover:text-muted-foreground"
          >
            {m.source_code()}
          </a>
        </p>
      </div>
      <div className="relative hidden bg-muted lg:block">
        <img
          src={authBackground}
          alt={m.ui_image()}
          className="absolute inset-0 h-full w-full object-cover dark:brightness-[0.2] dark:grayscale"
        />
      </div>
    </div>
  );
}

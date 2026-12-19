'use client'

/**
 * The app shell around every signed-in organisation screen: sidebar, top bar
 * and the content area (24px padding, scrolls with the page).
 */
import type { ReactNode } from 'react'
import { ItemFormLauncherProvider } from '@/components/platform/items/ItemFormLauncher'
import { Header } from '@/components/platform/shell/Header'
import { Sidebar } from '@/components/platform/shell/Sidebar'
import { StepDialogsProvider } from '@/components/platform/steps/StepDialogs'
import { t } from '@/lib/platform/messages'

export default function ShellLayout({ children }: { children: ReactNode }) {
  return (
    <ItemFormLauncherProvider>
      <StepDialogsProvider>
        <div className="flex min-h-screen bg-slate-50 text-slate-900">
          <a
            href="#main"
            className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:shadow"
          >
            {t('shell.skipToContent')}
          </a>
          <Sidebar />
          <div className="flex min-w-0 flex-1 flex-col">
            <Header />
            <main id="main" tabIndex={-1} className="flex-1 space-y-6 p-6 focus:outline-none">
              {children}
            </main>
          </div>
        </div>
      </StepDialogsProvider>
    </ItemFormLauncherProvider>
  )
}

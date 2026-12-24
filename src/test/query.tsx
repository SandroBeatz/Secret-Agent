import { QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { getQueryClient } from '../lib/query'

/** Обёртка render: экраны получают клиент текущего теста, как в приложении (src/main.tsx). */
export function QueryWrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={getQueryClient()}>{children}</QueryClientProvider>
}

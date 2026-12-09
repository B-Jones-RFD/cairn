import { MonitorIcon, MoonIcon, SunIcon } from 'lucide-react'
import { useSyncExternalStore } from 'react'

import { Button } from '@/app/components/ui/button'
import type { BrowserTheme } from '@/app/theme-dom'
import { nextChoice, type ThemeChoice } from '@/theme/theme'

const NAMES: Record<ThemeChoice, string> = {
  system: 'System',
  light: 'Light',
  dark: 'Dark',
}

const ICONS = { system: MonitorIcon, light: SunIcon, dark: MoonIcon }

/**
 * The theme button: shows the current choice as an icon (Monitor, Sun, Moon)
 * and moves to the next on each click, System → Light → Dark → System. Its
 * label and tooltip say both the current choice and what a click does.
 */
export function ThemeToggle({ theme }: { theme: BrowserTheme }) {
  const choice = useSyncExternalStore(theme.subscribe, theme.choice)
  const next = nextChoice(choice)
  const label = `Theme: ${NAMES[choice]}. Switch to ${NAMES[next]}.`
  const Icon = ICONS[choice]
  return (
    <Button
      variant='ghost'
      size='icon-sm'
      aria-label={label}
      title={label}
      onClick={() => theme.choose(next)}
    >
      <Icon />
    </Button>
  )
}

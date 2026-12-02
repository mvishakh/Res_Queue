import { useEffect } from 'react'
import type { Theme } from './types'

/**
 * Runtime theming for the PUBLIC guest pages (QR registration and the digital menu). Each
 * restaurant's colours, font, favicon and title come from the API and are applied as CSS
 * variables, which Tailwind's colour utilities read. Staff dashboards never call this: they
 * always use the fixed platform palette in index.css.
 * Nothing restaurant-specific is compiled into the bundle; index.css holds only the platform
 * defaults, used until (and unless) a restaurant overrides them.
 */

const DEFAULT_TITLE = 'Smart Queue'
const DEFAULT_FAVICON = '/favicon.svg'
const SYSTEM_FONTS = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'
const FONT_LINK_ID = 'restaurant-font'
/** Loaded by index.html and set as --font-sans in index.css. */
export const PLATFORM_FONT = 'Plus Jakarta Sans'

// The primary colour drives the whole brand scale used across components.
const BRAND_SCALE: [string, string][] = [
  ['--color-brand-50', 'color-mix(in oklab, var(--rq-primary) 8%, white)'],
  ['--color-brand-100', 'color-mix(in oklab, var(--rq-primary) 15%, white)'],
  ['--color-brand-200', 'color-mix(in oklab, var(--rq-primary) 28%, white)'],
  ['--color-brand-300', 'color-mix(in oklab, var(--rq-primary) 45%, white)'],
  ['--color-brand-500', 'color-mix(in oklab, var(--rq-primary) 72%, white)'],
  ['--color-brand-600', 'color-mix(in oklab, var(--rq-primary) 88%, white)'],
  ['--color-brand-700', 'var(--rq-primary)'],
  ['--color-brand-800', 'color-mix(in oklab, var(--rq-primary) 82%, black)'],
  ['--color-brand-900', 'color-mix(in oklab, var(--rq-primary) 65%, black)'],
]
const SURFACE: [string, string][] = [
  ['--color-canvas', 'var(--rq-background)'],
  ['--color-ink', 'var(--rq-text)'],
  ['--color-ink-muted', 'color-mix(in oklab, var(--rq-text) 68%, var(--rq-background))'],
  ['--color-line', 'color-mix(in oklab, var(--rq-text) 12%, var(--rq-background))'],
]
const MANAGED = ['--rq-primary', '--rq-background', '--rq-text', '--color-on-brand', '--color-secondary', '--color-accent',
  '--font-sans', ...BRAND_SCALE.map(([k]) => k), ...SURFACE.map(([k]) => k)]

let platformDefaults: { primary: string; background: string; text: string } | null = null

/** The stylesheet's own default colours, read once before any override is applied. */
function defaults() {
  if (!platformDefaults) {
    const css = getComputedStyle(document.documentElement)
    const read = (name: string) => css.getPropertyValue(name).trim().toLowerCase()
    platformDefaults = { primary: read('--color-brand-700'), background: read('--color-canvas'), text: read('--color-ink') }
  }
  return platformDefaults
}

function setFont(family: string) {
  const root = document.documentElement.style
  document.getElementById(FONT_LINK_ID)?.remove()
  if (family === PLATFORM_FONT) {
    root.removeProperty('--font-sans') // platform default stack
    return
  }
  const link = document.createElement('link')
  link.id = FONT_LINK_ID
  link.rel = 'stylesheet'
  link.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family).replace(/%20/g, '+')}:wght@400;500;600;700&display=swap`
  document.head.appendChild(link)
  root.setProperty('--font-sans', `"${family}", ${SYSTEM_FONTS}`)
}

function setFavicon(href: string) {
  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
  if (!link) {
    link = document.createElement('link')
    link.rel = 'icon'
    document.head.appendChild(link)
  }
  link.removeAttribute('type') // browsers sniff PNG / ICO / SVG
  link.href = href
}

export function applyTheme(theme: Theme, title?: string) {
  const root = document.documentElement.style
  const base = defaults()
  const set = (pairs: [string, string][]) => pairs.forEach(([k, v]) => root.setProperty(k, v))
  const clear = (pairs: [string, string][]) => pairs.forEach(([k]) => root.removeProperty(k))

  // Only override what differs from the platform defaults, so the default look stays pixel-identical.
  if (theme.primary_color.toLowerCase() !== base.primary) {
    root.setProperty('--rq-primary', theme.primary_color)
    set(BRAND_SCALE)
  } else {
    root.removeProperty('--rq-primary')
    clear(BRAND_SCALE)
  }
  if (theme.background_color.toLowerCase() !== base.background || theme.text_color.toLowerCase() !== base.text) {
    root.setProperty('--rq-background', theme.background_color)
    root.setProperty('--rq-text', theme.text_color)
    set(SURFACE)
  } else {
    root.removeProperty('--rq-background')
    root.removeProperty('--rq-text')
    clear(SURFACE)
  }
  root.setProperty('--color-on-brand', theme.on_primary_color)
  root.setProperty('--color-secondary', theme.secondary_color)
  root.setProperty('--color-accent', theme.accent_color)
  setFont(theme.font_family)
  setFavicon(theme.favicon_url ?? DEFAULT_FAVICON)
  if (title) document.title = title
}

export function resetTheme() {
  const root = document.documentElement.style
  MANAGED.forEach((k) => root.removeProperty(k))
  document.getElementById(FONT_LINK_ID)?.remove()
  setFavicon(DEFAULT_FAVICON)
  document.title = DEFAULT_TITLE
}

/** Apply a restaurant's theme while the calling page is mounted. */
export function useRestaurantTheme(theme: Theme | undefined, title?: string) {
  useEffect(() => {
    if (!theme) return
    applyTheme(theme, title)
    return resetTheme
  }, [theme, title])
}

/**
 * Staff dashboards: set the tab title only. Their colours and font are the fixed platform
 * palette for every restaurant — restaurant branding is never applied there.
 */
export function useDocumentTitle(title: string | undefined) {
  useEffect(() => {
    if (!title) return
    document.title = title
    return () => {
      document.title = DEFAULT_TITLE
    }
  }, [title])
}
